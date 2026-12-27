import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Mic,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { auth } from '../../lib/firebase';

interface StudioCatalyst {
  id: string;
  kind: string;
  badge: string;
  title: string;
  summary: string;
  ticker?: string;
  dateLabel?: string;
  facts: string[];
  recommendedVoiceId?: string;
  recommendedVoiceLabel?: string;
  recommendedTheme?: string;
  recommendedThemeLabel?: string;
  recommendedIcon?: string;
}

interface ReelPresetVoice {
  id: string;
  label: string;
  description: string;
}

interface ReelPresetTheme {
  id: string;
  label: string;
  accentHex: string;
}

interface SocialPackContent {
  linkedinHook: string;
  linkedinBody: string;
  linkedinPoll?: { question: string; options: string[] };
  xThread: string[];
  instagramCaption: string;
  instagramSlides: string[];
  telegramHtml: string;
  reelScript: string;
  hashtags: string[];
}

interface ReelAudioMeta {
  filename: string;
  url: string;
  engine: 'voicestudio' | 'elevenlabs';
  voiceId: string;
  voiceName: string;
  generatedAtIso: string;
  sizeBytes: number;
}

interface ReelVideoMeta {
  filename: string;
  url: string;
  durationSec: number;
  generatedAtIso: string;
  sizeBytes: number;
  theme?: string;
  musicEnabled?: boolean;
}

interface SocialAutopilotPack {
  id: string;
  catalystId: string;
  catalystKind?: string;
  topic: string;
  ticker?: string;
  brandName: string;
  status: 'DRAFT' | 'APPROVED' | 'PUBLISHED' | 'PARTIAL' | 'FAILED';
  createdAtIso: string;
  usedAi: boolean;
  content: SocialPackContent;
  selectedVoiceId?: string;
  selectedVoiceLabel?: string;
  selectedTheme?: string;
  musicEnabled?: boolean;
  reelAudio?: ReelAudioMeta;
  reelVideo?: ReelVideoMeta;
  deliveries: {
    telegram?: { ok: boolean; sentAtIso: string; detail?: string; error?: string };
    webhook?: { ok: boolean; sentAtIso: string; detail?: string; error?: string };
  };
}

type PlatformPreviewTab = 'linkedin' | 'x' | 'instagram' | 'telegram' | 'reel';

async function ownerFetch(url: string, init?: RequestInit): Promise<Response> {
  const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
  return fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
}

const STATUS_BADGE: Record<SocialAutopilotPack['status'], string> = {
  DRAFT: 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/35',
  APPROVED: 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/35',
  PUBLISHED: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/35',
  PARTIAL: 'bg-orange-500/15 text-orange-600 dark:text-orange-300 border-orange-500/35',
  FAILED: 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35',
};

export const AutopilotQueuePanel: React.FC = () => {
  const [catalysts, setCatalysts] = useState<StudioCatalyst[]>([]);
  const [queue, setQueue] = useState<SocialAutopilotPack[]>([]);
  const [loading, setLoading] = useState(true);
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [activePackId, setActivePackId] = useState<string | null>(null);
  const [platformTab, setPlatformTab] = useState<PlatformPreviewTab>('linkedin');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // VoiceStudio + smart preset state
  const [synthesizingId, setSynthesizingId] = useState<string | null>(null);
  const [audioUrlMap] = useState<Record<string, string>>({});
  const [voiceOptions, setVoiceOptions] = useState<ReelPresetVoice[]>([]);
  const [themeOptions, setThemeOptions] = useState<ReelPresetTheme[]>([]);
  const [selectedVoiceOverride, setSelectedVoiceOverride] = useState<string>('');
  const [selectedThemeOverride, setSelectedThemeOverride] = useState<string>('');
  const [musicEnabledOverride, setMusicEnabledOverride] = useState<boolean>(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, qRes, pRes] = await Promise.all([
        ownerFetch('/api/studio/catalysts'),
        ownerFetch('/api/studio/queue'),
        ownerFetch('/api/studio/reel-presets'),
      ]);
      const cJson = (await cRes.json()) as { ok?: boolean; catalysts?: StudioCatalyst[] };
      const qJson = (await qRes.json()) as { ok?: boolean; queue?: SocialAutopilotPack[] };
      const pJson = (await pRes.json()) as { ok?: boolean; voices?: ReelPresetVoice[]; themes?: ReelPresetTheme[] };
      if (cJson.ok && Array.isArray(cJson.catalysts)) setCatalysts(cJson.catalysts);
      if (qJson.ok && Array.isArray(qJson.queue)) {
        setQueue(qJson.queue);
        setActivePackId((prev) => prev ?? qJson.queue?.[0]?.id ?? null);
      }
      if (pJson.ok) {
        if (Array.isArray(pJson.voices)) setVoiceOptions(pJson.voices);
        if (Array.isArray(pJson.themes)) setThemeOptions(pJson.themes);
      }
    } catch {
      setBanner({ ok: false, text: 'Unable to load Admin Studio catalysts & queue (owner sign-in required).' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleGenerate = async (catalystId: string) => {
    setGeneratingId(catalystId);
    setBanner(null);
    try {
      const res = await ownerFetch('/api/studio/queue/generate', {
        method: 'POST',
        body: JSON.stringify({ catalystId }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        pack?: SocialAutopilotPack;
        queue?: SocialAutopilotPack[];
        audioWarning?: string;
        videoWarning?: string;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.pack) throw new Error(json.error || `HTTP ${res.status}`);
      if (json.queue) setQueue(json.queue);
      setActivePackId(json.pack.id);
      if (json.pack.reelVideo) {
        setPlatformTab('reel');
      }
      setSelectedVoiceOverride(json.pack.selectedVoiceId || '');
      setSelectedThemeOverride(json.pack.selectedTheme || '');
      setMusicEnabledOverride(json.pack.musicEnabled !== false);
      const mediaNote = json.pack.reelVideo
        ? ` + 1080×1920 MP4 Reel (${json.pack.reelAudio?.voiceName || 'Smart Voice'})`
        : json.pack.reelAudio
        ? ` + Audio (${json.pack.reelAudio.voiceName})`
        : json.audioWarning
        ? ` (Audio pending: ${json.audioWarning})`
        : '';
      setBanner({
        ok: true,
        text: `Generated 5-platform pack for "${json.pack.topic}"${mediaNote}.`,
      });
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : 'Generation failed.' });
    } finally {
      setGeneratingId(null);
    }
  };

  const handlePublish = async (packId: string) => {
    setPublishingId(packId);
    setBanner(null);
    try {
      const res = await ownerFetch(`/api/studio/queue/${encodeURIComponent(packId)}/publish`, {
        method: 'POST',
      });
      const json = (await res.json()) as { ok?: boolean; pack?: SocialAutopilotPack; queue?: SocialAutopilotPack[]; error?: string };
      if (!res.ok || !json.ok || !json.pack) throw new Error(json.error || `HTTP ${res.status}`);
      if (json.queue) setQueue(json.queue);
      setBanner({
        ok: json.pack.status === 'PUBLISHED' || json.pack.status === 'PARTIAL',
        text:
          json.pack.status === 'PUBLISHED'
            ? 'Published to all enabled channels!'
            : json.pack.status === 'PARTIAL'
            ? 'Published partially — check channel receipts below.'
            : 'No enabled channel delivered (check Channels tab).',
      });
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : 'Publish failed.' });
    } finally {
      setPublishingId(null);
    }
  };

  const handleDelete = async (packId: string) => {
    const res = await ownerFetch(`/api/studio/queue/${encodeURIComponent(packId)}`, { method: 'DELETE' });
    const json = (await res.json()) as { ok?: boolean; queue?: SocialAutopilotPack[] };
    if (json.ok && json.queue) {
      setQueue(json.queue);
      if (activePackId === packId) setActivePackId(json.queue[0]?.id ?? null);
    }
  };

  const handleSynthesizePack = async (
    pack: SocialAutopilotPack,
    engine: 'VOICESTUDIO' | 'ELEVENLABS'
  ) => {
    setSynthesizingId(pack.id);
    setBanner(null);
    try {
      const res = await ownerFetch(`/api/studio/queue/${encodeURIComponent(pack.id)}/synthesize`, {
        method: 'POST',
        body: JSON.stringify({
          engine,
          renderVideo: true,
          ...(selectedVoiceOverride ? { voiceOptionId: selectedVoiceOverride } : {}),
          ...(selectedThemeOverride ? { theme: selectedThemeOverride } : {}),
          musicEnabled: musicEnabledOverride,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        pack?: SocialAutopilotPack;
        queue?: SocialAutopilotPack[];
        error?: string;
        videoWarning?: string;
      };
      if (!res.ok || !json.ok || !json.pack) throw new Error(json.error || `HTTP ${res.status}`);
      if (json.queue) setQueue(json.queue);
      setPlatformTab('reel');
      const label = json.pack.reelVideo
        ? `Rendered 1080×1920 MP4 Reel (${json.pack.reelVideo.durationSec.toFixed(1)}s) with ${json.pack.reelAudio?.voiceName || engine}!`
        : `Generated audio with ${json.pack.reelAudio?.voiceName || engine}${json.videoWarning ? ` (MP4 note: ${json.videoWarning})` : ''}.`;
      setBanner({ ok: true, text: label });
    } catch (err) {
      setBanner({ ok: false, text: err instanceof Error ? err.message : 'Voice synthesis failed.' });
    } finally {
      setSynthesizingId(null);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const activePack = queue.find((p) => p.id === activePackId) ?? queue[0] ?? null;

  useEffect(() => {
    if (!activePack) return;
    setSelectedVoiceOverride(activePack.selectedVoiceId || '');
    setSelectedThemeOverride(activePack.selectedTheme || '');
    setMusicEnabledOverride(activePack.musicEnabled !== false);
  }, [activePack?.id, activePack?.selectedVoiceId, activePack?.selectedTheme, activePack?.musicEnabled]);

  return (
    <div className="space-y-4" data-testid="autopilot-queue-panel">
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

      {/* 1. Live Catalyst Auto-Picker */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-nv-ink">
              Today&apos;s Live Content Catalysts (0 API Cost)
            </h3>
            <p className="text-[11.5px] text-nv-ink-muted">
              Click any card to generate a synchronized 5-platform pack (LinkedIn, X Thread, Instagram, Telegram &amp; 30s Reel script).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded border border-nv-border bg-nv-canvas text-xs text-nv-ink-2 hover:text-nv-ink cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {catalysts.map((c) => {
            const busy = generatingId === c.id;
            return (
              <div
                key={c.id}
                className="rounded-lg border border-nv-border bg-nv-canvas p-3 flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-nv-accent/12 text-nv-accent border border-nv-accent/30">
                      {c.badge}
                    </span>
                    {c.dateLabel && (
                      <span className="text-[10px] font-mono text-nv-ink-muted">{c.dateLabel}</span>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-nv-ink leading-snug">{c.title}</div>
                  <div className="text-[11px] text-nv-ink-muted">{c.summary}</div>
                  {c.recommendedVoiceLabel && (
                    <div className="pt-1 flex flex-wrap items-center gap-1">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-nv-surface border border-nv-border text-nv-ink-2">
                        <span>{c.recommendedIcon || '🎙'}</span>
                        <span>{c.recommendedVoiceLabel}</span>
                        {c.recommendedThemeLabel && (
                          <span className="text-nv-ink-muted">· {c.recommendedThemeLabel}</span>
                        )}
                      </span>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGenerate(c.id)}
                  className="inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {busy ? 'Generating Pack...' : 'Generate 5-Platform Pack'}
                </button>
              </div>
            );
          })}
          {!loading && catalysts.length === 0 && (
            <div className="col-span-full text-xs text-nv-ink-muted py-4 text-center">
              Sign in as owner to load live VectorEdge catalysts.
            </div>
          )}
        </div>
      </div>

      {/* 2. Approval Queue & 5-Platform Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2">
          <div className="text-xs font-semibold text-nv-ink px-1">
            Approval Queue ({queue.length})
          </div>
          {queue.length === 0 ? (
            <div className="text-xs text-nv-ink-muted p-4 text-center border border-dashed border-nv-border rounded">
              No packs queued yet. Click any catalyst above to create your first 5-platform pack.
            </div>
          ) : (
            <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-1">
              {queue.map((item) => {
                const active = activePack?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActivePackId(item.id)}
                    className={`w-full text-left p-2.5 rounded-lg border cursor-pointer transition-colors space-y-1 ${
                      active
                        ? 'bg-nv-accent/10 border-nv-accent/45'
                        : 'bg-nv-canvas border-nv-border hover:border-nv-border-strong'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-semibold border ${STATUS_BADGE[item.status]}`}
                      >
                        {item.status}
                      </span>
                      <span className="text-[10px] font-mono text-nv-ink-muted">
                        {item.usedAi ? 'AI' : '0-Quota'}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-nv-ink line-clamp-2">{item.topic}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-8 bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
          {!activePack ? (
            <div className="text-xs text-nv-ink-muted py-16 text-center">
              Select or generate a pack to preview all 5 platforms and publish in 1 click.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-nv-border">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border ${STATUS_BADGE[activePack.status]}`}
                    >
                      {activePack.status}
                    </span>
                    <span className="text-[10.5px] font-mono text-nv-ink-muted">
                      {new Date(activePack.createdAtIso).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <h4 className="text-sm font-semibold text-nv-ink mt-1">{activePack.topic}</h4>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={publishingId === activePack.id}
                    onClick={() => void handlePublish(activePack.id)}
                    className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {publishingId === activePack.id ? 'Publishing...' : 'Approve & Publish'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(activePack.id)}
                    title="Delete draft"
                    className="p-2 rounded border border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Delivery Receipts */}
              {(activePack.deliveries.telegram || activePack.deliveries.webhook) && (
                <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                  {activePack.deliveries.telegram && (
                    <span
                      className={`px-2 py-0.5 rounded border ${
                        activePack.deliveries.telegram.ok
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-300'
                          : 'bg-rose-500/10 border-rose-500/30 text-rose-500'
                      }`}
                    >
                      Telegram: {activePack.deliveries.telegram.detail || activePack.deliveries.telegram.error}
                    </span>
                  )}
                  {activePack.deliveries.webhook && (
                    <span
                      className={`px-2 py-0.5 rounded border ${
                        activePack.deliveries.webhook.ok
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-300'
                          : 'bg-rose-500/10 border-rose-500/30 text-rose-500'
                      }`}
                    >
                      Webhook: {activePack.deliveries.webhook.detail || activePack.deliveries.webhook.error}
                    </span>
                  )}
                </div>
              )}

              {/* 5-Platform Preview Switcher */}
              <div className="flex flex-wrap items-center gap-1 bg-nv-canvas p-1 rounded-lg border border-nv-border">
                {(
                  [
                    { id: 'linkedin', label: 'LinkedIn' },
                    { id: 'x', label: `X Thread (${activePack.content.xThread.length})` },
                    { id: 'instagram', label: 'Instagram' },
                    { id: 'telegram', label: 'Telegram' },
                    { id: 'reel', label: '30s Reel + My Voice' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setPlatformTab(t.id)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                      platformTab === t.id
                        ? 'bg-nv-primary text-nv-on-primary font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Active Platform Content */}
              {platformTab === 'linkedin' && (
                <div className="space-y-2">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleCopy('li', activePack.content.linkedinBody)}
                      className="inline-flex items-center gap-1 text-[11px] text-nv-accent cursor-pointer"
                    >
                      {copiedKey === 'li' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'li' ? 'Copied' : 'Copy Post'}
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed bg-nv-canvas border border-nv-border rounded-lg p-3.5 text-nv-ink">
                    {activePack.content.linkedinBody}
                  </pre>
                  {activePack.content.linkedinPoll && (
                    <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 text-xs space-y-1">
                      <div className="font-semibold text-nv-ink">Poll: {activePack.content.linkedinPoll.question}</div>
                      <div className="flex flex-wrap gap-1.5">
                        {activePack.content.linkedinPoll.options.map((o) => (
                          <span key={o} className="px-2 py-0.5 rounded bg-nv-surface border border-nv-border text-[11px]">
                            {o}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {platformTab === 'x' && (
                <div className="space-y-2">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleCopy('x', activePack.content.xThread.join('\n\n---\n\n'))}
                      className="inline-flex items-center gap-1 text-[11px] text-nv-accent cursor-pointer"
                    >
                      {copiedKey === 'x' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'x' ? 'Copied Thread' : 'Copy Full Thread'}
                    </button>
                  </div>
                  {activePack.content.xThread.map((tw, idx) => (
                    <div key={idx} className="bg-nv-canvas border border-nv-border rounded-lg p-3 text-xs text-nv-ink flex justify-between gap-2">
                      <span className="whitespace-pre-wrap">{tw}</span>
                      <span className="text-[10px] font-mono text-nv-ink-muted shrink-0">{tw.length}/280</span>
                    </div>
                  ))}
                </div>
              )}

              {platformTab === 'instagram' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {activePack.content.instagramSlides.map((s, idx) => (
                      <div key={idx} className="bg-nv-canvas border border-nv-border rounded p-2.5 text-xs">
                        <div className="text-[10px] font-mono text-nv-accent mb-0.5">Slide {idx + 1}</div>
                        <div className="text-nv-ink">{s}</div>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleCopy('ig', activePack.content.instagramCaption)}
                      className="inline-flex items-center gap-1 text-[11px] text-nv-accent cursor-pointer"
                    >
                      {copiedKey === 'ig' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'ig' ? 'Copied Caption' : 'Copy Caption'}
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap font-sans text-xs bg-nv-canvas border border-nv-border rounded-lg p-3 text-nv-ink">
                    {activePack.content.instagramCaption}
                  </pre>
                </div>
              )}

              {platformTab === 'telegram' && (
                <pre className="whitespace-pre-wrap font-mono text-[11.5px] bg-nv-canvas border border-nv-border rounded-lg p-3.5 text-nv-ink">
                  {activePack.content.telegramHtml}
                </pre>
              )}

              {platformTab === 'reel' && (
                <div className="space-y-3">
                  <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed bg-nv-canvas border border-nv-border rounded-lg p-3.5 text-nv-ink">
                    {activePack.content.reelScript}
                  </pre>
                  {/* Smart Voice, Theme & Audio Polish Controls */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3 rounded-lg bg-nv-canvas border border-nv-border text-xs">
                    <div>
                      <label className="block text-[10px] uppercase font-mono text-nv-ink-muted mb-1">
                        Voice
                      </label>
                      <select
                        value={selectedVoiceOverride}
                        onChange={(e) => setSelectedVoiceOverride(e.target.value)}
                        className="w-full h-8 px-2 rounded bg-nv-surface border border-nv-border text-nv-ink"
                      >
                        <option value="">Auto-matched ({activePack.selectedVoiceLabel || 'Smart'})</option>
                        {voiceOptions.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase font-mono text-nv-ink-muted mb-1">
                        Visual Theme
                      </label>
                      <select
                        value={selectedThemeOverride}
                        onChange={(e) => setSelectedThemeOverride(e.target.value)}
                        className="w-full h-8 px-2 rounded bg-nv-surface border border-nv-border text-nv-ink"
                      >
                        <option value="">Auto-matched</option>
                        {themeOptions.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="flex items-center gap-2 cursor-pointer text-nv-ink">
                        <input
                          type="checkbox"
                          checked={musicEnabledOverride}
                          onChange={(e) => setMusicEnabledOverride(e.target.checked)}
                        />
                        <span>Music &amp; Ducked Bed</span>
                      </label>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={synthesizingId === activePack.id}
                      onClick={() => void handleSynthesizePack(activePack, 'VOICESTUDIO')}
                      className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded bg-nv-primary text-nv-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Mic className="w-3.5 h-3.5" />
                      {synthesizingId === activePack.id
                        ? 'Rendering Reel...'
                        : activePack.reelVideo
                        ? 'Re-render Reel'
                        : 'Render Engaging Reel'}
                    </button>
                    <button
                      type="button"
                      disabled={synthesizingId === activePack.id}
                      onClick={() => void handleSynthesizePack(activePack, 'ELEVENLABS')}
                      className="inline-flex items-center gap-1 h-8 px-3 rounded border border-nv-border bg-nv-canvas text-xs text-nv-ink-2 hover:text-nv-ink cursor-pointer disabled:opacity-50"
                    >
                      Fallback: ElevenLabs Chris
                    </button>
                    {activePack.reelVideo && (
                      <a
                        href={activePack.reelVideo.url}
                        download={`${activePack.ticker || 'vectoredge'}-reel.mp4`}
                        className="inline-flex items-center gap-1 h-8 px-3 rounded border border-emerald-500/40 bg-emerald-500/10 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download MP4 ({activePack.reelVideo.durationSec.toFixed(1)}s)
                      </a>
                    )}
                    {(activePack.reelAudio?.url || audioUrlMap[activePack.id]) && (
                      <a
                        href={activePack.reelAudio?.url || audioUrlMap[activePack.id]}
                        download={activePack.reelAudio?.filename || `${activePack.ticker || 'vectoredge'}-voice.wav`}
                        className="inline-flex items-center gap-1 h-8 px-3 rounded border border-nv-border bg-nv-canvas text-xs text-nv-ink"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download Audio
                      </a>
                    )}
                  </div>
                  {(activePack.reelAudio?.url || audioUrlMap[activePack.id]) && (
                    <div className="space-y-1">
                      <div className="text-[10.5px] font-mono text-nv-ink-muted">
                        Voice: {activePack.reelAudio?.voiceName || 'Haroon'} ({activePack.reelAudio?.engine || 'voicestudio'})
                      </div>
                      <audio
                        controls
                        src={activePack.reelAudio?.url || audioUrlMap[activePack.id]}
                        className="w-full h-9"
                      />
                    </div>
                  )}
                  {activePack.reelVideo && (
                    <div className="max-w-[280px] rounded-xl overflow-hidden border border-nv-border shadow-md bg-black">
                      <video
                        controls
                        playsInline
                        src={activePack.reelVideo.url}
                        className="w-full aspect-[9/16] object-contain"
                      />
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
