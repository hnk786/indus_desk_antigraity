import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Film, Mic, Radio, Save, Send, Webhook } from 'lucide-react';
import { auth } from '../../lib/firebase';

interface VoiceStudioProfile {
  id: string;
  name: string;
  kind: string;
  language: string;
  hasRef: boolean;
}

interface VoiceStudioStatus {
  online: boolean;
  baseUrl: string;
  profiles: VoiceStudioProfile[];
  error?: string;
}

interface FfmpegStatus {
  available: boolean;
  ffmpegPath: string | null;
  version: string | null;
}

interface PublicPublisherConfig {
  telegramEnabled: boolean;
  telegramTarget: 'OWNER_GROUP' | 'CLIENT_CHANNELS' | 'BOTH';
  webhookEnabled: boolean;
  webhookUrl: string;
  webhookSecretConfigured: boolean;
  autoDraftEnabled: boolean;
  autoDraftTimesIst: string[];
  requireApproval: boolean;
  defaultBrandName: string;
  disclaimerText: string;
  voiceEngine: 'VOICESTUDIO' | 'ELEVENLABS' | 'NONE';
  voiceStudioUrl: string;
  voiceStudioVoiceId: string;
  voiceStudioModel: string;
  voiceStudioSpeed: number;
  voiceStudioNumStep: 16 | 32;
  autoSynthesizeReelAudio: boolean;
  autoRenderReelMp4: boolean;
  reelMusicEnabled: boolean;
  fallbackToElevenLabs: boolean;
}

async function ownerFetch(url: string, init?: RequestInit): Promise<Response> {
  const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
  return fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}

export const SocialChannelsPanel: React.FC = () => {
  const [cfg, setCfg] = useState<PublicPublisherConfig | null>(null);
  const [tgStatus, setTgStatus] = useState<{ tokenConfigured: boolean; ownerGroupCount: number; clientChannelCount: number } | null>(null);
  const [elConfigured, setElConfigured] = useState(false);
  const [vsStatus, setVsStatus] = useState<VoiceStudioStatus | null>(null);
  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegStatus | null>(null);
  const [secretInput, setSecretInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testingVoice, setTestingVoice] = useState(false);
  const [testAudioUrl, setTestAudioUrl] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await ownerFetch('/api/studio/publisher/config');
      const json = (await res.json()) as {
        ok?: boolean;
        config?: PublicPublisherConfig;
        telegramStatus?: { tokenConfigured: boolean; ownerGroupCount: number; clientChannelCount: number };
        elevenLabsConfigured?: boolean;
        voiceStudioStatus?: VoiceStudioStatus;
        ffmpegStatus?: FfmpegStatus;
      };
      if (json.ok && json.config) setCfg(json.config);
      if (json.telegramStatus) setTgStatus(json.telegramStatus);
      setElConfigured(Boolean(json.elevenLabsConfigured));
      if (json.voiceStudioStatus) setVsStatus(json.voiceStudioStatus);
      if (json.ffmpegStatus) setFfmpegStatus(json.ffmpegStatus);
    } catch {
      setBanner({ ok: false, text: 'Unable to load publisher config (owner sign-in required).' });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    if (!cfg) return;
    setSaving(true);
    setBanner(null);
    try {
      const res = await ownerFetch('/api/studio/publisher/config', {
        method: 'PUT',
        body: JSON.stringify({
          ...cfg,
          ...(secretInput.trim() ? { webhookSecret: secretInput.trim() } : {}),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; config?: PublicPublisherConfig; error?: string };
      if (!res.ok || !json.ok || !json.config) throw new Error(json.error || `HTTP ${res.status}`);
      setCfg(json.config);
      setSecretInput('');
      setBanner({ ok: true, text: 'Channel, voice & Reel renderer settings saved.' });
      void load();
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTestWebhook = async () => {
    setTesting(true);
    setBanner(null);
    try {
      const res = await ownerFetch('/api/studio/publisher/test-webhook', { method: 'POST' });
      const json = (await res.json()) as { ok?: boolean; status?: number; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setBanner({ ok: true, text: `Webhook test ping delivered (HTTP ${json.status}).` });
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : 'Webhook test failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleTestVoice = async () => {
    if (!cfg) return;
    setTestingVoice(true);
    setBanner(null);
    try {
      const res = await ownerFetch('/api/video/tts/voicestudio', {
        method: 'POST',
        body: JSON.stringify({
          text: 'Hello from VectorEdge. Your cloned voice is connected and ready to automate vertical reels.',
          voiceId: cfg.voiceStudioVoiceId,
          speed: cfg.voiceStudioSpeed,
          numStep: cfg.voiceStudioNumStep,
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      if (testAudioUrl) URL.revokeObjectURL(testAudioUrl);
      setTestAudioUrl(URL.createObjectURL(blob));
      setBanner({ ok: true, text: 'Generated live sample in your VoiceStudio cloned voice!' });
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : 'Voice test failed.' });
    } finally {
      setTestingVoice(false);
    }
  };

  if (!cfg) {
    return (
      <div className="bg-nv-surface border border-nv-border rounded-lg p-6 text-xs text-nv-ink-muted text-center">
        Loading channel connections...
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="social-channels-panel">
      {banner && (
        <div
          className={`px-3.5 py-2 rounded-lg text-xs border ${
            banner.ok
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-700 dark:text-rose-300'
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* VoiceStudio (Local Cloned Voice) + ffmpeg MP4 Renderer */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mic className="w-4 h-4 text-nv-accent" />
            <h3 className="text-sm font-semibold text-nv-ink">VoiceStudio (Local Cloned Voice) &amp; MP4 Reels</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono border ${
                vsStatus?.online
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/35'
                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/35'
              }`}
            >
              <CheckCircle2 className="w-3 h-3" />
              {vsStatus?.online ? `VOICESTUDIO ONLINE (${vsStatus.profiles.length})` : 'VOICESTUDIO OFFLINE'}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono border ${
                ffmpegStatus?.available
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/35'
                  : 'bg-rose-500/15 text-rose-500 border-rose-500/35'
              }`}
            >
              <Film className="w-3 h-3" />
              {ffmpegStatus?.available ? 'FFMPEG MP4 READY' : 'FFMPEG MISSING'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-[10.5px] uppercase text-nv-ink-muted mb-1">Voice Engine</label>
            <select
              value={cfg.voiceEngine}
              onChange={(e) => setCfg({ ...cfg, voiceEngine: e.target.value as PublicPublisherConfig['voiceEngine'] })}
              className="w-full h-8 px-2 rounded bg-nv-canvas border border-nv-border text-nv-ink"
            >
              <option value="VOICESTUDIO">VoiceStudio (Local, Free)</option>
              <option value="ELEVENLABS">ElevenLabs Chris (Cloud)</option>
              <option value="NONE">Disabled</option>
            </select>
          </div>
          <div>
            <label className="block text-[10.5px] uppercase text-nv-ink-muted mb-1">Cloned Voice Profile</label>
            <select
              value={cfg.voiceStudioVoiceId}
              onChange={(e) => setCfg({ ...cfg, voiceStudioVoiceId: e.target.value })}
              className="w-full h-8 px-2 rounded bg-nv-canvas border border-nv-border text-nv-ink"
            >
              {vsStatus?.profiles?.length ? (
                vsStatus.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.kind}) — {p.id}
                  </option>
                ))
              ) : (
                <option value={cfg.voiceStudioVoiceId}>Haroon (clone) — {cfg.voiceStudioVoiceId}</option>
              )}
            </select>
          </div>
          <div>
            <label className="block text-[10.5px] uppercase text-nv-ink-muted mb-1">
              Speed ({cfg.voiceStudioSpeed.toFixed(2)}×)
            </label>
            <input
              type="range"
              min={0.8}
              max={1.25}
              step={0.05}
              value={cfg.voiceStudioSpeed}
              onChange={(e) => setCfg({ ...cfg, voiceStudioSpeed: Number(e.target.value) })}
              className="w-full mt-2 accent-nv-accent"
            />
          </div>
          <div>
            <label className="block text-[10.5px] uppercase text-nv-ink-muted mb-1">Quality Preset</label>
            <select
              value={cfg.voiceStudioNumStep}
              onChange={(e) => setCfg({ ...cfg, voiceStudioNumStep: Number(e.target.value) === 32 ? 32 : 16 })}
              className="w-full h-8 px-2 rounded bg-nv-canvas border border-nv-border text-nv-ink"
            >
              <option value={16}>Fast (16 steps)</option>
              <option value={32}>Studio (32 steps)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.autoSynthesizeReelAudio}
              onChange={(e) => setCfg({ ...cfg, autoSynthesizeReelAudio: e.target.checked })}
            />
            <span>Auto-generate MP3 in my voice on pack creation</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.autoRenderReelMp4}
              onChange={(e) => setCfg({ ...cfg, autoRenderReelMp4: e.target.checked })}
            />
            <span>Auto-render 1080×1920 .mp4 Reel via ffmpeg</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.reelMusicEnabled !== false}
              onChange={(e) => setCfg({ ...cfg, reelMusicEnabled: e.target.checked })}
            />
            <span>Music &amp; SFX (Ducked ambient bed)</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.fallbackToElevenLabs}
              onChange={(e) => setCfg({ ...cfg, fallbackToElevenLabs: e.target.checked })}
            />
            <span>Fallback to ElevenLabs Chris if offline ({elConfigured ? 'Ready' : 'No key'})</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="url"
            value={cfg.voiceStudioUrl}
            onChange={(e) => setCfg({ ...cfg, voiceStudioUrl: e.target.value })}
            placeholder="http://localhost:3900"
            className="w-56 h-8 px-2.5 rounded bg-nv-canvas border border-nv-border text-xs font-mono text-nv-ink"
          />
          <button
            type="button"
            disabled={testingVoice || !vsStatus?.online}
            onClick={() => void handleTestVoice()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded border border-nv-accent/40 bg-nv-accent/10 text-nv-accent text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Mic className="w-3.5 h-3.5" />
            {testingVoice ? 'Synthesizing...' : 'Test My Voice'}
          </button>
          {ffmpegStatus?.version && (
            <span className="text-[10.5px] font-mono text-nv-ink-muted truncate max-w-[360px]">
              {ffmpegStatus.version}
            </span>
          )}
        </div>
        {testAudioUrl && <audio controls src={testAudioUrl} className="w-full h-9" />}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Telegram Direct Push */}
        <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Send className="w-4 h-4 text-nv-accent" />
              <h3 className="text-sm font-semibold text-nv-ink">Telegram (Direct Push)</h3>
            </div>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/35">
              <CheckCircle2 className="w-3 h-3" />
              {tgStatus?.tokenConfigured ? 'LIVE' : 'TOKEN MISSING'}
            </span>
          </div>
          <p className="text-[11.5px] text-nv-ink-muted">
            Owner groups connected: <strong>{tgStatus?.ownerGroupCount ?? 0}</strong> · Client channels: <strong>{tgStatus?.clientChannelCount ?? 0}</strong>
          </p>
          <label className="flex items-center gap-2 text-xs text-nv-ink cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.telegramEnabled}
              onChange={(e) => setCfg({ ...cfg, telegramEnabled: e.target.checked })}
            />
            <span>Publish packs to Telegram when I click Approve &amp; Publish</span>
          </label>
          <div>
            <label className="block text-[10.5px] uppercase text-nv-ink-muted mb-1">Target</label>
            <select
              value={cfg.telegramTarget}
              onChange={(e) =>
                setCfg({ ...cfg, telegramTarget: e.target.value as PublicPublisherConfig['telegramTarget'] })
              }
              className="w-full h-8 px-2.5 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink"
            >
              <option value="OWNER_GROUP">Owner Group (Indus Research Desk)</option>
              <option value="CLIENT_CHANNELS">Client Channels Only</option>
              <option value="BOTH">Owner Group + Client Channels</option>
            </select>
          </div>
        </div>

        {/* Universal Signed Social Webhook */}
        <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Webhook className="w-4 h-4 text-nv-accent" />
              <h3 className="text-sm font-semibold text-nv-ink">Universal Social Webhook</h3>
            </div>
            <span className="text-[10px] font-mono text-nv-ink-muted">Make · Zapier · n8n · Buffer</span>
          </div>
          <p className="text-[11.5px] text-nv-ink-muted">
            Sends LinkedIn, X Thread, Instagram, Reel MP4 &amp; MP3 URLs in one signed JSON payload — zero OAuth app review needed.
          </p>
          <label className="flex items-center gap-2 text-xs text-nv-ink cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.webhookEnabled}
              onChange={(e) => setCfg({ ...cfg, webhookEnabled: e.target.checked })}
            />
            <span>Enable Universal Webhook publishing</span>
          </label>
          <input
            type="url"
            value={cfg.webhookUrl}
            onChange={(e) => setCfg({ ...cfg, webhookUrl: e.target.value })}
            placeholder="https://hook.eu2.make.com/..."
            className="w-full h-8 px-2.5 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink font-mono"
          />
          <div className="flex gap-2">
            <input
              type="password"
              value={secretInput}
              onChange={(e) => setSecretInput(e.target.value)}
              placeholder={
                cfg.webhookSecretConfigured
                  ? 'HMAC secret configured (leave blank to keep)'
                  : 'Optional HMAC-SHA256 signing secret'
              }
              className="flex-1 h-8 px-2.5 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink"
            />
            <button
              type="button"
              disabled={testing || !cfg.webhookUrl}
              onClick={() => void handleTestWebhook()}
              className="inline-flex items-center gap-1 h-8 px-3 rounded border border-nv-border bg-nv-canvas text-xs text-nv-ink hover:border-nv-accent cursor-pointer disabled:opacity-50"
            >
              <Radio className="w-3.5 h-3.5" />
              {testing ? 'Testing...' : 'Test'}
            </button>
          </div>
        </div>
      </div>

      {/* Safety & Schedule */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
        <h3 className="text-sm font-semibold text-nv-ink">Brand, Safety &amp; Schedule</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-[10.5px] uppercase text-nv-ink-muted mb-1">Default Brand Name</label>
            <input
              type="text"
              value={cfg.defaultBrandName}
              onChange={(e) => setCfg({ ...cfg, defaultBrandName: e.target.value })}
              className="w-full h-8 px-2.5 rounded bg-nv-canvas border border-nv-border text-nv-ink"
            />
          </div>
          <div>
            <label className="block text-[10.5px] uppercase text-nv-ink-muted mb-1">Compliance Footer</label>
            <input
              type="text"
              value={cfg.disclaimerText}
              onChange={(e) => setCfg({ ...cfg, disclaimerText: e.target.value })}
              className="w-full h-8 px-2.5 rounded bg-nv-canvas border border-nv-border text-nv-ink"
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs text-nv-ink cursor-pointer">
          <input
            type="checkbox"
            checked={cfg.requireApproval}
            onChange={(e) => setCfg({ ...cfg, requireApproval: e.target.checked })}
          />
          <span>Require manual 1-click Approve &amp; Publish before posting (recommended)</span>
        </label>
        <div className="flex justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Saving...' : 'Save Channel & Voice Settings'}
          </button>
        </div>
      </div>
    </div>
  );
};
