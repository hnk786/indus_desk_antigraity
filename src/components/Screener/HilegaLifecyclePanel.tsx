import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  History,
  RefreshCw,
  Repeat,
  Search,
  Layers,
  X,
} from 'lucide-react';
import { BRAND } from '../../../shared/brand';
import type { HmLifecycleReport } from '../../../server/services/hilegaLifecycleService';
import {
  computeScaledExitMetrics,
  type HmLifecycleTrade,
  type LifecycleSignalEdgeRow,
  type SignalEdgeVerdict,
} from '../../../server/engines/hilegaLifecycleEngine';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import {
  getConvictionDisplay,
  getDataSourceDisplay,
  getOiDisplay,
  getSignalDisplay,
  TONE_CLASSES,
} from '../../utils/setupDisplayLabels';

interface HilegaLifecyclePanelProps {
  brokerConfig?: BrokerConfig;
  onInspectStock: (ticker: string) => void;
}

const TF_TABS = [
  { id: 'ALL', label: 'All TFs', targets: '' },
  { id: '15m', label: '15m', targets: '10/20/30%' },
  { id: '1h', label: '1H', targets: '20/40/60%' },
  { id: '1d', label: '1D', targets: '30/60/90%' },
  { id: '1w', label: '1W', targets: '50/100/150%' },
] as const;

const RECOMMENDED_LOOKBACK_DAYS: Record<string, { days: number; label: string }> = {
  '5m': { days: 5, label: '3 trading days (5d)' },
  '15m': { days: 7, label: '1 week (7d)' },
  '1h': { days: 21, label: '3 weeks (21d)' },
  '1d': { days: 45, label: '45 days (~30 sessions)' },
  '1w': { days: 120, label: '4 months (120d)' },
  '1M': { days: 365, label: '12 months (365d)' },
};

function fmtPct(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
}

function pctTone(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'text-nv-ink-muted';
  if (v > 0) return 'text-emerald-400';
  if (v < 0) return 'text-rose-400';
  return 'text-nv-ink-muted';
}

const QUOTE_REASON_LABEL: Record<string, string> = {
  NO_BROKER_CONNECTED: 'Connect broker for option candles',
  TOKEN_EXPIRED: 'Broker token expired — reconnect',
  RATE_LIMITED: 'Broker rate limit — retry shortly',
  STRIKE_NOT_IN_MASTER: 'Strike not found in broker master',
  NO_TRADES_ON_STRIKE: 'No option candles returned',
  QUOTE_FETCH_FAILED: 'Option quote fetch failed',
};

const TargetChip: React.FC<{
  pct: number;
  hit: boolean;
  exited?: boolean;
  exitPrice?: number | null;
  hitAtIso: string | null;
  hitDateIst?: string | null;
  hitTimeIst?: string | null;
}> = ({ pct, hit, exited = hit, exitPrice, hitAtIso, hitDateIst, hitTimeIst }) => {
  const istLabel =
    hitDateIst && hitTimeIst
      ? `${hitDateIst.slice(5)} ${hitTimeIst}`
      : hitAtIso
        ? new Date(hitAtIso).toLocaleString('en-IN')
        : null;
  const pxText =
    typeof exitPrice === 'number' && exitPrice > 0 ? ` (₹${exitPrice.toFixed(2)})` : '';
  const title = exited
    ? `Exited ⅓ @ +${pct}%${pxText}${istLabel ? ` · ${istLabel} IST` : ''}`
    : hit
      ? `Hit +${pct}%${pxText} AFTER reversal (tracker only)${istLabel ? ` · ${istLabel} IST` : ''}`
      : `Pending ⅓ exit @ +${pct}%${pxText}`;
  return (
    <div className="flex flex-col items-center">
      <span
        title={title}
        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono border ${
          exited
            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-bold'
            : hit
              ? 'bg-sky-500/15 text-sky-300 border-sky-500/35'
              : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
        }`}
      >
        {hit ? (
          <CheckCircle2 className="w-2.5 h-2.5" />
        ) : (
          <Circle className="w-2.5 h-2.5 opacity-60" />
        )}
        {pct}%<span className="opacity-70 text-[8.5px]">⅓</span>
      </span>
      {hit && hitTimeIst ? (
        <span
          className={`text-[8.5px] font-mono mt-0.5 leading-none ${
            exited ? 'text-emerald-300/80' : 'text-sky-300/75'
          }`}
        >
          {exited ? hitTimeIst : `${hitTimeIst}*`}
        </span>
      ) : null}
    </div>
  );
};

const VERDICT_BADGE: Record<SignalEdgeVerdict, { label: string; cls: string }> = {
  STRONG_EDGE: {
    label: 'STRONG EDGE',
    cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  },
  POSITIVE: {
    label: 'POSITIVE',
    cls: 'bg-teal-500/15 text-teal-300 border-teal-500/35',
  },
  NEUTRAL: {
    label: 'NEUTRAL',
    cls: 'bg-slate-500/15 text-nv-ink-2 border-nv-border',
  },
  NEGATIVE: {
    label: 'NEGATIVE',
    cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  },
  LOW_SAMPLE: {
    label: 'LOW SAMPLE',
    cls: 'bg-amber-500/10 text-amber-300/90 border-amber-500/30',
  },
};

type EdgeGroupMode = 'SIGNAL' | 'SIGNAL_TF' | 'STARS' | 'SIDE' | 'VGM' | 'RRG' | 'INTEL';
type EdgeSortKey =
  | 'expectancyPct'
  | 'winRatePct'
  | 'profitFactor'
  | 'edgeRatio'
  | 'avgOptionPeakPct'
  | 'avgScaledOptionPnlPct'
  | 't1HitRatePct'
  | 'total';

export const HilegaLifecyclePanel: React.FC<HilegaLifecyclePanelProps> = ({
  brokerConfig,
  onInspectStock,
}) => {
  const [timeframe, setTimeframe] = useState<string>('ALL');
  const [status, setStatus] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [fnoOnly, setFnoOnly] = useState<boolean>(false);
  const [side, setSide] = useState<'ALL' | 'LONG' | 'SHORT'>('ALL');
  const [signalFilter, setSignalFilter] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'REPLAY' | 'LIVE'>('ALL');
  const [minStars, setMinStars] = useState<number>(0);
  const [rrgFilter, setRrgFilter] = useState<string>('ALL');
  const [vgmFilter, setVgmFilter] = useState<string>('ALL');
  const [oiFilter, setOiFilter] = useState<string>('ALL');
  const [convictionFilter, setConvictionFilter] = useState<string>('ALL');
  const [confluenceOnly, setConfluenceOnly] = useState<boolean>(false);
  const [enrichingIntel, setEnrichingIntel] = useState<boolean>(false);
  const [backfillStatus, setBackfillStatus] = useState<{
    running: boolean;
    totalPending: number;
    processed: number;
    quotedLive: number;
    cacheHits: number;
    brokerCalls: number;
    rateLimited: boolean;
    currentTicker: string | null;
    nextRetryAtIso?: string | null;
    stopReason: string | null;
  } | null>(null);
  const [search, setSearch] = useState<string>('');
  const [edgeGroup, setEdgeGroup] = useState<EdgeGroupMode>('SIGNAL');
  const [edgeSort, setEdgeSort] = useState<EdgeSortKey>('expectancyPct');
  const [report, setReport] = useState<HmLifecycleReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshingMarks, setRefreshingMarks] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [replayUniverse, setReplayUniverse] = useState<'NIFTY50' | 'FNO_ALL'>('NIFTY50');
  const [replayMode, setReplayMode] = useState<'STATE_MACHINE' | 'BALANCED_EARLY' | 'AGGRESSIVE_EARLY' | 'CLASSIC_50'>('STATE_MACHINE');
  const [replayLookback, setReplayLookback] = useState<string>('RECOMMENDED');
  const [replayOptionSyncMode, setReplayOptionSyncMode] = useState<'NONE' | 'OPEN_ONLY' | 'TOP_25' | 'ALL'>('OPEN_ONLY');
  const [replayRateLimitHit, setReplayRateLimitHit] = useState<boolean>(false);
  const [topReplayEdge, setTopReplayEdge] = useState<{
    label: string;
    closedCount: number;
    winRatePct: number;
    expectancyPct: number;
    profitFactor: number | null;
    edgeRatio: number | null;
    verdict: SignalEdgeVerdict;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        timeframe,
        status,
        fnoOnly: fnoOnly ? 'true' : 'false',
        side,
        signal: signalFilter,
        source: sourceFilter,
        search,
        minStars: String(minStars),
        rrg: rrgFilter,
        vgm: vgmFilter,
        oi: oiFilter,
        conviction: convictionFilter,
        confluenceOnly: confluenceOnly ? 'true' : 'false',
      });
      const res = await fetch(`/api/hilega-milega/lifecycle?${qs.toString()}`);
      const json = (await res.json()) as {
        ok?: boolean;
        report?: HmLifecycleReport;
        error?: string;
      };
      if (!json.ok || !json.report) {
        setError(json.error ?? 'Failed to load signal lifecycle ledger.');
        return;
      }
      setReport(json.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lifecycle request failed.');
    } finally {
      setLoading(false);
    }
  }, [
    timeframe,
    status,
    fnoOnly,
    side,
    signalFilter,
    sourceFilter,
    search,
    minStars,
    rrgFilter,
    vgmFilter,
    oiFilter,
    convictionFilter,
    confluenceOnly,
  ]);

  const handleEnrichIntel = async () => {
    setEnrichingIntel(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/hilega-milega/lifecycle/enrich-intel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overwrite: false }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        enrichedCount?: number;
        altronConfluenceMatches?: number;
        elapsedMs?: number;
        error?: string;
      };
      if (!json.ok) {
        setError(json.error ?? 'Failed to enrich lifecycle intel.');
        return;
      }
      setNotice(
        `Enriched ${json.enrichedCount ?? 0} trades locally (0 API calls · ${json.altronConfluenceMatches ?? 0} ${BRAND.engines.orb.name} confluence matches · ${json.elapsedMs ?? 0}ms).`
      );
      await loadReport();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Intel enrichment request failed.');
    } finally {
      setEnrichingIntel(false);
    }
  };

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const res = await fetch('/api/hilega-milega/lifecycle/backfill-closed/status');
        const json = (await res.json()) as {
          ok?: boolean;
          status?: NonNullable<typeof backfillStatus>;
        };
        if (active && json.ok && json.status) {
          setBackfillStatus(json.status);
        }
      } catch {
        // ignore transient poll errors
      }
    };
    void poll();
    const id = setInterval(() => void poll(), 4000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);

  const handleToggleAutoBackfill = async () => {
    setError(null);
    if (backfillStatus?.running) {
      await fetch('/api/hilega-milega/lifecycle/backfill-closed/stop', { method: 'POST' });
      const res = await fetch('/api/hilega-milega/lifecycle/backfill-closed/status');
      const json = (await res.json()) as { ok?: boolean; status?: typeof backfillStatus };
      if (json.ok && json.status) setBackfillStatus(json.status);
      return;
    }
    const res = await fetch('/api/hilega-milega/lifecycle/backfill-closed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        timeframe,
        maxTrades: 5000,
        paceMs: 2500,
        brokerConfig,
      }),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      message?: string;
      status?: typeof backfillStatus;
      error?: string;
    };
    if (!json.ok) {
      setError(json.error ?? 'Failed to start closed-option backfill.');
      return;
    }
    if (json.status) setBackfillStatus(json.status);
    if (json.message) setNotice(json.message);
  };

  const edgeRows: LifecycleSignalEdgeRow[] = useMemo(() => {
    if (!report?.signalEdge) return [];
    const base =
      edgeGroup === 'SIGNAL'
        ? report.signalEdge.bySignal
        : edgeGroup === 'SIGNAL_TF'
          ? report.signalEdge.bySignalTimeframe
          : edgeGroup === 'STARS'
            ? report.signalEdge.byStarTier
            : edgeGroup === 'SIDE'
              ? report.signalEdge.bySide
              : edgeGroup === 'VGM'
                ? report.signalEdge.byVgmGrade ?? []
                : edgeGroup === 'RRG'
                  ? report.signalEdge.byRrgQuadrant ?? []
                  : report.signalEdge.byIntelAlignment ?? [];
    return [...base].sort((a, b) => {
      const av = (a[edgeSort] ?? -9999) as number;
      const bv = (b[edgeSort] ?? -9999) as number;
      if (bv !== av) return bv - av;
      return b.total - a.total;
    });
  }, [report, edgeGroup, edgeSort]);

  const handleRefreshMarks = async () => {
    setRefreshingMarks(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/hilega-milega/lifecycle/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe, recomputePeaks: false, brokerConfig }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        stats?: {
          checkedCount: number;
          updatedCount: number;
          rolledCount: number;
          backfilledCount: number;
          recomputedCount?: number;
          rateLimited?: boolean;
          brokerCalls?: number;
          cacheHits?: number;
        };
        error?: string;
      };
      if (!json.ok) {
        setError(json.error ?? 'Failed to refresh option marks.');
        return;
      }
      if (json.stats) {
        const s = json.stats;
        setReplayRateLimitHit(Boolean(s.rateLimited));
        setNotice(
          `Synced ${s.updatedCount}/${s.checkedCount} F&O trades · ${s.recomputedCount ?? 0} peaks recomputed (>T) · ${s.backfilledCount} entry candles locked · ${s.brokerCalls ?? 0} broker calls (${s.cacheHits ?? 0} cached) · ${s.rolledCount} rolled.`
        );
      }
      await loadReport();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Option refresh failed.');
    } finally {
      setRefreshingMarks(false);
    }
  };

  const activeReplayTf = timeframe === 'ALL' ? '15m' : timeframe;
  const recLookback =
    RECOMMENDED_LOOKBACK_DAYS[activeReplayTf] ?? RECOMMENDED_LOOKBACK_DAYS['15m'];

  const handleReplayHistory = async () => {
    setReplaying(true);
    setError(null);
    setNotice(null);
    setReplayRateLimitHit(false);
    setTopReplayEdge(null);
    try {
      const lookbackDays =
        replayLookback === 'RECOMMENDED' ? recLookback.days : Number(replayLookback);
      const res = await fetch('/api/hilega-milega/lifecycle/replay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeframe: activeReplayTf,
          universe: replayUniverse,
          mode: replayMode,
          lookbackDays,
          optionSyncMode: replayOptionSyncMode,
          minStars: 4,
          brokerConfig,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        stats?: {
          timeframe: string;
          lookbackDays: number;
          optionSyncMode: string;
          tickersScanned: number;
          tradesLogged: number;
          openCount: number;
          closedCount: number;
          optionQuoted: number;
          optionAwaiting: number;
          optionSkipped: number;
          brokerCalls: number;
          cacheHits: number;
          rateLimited: boolean;
          hasBrokerConnected: boolean;
          replayEdge?: {
            bySignal: LifecycleSignalEdgeRow[];
          };
        };
        report?: HmLifecycleReport;
        error?: string;
      };
      if (!json.ok || !json.stats) {
        setError(json.error ?? 'Historical signal replay failed.');
        return;
      }
      const s = json.stats;
      setReplayRateLimitHit(Boolean(s.rateLimited));
      const rankedEdge = (s.replayEdge?.bySignal ?? [])
        .filter((r) => r.closedCount >= 3)
        .sort((a, b) => b.expectancyPct - a.expectancyPct);
      if (rankedEdge.length > 0) {
        const best = rankedEdge[0];
        setTopReplayEdge({
          label: best.label,
          closedCount: best.closedCount,
          winRatePct: best.winRatePct,
          expectancyPct: best.expectancyPct,
          profitFactor: best.profitFactor,
          edgeRatio: best.edgeRatio,
          verdict: best.verdict,
        });
      }
      const optNote =
        s.optionSyncMode === 'NONE'
          ? 'spot edge only (0 broker option calls)'
          : !s.hasBrokerConnected
            ? 'connect broker for option candles'
            : `${s.optionQuoted} quoted · ${s.brokerCalls} broker calls (${s.cacheHits} cached)${
                s.optionSkipped > 0 ? ` · ${s.optionSkipped} skipped` : ''
              }`;
      setNotice(
        `Replayed ${s.timeframe.toUpperCase()} (${s.lookbackDays}d, ${s.tickersScanned} stocks) → ${s.tradesLogged} signals (${s.openCount} open, ${s.closedCount} closed) · ${optNote}.`
      );
      setSourceFilter('REPLAY');
      if (json.report) setReport(json.report);
      if (timeframe !== s.timeframe) setTimeframe(s.timeframe);
      else await loadReport();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Historical signal replay failed.');
    } finally {
      setReplaying(false);
    }
  };

  const renderTradeRow = (t: HmLifecycleTrade) => {
    const spotPct = t.status === 'CLOSED' ? t.spotExitPct : computeOpenSpotPct(t);
    const optPct = t.status === 'CLOSED' ? t.optionExitGainPct : t.optionCurrentGainPct;
    const isEodTf = t.timeframe === '1d' || t.timeframe === '1w' || t.timeframe === '1M';
    const quoteReasonText =
      (t.optionQuoteReason && QUOTE_REASON_LABEL[t.optionQuoteReason]) ||
      'Awaiting broker option candle';
    const scaled = computeScaledExitMetrics(t);
    const showPreReversalPeak =
      t.status === 'CLOSED' &&
      typeof t.peakBeforeExitGainPct === 'number' &&
      typeof t.peakOptionGainPct === 'number' &&
      t.peakOptionGainPct - t.peakBeforeExitGainPct >= 0.5;

    return (
      <tr key={t.id} className="border-b border-nv-border/50 hover:bg-nv-canvas/60 text-[11px] align-top">
        {/* 1. Signal & Exact Fire Time (IST) */}
        <td className="py-2.5 px-3 whitespace-nowrap">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onInspectStock(t.ticker)}
              className="font-bold text-nv-ink hover:text-sky-400 cursor-pointer"
            >
              {t.ticker}
            </button>
            <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border font-mono text-[9.5px] font-bold text-nv-ink-2">
              {t.timeframe.toUpperCase()}
            </span>
            <span
              className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold border ${
                t.side === 'LONG'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                  : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
              }`}
            >
              {t.side}
              {t.isFno && t.optionType ? ` ${t.optionType}` : ''}
            </span>
            {t.addCount > 0 && (
              <span
                title={t.pyramidAdds
                  .map((a) => `${a.dateIst} ${a.timeIst} · ₹${a.spotPrice.toFixed(1)} (${a.signal})`)
                  .join('\n')}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[9.5px] font-mono font-bold"
              >
                <Layers className="w-2.5 h-2.5" />+{t.addCount}
              </span>
            )}
            {t.rollCount > 0 && (
              <span
                title={`Rolled ${t.rollCount}× (Realized rolls ${fmtPct(t.realizedRollPnlPct)})`}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/35 text-violet-300 text-[9.5px] font-mono font-bold"
              >
                <Repeat className="w-2.5 h-2.5" />×{t.rollCount}
              </span>
            )}
          </div>
          <div className="font-mono text-[10.5px] text-nv-ink mt-1">
            Fired: <span className="font-semibold">{t.entryDateIst}</span>{' '}
            <span className="text-sky-300 font-semibold">
              {t.entryTimeIst} IST{isEodTf ? ' (EOD)' : ''}
            </span>
          </div>
          <div className="text-[10px] text-nv-ink-muted mt-0.5" title={getSignalDisplay(t.entrySignal).shortDesc}>
            <span className="font-semibold text-nv-ink-2">
              {getSignalDisplay(t.entrySignal).label}
            </span>{' '}
            · {t.entryStars}★ ·{' '}
            {t.status === 'OPEN' ? (
              <span className="text-sky-700 dark:text-sky-300 font-semibold">OPEN</span>
            ) : (
              <span className={t.exitReason === 'OPPOSITE_FLIP' ? 'text-violet-300' : 'text-nv-ink-2'}>
                {t.exitReason === 'OPPOSITE_FLIP' ? 'FLIPPED' : 'CLOSED'} {t.exitDateIst} {t.exitTimeIst}
              </span>
            )}
          </div>
          {(t.vgmGradeAtEntry || t.rrgQuadrantAtEntry || t.intelAlignmentAtEntry) && (
            <div className="flex flex-wrap items-center gap-1 mt-1 font-mono text-[9.5px]">
              {t.vgmGradeAtEntry && (
                <span className="px-1 py-0 rounded border border-nv-border bg-nv-canvas text-nv-ink-2">
                  VGM {t.vgmGradeAtEntry}
                  {t.vgmScoreAtEntry != null ? `(${t.vgmScoreAtEntry})` : ''}
                </span>
              )}
              {t.rrgQuadrantAtEntry && (
                <span
                  className={`px-1 py-0 rounded border font-semibold ${
                    t.rrgQuadrantAtEntry === 'LEADING'
                      ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                      : t.rrgQuadrantAtEntry === 'IMPROVING'
                        ? 'border-sky-500/35 bg-sky-500/15 text-sky-300'
                        : t.rrgQuadrantAtEntry === 'WEAKENING'
                          ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                          : 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {t.rrgQuadrantAtEntry}
                </span>
              )}
              {(t.convictionTierAtEntry || t.intelAlignmentAtEntry) && (() => {
                const cv = getConvictionDisplay(t.convictionTierAtEntry, t.intelAlignmentAtEntry);
                return (
                  <span
                    title={`${cv.shortDesc}${
                      t.intelSource === 'BACKFILLED_CURRENT'
                        ? ' (Current backfill)'
                        : ' (Entry-time snapshot)'
                    }`}
                    className={`px-1.5 py-0 rounded border font-semibold ${TONE_CLASSES[cv.tone]}`}
                  >
                    {cv.label}
                    {t.intelScoreAtEntry != null ? ` ${t.intelScoreAtEntry}` : ''}
                  </span>
                );
              })()}
              {t.oiBuildupAtEntry && (() => {
                const oi = getOiDisplay(t.oiBuildupAtEntry);
                return (
                  <span className={`px-1.5 py-0 rounded border font-semibold ${TONE_CLASSES[oi.tone]}`}>
                    {oi.label}
                  </span>
                );
              })()}
              {t.altronConfluenceAtEntry && (
                <span className={`px-1.5 py-0 rounded border font-bold ${TONE_CLASSES.apex}`}>
                  {BRAND.engines.orb.badge}
                </span>
              )}
              {t.optionDataSource && (() => {
                const ds = getDataSourceDisplay(t.optionDataSource);
                return (
                  <span
                    title={ds.title}
                    className={`px-1 py-0 rounded border text-[9px] font-semibold ${TONE_CLASSES[ds.tone]}`}
                  >
                    {ds.label}
                  </span>
                );
              })()}
            </div>
          )}
        </td>

        {/* 2. ATM CE/PE @ Entry (from Spot Price at T) */}
        <td className="py-2.5 px-3 whitespace-nowrap font-mono">
          {!t.isFno ? (
            <div>
              <div className="text-nv-ink-muted text-[10.5px]">Cash only (no F&amp;O)</div>
              <div className="text-[10px] text-nv-ink-2 mt-0.5">
                Spot ₹{t.entrySpotPrice.toFixed(1)} → ₹{(t.exitSpotPrice ?? t.currentSpotPrice).toFixed(1)}{' '}
                <span className={pctTone(spotPct)}>({fmtPct(spotPct)})</span>
              </div>
            </div>
          ) : (
            <div>
              <div className="text-nv-ink font-bold text-[11px]">
                {t.strike ? `${t.strike} ${t.optionType}` : `ATM ${t.optionType}`}
                {t.expiry ? <span className="text-nv-ink-muted font-normal text-[10px]"> · {t.expiry}</span> : null}
              </div>
              {t.entryOptionPrice ? (
                <div className="text-[10.5px] text-nv-ink mt-0.5">
                  Entry <span className="font-bold text-amber-300">₹{t.entryOptionPrice.toFixed(2)}</span>
                  <span className="text-nv-ink-muted text-[9.5px] ml-1.5">
                    (Spot ₹{t.entrySpotPrice.toFixed(1)})
                  </span>
                </div>
              ) : (
                <div className="text-[10px] text-amber-300/90 mt-0.5">
                  {quoteReasonText}
                  <span className="text-nv-ink-muted ml-1.5">(Spot ₹{t.entrySpotPrice.toFixed(1)})</span>
                </div>
              )}
              <div className="text-[9.5px] text-nv-ink-muted mt-0.5">
                Spot now ₹{(t.exitSpotPrice ?? t.currentSpotPrice).toFixed(1)}{' '}
                <span className={pctTone(spotPct)}>({fmtPct(spotPct)})</span>
                {t.optionDataSource ? ` · ${t.optionDataSource}` : ''}
              </div>
            </div>
          )}
        </td>

        {/* 3. Peak ATM CE/PE Since Entry (never frozen at exit) */}
        <td className="py-2.5 px-3 whitespace-nowrap font-mono">
          {!t.isFno || !t.entryOptionPrice ? (
            <span className="text-[10.5px] text-nv-ink-muted">—</span>
          ) : (
            <div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-emerald-300 font-bold text-[11.5px]">
                  ₹{(t.peakOptionPrice ?? t.entryOptionPrice).toFixed(2)}
                </span>
                <span className={`text-[10.5px] font-bold ${pctTone(t.peakOptionGainPct)}`}>
                  {fmtPct(t.peakOptionGainPct)}
                </span>
              </div>
              <div className="text-[9.5px] text-nv-ink-muted mt-0.5">
                {t.peakOptionAtDateIst && t.peakOptionAtTimeIst
                  ? `Peak hit ${t.peakOptionAtDateIst} ${t.peakOptionAtTimeIst} IST`
                  : 'Awaiting next candle'}
              </div>
              {showPreReversalPeak ? (
                <div className="text-[9px] text-sky-300/85 mt-0.5">
                  Before reversal: {fmtPct(t.peakBeforeExitGainPct)}
                </div>
              ) : null}
              <div className="text-[9.5px] text-nv-ink-2 mt-0.5">
                Latest ₹{(t.currentOptionPrice ?? t.exitOptionPrice ?? t.entryOptionPrice).toFixed(2)}{' '}
                <span className={pctTone(optPct)}>({fmtPct(optPct)})</span>
              </div>
              {t.futures?.futPriceStatus === 'LIVE' && (
                <div
                  className="text-[9px] mt-1 pt-1 border-t border-nv-border/50 text-sky-700 dark:text-sky-300"
                  title={`Near FUT ${t.futures.contractKey ?? ''} · Lot ${t.futures.lotSize ?? '—'} · Basis ${t.futures.entryBasisPct != null ? `${t.futures.entryBasisPct > 0 ? '+' : ''}${t.futures.entryBasisPct.toFixed(2)}%` : '—'} · OI ${t.futures.entryOiBuildup ?? '—'}`}
                >
                  FUT ₹{t.futures.entryFutPrice?.toFixed(1)}→₹{t.futures.currentFutPrice?.toFixed(1)}{' '}
                  <span className={pctTone(t.futures.futCurrentGainPct)}>
                    {t.futures.futCurrentGainPct != null ? `${t.futures.futCurrentGainPct > 0 ? '+' : ''}${t.futures.futCurrentGainPct.toFixed(2)}%` : '—'}
                  </span>
                  {' · Pk '}
                  <span className={pctTone(t.futures.futPeakGainPct)}>
                    +{t.futures.futPeakGainPct?.toFixed(2) ?? '0.00'}%
                  </span>
                </div>
              )}
            </div>
          )}
        </td>

        {/* 4. Targets Met (Exit ⅓ @ T1, ⅓ @ T2, ⅓ @ T3; tracker keeps running) */}
        <td className="py-2.5 px-3 whitespace-nowrap">
          {t.isFno ? (
            <div>
              <div className="flex items-start gap-1.5">
                <TargetChip
                  pct={t.target1Pct}
                  hit={t.t1Hit}
                  exited={scaled.t1Exited}
                  exitPrice={scaled.t1ExitPrice}
                  hitAtIso={t.t1HitAtIso}
                  hitDateIst={t.t1HitDateIst}
                  hitTimeIst={t.t1HitTimeIst}
                />
                <TargetChip
                  pct={t.target2Pct}
                  hit={t.t2Hit}
                  exited={scaled.t2Exited}
                  exitPrice={scaled.t2ExitPrice}
                  hitAtIso={t.t2HitAtIso}
                  hitDateIst={t.t2HitDateIst}
                  hitTimeIst={t.t2HitTimeIst}
                />
                <TargetChip
                  pct={t.target3Pct}
                  hit={t.t3Hit}
                  exited={scaled.t3Exited}
                  exitPrice={scaled.t3ExitPrice}
                  hitAtIso={t.t3HitAtIso}
                  hitDateIst={t.t3HitDateIst}
                  hitTimeIst={t.t3HitTimeIst}
                />
              </div>
              {t.entryOptionPrice ? (
                <div className="text-[9.5px] font-mono mt-1 text-nv-ink-muted">
                  {t.status === 'CLOSED' ? (
                    scaled.scaledExitsCount === 3 ? (
                      <span className="text-emerald-300 font-semibold">
                        All 3/3 exited · Scaled {fmtPct(scaled.scaledOptionPnlPct)}
                      </span>
                    ) : (
                      <span>
                        {scaled.scaledExitsCount}/3 @ T · {scaled.openThirds}/3 on rev ·{' '}
                        <span className={`font-semibold ${pctTone(scaled.scaledOptionPnlPct)}`}>
                          Scaled {fmtPct(scaled.scaledOptionPnlPct)}
                        </span>
                      </span>
                    )
                  ) : scaled.remainingThirds === 0 ? (
                    <span className="text-emerald-300 font-semibold">
                      0/3 left (all exited) · Locked {fmtPct(scaled.realizedScaleOutPct)}
                    </span>
                  ) : scaled.scaledExitsCount > 0 ? (
                    <span>
                      {scaled.remainingThirds}/3 left · Banked {fmtPct(scaled.realizedScaleOutPct)} ·{' '}
                      <span className={`font-semibold ${pctTone(scaled.scaledOptionPnlPct)}`}>
                        Blended {fmtPct(scaled.scaledOptionPnlPct)}
                      </span>
                    </span>
                  ) : (
                    <span>3/3 left · Tracking peak</span>
                  )}
                </div>
              ) : null}
            </div>
          ) : (
            <span className="text-[10.5px] text-nv-ink-muted">—</span>
          )}
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-3">
      {/* Controls */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-xs font-bold text-nv-ink">
            Signal-to-Signal Tracker &amp; ATM CE/PE Targets
          </div>
          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {TF_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTimeframe(tab.id)}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  timeframe === tab.id
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {tab.label}
                {tab.targets ? (
                  <span className="hidden lg:inline ml-1 opacity-75 text-[9.5px]">
                    ({tab.targets})
                  </span>
                ) : null}
              </button>
            ))}
          </div>

          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as 'ALL' | 'OPEN' | 'CLOSED')}
            className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
          >
            <option value="ALL">Open + Closed</option>
            <option value="OPEN">Open Only</option>
            <option value="CLOSED">Closed Only</option>
          </select>

          <select
            value={side}
            onChange={(e) => setSide(e.target.value as 'ALL' | 'LONG' | 'SHORT')}
            className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
          >
            <option value="ALL">Long/CE &amp; Short/PE</option>
            <option value="LONG">Long / CE Only</option>
            <option value="SHORT">Short / PE Only</option>
          </select>

          <button
            type="button"
            onClick={() => setFnoOnly((v) => !v)}
            className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
              fnoOnly
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
            }`}
          >
            F&amp;O Only
          </button>

          <div className="relative">
            <Search className="w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 text-nv-ink-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ticker / strike..."
              className="pl-6 pr-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink w-40"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleEnrichIntel()}
            disabled={enrichingIntel}
            title={`Stamp VGM, Sector RRG, OI, ${BRAND.engines.orb.name} confluence, and 5-tier conviction locally (0 API calls)`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-500/15 border border-indigo-500/40 text-indigo-200 text-[11px] font-bold hover:bg-indigo-500/25 cursor-pointer disabled:opacity-50"
          >
            <Layers className={`w-3.5 h-3.5 ${enrichingIntel ? 'animate-spin' : ''}`} />
            {enrichingIntel ? 'Enriching...' : 'Enrich Intel (0 API)'}
          </button>
          <button
            type="button"
            onClick={() => void handleToggleAutoBackfill()}
            title="Politely backfill closed F&O option candles in the background (~2.5s/call, auto-pauses on 429)"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
              backfillStatus?.running
                ? 'bg-rose-500/20 border-rose-500/40 text-rose-300 hover:bg-rose-500/30'
                : 'bg-sky-500/15 border-sky-500/40 text-sky-300 hover:bg-sky-500/25'
            }`}
          >
            <History className={`w-3.5 h-3.5 ${backfillStatus?.running ? 'animate-spin' : ''}`} />
            {backfillStatus?.running
              ? `Stop Backfill (${backfillStatus.processed}/${backfillStatus.totalPending})`
              : 'Auto-Backfill Closed'}
          </button>
          <button
            type="button"
            onClick={() => void handleRefreshMarks()}
            disabled={refreshingMarks}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold hover:bg-emerald-500/25 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingMarks ? 'animate-spin' : ''}`} />
            {refreshingMarks ? 'Syncing Broker...' : 'Sync Broker Marks'}
          </button>
          <button
            type="button"
            onClick={() => void loadReport()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-[11px] font-semibold text-nv-ink cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Reload
          </button>
        </div>
      </div>

      {/* Intelligence Filter & Quick Presets Strip */}
      {backfillStatus && (backfillStatus.running || backfillStatus.totalPending > 0) && (
        <div
          className={`rounded-lg border px-3 py-1.5 text-[11px] font-mono tabular-nums flex flex-wrap items-center justify-between gap-2 ${
            backfillStatus.rateLimited
              ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
              : backfillStatus.running
                ? 'border-sky-500/40 bg-sky-500/10 text-sky-200'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
          }`}
        >
          <span>
            {backfillStatus.running && backfillStatus.rateLimited && backfillStatus.nextRetryAtIso
              ? `Auto-paused (HTTP 429) — auto-resuming at ${new Date(backfillStatus.nextRetryAtIso).toLocaleTimeString('en-IN')} (${backfillStatus.processed}/${backfillStatus.totalPending})`
              : backfillStatus.running
                ? `Auto-Backfill running: ${backfillStatus.currentTicker ?? '...'} (${backfillStatus.processed}/${backfillStatus.totalPending})`
                : backfillStatus.stopReason ?? 'Auto-Backfill finished'}
          </span>
          <span>
            {backfillStatus.quotedLive} LIVE · {backfillStatus.brokerCalls} broker ·{' '}
            {backfillStatus.cacheHits} cached
          </span>
        </div>
      )}
      <div className="rounded-xl border border-nv-border bg-nv-surface/80 px-3 py-2 flex flex-wrap items-center gap-2 text-[11px]">
        <select
          value={minStars}
          onChange={(e) => setMinStars(Number(e.target.value))}
          aria-label="Minimum stars filter"
          className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink"
        >
          <option value={0}>All Stars</option>
          <option value={4}>4★+</option>
          <option value={5}>5★+</option>
          <option value={6}>6★+</option>
          <option value={7}>7★ Only</option>
        </select>

        <select
          value={rrgFilter}
          onChange={(e) => setRrgFilter(e.target.value)}
          aria-label="Sector RRG filter"
          className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink"
        >
          <option value="ALL">All Sector RRG</option>
          <option value="LEADING">LEADING</option>
          <option value="IMPROVING">IMPROVING</option>
          <option value="WEAKENING">WEAKENING</option>
          <option value="LAGGING">LAGGING</option>
        </select>

        <select
          value={vgmFilter}
          onChange={(e) => setVgmFilter(e.target.value)}
          aria-label="VGM grade filter"
          className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink"
        >
          <option value="ALL">All VGM</option>
          <option value="A">VGM A</option>
          <option value="B">VGM B</option>
          <option value="C">VGM C</option>
          <option value="D">VGM D</option>
          <option value="F">VGM F</option>
        </select>

        <select
          value={oiFilter}
          onChange={(e) => setOiFilter(e.target.value)}
          aria-label="OI buildup filter"
          className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink"
        >
          <option value="ALL">All OI</option>
          <option value="LONG_BUILDUP">Long Buildup</option>
          <option value="SHORT_BUILDUP">Short Buildup</option>
          <option value="SHORT_COVERING">Short Covering</option>
          <option value="LONG_UNWINDING">Long Unwinding</option>
        </select>

        <select
          value={convictionFilter}
          onChange={(e) => setConvictionFilter(e.target.value)}
          aria-label="Conviction tier filter"
          className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink"
        >
          <option value="ALL">All Conviction</option>
          <option value="DOUBLE_ALIGNED_PLUS">Edge+ (Double Aligned + OI/{BRAND.engines.orb.name})</option>
          <option value="ALIGNED">Aligned (VGM + RRG)</option>
          <option value="SECTOR_RIDE">Sector Ride (RRG Only)</option>
          <option value="CONTRARIAN_TURN">Contrarian Turn (VGM Only)</option>
          <option value="CONFLICT">Conflict Only</option>
          <option value="NO_CONFLICT">Hide Conflicts</option>
        </select>

        <button
          type="button"
          onClick={() => setConfluenceOnly((v) => !v)}
          className={`px-2 py-1 rounded-lg border font-semibold cursor-pointer ${
            confluenceOnly
              ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/60'
              : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
          }`}
        >
          {BRAND.engines.orb.badge} Only
        </button>

        <div className="ml-auto flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setMinStars(0);
              setRrgFilter('ALL');
              setVgmFilter('ALL');
              setOiFilter('ALL');
              setConvictionFilter('ALL');
              setConfluenceOnly(false);
            }}
            className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-[10px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={() => {
              setMinStars(6);
              setConvictionFilter('DOUBLE_ALIGNED_PLUS');
              setConfluenceOnly(false);
            }}
            className="px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 text-[10px] font-semibold text-emerald-300 cursor-pointer"
          >
            Apex Setups
          </button>
          <button
            type="button"
            onClick={() => setConvictionFilter('NO_CONFLICT')}
            className="px-2 py-0.5 rounded border border-sky-500/40 bg-sky-500/15 text-[10px] font-semibold text-sky-300 cursor-pointer"
          >
            Hide Conflicts
          </button>
        </div>
      </div>

      {/* Historical Signal Replay Bar */}
      <div className="rounded-xl border border-nv-border bg-nv-surface/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 font-bold text-nv-ink">
            <History className="w-3.5 h-3.5 text-sky-400" />
            Historical Replay ({activeReplayTf.toUpperCase()})
          </span>
          <select
            value={replayUniverse}
            onChange={(e) => setReplayUniverse(e.target.value as 'NIFTY50' | 'FNO_ALL')}
            aria-label="Replay universe"
            className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
          >
            <option value="NIFTY50">Nifty 50</option>
            <option value="FNO_ALL">Nifty F&amp;O</option>
          </select>
          <select
            value={replayMode}
            onChange={(e) =>
              setReplayMode(
                e.target.value as
                  | 'STATE_MACHINE'
                  | 'BALANCED_EARLY'
                  | 'AGGRESSIVE_EARLY'
                  | 'CLASSIC_50'
              )
            }
            aria-label="Replay mode"
            className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
          >
            <option value="STATE_MACHINE">State Machine</option>
            <option value="BALANCED_EARLY">Balanced Early</option>
            <option value="AGGRESSIVE_EARLY">Aggressive Early</option>
            <option value="CLASSIC_50">Classic (WMA&gt;50)</option>
          </select>
          <select
            value={replayLookback}
            onChange={(e) => setReplayLookback(e.target.value)}
            aria-label="Replay lookback window"
            className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
          >
            <option value="RECOMMENDED">Recommended: {recLookback.label}</option>
            <option value="3">Last 3 days</option>
            <option value="7">Last 7 days</option>
            <option value="15">Last 15 days</option>
            <option value="21">Last 21 days</option>
            <option value="32">Full Series (32d)</option>
            <option value="45">Last 45 days</option>
            <option value="90">Last 90 days</option>
            <option value="120">Last 120 days</option>
          </select>
          <select
            value={replayOptionSyncMode}
            onChange={(e) =>
              setReplayOptionSyncMode(
                e.target.value as 'NONE' | 'OPEN_ONLY' | 'TOP_25' | 'ALL'
              )
            }
            aria-label="Replay broker option sync mode"
            title="Control broker option candle fetches to avoid rate limits"
            className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
          >
            <option value="NONE">Options: Off (Spot Edge Only)</option>
            <option value="OPEN_ONLY">Options: Open Only (Safe)</option>
            <option value="TOP_25">Options: Latest 25 F&amp;O</option>
            <option value="ALL">Options: All (Throttled)</option>
          </select>
        </div>
        <button
          type="button"
          onClick={() => void handleReplayHistory()}
          disabled={replaying}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-500/20 border border-sky-500/40 text-sky-300 text-[11px] font-bold hover:bg-sky-500/30 cursor-pointer disabled:opacity-50"
        >
          <History className={`w-3.5 h-3.5 ${replaying ? 'animate-spin' : ''}`} />
          {replaying ? 'Replaying...' : 'Replay History'}
        </button>
      </div>

      {replayRateLimitHit && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          Broker rate limit (429) hit — paused remaining option fetches to protect your API quota. All spot signals and <strong>Signal Edge Analytics</strong> completed cleanly. Use <strong>Options: Off (Spot Edge Only)</strong> or <strong>Open Only</strong> for instant replays.
        </div>
      )}

      {topReplayEdge && (
        <div className="rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="text-sky-200">
            <strong>Top Replay Edge:</strong> {topReplayEdge.label} ·{' '}
            <span className="font-mono">{topReplayEdge.closedCount} closed</span> ·{' '}
            <span className="font-mono text-emerald-300">{topReplayEdge.winRatePct.toFixed(1)}% Win</span> ·{' '}
            <span className={`font-mono font-bold ${pctTone(topReplayEdge.expectancyPct)}`}>
              {fmtPct(topReplayEdge.expectancyPct)} Exp
            </span>
            {topReplayEdge.profitFactor !== null ? (
              <span className="font-mono text-nv-ink-2"> · PF {topReplayEdge.profitFactor.toFixed(2)}</span>
            ) : null}
            {topReplayEdge.edgeRatio !== null ? (
              <span className="font-mono text-sky-300"> · E-Ratio {topReplayEdge.edgeRatio.toFixed(2)}</span>
            ) : null}
          </div>
          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${VERDICT_BADGE[topReplayEdge.verdict].cls}`}>
            {VERDICT_BADGE[topReplayEdge.verdict].label}
          </span>
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-300">
          {error}
        </div>
      )}

      {/* Per-Timeframe Comparison Cards */}
      {report && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {report.byTimeframe.map((tf) => (
            <button
              key={tf.timeframe}
              type="button"
              onClick={() => setTimeframe(tf.timeframe)}
              className={`text-left rounded-xl border p-3 transition-colors cursor-pointer ${
                timeframe === tf.timeframe
                  ? 'border-amber-400/60 bg-amber-400/10'
                  : 'border-nv-border bg-nv-surface hover:border-sky-500/40'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-nv-ink uppercase">
                  {tf.timeframe} · {tf.targets.join('/')}%
                </span>
                <span className="text-[10px] font-mono text-nv-ink-muted">
                  {tf.openCount} open · {tf.closedCount} closed
                </span>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-1.5 font-mono text-[10.5px]">
                <div>
                  <div className="text-[9.5px] text-nv-ink-muted">Win% (T1)</div>
                  <div className="font-bold text-emerald-700 dark:text-emerald-300">{tf.t1HitRatePct}%</div>
                </div>
                <div>
                  <div className="text-[9.5px] text-nv-ink-muted">Opt Peak</div>
                  <div className={`font-bold ${pctTone(tf.avgOptionPeakPct)}`}>
                    {fmtPct(tf.avgOptionPeakPct)}
                  </div>
                </div>
                <div>
                  <div className="text-[9.5px] text-nv-ink-muted">Scaled (⅓×3)</div>
                  <div className={`font-bold ${pctTone(tf.avgScaledOptionPnlPct)}`}>
                    {fmtPct(tf.avgScaledOptionPnlPct)}
                  </div>
                </div>
              </div>
              {tf.futLiveCount != null && tf.futLiveCount > 0 && (
                <div className="mt-1.5 flex items-center justify-between text-[9.5px] font-mono text-sky-700 dark:text-sky-300 border-t border-nv-border/50 pt-1">
                  <span>FUT Peak ({tf.futLiveCount})</span>
                  <span className="font-bold">
                    {tf.avgFutPeakPct != null ? `+${tf.avgFutPeakPct.toFixed(2)}%` : '—'}
                    {tf.avgFutMarginPeakPct != null ? ` (${tf.avgFutMarginPeakPct.toFixed(1)}% RoM)` : ''}
                  </span>
                </div>
              )}
              <div className="mt-2 flex items-center gap-1.5 text-[10px] font-mono">
                <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-2">
                  Spot WR: {tf.winRatePct.toFixed(0)}%
                </span>
                <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-emerald-700 dark:text-emerald-300">
                  ✓{tf.targets[0]}%: {tf.t1HitRatePct}%
                </span>
                <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-sky-300">
                  ✓{tf.targets[1]}%: {tf.t2HitRatePct}%
                </span>
                <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-amber-300">
                  ✓{tf.targets[2]}%: {tf.t3HitRatePct}%
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Signal Edge Analytics Table */}
      {report && (
        <div className="rounded-xl border border-nv-border bg-nv-surface overflow-hidden">
          <div className="px-3 py-2.5 border-b border-nv-border bg-nv-canvas/60 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-nv-ink">Signal Edge Analytics</span>
              <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
                {(
                  [
                    { id: 'ALL', label: 'All' },
                    { id: 'REPLAY', label: 'Replay' },
                    { id: 'LIVE', label: 'Live' },
                  ] as const
                ).map((src) => (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => setSourceFilter(src.id)}
                    className={`px-2 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer ${
                      sourceFilter === src.id
                        ? 'bg-amber-400/20 text-amber-300 font-bold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {src.label}
                  </button>
                ))}
              </div>
              <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
                {(
                  [
                    { id: 'SIGNAL', label: 'By Signal' },
                    { id: 'SIGNAL_TF', label: 'Signal × TF' },
                    { id: 'STARS', label: 'Star Tier' },
                    { id: 'SIDE', label: 'CE vs PE' },
                    { id: 'VGM', label: 'VGM Grade' },
                    { id: 'RRG', label: 'RRG Quadrant' },
                    { id: 'INTEL', label: 'Intel Alignment' },
                  ] as const
                ).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setEdgeGroup(g.id)}
                    className={`px-2 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer ${
                      edgeGroup === g.id
                        ? 'bg-sky-500/20 text-sky-300 font-bold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
              {signalFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSignalFilter('ALL')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-400/20 border border-amber-400/40 text-amber-300 text-[10.5px] font-bold cursor-pointer"
                >
                  Signal: {signalFilter}
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <span className="text-[10px] text-nv-ink-muted">
              Click any column to sort · click a signal row to filter trades below
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="border-b border-nv-border text-[9.5px] uppercase text-nv-ink-muted bg-nv-canvas">
                  <th className="py-2 px-2.5">Signal Edge</th>
                  <th className="py-2 px-2 text-right">
                    <button type="button" onClick={() => setEdgeSort('total')} className="hover:text-nv-ink cursor-pointer uppercase">
                      Trades{edgeSort === 'total' ? ' ▼' : ''}
                    </button>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <button type="button" onClick={() => setEdgeSort('t1HitRatePct')} className="hover:text-nv-ink cursor-pointer uppercase">
                      Win% (T1){edgeSort === 't1HitRatePct' ? ' ▼' : ''}
                    </button>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <button type="button" onClick={() => setEdgeSort('expectancyPct')} className="hover:text-nv-ink cursor-pointer uppercase">
                      Expectancy{edgeSort === 'expectancyPct' ? ' ▼' : ''}
                    </button>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <button type="button" onClick={() => setEdgeSort('profitFactor')} className="hover:text-nv-ink cursor-pointer uppercase">
                      PF / Payoff{edgeSort === 'profitFactor' ? ' ▼' : ''}
                    </button>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <button type="button" onClick={() => setEdgeSort('edgeRatio')} className="hover:text-nv-ink cursor-pointer uppercase">
                      MFE / MAE (E-Ratio){edgeSort === 'edgeRatio' ? ' ▼' : ''}
                    </button>
                  </th>
                  <th className="py-2 px-2 text-right">Capture</th>
                  <th className="py-2 px-2 text-right">
                    <button type="button" onClick={() => setEdgeSort('avgScaledOptionPnlPct')} className="hover:text-nv-ink cursor-pointer uppercase">
                      Peak / Scaled ⅓×3{edgeSort === 'avgScaledOptionPnlPct' ? ' ▼' : ''}
                    </button>
                  </th>
                  <th className="py-2 px-2 text-right">
                    <button type="button" onClick={() => setEdgeSort('t1HitRatePct')} className="hover:text-nv-ink cursor-pointer uppercase">
                      T1 / T2 / T3 ✓{edgeSort === 't1HitRatePct' ? ' ▼' : ''}
                    </button>
                  </th>
                  <th className="py-2 px-2.5 text-right">Verdict</th>
                </tr>
              </thead>
              <tbody>
                {edgeRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-5 text-center text-[11px] text-nv-ink-muted">
                      Signal edge metrics will populate automatically once trades are logged.
                    </td>
                  </tr>
                ) : (
                  edgeRows.map((row) => {
                    const badge = VERDICT_BADGE[row.verdict];
                    const selected = row.signal !== null && signalFilter === row.signal;
                    return (
                      <tr
                        key={row.key}
                        onClick={() => {
                          if (!row.signal) return;
                          setSignalFilter((cur) => (cur === row.signal ? 'ALL' : row.signal!));
                          if (row.timeframe) setTimeframe(row.timeframe);
                        }}
                        className={`border-b border-nv-border/40 font-mono transition-colors ${
                          row.signal ? 'cursor-pointer' : ''
                        } ${selected ? 'bg-amber-400/10' : 'hover:bg-nv-canvas/70'}`}
                      >
                        <td className="py-1.5 px-2.5 whitespace-nowrap">
                          <div className="font-bold text-nv-ink">
                            {row.signal ? getSignalDisplay(row.signal).label : row.label}
                          </div>
                          <div className="text-[9.5px] text-nv-ink-muted">
                            Avg {row.avgHoldBars} bars · {row.avgAdds.toFixed(1)} adds
                          </div>
                        </td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap text-nv-ink-2">
                          {row.total}
                          <div className="text-[9px] text-nv-ink-muted">
                            {row.openCount}O / {row.closedCount}C
                          </div>
                        </td>
                        <td
                          className={`py-1.5 px-2 text-right font-bold whitespace-nowrap ${
                            row.optionEvaluatedCount > 0
                              ? row.t1HitRatePct >= 50
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400'
                              : 'text-nv-ink-muted'
                          }`}
                        >
                          {row.optionEvaluatedCount > 0
                            ? `${row.t1HitRatePct.toFixed(1)}%`
                            : row.closedCount > 0
                              ? `${row.winRatePct.toFixed(1)}%`
                              : '—'}
                          <div className="text-[9px] font-normal text-nv-ink-muted">
                            Spot {row.winRatePct.toFixed(0)}% ({row.winCount}W/{row.lossCount}L)
                          </div>
                        </td>
                        <td className={`py-1.5 px-2 text-right font-bold whitespace-nowrap ${pctTone(row.closedCount > 0 ? row.expectancyPct : null)}`}>
                          {row.closedCount > 0 ? fmtPct(row.expectancyPct) : '—'}
                          <div className="text-[9px] font-normal text-nv-ink-muted">
                            {fmtPct(row.avgWinPct)} / {fmtPct(row.avgLossPct)}
                          </div>
                        </td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap text-nv-ink">
                          {row.profitFactor !== null ? row.profitFactor.toFixed(2) : '—'} /{' '}
                          {row.payoffRatio !== null ? row.payoffRatio.toFixed(2) : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap">
                          <span className="text-emerald-300">{fmtPct(row.avgMfePct)}</span>
                          <span className="text-nv-ink-muted"> / </span>
                          <span className="text-rose-300">{fmtPct(row.avgMaePct)}</span>
                          <div className="text-[9px] text-sky-300">
                            E-Ratio {row.edgeRatio !== null ? row.edgeRatio.toFixed(2) : '—'}
                          </div>
                        </td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap text-nv-ink-2">
                          {row.captureRatioPct !== null ? `${row.captureRatioPct.toFixed(0)}%` : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap">
                          <span className={pctTone(row.avgOptionPeakPct)}>
                            {fmtPct(row.avgOptionPeakPct)}
                          </span>
                          <span className="text-nv-ink-muted"> / </span>
                          <span className={`font-semibold ${pctTone(row.avgScaledOptionPnlPct)}`}>
                            {fmtPct(row.avgScaledOptionPnlPct)}
                          </span>
                        </td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap text-[10px]">
                          {row.optionEvaluatedCount > 0 ? (
                            <span>
                              <span className="text-emerald-300">{row.t1HitRatePct}%</span> /{' '}
                              <span className="text-sky-300">{row.t2HitRatePct}%</span> /{' '}
                              <span className="text-amber-300">{row.t3HitRatePct}%</span>
                            </span>
                          ) : (
                            <span className="text-nv-ink-muted">—</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Rules banner */}
      <div className="text-[10.5px] text-nv-ink-muted px-1">
        Scaled exit rule: exit <strong>⅓ at T1</strong>, <strong>⅓ at T2</strong>, <strong>⅓ at T3</strong> (any remaining thirds close on reversal signal). Peak tracker keeps running strictly from T+1 onward to show how far the trade ran before/after reversing (* = hit post-reversal, tracker only).
      </div>

      {/* Streamlined 4-Column Ledger Table */}
      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-nv-border text-[10px] uppercase text-nv-ink-muted bg-nv-canvas">
              <th className="py-2 px-3">Signal &amp; Fired (IST)</th>
              <th className="py-2 px-3">ATM CE/PE @ Entry</th>
              <th className="py-2 px-3">Peak Since Entry</th>
              <th className="py-2 px-3">Targets Met</th>
            </tr>
          </thead>
          <tbody>
            {!report || report.trades.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-8 text-center text-xs text-nv-ink-muted">
                  No lifecycle trades recorded yet. Run a scan in <strong className="text-nv-ink">Live Scan</strong> on 15m, 1H, 1D, or 1W to lock exact fire times, ATM CE/PE entry candles, peaks, and targets automatically.
                </td>
              </tr>
            ) : (
              report.trades.map(renderTradeRow)
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

function computeOpenSpotPct(t: HmLifecycleTrade): number {
  if (!t.entrySpotPrice || t.entrySpotPrice <= 0) return 0;
  const dir = t.side === 'SHORT' ? -1 : 1;
  return Number((((t.currentSpotPrice - t.entrySpotPrice) * dir) / t.entrySpotPrice * 100).toFixed(2));
}
