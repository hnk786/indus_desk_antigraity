import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import type {
  CustomPdfTemplate,
  MarketDataset,
  ReelScriptPackage,
  ReelSlideCue,
  ScheduledCarouselDeck,
  VoiceoverVoiceName,
} from '../../types/market';
import {
  exportFilledSlidePngDataUrl,
  triggerBlobDownload,
} from '../../utils/pdfCanvasScanner';
import {
  base64ToUint8Array,
  exportVerticalReelVideo,
  formatSecondsClock,
  loadHtmlImage,
  renderReelFrameOnCanvas,
} from '../../utils/reelCanvasRenderer';

interface VideoVoiceoverStudioPanelProps {
  dataset: MarketDataset;
  templates: CustomPdfTemplate[];
  carousels: ScheduledCarouselDeck[];
  rawPdfBytesMap: Record<string, Uint8Array>;
  initialDeckId?: string | null;
  userEmail: string | null;
  onSignIn: () => void;
}

const VOICE_OPTIONS: Array<{
  name: VoiceoverVoiceName;
  label: string;
  role: string;
}> = [
  { name: 'Kore', label: 'Kore', role: 'Institutional Anchor' },
  { name: 'Charon', label: 'Charon', role: 'Deep Macro Strategist' },
  { name: 'Puck', label: 'Puck', role: 'High-Energy Tape' },
  { name: 'Aoede', label: 'Aoede', role: 'Studio Educator' },
];

const MOTION_OPTIONS: ReelSlideCue['kenBurnsMotion'][] = [
  'zoom-in',
  'pan-right',
  'zoom-out',
  'pan-left',
];

function stripSwipeCopy(text: string, isUt: boolean): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!isUt) return clean;
  return clean
    .replace(/\bswipe\s*(left|right|up|on|through|for\s+more)?\s*[›»>→-]*/gi, '')
    .replace(/\bkeep\s+swiping\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildLocalFallbackScript(
  deck: ScheduledCarouselDeck,
  template: CustomPdfTemplate,
  dataset: MarketDataset
): ReelScriptPackage {
  const isUt = deck.badge.toUpperCase() === 'UT';
  const brandWatermark = isUt ? 'Unlearning Technicals' : 'Indus Equity Desk';
  const stock = deck.ticker
    ? dataset.stocks.find((s) => s.ticker.toUpperCase() === deck.ticker?.toUpperCase())
    : undefined;

  const pageCount = Math.max(1, template.pages.length);
  const perSlideSec = Number(Math.max(4.5, Math.min(8.5, 52 / pageCount)).toFixed(1));

  const cues: ReelSlideCue[] = template.pages.map((page, idx) => {
    const filledTexts = page.slots
      .map((s) => (deck.filledSlots[s.id] ?? s.staticValue ?? '').trim())
      .filter((v) => v && !/^\[.*\]$/.test(v) && !/template:\s*placeholders/i.test(v));
    const slideTitle = stripSwipeCopy(page.slideTitle || `Slide ${idx + 1}`, isUt);
    const metricCallout =
      filledTexts.find((t) => /(?:Rs\.?|₹|%|x\b|\/5|VGM|ROE|ROCE)/i.test(t) && t.length <= 40) ??
      (idx === 0 && stock ? `${stock.ticker} ₹${stock.cmp.toLocaleString('en-IN')} · VGM ${stock.vgmGrade}` : undefined);

    let narration = '';
    if (idx === 0) {
      narration = isUt
        ? `Welcome to Unlearning Technicals. Today's masterclass unpacks ${deck.topic} using clean institutional market structure.`
        : stock
        ? `${deck.seriesTitle}: ${stock.name} trades at rupees ${stock.cmp.toLocaleString('en-IN')} with VGM grade ${stock.vgmGrade}. Here is the institutional breakdown on ${deck.topic}.`
        : `${deck.seriesTitle} by Indus Equity Desk. Breaking down ${deck.topic} with live Nifty 500 numbers.`;
    } else if (idx === pageCount - 1) {
      narration = isUt
        ? `Key rule to lock in: ${filledTexts[0] || deck.topic}. Save this breakdown for your next session. Educational analysis only.`
        : `Desk conclusion: ${filledTexts[0] || deck.topic}. Follow Indus Equity Desk for daily research. Educational research only.`;
    } else {
      const normTitle = slideTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
      const distinct = filledTexts.filter((f) => {
        const nf = f.toLowerCase().replace(/[^a-z0-9]/g, '');
        return nf.length > 4 && nf !== normTitle && !normTitle.includes(nf) && !nf.startsWith(normTitle);
      });
      const joined = distinct.slice(0, 2).join('. ');
      narration = joined
        ? `${slideTitle}: ${joined}.`
        : isUt
        ? `${slideTitle}: strip away retail indicator noise and anchor entries strictly to institutional structure on ${deck.topic}.`
        : `${slideTitle}: review how earnings quality and institutional flows align on ${deck.topic}.`;
    }

    narration = stripSwipeCopy(narration, isUt);
    const words = narration.split(/\s+/);
    if (words.length > 24) {
      narration = words.slice(0, 23).join(' ').replace(/[,;:\-]+$/, '') + '.';
    }

    return {
      slideIndex: idx,
      slideTitle,
      narration,
      captionHeadline: stripSwipeCopy((filledTexts[0] || slideTitle).slice(0, 56), isUt),
      keyMetricCallout: metricCallout ? stripSwipeCopy(metricCallout, isUt) : undefined,
      durationSec: perSlideSec,
      kenBurnsMotion: MOTION_OPTIONS[idx % MOTION_OPTIONS.length],
    };
  });

  const totalDurationSec = Number(cues.reduce((a, c) => a + c.durationSec, 0).toFixed(1));
  const fullTranscript = cues.map((c) => c.narration).join(' ');

  return {
    deckId: deck.id,
    badge: deck.badge,
    dayOfWeek: deck.dayOfWeek,
    brandWatermark,
    suppressSwipePrompt: isUt,
    topic: deck.topic,
    ticker: deck.ticker,
    totalDurationSec,
    wordCount: fullTranscript.split(/\s+/).filter(Boolean).length,
    fullTranscript,
    cues,
    modelUsed: 'local-desk-narrator',
    fallbackUsed: true,
    generatedAtIso: new Date().toISOString(),
  };
}

export const VideoVoiceoverStudioPanel: React.FC<VideoVoiceoverStudioPanelProps> = ({
  dataset,
  templates,
  carousels,
  rawPdfBytesMap,
  initialDeckId,
  userEmail,
  onSignIn,
}) => {
  const [selectedDeckId, setSelectedDeckId] = useState<string>(
    initialDeckId || carousels[0]?.id || ''
  );
  const [voiceName, setVoiceName] = useState<VoiceoverVoiceName>('Kore');
  const [script, setScript] = useState<ReelScriptPackage | null>(null);
  const [slideImageUrls, setSlideImageUrls] = useState<string[]>([]);
  const [loadedImages, setLoadedImages] = useState<Array<HTMLImageElement | null>>([]);
  const [renderingSlides, setRenderingSlides] = useState(false);

  const [generatingScript, setGeneratingScript] = useState(false);
  const [synthesizingAudio, setSynthesizingAudio] = useState(false);
  const [wavBase64, setWavBase64] = useState<string | null>(null);
  const [audioObjectUrl, setAudioObjectUrl] = useState<string | null>(null);
  const [audioModelUsed, setAudioModelUsed] = useState<string>('');
  const [useWebSpeechFallback, setUseWebSpeechFallback] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [exportingVideo, setExportingVideo] = useState(false);
  const [exportProgressPct, setExportProgressPct] = useState(0);
  const [statusMsg, setStatusMsg] = useState<{
    type: 'ok' | 'info' | 'err';
    text: string;
  } | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const playStartRef = useRef<number>(0);
  const playOffsetRef = useRef<number>(0);

  useEffect(() => {
    if (initialDeckId && carousels.some((c) => c.id === initialDeckId)) {
      setSelectedDeckId(initialDeckId);
    }
  }, [initialDeckId, carousels]);

  const activeDeck = useMemo(
    () => carousels.find((c) => c.id === selectedDeckId) ?? carousels[0] ?? null,
    [carousels, selectedDeckId]
  );

  const activeTemplate = useMemo(() => {
    if (!activeDeck) return templates[0] ?? null;
    return (
      templates.find((t) => t.id === activeDeck.templateId) ??
      templates.find((t) => t.dayOfWeek === activeDeck.dayOfWeek) ??
      templates[0] ??
      null
    );
  }, [activeDeck, templates]);

  const activeStock = useMemo(() => {
    if (!activeDeck?.ticker) return undefined;
    return dataset.stocks.find(
      (s) => s.ticker.toUpperCase() === activeDeck.ticker?.toUpperCase()
    );
  }, [activeDeck?.ticker, dataset.stocks]);

  // Clean up object URLs on audio change/unmount
  useEffect(() => {
    return () => {
      if (audioObjectUrl) URL.revokeObjectURL(audioObjectUrl);
    };
  }, [audioObjectUrl]);

  // Initialize deterministic script immediately whenever deck switches + render high-res filled slide PNGs
  useEffect(() => {
    if (!activeDeck || !activeTemplate) return;
    setIsPlaying(false);
    setPlayheadSec(0);
    setWavBase64(null);
    setAudioObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setAudioModelUsed('');
    setUseWebSpeechFallback(false);
    setStatusMsg(null);

    const localSeed = buildLocalFallbackScript(activeDeck, activeTemplate, dataset);
    setScript(localSeed);

    // Pre-select Aoede for UT Masterclasses, Kore for Indus Equity Desk
    setVoiceName(activeDeck.badge.toUpperCase() === 'UT' ? 'Aoede' : 'Kore');

    let cancelled = false;
    setRenderingSlides(true);
    setSlideImageUrls([]);
    setLoadedImages([]);

    (async () => {
      const urls: string[] = new Array(activeTemplate.pages.length).fill('');
      const imgs: Array<HTMLImageElement | null> = new Array(activeTemplate.pages.length).fill(null);

      for (let i = 0; i < activeTemplate.pages.length; i++) {
        if (cancelled) return;
        try {
          const url = await exportFilledSlidePngDataUrl({
            template: activeTemplate,
            filledValues: activeDeck.filledSlots,
            pageIndex: i,
            originalPdfBytes: rawPdfBytesMap[activeTemplate.id],
            stock: activeStock,
            topic: activeDeck.topic,
          });
          urls[i] = url;
          imgs[i] = await loadHtmlImage(url);
        } catch {
          urls[i] = '';
          imgs[i] = null;
        }
        if (cancelled) return;
        // Progressive update: paint Slide 1 immediately without waiting for remaining slides
        setSlideImageUrls([...urls]);
        setLoadedImages([...imgs]);
      }
      if (!cancelled) {
        setRenderingSlides(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeDeck?.id, activeTemplate?.id]);

  // Helper to locate current slide cue from playheadSec
  const activeCueState = useMemo(() => {
    if (!script || script.cues.length === 0) {
      return { cueIndex: 0, cueProgress: 0, overallProgress: 0 };
    }
    const total = Math.max(1, script.totalDurationSec);
    const clamped = Math.max(0, Math.min(total, playheadSec));
    let acc = 0;
    for (let i = 0; i < script.cues.length; i++) {
      const dur = Math.max(0.5, script.cues[i].durationSec);
      if (clamped <= acc + dur || i === script.cues.length - 1) {
        return {
          cueIndex: i,
          cueProgress: Math.max(0, Math.min(1, (clamped - acc) / dur)),
          overallProgress: clamped / total,
        };
      }
      acc += dur;
    }
    return { cueIndex: 0, cueProgress: 0, overallProgress: 0 };
  }, [script, playheadSec]);

  // Draw preview frame whenever script, images, or playhead change
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !script) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderReelFrameOnCanvas({
      ctx,
      width: canvas.width,
      height: canvas.height,
      script,
      slideImage: loadedImages[activeCueState.cueIndex] ?? loadedImages[0] ?? null,
      cueIndex: activeCueState.cueIndex,
      cueProgress: activeCueState.cueProgress,
      overallProgress: activeCueState.overallProgress,
      elapsedSec: playheadSec,
    });
  }, [script, loadedImages, activeCueState, playheadSec]);

  // Playback animation loop synced to audio element (or clock + Web Speech API)
  useEffect(() => {
    if (!isPlaying || !script) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return;
    }

    const totalSec = Math.max(1, script.totalDurationSec);
    playStartRef.current = performance.now();
    playOffsetRef.current = playheadSec >= totalSec - 0.1 ? 0 : playheadSec;

    if (audioElRef.current && audioObjectUrl) {
      audioElRef.current.currentTime = playOffsetRef.current;
      void audioElRef.current.play().catch(() => {});
    } else if (
      useWebSpeechFallback &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window
    ) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(script.fullTranscript);
        utter.rate = 1.04;
        utter.lang = 'en-IN';
        window.speechSynthesis.speak(utter);
      } catch {
        // non-fatal
      }
    }

    const tick = () => {
      let nextSec = playOffsetRef.current + (performance.now() - playStartRef.current) / 1000;
      if (audioElRef.current && audioObjectUrl && !audioElRef.current.paused) {
        nextSec = audioElRef.current.currentTime;
      }

      if (nextSec >= totalSec) {
        setPlayheadSec(totalSec);
        setIsPlaying(false);
        return;
      }
      setPlayheadSec(nextSec);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (audioElRef.current) {
        audioElRef.current.pause();
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [isPlaying]);

  const handleTogglePlay = () => {
    if (!script) return;
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (playheadSec >= script.totalDurationSec - 0.2) {
      setPlayheadSec(0);
    }
    setIsPlaying(true);
  };

  const handleGenerateAiScript = async () => {
    if (!activeDeck || !activeTemplate) return;
    setGeneratingScript(true);
    setStatusMsg(null);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (idToken) headers.Authorization = `Bearer ${idToken}`;

      const res = await fetch('/api/video/script', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          deckId: activeDeck.id,
          deck: activeDeck,
          templateId: activeTemplate.id,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (res.status === 403) {
        const local = buildLocalFallbackScript(activeDeck, activeTemplate, dataset);
        setScript(local);
        setStatusMsg({
          type: 'info',
          text: 'Loaded deterministic 45–60s desk script locally. Sign in with your verified owner Google account to run live Gemini 3.8 Flash script generation.',
        });
        return;
      }
      if (!res.ok || !payload.script) {
        throw new Error(payload.error || 'Unable to generate voiceover script.');
      }
      setScript(payload.script as ReelScriptPackage);
      setPlayheadSec(0);
      setStatusMsg({
        type: 'ok',
        text: `Generated ${payload.script.wordCount}-word (${payload.script.totalDurationSec}s) slide-synced script via ${payload.script.modelUsed}.`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Script generation failed.',
      });
    } finally {
      setGeneratingScript(false);
    }
  };

  const handleSynthesizeVoiceover = async () => {
    if (!script) return;
    setSynthesizingAudio(true);
    setStatusMsg(null);
    setIsPlaying(false);

    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (idToken) headers.Authorization = `Bearer ${idToken}`;

      const res = await fetch('/api/video/tts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          transcript: script.fullTranscript,
          voiceName,
        }),
      });
      const payload = await res.json().catch(() => ({}));

      if (res.status === 403) {
        setUseWebSpeechFallback(true);
        setAudioModelUsed('web-speech-api');
        setStatusMsg({
          type: 'info',
          text: 'Owner Google sign-in required for server Gemini TTS (`gemini-3.8-flash-tts`). Activated Browser Web Speech API narration preview.',
        });
        return;
      }

      if (payload.ok && typeof payload.audioBase64 === 'string' && payload.audioBase64.length > 64) {
        const wavBytes = base64ToUint8Array(payload.audioBase64);
        const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
        const url = URL.createObjectURL(blob);
        setWavBase64(payload.audioBase64);
        setAudioObjectUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
        setAudioModelUsed(String(payload.modelUsed || 'gemini-3.8-flash-tts'));
        setUseWebSpeechFallback(false);
        setStatusMsg({
          type: 'ok',
          text: `Synthesized studio narration (${voiceName}, ${payload.estimatedDurationSec}s WAV) via ${payload.modelUsed}.`,
        });
      } else {
        setUseWebSpeechFallback(true);
        setAudioModelUsed('web-speech-api');
        setStatusMsg({
          type: 'info',
          text:
            payload.fallbackReason ||
            'Gemini TTS quota unavailable — Browser Web Speech API fallback enabled for narration preview.',
        });
      }
    } catch (err) {
      setUseWebSpeechFallback(true);
      setAudioModelUsed('web-speech-api');
      setStatusMsg({
        type: 'info',
        text: `Switched to Browser Web Speech API fallback (${err instanceof Error ? err.message : 'TTS unreachable'}).`,
      });
    } finally {
      setSynthesizingAudio(false);
    }
  };

  const handleDownloadWav = () => {
    if (!wavBase64 || !script) return;
    const bytes = base64ToUint8Array(wavBase64);
    const safeName = `${script.badge.toLowerCase()}_${script.dayOfWeek.toLowerCase()}_${voiceName.toLowerCase()}_voiceover.wav`;
    triggerBlobDownload(bytes, safeName, 'audio/wav');
  };

  const handleExportReelVideo = async () => {
    if (!script) return;
    setIsPlaying(false);
    setExportingVideo(true);
    setExportProgressPct(2);
    setStatusMsg({
      type: 'info',
      text: 'Compositing 1080×1920 vertical canvas with Ken Burns motion, burned-in captions & audio track...',
    });

    try {
      const result = await exportVerticalReelVideo({
        script,
        slideImageUrls,
        wavAudioBase64: wavBase64 ?? undefined,
        fps: 30,
        onProgress: (pct) => setExportProgressPct(pct),
      });

      const fileName = `${script.badge.toLowerCase()}_${script.dayOfWeek.toLowerCase()}_9x16_reel.${result.ext}`;
      const url = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);

      setStatusMsg({
        type: 'ok',
        text: `Exported 1080×1920 vertical video (${fileName}, ${(result.blob.size / (1024 * 1024)).toFixed(2)} MB).`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to render 9:16 video.',
      });
    } finally {
      setExportingVideo(false);
      setExportProgressPct(0);
    }
  };

  const updateCueField = (
    idx: number,
    patch: Partial<Pick<ReelSlideCue, 'narration' | 'captionHeadline' | 'durationSec' | 'kenBurnsMotion'>>
  ) => {
    setScript((prev) => {
      if (!prev) return prev;
      const nextCues = prev.cues.map((c, i) =>
        i === idx
          ? {
              ...c,
              ...patch,
              narration:
                patch.narration !== undefined
                  ? stripSwipeCopy(patch.narration, prev.suppressSwipePrompt)
                  : c.narration,
            }
          : c
      );
      const totalDurationSec = Number(
        nextCues.reduce((a, c) => a + Number(c.durationSec || 5), 0).toFixed(1)
      );
      const fullTranscript = nextCues.map((c) => c.narration).join(' ');
      return {
        ...prev,
        cues: nextCues,
        totalDurationSec,
        fullTranscript,
        wordCount: fullTranscript.split(/\s+/).filter(Boolean).length,
      };
    });
  };

  if (!activeDeck || !activeTemplate || !script) {
    return (
      <div className="bg-nv-surface border border-nv-border rounded-lg p-6 text-xs text-nv-ink-muted">
        No filled Monday–Saturday carousel deck available yet. Run Editorial Autopilot first to build a 9:16 Reel / Shorts video.
      </div>
    );
  }

  const runtimeInRange = script.totalDurationSec >= 45 && script.totalDurationSec <= 60;

  return (
    <div className="space-y-4">
      {/* Studio Control Header */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-nv-ink flex items-center gap-2">
              <Film className="w-4 h-4 text-nv-positive" />
              9:16 Video &amp; AI Voiceover Studio (Reels / YouTube Shorts)
            </h2>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              1080×1920 vertical canvas compositor · Ken Burns slide transitions · Burned-in word captions · Gemini 3.8 Flash Script &amp; TTS{' '}
              <span className="font-mono text-nv-ink-2">gemini-3.8-flash-tts</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!userEmail && (
              <button
                type="button"
                onClick={onSignIn}
                className="px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-accent/50 text-nv-accent text-[11px] font-medium hover:bg-nv-accent/10 cursor-pointer whitespace-nowrap"
              >
                Sign In as Owner for Live Gemini TTS
              </button>
            )}
            <button
              type="button"
              disabled={generatingScript}
              onClick={() => void handleGenerateAiScript()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-canvas border border-nv-border hover:border-nv-info text-xs font-medium text-nv-info cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {generatingScript ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              Generate 45–60s AI Script
            </button>
            <button
              type="button"
              disabled={synthesizingAudio}
              onClick={() => void handleSynthesizeVoiceover()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-info/15 border border-nv-info/50 hover:bg-nv-info/25 text-xs font-semibold text-nv-info cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {synthesizingAudio ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <AudioWaveform className="w-3.5 h-3.5" />
              )}
              Synthesize Gemini TTS ({voiceName})
            </button>
          </div>
        </div>

        {/* Deck Selector + Voice Selector Row */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-2 border-t border-nv-border">
          <div className="lg:col-span-6">
            <label className="block text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted mb-1.5">
              Source Filled Monday–Saturday Carousel Deck
            </label>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
              {carousels.map((deck) => {
                const selected = deck.id === activeDeck.id;
                return (
                  <button
                    key={deck.id}
                    type="button"
                    onClick={() => setSelectedDeckId(deck.id)}
                    className={`px-2 py-1.5 rounded border text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-nv-positive/15 border-nv-positive text-nv-ink'
                        : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:border-nv-border-strong'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[11px] font-bold text-nv-positive">
                        {deck.badge}
                      </span>
                      <span className="text-[11px] text-nv-ink-subtle">
                        {deck.dayOfWeek.slice(0, 3)}
                      </span>
                    </div>
                    <div className="text-[11px] truncate mt-0.5 text-nv-ink-2">
                      {deck.ticker || deck.seriesTitle.split(' ')[0]}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-6">
            <label className="block text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted mb-1.5">
              Gemini TTS Studio Voice · gemini-3.8-flash-tts
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {VOICE_OPTIONS.map((v) => {
                const active = voiceName === v.name;
                return (
                  <button
                    key={v.name}
                    type="button"
                    onClick={() => setVoiceName(v.name)}
                    className={`px-2.5 py-1.5 rounded border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-nv-info/15 border-nv-info text-nv-ink'
                        : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:border-nv-border-strong'
                    }`}
                  >
                    <div className="text-xs font-mono font-semibold">{v.label}</div>
                    <div className="text-[11px] text-nv-ink-muted truncate">{v.role}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {statusMsg && (
          <div
            className={`px-3 py-2 rounded border text-xs flex items-center gap-2 ${
              statusMsg.type === 'ok'
                ? 'bg-nv-positive/10 border-nv-positive/40 text-nv-positive'
                : statusMsg.type === 'err'
                ? 'bg-[#F43F5E]/10 border-[#F43F5E]/40 text-[#F43F5E]'
                : 'bg-nv-info/10 border-nv-info/40 text-nv-info'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{statusMsg.text}</span>
          </div>
        )}
      </div>

      {/* Main Workspace: Left 9:16 Live Canvas Preview + Export | Right Slide-by-Slide Script Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column: 9:16 Vertical Canvas Preview & Render Export */}
        <div className="lg:col-span-5 bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-1.5 py-0.5 rounded bg-nv-positive/15 border border-nv-positive/40 font-mono text-[11px] font-bold text-nv-positive">
                  9:16 · 1080×1920
                </span>
                <span className="text-xs font-semibold text-nv-ink">
                  {script.brandWatermark}
                </span>
              </div>
              {script.suppressSwipePrompt && (
                <div className="text-[11px] font-mono text-nv-info mt-0.5">
                  UT Policy Active · Zero &ldquo;Swipe&rdquo; Prompts
                </div>
              )}
            </div>
            <div className="text-right font-mono tabular-nums text-[11px] text-nv-ink-muted">
              {renderingSlides ? 'Rendering slides...' : `${loadedImages.length} slides loaded`}
            </div>
          </div>

          {/* 9:16 Live Canvas Stage */}
          <div className="flex justify-center bg-nv-canvas border border-nv-border rounded-lg p-3">
            <canvas
              ref={previewCanvasRef}
              width={540}
              height={960}
              className="w-full max-w-[300px] aspect-[9/16] rounded-md border border-nv-border-strong bg-nv-canvas block"
            />
          </div>

          {/* Transport Controls + Timeline Scrubber */}
          <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {isPlaying ? 'Pause' : 'Play 9:16 Preview'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setPlayheadSec(0);
                  }}
                  title="Restart preview"
                  className="p-1.5 rounded bg-nv-surface border border-nv-border text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
              <span className="font-mono tabular-nums text-xs text-nv-ink-2">
                {formatSecondsClock(playheadSec)} / {formatSecondsClock(script.totalDurationSec)}
              </span>
            </div>

            <input
              type="range"
              min={0}
              max={Math.max(1, script.totalDurationSec)}
              step={0.1}
              value={playheadSec}
              onChange={(e) => {
                setIsPlaying(false);
                setPlayheadSec(Number(e.target.value));
              }}
              aria-label="Reel timeline scrubber"
              className="w-full accent-[#10B981] cursor-pointer"
            />
          </div>

          {/* Audio Track Status & WAV Download */}
          <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-nv-ink-muted flex items-center gap-1.5">
                {audioObjectUrl || useWebSpeechFallback ? (
                  <Volume2 className="w-3.5 h-3.5 text-nv-positive" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-nv-ink-subtle" />
                )}
                Voiceover Audio Track
              </span>
              <span className="font-mono text-[11px] text-nv-info">
                {audioObjectUrl
                  ? `${audioModelUsed} · WAV`
                  : useWebSpeechFallback
                  ? 'Browser Web Speech API'
                  : 'Not synthesized yet'}
              </span>
            </div>

            {audioObjectUrl && (
              <audio
                ref={audioElRef}
                src={audioObjectUrl}
                controls
                className="w-full h-8"
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={exportingVideo || renderingSlides}
                onClick={() => void handleExportReelVideo()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {exportingVideo ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {exportingVideo
                  ? `Rendering ${exportProgressPct}%...`
                  : 'Export 9:16 Video (.webm/.mp4)'}
              </button>

              <button
                type="button"
                disabled={!wavBase64}
                onClick={handleDownloadWav}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-nv-surface border border-nv-border hover:border-nv-info text-nv-ink-2 hover:text-nv-info text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                Download Voiceover (.wav)
              </button>
            </div>

            {exportingVideo && (
              <div className="w-full h-1.5 bg-nv-surface-2 rounded overflow-hidden">
                <div
                  className="h-full bg-nv-positive transition-[width] duration-150"
                  style={{ width: `${Math.max(4, exportProgressPct)}%` }}
                />
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Slide-by-Slide Synced Voiceover Script & Motion Director */}
        <div className="lg:col-span-7 bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-nv-border">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink">
                Slide-by-Slide Voiceover Script &amp; Ken Burns Cue Sheet
              </h3>
              <p className="text-[11px] text-nv-ink-muted mt-0.5">
                {activeDeck.dayOfWeek} · {activeDeck.seriesTitle} — {activeDeck.topic}
              </p>
            </div>
            <div className="flex items-center gap-2 font-mono tabular-nums text-[11px]">
              <span
                className={`px-2 py-0.5 rounded border ${
                  runtimeInRange
                    ? 'bg-nv-positive/10 border-nv-positive/40 text-nv-positive'
                    : 'bg-nv-accent/10 border-nv-accent/40 text-nv-accent'
                }`}
              >
                {script.totalDurationSec.toFixed(1)}s (Target 45–60s)
              </span>
              <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-2">
                {script.wordCount} words
              </span>
            </div>
          </div>

          <div className="space-y-2.5 max-h-[680px] overflow-y-auto pr-1">
            {script.cues.map((cue, idx) => {
              const isCurrent = activeCueState.cueIndex === idx;
              return (
                <div
                  key={`cue_${idx}`}
                  className={`rounded-md border p-3 transition-colors ${
                    isCurrent
                      ? 'bg-[#111B2E] border-nv-positive/60'
                      : 'bg-nv-canvas border-nv-border'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <button
                      type="button"
                      onClick={() => {
                        const offset = script.cues
                          .slice(0, idx)
                          .reduce((a, c) => a + c.durationSec, 0);
                        setIsPlaying(false);
                        setPlayheadSec(offset + 0.05);
                      }}
                      className="flex items-center gap-2 text-left cursor-pointer"
                    >
                      <span className="px-1.5 py-0.5 rounded bg-nv-surface-2 font-mono text-[11px] font-bold text-nv-positive tabular-nums">
                        SLIDE {idx + 1}
                      </span>
                      <span className="text-xs font-medium text-nv-ink">
                        {cue.slideTitle}
                      </span>
                    </button>

                    <div className="flex items-center gap-2">
                      <select
                        value={cue.kenBurnsMotion}
                        onChange={(e) =>
                          updateCueField(idx, {
                            kenBurnsMotion: e.target.value as ReelSlideCue['kenBurnsMotion'],
                          })
                        }
                        aria-label={`Slide ${idx + 1} Ken Burns motion`}
                        className="bg-nv-surface border border-nv-border rounded px-2 py-0.5 text-[11px] font-mono text-nv-ink-2"
                      >
                        <option value="zoom-in">Ken Burns: Zoom In</option>
                        <option value="zoom-out">Ken Burns: Zoom Out</option>
                        <option value="pan-right">Ken Burns: Pan Right</option>
                        <option value="pan-left">Ken Burns: Pan Left</option>
                      </select>

                      <div className="flex items-center gap-1 bg-nv-surface border border-nv-border rounded px-1.5 py-0.5">
                        <input
                          type="number"
                          min={3}
                          max={15}
                          step={0.5}
                          value={cue.durationSec}
                          onChange={(e) =>
                            updateCueField(idx, {
                              durationSec: Math.max(3, Math.min(15, Number(e.target.value) || 5)),
                            })
                          }
                          aria-label={`Slide ${idx + 1} duration seconds`}
                          className="w-11 bg-transparent text-right font-mono tabular-nums text-[11px] text-nv-ink focus:outline-none"
                        />
                        <span className="text-[11px] font-mono text-nv-ink-subtle">s</span>
                      </div>
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    value={cue.narration}
                    onChange={(e) => updateCueField(idx, { narration: e.target.value })}
                    className="w-full bg-nv-surface border border-nv-border focus:border-nv-positive rounded px-2.5 py-1.5 text-xs text-nv-ink leading-relaxed focus:outline-none resize-none"
                  />

                  {cue.keyMetricCallout && (
                    <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono text-nv-ink-muted">
                      <span>Metric Badge: {cue.keyMetricCallout}</span>
                      <span className="tabular-nums">
                        {cue.narration.split(/\s+/).filter(Boolean).length} words
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-nv-border flex flex-wrap items-center justify-between gap-2 text-[11px] text-nv-ink-muted">
            <span>
              Engine: <span className="font-mono text-nv-ink-2">{script.modelUsed}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setScript(buildLocalFallbackScript(activeDeck, activeTemplate, dataset));
                setPlayheadSec(0);
              }}
              className="inline-flex items-center gap-1 text-[11px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              Reset Cue Sheet to Deck Metrics
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
