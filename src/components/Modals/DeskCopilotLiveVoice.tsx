import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, MicOff, PhoneOff, Radio, Volume2, Wrench } from 'lucide-react';
import type { DeskCopilotAction, DeskCopilotContext } from './DeskCopilotDrawer';

interface DeskCopilotLiveVoiceProps {
  active: boolean;
  context: DeskCopilotContext;
  onStop: () => void;
  onExecuteAction: (action: DeskCopilotAction) => void;
  onTranscriptTurn?: (userText: string, assistantText: string) => void;
}

const LEVEL_HEIGHT_CLASSES = [
  'h-1.5',
  'h-2',
  'h-2.5',
  'h-3',
  'h-3.5',
  'h-4',
  'h-5',
  'h-6',
];

function float32ToBase64Pcm16(float32: Float32Array): string {
  const buf = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm24ToFloat32(b64: string): Float32Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

export const DeskCopilotLiveVoice: React.FC<DeskCopilotLiveVoiceProps> = ({
  active,
  context,
  onStop,
  onExecuteAction,
  onTranscriptTurn,
}) => {
  const [status, setStatus] = useState<'connecting' | 'live' | 'error'>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [voiceName, setVoiceName] = useState<'Zephyr' | 'Kore' | 'Puck'>('Zephyr');
  const [userLiveText, setUserLiveText] = useState('');
  const [modelLiveText, setModelLiveText] = useState('');
  const [lastToolBadge, setLastToolBadge] = useState<string | null>(null);
  const [levels, setLevels] = useState<number[]>(() => Array(10).fill(1));

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const mutedRef = useRef(false);
  const userTranscriptAccRef = useRef('');
  const modelTranscriptAccRef = useRef('');
  const onExecuteActionRef = useRef(onExecuteAction);
  const onTranscriptTurnRef = useRef(onTranscriptTurn);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    onExecuteActionRef.current = onExecuteAction;
    onTranscriptTurnRef.current = onTranscriptTurn;
  }, [onExecuteAction, onTranscriptTurn]);

  const clearPlaybackQueue = () => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current = [];
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
  };

  const teardown = () => {
    clearPlaybackQueue();
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop();
      streamRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'stop' }));
        }
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
  };

  useEffect(() => {
    if (!active) {
      teardown();
      return;
    }

    let cancelled = false;
    setStatus('connecting');
    setErrorMsg(null);
    setUserLiveText('');
    setModelLiveText('');
    setLastToolBadge(null);
    userTranscriptAccRef.current = '';
    modelTranscriptAccRef.current = '';

    const boot = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setErrorMsg('Microphone capture is not supported in this browser.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const inputCtx = new AudioCtx({ sampleRate: 16000 });
        const outputCtx = new AudioCtx({ sampleRate: 24000 });
        inputCtxRef.current = inputCtx;
        outputCtxRef.current = outputCtx;
        nextStartTimeRef.current = outputCtx.currentTime;

        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${proto}//${window.location.host}/ws/copilot-live`);
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled) return;
          ws.send(
            JSON.stringify({
              type: 'init',
              context,
              voiceName,
            })
          );
        };

        ws.onmessage = (event) => {
          if (cancelled) return;
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          } catch {
            return;
          }

          if (msg.type === 'ready') {
            setStatus('live');
            // Start streaming 16kHz PCM mic input
            const source = inputCtx.createMediaStreamSource(stream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;
            source.connect(processor);
            processor.connect(inputCtx.destination);

            processor.onaudioprocess = (ev) => {
              if (cancelled || mutedRef.current || ws.readyState !== WebSocket.OPEN) return;
              const ch = ev.inputBuffer.getChannelData(0);
              // Compute simple visual meter from amplitude
              let peak = 0;
              for (let i = 0; i < ch.length; i += 32) {
                const a = Math.abs(ch[i]);
                if (a > peak) peak = a;
              }
              const scaled = Math.min(7, Math.max(1, Math.round(peak * 22)));
              setLevels((prev) => [...prev.slice(1), scaled]);

              const b64 = float32ToBase64Pcm16(ch);
              ws.send(JSON.stringify({ type: 'audio', audio: b64 }));
            };
          } else if (msg.type === 'audio' && typeof msg.audio === 'string') {
            const ctx = outputCtxRef.current;
            if (!ctx) return;
            const samples = base64Pcm24ToFloat32(msg.audio);
            if (samples.length === 0) return;
            const buffer = ctx.createBuffer(1, samples.length, 24000);
            buffer.getChannelData(0).set(samples);
            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.connect(ctx.destination);
            const startAt = Math.max(ctx.currentTime + 0.015, nextStartTimeRef.current);
            src.start(startAt);
            nextStartTimeRef.current = startAt + buffer.duration;
            activeSourcesRef.current.push(src);
            src.onended = () => {
              activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== src);
            };
          } else if (msg.type === 'interrupted') {
            clearPlaybackQueue();
          } else if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
            userTranscriptAccRef.current += msg.text;
            setUserLiveText(userTranscriptAccRef.current.trim());
          } else if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
            modelTranscriptAccRef.current += msg.text;
            setModelLiveText(modelTranscriptAccRef.current.trim());
          } else if (msg.type === 'turn_complete') {
            const u = userTranscriptAccRef.current.trim();
            const m = modelTranscriptAccRef.current.trim();
            if ((u || m) && onTranscriptTurnRef.current) {
              onTranscriptTurnRef.current(u || '(Voice command)', m || '(Spoken response)');
            }
            userTranscriptAccRef.current = '';
            modelTranscriptAccRef.current = '';
          } else if (msg.type === 'tool' && typeof msg.label === 'string') {
            setLastToolBadge(
              typeof msg.summary === 'string' ? `${msg.label} · ${msg.summary}` : msg.label
            );
          } else if (msg.type === 'action' && msg.action && typeof msg.action === 'object') {
            onExecuteActionRef.current(msg.action as DeskCopilotAction);
          } else if (msg.type === 'error' && typeof msg.error === 'string') {
            setStatus('error');
            setErrorMsg(msg.error);
          }
        };

        ws.onerror = () => {
          if (!cancelled) {
            setStatus('error');
            setErrorMsg('Live Voice WebSocket connection interrupted.');
          }
        };
      } catch (err) {
        if (!cancelled) {
          setStatus('error');
          setErrorMsg(
            err instanceof DOMException && err.name === 'NotAllowedError'
              ? 'Microphone permission denied. Allow mic access to use Live Voice Desk.'
              : err instanceof Error
              ? err.message
              : 'Unable to start Live Voice Desk.'
          );
        }
      }
    };

    void boot();

    return () => {
      cancelled = true;
      teardown();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, voiceName]);

  if (!active) return null;

  return (
    <div className="px-4 py-2.5 border-b border-nv-positive/30 bg-nv-positive/8 shrink-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {status === 'connecting' ? (
            <Loader2 className="w-3.5 h-3.5 text-nv-positive animate-spin shrink-0" />
          ) : status === 'live' ? (
            <Radio className="w-3.5 h-3.5 text-nv-positive animate-pulse shrink-0" />
          ) : (
            <MicOff className="w-3.5 h-3.5 text-nv-negative shrink-0" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-nv-ink">
                {status === 'connecting'
                  ? 'Connecting Live Voice Desk...'
                  : status === 'live'
                  ? 'Live Voice Desk Active'
                  : 'Live Voice Error'}
              </span>
              {status === 'live' && (
                <div className="flex items-end gap-0.5 h-5" aria-hidden="true">
                  {levels.map((lv, idx) => (
                    <span
                      key={idx}
                      className={`w-0.5 rounded-full bg-nv-positive transition-all duration-75 ${
                        LEVEL_HEIGHT_CLASSES[Math.min(7, Math.max(0, lv))]
                      }`}
                    />
                  ))}
                </div>
              )}
            </div>
            <div className="text-[11px] text-nv-ink-subtle truncate">
              {status === 'live'
                ? 'Speak naturally: ask CMP, Altron ORB, position size, or say "Open TCS chart"'
                : errorMsg || 'Initializing bidirectional 16kHz/24kHz audio stream...'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <select
            aria-label="Live voice persona"
            value={voiceName}
            onChange={(e) => setVoiceName(e.target.value as 'Zephyr' | 'Kore' | 'Puck')}
            className="h-6 px-1.5 rounded bg-nv-surface border border-nv-border text-[11px] font-mono text-nv-ink-2 cursor-pointer"
          >
            <option value="Zephyr">Zephyr</option>
            <option value="Kore">Kore</option>
            <option value="Puck">Puck</option>
          </select>
          <button
            type="button"
            onClick={() => setMuted((v) => !v)}
            title={muted ? 'Unmute microphone' : 'Mute microphone'}
            className={`inline-flex items-center justify-center w-6 h-6 rounded border cursor-pointer ${
              muted
                ? 'bg-nv-negative/15 border-nv-negative/40 text-nv-negative'
                : 'bg-nv-surface border-nv-border text-nv-ink-2 hover:text-nv-ink'
            }`}
          >
            {muted ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={onStop}
            className="inline-flex items-center gap-1 h-6 px-2 rounded bg-nv-negative text-white text-[11px] font-semibold hover:opacity-90 cursor-pointer"
          >
            <PhoneOff className="w-3 h-3" />
            <span>End</span>
          </button>
        </div>
      </div>

      {(lastToolBadge || userLiveText || modelLiveText) && status === 'live' && (
        <div className="mt-2 pt-2 border-t border-nv-border/50 space-y-1 text-[11px]">
          {lastToolBadge && (
            <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-nv-surface/80 border border-nv-border font-mono text-[11px] text-nv-ink-2">
              <Wrench className="w-2.5 h-2.5 text-nv-positive" />
              <span>{lastToolBadge}</span>
            </div>
          )}
          {userLiveText && (
            <div className="text-nv-ink-2 truncate">
              <span className="font-mono text-[11px] text-nv-ink-subtle mr-1">YOU:</span>
              {userLiveText}
            </div>
          )}
          {modelLiveText && (
            <div className="text-nv-ink flex items-start gap-1">
              <Volume2 className="w-3 h-3 text-nv-positive shrink-0 mt-0.5" />
              <span className="line-clamp-2">{modelLiveText}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
