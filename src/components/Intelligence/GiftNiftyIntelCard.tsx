import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Globe2,
  KeyRound,
  RefreshCw,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { authFetch } from '../../lib/authFetch';

export interface GiftQuoteItem {
  id: string;
  symbol: string;
  label: string;
  group: string;
  indiaTicker?: string;
  role?: string;
  price: number | null;
  changePct: number | null;
  asOfIso: string | null;
  ok: boolean;
}

export interface GiftAdrParityItem {
  id: string;
  adrSymbol: string;
  label: string;
  indiaTicker: string | null;
  dualListed?: boolean;
  exchange?: string;
  listingType?: 'ADR' | 'INDIA_DIRECT' | 'INDIA_PEER';
  sector: string;
  usdPrice: number | null;
  usdChangePct: number | null;
  usdInrChangePct: number | null;
  impliedInrGapPct: number | null;
  asOfIso: string | null;
  ok: boolean;
}

export interface GiftAdrPairDivergence {
  pair: string;
  sector: string;
  leaderSymbol: string;
  laggardSymbol: string;
  leaderPct: number;
  laggardPct: number;
  spreadPct: number;
  flagged: boolean;
  note: string;
}

export interface GiftNiftyApiResponse {
  ok: boolean;
  asOfIso: string;
  source: 'TV_LIVE' | 'TV_DELAYED' | 'NSEIX_LIVE' | 'MANUAL' | 'MODEL_EST';
  sourceDetail: string;
  isDelayed: boolean;
  feedLagSec: number | null;
  session: string;
  sessionLabel: string;
  price: number;
  niftyPrevClose: number;
  nearBasisPts: number;
  nearBasisPct: number;
  basisSource: string;
  rawGapPts: number;
  rawGapPct: number;
  trueGapPts: number;
  trueGapPct: number;
  macroExpectedPct: number;
  macroExpectedPts: number;
  divergencePts: number;
  divergencePct: number;
  divergenceLabel: 'RESILIENT' | 'ALIGNED' | 'HEADWIND';
  divergenceNote: string;
  modelEstimate: {
    estPrice: number;
    estTrueGapPts: number;
    estTrueGapPct: number;
    rangeLowPts: number;
    rangeHighPts: number;
    anchorUsed: string;
    etfImpliedInrPct: number | null;
    macroImpliedPct: number;
  };
  sessionHandover: {
    label: string;
    session2Close: number | null;
    s2MovePts: number | null;
    s1MovePts: number | null;
    reversalAlert: boolean;
    note: string;
  };
  playbook: {
    gapClass: 'FLAT' | 'MODERATE' | 'EXTREME';
    headline: string;
    actionBullets: string[];
    expiryCaution: string;
    extremeGapWarning: boolean;
  };
  etfBreadth: {
    sminMinusIndaPct: number | null;
    glinMinusIndaPct: number | null;
    incoMinusIndaPct: number | null;
    niftyProxyAvgPct: number | null;
    label: string;
    note: string;
  };
  indiaEtfs: GiftQuoteItem[];
  indiaAdrs: GiftQuoteItem[];
  adrParity: GiftAdrParityItem[];
  adrPairDivergences: GiftAdrPairDivergence[];
  tailwindSectors: string[];
  headwindSectors: string[];
  openImpactBullets: string[];
  globalRiskScore: number;
  globalRiskLabel: string;
  usdInr: number | null;
  usdInrChangePct: number | null;
  indiaVix: number | null;
  alertTriggers: string[];
  webhook?: {
    configured: boolean;
    tokenPreview: string | null;
    publicBaseUrl: string;
    alertJsonTemplate: string;
    pineSnippet: string;
  };
}

interface GiftHistoryResponse {
  ok: boolean;
  snapshots: Array<{
    tradeDateIst: string;
    slot: string;
    source: string;
    giftPrice: number;
    trueGapPts: number;
    divergenceLabel: string;
    gapClass: string;
    niftyOpen: number | null;
    niftyClose: number | null;
  }>;
  analytics: {
    sampleCount: number;
    overallFillRatePct: number | null;
    fadeRatePct: number | null;
    continuationRatePct: number | null;
    avgBasisErrorPts: number | null;
    avgAbsOpenErrorPts: number | null;
    calibrationNote: string;
    byBucket: Record<
      'FLAT' | 'MODERATE' | 'EXTREME',
      {
        count: number;
        fillRatePct: number | null;
        continuationRatePct: number | null;
        avgOpenVsPredErrorPts: number | null;
      }
    >;
  };
}

interface GiftNiftyIntelCardProps {
  variant?: 'compact' | 'full';
  onOpenFull?: () => void;
  onInspectTicker?: (ticker: string) => void;
}

const fmtPts = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}`;
const fmtPct = (n: number | null | undefined) =>
  n === null || n === undefined || !Number.isFinite(n) ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;

function sourceBadgeClass(source: GiftNiftyApiResponse['source']): string {
  switch (source) {
    case 'TV_LIVE':
    case 'NSEIX_LIVE':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40';
    case 'TV_DELAYED':
      return 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40';
    case 'MANUAL':
      return 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500/40';
    default:
      return 'bg-amber-500/12 text-amber-800 dark:text-amber-200 border-amber-500/35';
  }
}

function sourceBadgeLabel(source: GiftNiftyApiResponse['source']): string {
  if (source === 'TV_LIVE') return 'TV LIVE';
  if (source === 'TV_DELAYED') return 'TV DELAYED';
  if (source === 'NSEIX_LIVE') return 'NSEIX LIVE';
  if (source === 'MANUAL') return 'MANUAL';
  return 'MODEL EST';
}

export const GiftNiftyIntelCard: React.FC<GiftNiftyIntelCardProps> = ({
  variant = 'compact',
  onOpenFull,
  onInspectTicker,
}) => {
  const [data, setData] = useState<GiftNiftyApiResponse | null>(null);
  const [history, setHistory] = useState<GiftHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [showControls, setShowControls] = useState(variant === 'full');
  const [adrFilter, setAdrFilter] = useState<'ALL' | 'ADR' | 'INDIA_DIRECT' | 'INDIA_PEER'>('ALL');
  const [manualPrice, setManualPrice] = useState('');
  const [manualS2, setManualS2] = useState('');
  const [manualNote, setManualNote] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [publicBaseUrl, setPublicBaseUrl] = useState('');
  const [generatedWebhook, setGeneratedWebhook] = useState<{
    webhookUrlExample: string;
    token: string;
    alertJsonTemplate: string;
    pineSnippet: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadAll = useCallback(async (refresh = false) => {
    setLoading(true);
    try {
      const [gRes, hRes] = await Promise.all([
        fetch(`/api/intelligence/gift-nifty${refresh ? '?refresh=true' : ''}`),
        variant === 'full'
          ? fetch('/api/intelligence/gift-nifty/history?limit=40')
          : Promise.resolve(null),
      ]);
      if (gRes.ok) {
        const json = (await gRes.json()) as GiftNiftyApiResponse;
        if (json.ok) {
          setData(json);
          if (json.webhook?.publicBaseUrl && !publicBaseUrl) {
            setPublicBaseUrl(json.webhook.publicBaseUrl);
          }
        }
      }
      if (hRes && hRes.ok) {
        setHistory((await hRes.json()) as GiftHistoryResponse);
      }
    } catch {
      // non-fatal
    } finally {
      setLoading(false);
    }
  }, [variant, publicBaseUrl]);

  useEffect(() => {
    void loadAll(false);
    const id = setInterval(() => void loadAll(false), 60_000);
    return () => clearInterval(id);
  }, [loadAll]);

  const handleApplyManual = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = Number(manualPrice);
    if (!Number.isFinite(p) || p < 5000) {
      setStatusMsg({ type: 'err', text: 'Enter a valid GIFT Nifty level (e.g. 25180).' });
      return;
    }
    try {
      const res = await fetch('/api/intelligence/gift-nifty/override', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          price: p,
          session2Close: manualS2.trim() ? Number(manualS2) : null,
          note: manualNote.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Override failed');
      setData(json as GiftNiftyApiResponse);
      setStatusMsg({ type: 'ok', text: `Manual GIFT Nifty set to ${p.toLocaleString('en-IN')}.` });
      if (variant === 'full') void loadAll(false);
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Override failed' });
    }
  };

  const handleClearManual = async () => {
    try {
      const res = await fetch('/api/intelligence/gift-nifty/override', { method: 'DELETE' });
      const json = await res.json();
      if (res.ok && json.ok) {
        setData(json as GiftNiftyApiResponse);
        setStatusMsg({ type: 'ok', text: 'Manual override cleared — reverted to live TV / MODEL EST.' });
      }
    } catch {
      setStatusMsg({ type: 'err', text: 'Failed to clear override.' });
    }
  };

  const handleRotateToken = async () => {
    try {
      const res = await authFetch('/api/intelligence/gift-nifty/webhook-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publicBaseUrl: publicBaseUrl.trim() || undefined }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Sign in as Owner to generate/rotate webhook token.');
      }
      setGeneratedWebhook(json);
      setStatusMsg({ type: 'ok', text: 'TradingView Pro webhook URL generated. Copy it into your alert.' });
      void loadAll(false);
    } catch (err) {
      setStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Token generation failed' });
    }
  };

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    });
  };

  if (!data) {
    return (
      <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2.5 text-xs text-nv-ink-muted flex items-center gap-2">
        <Globe2 className="w-3.5 h-3.5 text-nv-accent animate-pulse" />
        Loading GIFT Nifty, US India ETFs &amp; ADR radar…
      </div>
    );
  }

  const gapPos = data.trueGapPts >= 0;
  const divColor =
    data.divergenceLabel === 'RESILIENT'
      ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/12 border-emerald-500/35'
      : data.divergenceLabel === 'HEADWIND'
        ? 'text-rose-700 dark:text-rose-300 bg-rose-500/12 border-rose-500/35'
        : 'text-nv-ink-2 bg-nv-canvas border-nv-border';

  const gapClassStyle =
    data.playbook.gapClass === 'EXTREME'
      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40'
      : data.playbook.gapClass === 'MODERATE'
        ? 'bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/35'
        : 'bg-nv-canvas text-nv-ink-2 border-nv-border';

  return (
    <div
      data-testid={variant === 'full' ? 'gift-nifty-full-view' : 'gift-nifty-compact-card'}
      className={`${variant === 'compact' ? 'mb-2' : ''} rounded-lg border border-nv-border bg-nv-surface p-3 sm:p-4 space-y-3 text-xs`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-bold text-nv-ink text-[13px]">
            <Globe2 className="w-4 h-4 text-nv-accent" />
            GIFT Nifty, US India ETFs &amp; ADRs
          </span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${sourceBadgeClass(data.source)}`}
            title={data.sourceDetail}
          >
            {sourceBadgeLabel(data.source)}
            {data.isDelayed && data.feedLagSec ? ` · ${Math.round(data.feedLagSec / 60)}m` : ''}
          </span>
          <span className="px-2 py-0.5 rounded-full text-[10px] border border-nv-border bg-nv-canvas text-nv-ink-muted">
            {data.sessionLabel}
          </span>
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${gapClassStyle}`}>
            {data.playbook.gapClass} GAP
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {variant === 'compact' && (
            <button
              type="button"
              onClick={() => setShowControls((v) => !v)}
              className="inline-flex items-center gap-1 h-6 px-2 rounded border border-nv-border bg-nv-canvas text-[10.5px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3" />
              Feed / Override
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadAll(true)}
            className="inline-flex items-center gap-1 h-6 px-2 rounded border border-nv-border bg-nv-canvas text-[10.5px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {variant === 'compact' && onOpenFull && (
            <button
              type="button"
              onClick={onOpenFull}
              className="inline-flex items-center gap-1 h-6 px-2.5 rounded border border-nv-accent/40 bg-nv-accent/10 text-[10.5px] font-semibold text-nv-accent hover:bg-nv-accent/20 cursor-pointer"
            >
              Full Desk <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Honest Fallback Notice when MODEL_EST */}
      {data.source === 'MODEL_EST' && (
        <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            <strong>Indicative Estimate (MODEL EST):</strong> Anchored on live free US India ETFs (INDY / NFTY / INDA + USD/INR) &amp; global macro — <em>not</em> a live NSE IX tick. Connect your TradingView Pro webhook or enter a 2-second manual price below for exact GIFT quotes.
          </span>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <div className="rounded-md border border-nv-border bg-nv-canvas px-2.5 py-2">
          <div className="text-[10px] uppercase tracking-wide text-nv-ink-muted">GIFT Nifty Level</div>
          <div className="font-mono font-bold text-[15px] text-nv-ink num mt-0.5">
            {data.price.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
          </div>
          <div className="text-[10px] text-nv-ink-muted font-mono">
            Prev Spot: {data.niftyPrevClose.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
          </div>
        </div>

        <div className="rounded-md border border-nv-border bg-nv-canvas px-2.5 py-2">
          <div className="text-[10px] uppercase tracking-wide text-nv-ink-muted">True Fair-Value Gap</div>
          <div
            className={`font-mono font-bold text-[15px] num mt-0.5 ${
              gapPos ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {fmtPts(data.trueGapPts)} pts ({fmtPct(data.trueGapPct)})
          </div>
          <div className="text-[10px] text-nv-ink-muted font-mono">
            Raw {fmtPts(data.rawGapPts)} · Basis {fmtPts(data.nearBasisPts)}
          </div>
        </div>

        <div className={`rounded-md border px-2.5 py-2 ${divColor}`}>
          <div className="text-[10px] uppercase tracking-wide opacity-80">Global vs GIFT Divergence</div>
          <div className="font-mono font-bold text-[14px] mt-0.5">{data.divergenceLabel}</div>
          <div className="text-[10px] font-mono opacity-90">
            {fmtPts(data.divergencePts)} pts vs macro {fmtPct(data.macroExpectedPct)}
          </div>
        </div>

        <div className="rounded-md border border-nv-border bg-nv-canvas px-2.5 py-2">
          <div className="text-[10px] uppercase tracking-wide text-nv-ink-muted">ETF Breadth (SMIN−INDA)</div>
          <div
            className={`font-mono font-bold text-[15px] num mt-0.5 ${
              (data.etfBreadth.sminMinusIndaPct ?? 0) >= 0.45
                ? 'text-emerald-600 dark:text-emerald-400'
                : (data.etfBreadth.sminMinusIndaPct ?? 0) <= -0.45
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-nv-ink'
            }`}
          >
            {fmtPct(data.etfBreadth.sminMinusIndaPct)}
          </div>
          <div className="text-[10px] text-nv-ink-muted truncate">
            {data.etfBreadth.label.replace(/_/g, ' ')} · Proxy {fmtPct(data.etfBreadth.niftyProxyAvgPct)}
          </div>
        </div>
      </div>

      {/* Playbook & Divergence Strip */}
      <div className="rounded-md border border-nv-border bg-nv-canvas/60 px-3 py-2 flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-nv-ink">{data.playbook.headline}</span>
          <span className="text-[10.5px] text-nv-ink-muted font-mono">
            Handover: {data.sessionHandover.label.replace(/_/g, ' ')}
          </span>
        </div>
        <div className="text-[11px] text-nv-ink-2">{data.divergenceNote}</div>
        {variant === 'full' && (
          <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-nv-ink-2">
            {data.playbook.actionBullets.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
            <li><strong>Session Handover:</strong> {data.sessionHandover.note}</li>
            <li><strong>ETF Breadth:</strong> {data.etfBreadth.note}</li>
          </ul>
        )}
        {(data.tailwindSectors.length > 0 || data.headwindSectors.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] pt-0.5">
            {data.tailwindSectors.length > 0 && (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                <TrendingUp className="w-3 h-3" />
                <strong>Tailwinds:</strong> {data.tailwindSectors.slice(0, 4).join(', ')}
              </span>
            )}
            {data.headwindSectors.length > 0 && (
              <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
                <TrendingDown className="w-3 h-3" />
                <strong>Headwinds:</strong> {data.headwindSectors.slice(0, 4).join(', ')}
              </span>
            )}
          </div>
        )}
      </div>

      {/* US-Listed India ETFs (8) */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-nv-ink-muted">
            US-Listed India ETFs (Yahoo Live · True 1D Return)
          </h3>
          <span className="text-[10px] font-mono text-nv-ink-muted">
            GLIN−INDA {fmtPct(data.etfBreadth.glinMinusIndaPct)} · INCO−INDA {fmtPct(data.etfBreadth.incoMinusIndaPct)} · USD/INR {data.usdInr?.toFixed(2) ?? '—'} ({fmtPct(data.usdInrChangePct)})
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-1.5">
          {data.indiaEtfs.map((e) => {
            const up = (e.changePct ?? 0) >= 0;
            return (
              <div
                key={e.id}
                title={e.role ?? e.label}
                className="rounded border border-nv-border bg-nv-canvas px-2 py-1.5 font-mono"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-bold text-nv-ink text-[11px]">{e.symbol}</span>
                  <span
                    className={`text-[10.5px] font-bold ${
                      !e.ok ? 'text-nv-ink-muted' : up ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {fmtPct(e.changePct)}
                  </span>
                </div>
                <div className="text-[9.5px] text-nv-ink-muted truncate mt-0.5">
                  ${e.price?.toFixed(2) ?? '—'} · {e.label.replace(/iShares |First Trust |Franklin |WisdomTree |VanEck |Columbia /g, '')}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* All US-Listed Indian ADRs & India Equities (15) */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-nv-ink-muted">
              US-Listed Indian ADRs &amp; Equities ({data.adrParity.length}) — FX-Adj INR Gap Parity
            </h3>
            <div className="inline-flex items-center rounded border border-nv-border bg-nv-canvas p-0.5 text-[10px]">
              {(
                [
                  { id: 'ALL', label: `All (${data.adrParity.length})` },
                  { id: 'ADR', label: `ADRs (${data.adrParity.filter((a) => (a.listingType ?? 'ADR') === 'ADR').length})` },
                  { id: 'INDIA_DIRECT', label: `Direct (${data.adrParity.filter((a) => a.listingType === 'INDIA_DIRECT').length})` },
                  { id: 'INDIA_PEER', label: `IT/SaaS (${data.adrParity.filter((a) => a.listingType === 'INDIA_PEER').length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAdrFilter(tab.id)}
                  className={`px-1.5 py-0.5 rounded font-medium cursor-pointer transition-colors ${
                    adrFilter === tab.id
                      ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {data.adrPairDivergences.map((d) => (
              <span
                key={d.pair}
                title={d.note}
                className={`px-2 py-0.5 rounded-full text-[10px] font-mono border ${
                  d.flagged
                    ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40 font-semibold'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                }`}
              >
                {d.pair}: {d.leaderSymbol} +{d.spreadPct.toFixed(2)}%
              </span>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto rounded-md border border-nv-border">
          <table className="w-full text-[11px] font-mono">
            <thead className="bg-nv-canvas text-nv-ink-muted text-[10px] uppercase">
              <tr>
                <th className="text-left px-2.5 py-1.5">Ticker</th>
                <th className="text-left px-2.5 py-1.5">Company</th>
                <th className="text-left px-2.5 py-1.5">Type / Exch</th>
                <th className="text-left px-2.5 py-1.5">NSE Proxy</th>
                <th className="text-left px-2.5 py-1.5">Sector</th>
                <th className="text-right px-2.5 py-1.5">USD Px</th>
                <th className="text-right px-2.5 py-1.5">USD 1D</th>
                <th className="text-right px-2.5 py-1.5">INR Implied Gap</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {data.adrParity
                .filter((a) => adrFilter === 'ALL' || (a.listingType ?? 'ADR') === adrFilter)
                .map((a) => {
                  const upUsd = (a.usdChangePct ?? 0) >= 0;
                  const upInr = (a.impliedInrGapPct ?? 0) >= 0;
                  const lType = a.listingType ?? 'ADR';
                  const badgeCls =
                    lType === 'ADR'
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
                      : lType === 'INDIA_DIRECT'
                        ? 'bg-sky-500/12 text-sky-800 dark:text-sky-300 border-sky-500/35'
                        : 'bg-nv-canvas text-nv-ink-muted border-nv-border';
                  const badgeTxt = lType === 'ADR' ? 'ADR' : lType === 'INDIA_DIRECT' ? 'DIRECT' : 'PEER';
                  return (
                    <tr key={a.id} className="hover:bg-nv-canvas/50">
                      <td className="px-2.5 py-1.5 font-bold text-nv-ink">{a.adrSymbol}</td>
                      <td className="px-2.5 py-1.5 font-sans text-nv-ink-2 whitespace-nowrap">
                        {a.label.replace(/ ADR$/, '')}
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${badgeCls}`}>
                          {badgeTxt}
                        </span>
                        <span className="ml-1.5 text-[9.5px] text-nv-ink-muted">{a.exchange ?? 'US'}</span>
                      </td>
                      <td className="px-2.5 py-1.5">
                        {a.indiaTicker && a.dualListed && onInspectTicker ? (
                          <button
                            type="button"
                            onClick={() => onInspectTicker(a.indiaTicker!)}
                            className="text-nv-accent hover:underline cursor-pointer font-semibold"
                          >
                            {a.indiaTicker}
                          </button>
                        ) : (
                          <span className="text-nv-ink-muted">{a.indiaTicker ?? '—'}</span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 text-nv-ink-muted font-sans whitespace-nowrap">{a.sector}</td>
                      <td className="px-2.5 py-1.5 text-right text-nv-ink-2">${a.usdPrice?.toFixed(2) ?? '—'}</td>
                      <td className={`px-2.5 py-1.5 text-right font-semibold ${!a.ok ? 'text-nv-ink-muted' : upUsd ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {fmtPct(a.usdChangePct)}
                      </td>
                      <td className={`px-2.5 py-1.5 text-right font-bold ${!a.ok ? 'text-nv-ink-muted' : upInr ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {fmtPct(a.impliedInrGapPct)}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
        <div className="text-[10px] text-nv-ink-muted">
          Covers all <strong>6</strong> active sponsored Indian ADRs (NYSE/NASDAQ), <strong>5</strong> direct US-listed India equities, and <strong>4</strong> India-rooted IT/BPM/SaaS bellwethers. Delisted/acquired tickers excluded (TTM, VEDL, WNS, AZRE); OTC penny shares excluded (ZCAR).
        </div>
      </div>

      {/* Controls: Manual Override + TradingView Pro Webhook Setup */}
      {showControls && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1 border-t border-nv-border">
          {/* Manual Override */}
          <form onSubmit={(e) => void handleApplyManual(e)} className="rounded-md border border-nv-border bg-nv-canvas p-3 space-y-2">
            <div className="font-bold text-nv-ink flex items-center justify-between">
              <span>Quick Manual Override (2-sec live quote)</span>
              {data.source === 'MANUAL' && (
                <button
                  type="button"
                  onClick={() => void handleClearManual()}
                  className="text-[10.5px] text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  Clear override
                </button>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                step="0.5"
                placeholder="GIFT e.g. 25180"
                value={manualPrice}
                onChange={(e) => setManualPrice(e.target.value)}
                className="h-8 rounded border border-nv-border bg-nv-surface px-2 text-nv-ink font-mono text-[11px]"
              />
              <input
                type="number"
                step="0.5"
                placeholder="S2 Close (opt)"
                value={manualS2}
                onChange={(e) => setManualS2(e.target.value)}
                className="h-8 rounded border border-nv-border bg-nv-surface px-2 text-nv-ink font-mono text-[11px]"
              />
              <input
                type="text"
                placeholder="Note (opt)"
                value={manualNote}
                onChange={(e) => setManualNote(e.target.value)}
                className="h-8 rounded border border-nv-border bg-nv-surface px-2 text-nv-ink text-[11px]"
              />
            </div>
            <button
              type="submit"
              className="h-7 px-3 rounded bg-nv-accent text-white font-semibold text-[11px] hover:opacity-90 cursor-pointer"
            >
              Set GIFT Price
            </button>
          </form>

          {/* TradingView Pro Webhook Setup */}
          <div className="rounded-md border border-nv-border bg-nv-canvas p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-nv-ink inline-flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-nv-accent" />
                TradingView Pro Webhook (NSEIX:NIFTY1!)
              </span>
              <span className="text-[10px] font-mono text-nv-ink-muted">
                {data.webhook?.configured ? `Active (${data.webhook.tokenPreview})` : 'Not generated yet'}
              </span>
            </div>
            <div className="flex gap-2">
              <input
                type="url"
                placeholder="Public HTTPS URL (e.g. Cloudflare Tunnel / Render)"
                value={publicBaseUrl}
                onChange={(e) => setPublicBaseUrl(e.target.value)}
                className="flex-1 h-8 rounded border border-nv-border bg-nv-surface px-2 text-nv-ink text-[11px]"
              />
              <button
                type="button"
                onClick={() => void handleRotateToken()}
                className="h-8 px-2.5 rounded border border-nv-accent/40 bg-nv-accent/10 text-nv-accent font-semibold text-[11px] hover:bg-nv-accent/20 whitespace-nowrap cursor-pointer"
              >
                {data.webhook?.configured ? 'Rotate Token' : 'Generate URL'}
              </button>
            </div>
            {generatedWebhook && (
              <div className="space-y-1.5 text-[10.5px]">
                <div className="flex items-center gap-1.5 bg-nv-surface border border-nv-border rounded px-2 py-1">
                  <code className="truncate flex-1 text-nv-ink">{generatedWebhook.webhookUrlExample}</code>
                  <button
                    type="button"
                    onClick={() => copyText('url', generatedWebhook.webhookUrlExample)}
                    className="text-nv-accent cursor-pointer shrink-0"
                    title="Copy Webhook URL"
                  >
                    {copiedKey === 'url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            )}
            <div className="text-[10.5px] text-nv-ink-muted leading-snug">
              Requires TradingView <strong>2FA</strong> + public HTTPS port <strong>443</strong> (use Cloudflare Tunnel/ngrok for localhost). Check chart header for a <code className="text-nv-ink">D</code> badge — delayed feeds auto-label as <strong>TV DELAYED</strong>.
            </div>
            {data.webhook && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => copyText('json', data.webhook!.alertJsonTemplate)}
                  className="inline-flex items-center gap-1 h-6 px-2 rounded border border-nv-border bg-nv-surface text-[10.5px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                >
                  {copiedKey === 'json' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  Copy Alert JSON
                </button>
                <button
                  type="button"
                  onClick={() => copyText('pine', data.webhook!.pineSnippet)}
                  className="inline-flex items-center gap-1 h-6 px-2 rounded border border-nv-border bg-nv-surface text-[10.5px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                >
                  {copiedKey === 'pine' ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  Copy Pine v6 Heartbeat
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {statusMsg && (
        <div
          className={`text-[11px] px-2.5 py-1.5 rounded border ${
            statusMsg.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/35 text-rose-700 dark:text-rose-300'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Full View: Empirical Gap-Fill & Basis Accuracy Journal */}
      {variant === 'full' && history && (
        <div className="space-y-2 pt-2 border-t border-nv-border">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-nv-ink-muted">
              Empirical Gap-Fill &amp; Basis Calibration Journal
            </h3>
            <span className="text-[10.5px] text-nv-ink-muted font-mono">
              {history.analytics.calibrationNote}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono">
            <div className="rounded border border-nv-border bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[10px] text-nv-ink-muted">Samples</div>
              <div className="font-bold text-nv-ink text-[13px]">{history.analytics.sampleCount}</div>
            </div>
            <div className="rounded border border-nv-border bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[10px] text-nv-ink-muted">Gap Fill %</div>
              <div className="font-bold text-nv-ink text-[13px]">
                {history.analytics.overallFillRatePct !== null ? `${history.analytics.overallFillRatePct}%` : '—'}
              </div>
            </div>
            <div className="rounded border border-nv-border bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[10px] text-nv-ink-muted">Fade / Cont %</div>
              <div className="font-bold text-nv-ink text-[13px]">
                {history.analytics.fadeRatePct ?? '—'}% / {history.analytics.continuationRatePct ?? '—'}%
              </div>
            </div>
            <div className="rounded border border-nv-border bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[10px] text-nv-ink-muted">Avg Basis Err</div>
              <div className="font-bold text-nv-ink text-[13px]">
                {history.analytics.avgBasisErrorPts !== null ? `${fmtPts(history.analytics.avgBasisErrorPts)} pts` : '—'}
              </div>
            </div>
            <div className="rounded border border-nv-border bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[10px] text-nv-ink-muted">Extreme Fill</div>
              <div className="font-bold text-nv-ink text-[13px]">
                {history.analytics.byBucket.EXTREME.fillRatePct !== null
                  ? `${history.analytics.byBucket.EXTREME.fillRatePct}%`
                  : '—'}
              </div>
            </div>
          </div>

          {history.snapshots.length > 0 && (
            <div className="overflow-x-auto rounded border border-nv-border">
              <table className="w-full text-[11px] font-mono">
                <thead className="bg-nv-canvas text-nv-ink-muted text-[10px] uppercase">
                  <tr>
                    <th className="text-left px-2.5 py-1">Date</th>
                    <th className="text-left px-2.5 py-1">Slot</th>
                    <th className="text-left px-2.5 py-1">Src</th>
                    <th className="text-right px-2.5 py-1">GIFT</th>
                    <th className="text-right px-2.5 py-1">True Gap</th>
                    <th className="text-left px-2.5 py-1">Div</th>
                    <th className="text-right px-2.5 py-1">Nifty Open</th>
                    <th className="text-right px-2.5 py-1">Nifty Close</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {history.snapshots.slice(0, 15).map((s) => (
                    <tr key={`${s.tradeDateIst}-${s.slot}`}>
                      <td className="px-2.5 py-1 text-nv-ink">{s.tradeDateIst}</td>
                      <td className="px-2.5 py-1 text-nv-ink-muted">{s.slot}</td>
                      <td className="px-2.5 py-1 text-nv-ink-2">{s.source}</td>
                      <td className="px-2.5 py-1 text-right text-nv-ink">{s.giftPrice.toLocaleString('en-IN')}</td>
                      <td className={`px-2.5 py-1 text-right font-semibold ${s.trueGapPts >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {fmtPts(s.trueGapPts)}
                      </td>
                      <td className="px-2.5 py-1 text-nv-ink-2">{s.divergenceLabel}</td>
                      <td className="px-2.5 py-1 text-right text-nv-ink-2">{s.niftyOpen?.toLocaleString('en-IN') ?? '—'}</td>
                      <td className="px-2.5 py-1 text-right text-nv-ink-2">{s.niftyClose?.toLocaleString('en-IN') ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
