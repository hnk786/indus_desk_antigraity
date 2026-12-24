import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BRAND } from '../../../shared/brand';
import {
  getSessionWindowMeta,
  isBtstWatchCandidate,
  normalizeSessionCutoff,
  SESSION_CUTOFF_OPTIONS,
  type SessionCutoff,
} from '../../../shared/sessionWindow';
import {
  BarChart3,
  Check,
  Copy,
  Database,
  Layers,
  Moon,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Sun,
} from 'lucide-react';
import type {
  ApexDeskSetup,
  ConvictionEdgeRow,
  HeadToHeadRow,
  SessionWindowStatRow,
  SizingRecommendation,
  SlSweepRow,
} from '../../../server/services/apexDeskService';
import {
  getConvictionDisplay,
  getOiDisplay,
  getSignalDisplay,
  TONE_CLASSES,
} from '../../utils/setupDisplayLabels';
import {
  compareNullable,
  SortableTh,
  toggleSort,
  type SortDir,
  type SortState,
} from '../ui/SortableTh';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { AlgoAutoPilotPanel } from './AlgoAutoPilotPanel';

interface ApexCommandDeskViewProps {
  brokerConfig?: BrokerConfig | null;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string, preset?: string) => void;
}

const SIZING_STYLE: Record<SizingRecommendation, string> = {
  '1.5x': TONE_CLASSES.apex,
  '1.0x': TONE_CLASSES.bull,
  '0.5x': TONE_CLASSES.caution,
  SKIP: TONE_CLASSES.bear,
};

const SIZE_RANK: Record<SizingRecommendation, number> = {
  '1.5x': 4,
  '1.0x': 3,
  '0.5x': 2,
  SKIP: 1,
};

const TIER_RANK: Record<string, number> = {
  DOUBLE_ALIGNED_PLUS: 5,
  ALIGNED: 4,
  SECTOR_RIDE: 3,
  CONTRARIAN: 2,
  CONFLICT: 1,
};

const WINDOW_RANK: Record<string, number> = {
  MORNING_PRIME: 1,
  MID_MORNING: 2,
  MIDDAY: 3,
  LATE: 4,
  FINAL_HOUR: 5,
};

type DeskSortKey =
  | 'ticker'
  | 'timeframe'
  | 'entryTimestampMs'
  | 'stars'
  | 'entrySignal'
  | 'sizing'
  | 'intelScore'
  | 'optionCurrentGainPct'
  | 'peakOptionGainPct'
  | 'status';

type H2hSortKey =
  | 'timeframe'
  | 'altronHit1rPct'
  | 'hilegaHit1rPct'
  | 'altronAvgMfePct'
  | 'hilegaAvgMfePct'
  | 'winner';

type ConvSortKey =
  | 'tier'
  | 'trades'
  | 'liveOptCount'
  | 'avgPeakOptGainPct'
  | 't1HitRatePct'
  | 'recommendedSize';

type SlSortKey =
  | 'slPct'
  | 'winRatePct'
  | 'avgNetPct'
  | 'profitFactor'
  | 'worstLossPct'
  | 'cappedLossCount';

type WinSortKey =
  | 'bucket'
  | 'trades'
  | 'hit10Pct'
  | 'hit20Pct'
  | 'avgPeakPct'
  | 'avgClosePct';

export const ApexCommandDeskView: React.FC<ApexCommandDeskViewProps> = ({
  brokerConfig,
  onInspectStock,
  onOpenChart,
}) => {
  const [subTab, setSubTab] = useState<'DESK' | 'BRIEF' | 'H2H' | 'SL' | 'AUTO'>('DESK');
  const [slEngine, setSlEngine] = useState<'HILEGA' | 'ALTRON'>('HILEGA');
  const [beAfterT1, setBeAfterT1] = useState<boolean>(true);
  const [includeCosts, setIncludeCosts] = useState<boolean>(true);
  const [slCutoff, setSlCutoff] = useState<SessionCutoff>('13:30');
  const [timeframe, setTimeframe] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'OPEN' | 'ALL'>('OPEN');
  const [sizingFilter, setSizingFilter] = useState<SizingRecommendation | 'ALL'>('ALL');
  const [orbOnly, setOrbOnly] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [briefMode, setBriefMode] = useState<'morning' | 'post'>('morning');
  const [copied, setCopied] = useState(false);

  // Per-table sort state
  const [deskSort, setDeskSort] = useState<SortState<DeskSortKey> | null>(null);
  const [h2hSort, setH2hSort] = useState<SortState<H2hSortKey> | null>(null);
  const [convSort, setConvSort] = useState<SortState<ConvSortKey> | null>(null);
  const [slSort, setSlSort] = useState<SortState<SlSortKey> | null>(null);
  const [winSort, setWinSort] = useState<SortState<WinSortKey> | null>(null);

  const [sessionWinData, setSessionWinData] = useState<{
    engine: string;
    totalTrades: number;
    elapsedMs: number;
    rows: SessionWindowStatRow[];
  } | null>(null);

  const [slSweep, setSlSweep] = useState<{
    totalTrades: number;
    bestSlLabel: string;
    includeCosts?: boolean;
    costPct?: number;
    cutoff?: string;
    elapsedMs: number;
    rows: SlSweepRow[];
  } | null>(null);

  const [deskData, setDeskData] = useState<{
    elapsedMs: number;
    summary: {
      totalSetups: number;
      apexCount: number;
      size15x: number;
      size10x: number;
      size05x: number;
      skipCount: number;
      oiCoverageCount: number;
      confluenceTodayCount: number;
      latestEntryDateIst?: string | null;
      latestEntryTimeIst?: string | null;
      latestUpdatedAtIso?: string | null;
    };
    setups: ApexDeskSetup[];
  } | null>(null);

  const [h2hData, setH2hData] = useState<{
    elapsedMs: number;
    byTimeframe: HeadToHeadRow[];
    byConviction: ConvictionEdgeRow[];
  } | null>(null);

  const [briefData, setBriefData] = useState<{
    title: string;
    headline: string;
    bullets: string[];
    telegramText: string;
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [syncingBroker, setSyncingBroker] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const loadDesk = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        timeframe,
        status: statusFilter,
        sizing: sizingFilter,
        limit: '300',
      });
      const res = await fetch(`/api/apex/desk?${qs.toString()}`);
      const json = await res.json();
      if (json.ok) setDeskData(json);
    } finally {
      setLoading(false);
    }
  }, [timeframe, statusFilter, sizingFilter]);

  const loadH2h = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/apex/head-to-head');
      const json = await res.json();
      if (json.ok) setH2hData(json);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBrief = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/apex/brief?mode=${briefMode}`);
      const json = await res.json();
      if (json.ok) setBriefData(json);
    } finally {
      setLoading(false);
    }
  }, [briefMode]);

  const loadSlSweep = useCallback(async () => {
    setLoading(true);
    try {
      const [sweepRes, winRes] = await Promise.all([
        fetch(
          `/api/apex/sl-sweep?engine=${slEngine}&beAfterT1=${beAfterT1 ? 'true' : 'false'}&includeCosts=${includeCosts ? 'true' : 'false'}&costPct=0.5&cutoff=${encodeURIComponent(slCutoff)}`
        ),
        fetch(`/api/apex/session-windows?engine=${slEngine}`),
      ]);
      const [sweepJson, winJson] = await Promise.all([sweepRes.json(), winRes.json()]);
      if (sweepJson.ok) setSlSweep(sweepJson);
      if (winJson.ok) setSessionWinData(winJson);
    } finally {
      setLoading(false);
    }
  }, [slEngine, beAfterT1, includeCosts, slCutoff]);

  useEffect(() => {
    if (subTab === 'DESK') void loadDesk();
    else if (subTab === 'H2H') void loadH2h();
    else if (subTab === 'SL') void loadSlSweep();
    else if (subTab === 'BRIEF') void loadBrief();
  }, [subTab, loadDesk, loadH2h, loadBrief, loadSlSweep]);

  const handleEnrichIntel = async () => {
    setEnriching(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/hilega-milega/lifecycle/enrich-intel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (json.ok) {
        setStatusMsg({
          tone: 'ok',
          text: `Enriched ${json.enrichedCount ?? 0} trades locally (0 API · ${json.altronConfluenceMatches ?? 0} ${BRAND.engines.orb.name} matches · ${json.elapsedMs ?? 0}ms).`,
        });
        await loadDesk();
      } else {
        setStatusMsg({ tone: 'err', text: json.error || 'Enrich Intel failed.' });
      }
    } catch (err) {
      setStatusMsg({ tone: 'err', text: err instanceof Error ? err.message : 'Enrich Intel failed.' });
    } finally {
      setEnriching(false);
    }
  };

  const handleSyncBrokerMarks = async () => {
    setSyncingBroker(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/hilega-milega/lifecycle/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeframe,
          brokerConfig: brokerConfig ?? undefined,
        }),
      });
      const json = await res.json();
      if (json.skipped) {
        setStatusMsg({ tone: 'warn', text: json.message || 'Skipped while Auto-Backfill is running.' });
      } else if (json.ok) {
        setStatusMsg({
          tone: 'ok',
          text: `Synced ${json.updated ?? 0} trades (${timeframe}) · ${json.brokerCalls ?? 0} broker calls · ${json.cacheHits ?? 0} cached.`,
        });
        await loadDesk();
      } else {
        setStatusMsg({ tone: 'err', text: json.error || 'Broker sync failed.' });
      }
    } catch (err) {
      setStatusMsg({ tone: 'err', text: err instanceof Error ? err.message : 'Broker sync failed.' });
    } finally {
      setSyncingBroker(false);
    }
  };

  const copyBrief = () => {
    if (!briefData?.telegramText) return;
    void navigator.clipboard.writeText(briefData.telegramText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  // Filtered + Sorted rows for each of the 5 tables
  const sortedDeskRows = useMemo(() => {
    const raw = deskData?.setups ?? [];
    const q = search.trim().toUpperCase();
    const filtered = raw.filter((s) => {
      if (orbOnly && !s.altronConfluence) return false;
      if (q && !s.ticker.toUpperCase().includes(q) && !s.sector.toUpperCase().includes(q)) {
        return false;
      }
      return true;
    });
    if (!deskSort) return filtered;
    const { key, dir } = deskSort;
    return [...filtered].sort((a, b) => {
      switch (key) {
        case 'ticker':
          return compareNullable(a.ticker, b.ticker, dir);
        case 'timeframe':
          return compareNullable(a.timeframe, b.timeframe, dir);
        case 'entryTimestampMs':
          return compareNullable(a.entryTimestampMs, b.entryTimestampMs, dir);
        case 'stars':
          return compareNullable(a.stars, b.stars, dir);
        case 'entrySignal':
          return compareNullable(a.entrySignal, b.entrySignal, dir);
        case 'sizing':
          return compareNullable(SIZE_RANK[a.sizingMultiplier], SIZE_RANK[b.sizingMultiplier], dir);
        case 'intelScore':
          return compareNullable(a.intelScore, b.intelScore, dir);
        case 'optionCurrentGainPct':
          return compareNullable(a.optionCurrentGainPct, b.optionCurrentGainPct, dir);
        case 'peakOptionGainPct':
          return compareNullable(a.peakOptionGainPct, b.peakOptionGainPct, dir);
        case 'status':
          return compareNullable(a.status, b.status, dir);
        default:
          return 0;
      }
    });
  }, [deskData, search, orbOnly, deskSort]);

  const sortedH2hRows = useMemo(() => {
    const raw = h2hData?.byTimeframe ?? [];
    if (!h2hSort) return raw;
    const { key, dir } = h2hSort;
    return [...raw].sort((a, b) => compareNullable(a[key], b[key], dir));
  }, [h2hData, h2hSort]);

  const sortedConvRows = useMemo(() => {
    const raw = h2hData?.byConviction ?? [];
    if (!convSort) return raw;
    const { key, dir } = convSort;
    return [...raw].sort((a, b) => {
      if (key === 'tier') return compareNullable(TIER_RANK[a.tier] ?? 0, TIER_RANK[b.tier] ?? 0, dir);
      if (key === 'recommendedSize') {
        return compareNullable(SIZE_RANK[a.recommendedSize], SIZE_RANK[b.recommendedSize], dir);
      }
      return compareNullable(a[key], b[key], dir);
    });
  }, [h2hData, convSort]);

  const sortedSlRows = useMemo(() => {
    const raw = slSweep?.rows ?? [];
    if (!slSort) return raw;
    const { key, dir } = slSort;
    return [...raw].sort((a, b) => {
      if (key === 'slPct') return compareNullable(a.slPct ?? 999, b.slPct ?? 999, dir);
      return compareNullable(a[key], b[key], dir);
    });
  }, [slSweep, slSort]);

  const sortedWinRows = useMemo(() => {
    const raw = sessionWinData?.rows ?? [];
    if (!winSort) return raw;
    const { key, dir } = winSort;
    return [...raw].sort((a, b) => {
      if (key === 'bucket') return compareNullable(WINDOW_RANK[a.bucket] ?? 99, WINDOW_RANK[b.bucket] ?? 99, dir);
      return compareNullable(a[key], b[key], dir);
    });
  }, [sessionWinData, winSort]);

  const onDeskSort = (k: DeskSortKey, d: SortDir = 'desc') => setDeskSort((p) => toggleSort(p, k, d));
  const onH2hSort = (k: H2hSortKey, d: SortDir = 'desc') => setH2hSort((p) => toggleSort(p, k, d));
  const onConvSort = (k: ConvSortKey, d: SortDir = 'desc') => setConvSort((p) => toggleSort(p, k, d));
  const onSlSort = (k: SlSortKey, d: SortDir = 'desc') => setSlSort((p) => toggleSort(p, k, d));
  const onWinSort = (k: WinSortKey, d: SortDir = 'desc') => setWinSort((p) => toggleSort(p, k, d));

  return (
    <div className="space-y-3">
      {/* Top Cockpit Header + 3-Tier Refresh Toolbar */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-nv-ink">
            <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            {BRAND.engines.desk.name}
          </span>
          <span className="text-[10px] px-2 py-0.5 rounded-full border border-nv-border bg-nv-canvas text-nv-ink-muted font-mono">
            Local SQLite · 0 API Read
          </span>
          {deskData?.summary.latestEntryDateIst && (
            <span className="text-[10px] px-2 py-0.5 rounded-full border border-nv-border bg-nv-canvas text-nv-ink-2 font-mono">
              Latest: {deskData.summary.latestEntryDateIst}{' '}
              {deskData.summary.latestEntryTimeIst ?? ''} IST
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { id: 'DESK', label: "Today's Edge", icon: Layers },
              { id: 'BRIEF', label: 'Morning / EOD Brief', icon: Sun },
              { id: 'H2H', label: `${BRAND.engines.orb.name} vs ${BRAND.engines.momentum.name}`, icon: BarChart3 },
              { id: 'SL', label: 'Stop-Loss Lab', icon: ShieldAlert },
              { id: 'AUTO', label: 'Auto-Pilot', icon: Sparkles },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                  active
                    ? 'bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600 dark:border-indigo-400'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:border-indigo-500/40'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Explicit 3-Tier Refresh Toolbar */}
      <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => void handleEnrichIntel()}
          disabled={enriching}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-indigo-600/35 dark:border-indigo-400/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-200 font-semibold cursor-pointer disabled:opacity-50"
          title="Re-score VGM, Sector RRG, OI, ORB Confluence & Conviction locally (0 broker API calls)"
        >
          <Database className={`w-3.5 h-3.5 ${enriching ? 'animate-pulse' : ''}`} />
          {enriching ? 'Enriching...' : 'Enrich Intel (0 API)'}
        </button>
        <button
          type="button"
          onClick={() => void handleSyncBrokerMarks()}
          disabled={syncingBroker}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-600/35 dark:border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer disabled:opacity-50"
          title={`Fetch latest broker CE/PE marks for ${timeframe === 'ALL' ? 'all timeframes' : timeframe} (skips automatically if Auto-Backfill is running)`}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncingBroker ? 'animate-spin' : ''}`} />
          {syncingBroker ? 'Syncing...' : `Sync Broker Marks (${timeframe})`}
        </button>
        <button
          type="button"
          onClick={() => {
            if (subTab === 'DESK') void loadDesk();
            else if (subTab === 'H2H') void loadH2h();
            else if (subTab === 'SL') void loadSlSweep();
            else void loadBrief();
          }}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink font-semibold cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Reload DB
        </button>

        {statusMsg && (
          <span
            className={`ml-auto px-2 py-0.5 rounded border text-[11px] font-medium ${
              statusMsg.tone === 'ok'
                ? TONE_CLASSES.bull
                : statusMsg.tone === 'warn'
                ? TONE_CLASSES.caution
                : TONE_CLASSES.bear
            }`}
          >
            {statusMsg.text}
          </span>
        )}
      </div>

      {/* TAB 1: Today's Edge Confluence Queue + Sizing */}
      {subTab === 'DESK' && (
        <div className="space-y-3">
          {deskData && (
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 tabular-nums">
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] text-nv-ink-muted uppercase">Queue Rows</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.totalSetups}</div>
                <div className="text-[10px] text-nv-ink-muted">{deskData.elapsedMs}ms local</div>
              </div>
              <div className="rounded-lg border border-indigo-600/30 dark:border-indigo-400/40 bg-indigo-500/10 p-2.5">
                <div className="text-[10px] text-indigo-700 dark:text-indigo-200 uppercase font-semibold">1.5× Edge</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.size15x}</div>
                <div className="text-[10px] text-nv-ink-muted">Triple aligned</div>
              </div>
              <div className="rounded-lg border border-emerald-600/30 dark:border-emerald-500/40 bg-emerald-500/10 p-2.5">
                <div className="text-[10px] text-emerald-700 dark:text-emerald-300 uppercase font-semibold">1.0× Std</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.size10x}</div>
                <div className="text-[10px] text-nv-ink-muted">Full tailwind</div>
              </div>
              <div className="rounded-lg border border-amber-600/30 dark:border-amber-500/40 bg-amber-500/10 p-2.5">
                <div className="text-[10px] text-amber-800 dark:text-amber-300 uppercase font-semibold">0.5× Half</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.size05x}</div>
                <div className="text-[10px] text-nv-ink-muted">Split / early</div>
              </div>
              <div className="rounded-lg border border-rose-600/30 dark:border-rose-500/40 bg-rose-500/10 p-2.5">
                <div className="text-[10px] text-rose-700 dark:text-rose-300 uppercase font-semibold">Skip</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.skipCount}</div>
                <div className="text-[10px] text-nv-ink-muted">Conflicts</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] text-nv-ink-muted uppercase">OI Stamped</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.oiCoverageCount}</div>
                <div className="text-[10px] text-nv-ink-muted">Live F&amp;O OI</div>
              </div>
            </div>
          )}

          {/* Enhanced Filters */}
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search stock / sector..."
                className="pl-7 pr-2 py-1 rounded-lg bg-nv-surface border border-nv-border text-nv-ink w-40"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'OPEN' | 'ALL')}
              aria-label="Status filter"
              className="px-2 py-1 rounded-lg bg-nv-surface border border-nv-border text-nv-ink font-semibold"
            >
              <option value="OPEN">Open Only</option>
              <option value="ALL">Open + Closed</option>
            </select>
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value)}
              aria-label="Timeframe filter"
              className="px-2 py-1 rounded-lg bg-nv-surface border border-nv-border text-nv-ink"
            >
              <option value="ALL">All Timeframes</option>
              <option value="15m">15m</option>
              <option value="1h">1H</option>
              <option value="1d">1D</option>
              <option value="1w">1W</option>
            </select>
            {(['ALL', '1.5x', '1.0x', '0.5x', 'SKIP'] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setSizingFilter(sz)}
                className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
                  sizingFilter === sz
                    ? 'bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600'
                    : 'bg-nv-surface text-nv-ink-2 border-nv-border'
                }`}
              >
                {sz === 'ALL' ? 'All Sizes' : sz}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setOrbOnly((v) => !v)}
              className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
                orbOnly ? TONE_CLASSES.apex : 'bg-nv-surface text-nv-ink-2 border-nv-border'
              }`}
            >
              {BRAND.engines.orb.badge} Only
            </button>
            <div className="ml-auto flex items-center gap-2 text-nv-ink-muted font-mono">
              <span>{sortedDeskRows.length} shown</span>
              {deskSort && (
                <button
                  type="button"
                  onClick={() => setDeskSort(null)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset Sort
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-nv-canvas text-[10px] border-b border-nv-border">
                <tr>
                  <SortableTh label="Stock" sortKey="ticker" sort={deskSort} onSort={onDeskSort} defaultDir="asc" className="px-3" />
                  <SortableTh label="TF" sortKey="timeframe" sort={deskSort} onSort={onDeskSort} defaultDir="asc" />
                  <SortableTh label="Entry Time" sortKey="entryTimestampMs" sort={deskSort} onSort={onDeskSort} />
                  <SortableTh label="Stars" sortKey="stars" sort={deskSort} onSort={onDeskSort} align="center" />
                  <SortableTh label="Setup" sortKey="entrySignal" sort={deskSort} onSort={onDeskSort} defaultDir="asc" />
                  <SortableTh label="Size" sortKey="sizing" sort={deskSort} onSort={onDeskSort} />
                  <SortableTh label="Score" sortKey="intelScore" sort={deskSort} onSort={onDeskSort} align="right" />
                  <SortableTh label="Curr %" sortKey="optionCurrentGainPct" sort={deskSort} onSort={onDeskSort} align="right" />
                  <SortableTh label="Peak %" sortKey="peakOptionGainPct" sort={deskSort} onSort={onDeskSort} align="right" />
                  <SortableTh label="Status" sortKey="status" sort={deskSort} onSort={onDeskSort} defaultDir="asc" />
                  <th className="px-3 py-2 text-right uppercase text-nv-ink-muted">Action</th>
                </tr>
              </thead>
              <tbody>
                {sortedDeskRows.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-nv-ink-muted">
                      No setups match your current filters.
                    </td>
                  </tr>
                ) : (
                  sortedDeskRows.map((s) => {
                    const sig = getSignalDisplay(s.entrySignal);
                    const cv = getConvictionDisplay(s.convictionTier);
                    const oi = getOiDisplay(s.oiBuildup);
                    const sw = getSessionWindowMeta(s.entryTimeIst);
                    const btstWatch = isBtstWatchCandidate({ timeIst: s.entryTimeIst, stars: s.stars, minStars: 6 });
                    return (
                      <tr key={s.id} className="border-b border-nv-border/50 hover:bg-nv-canvas/50">
                        <td className="px-3 py-2">
                          <div className="font-bold text-nv-ink font-mono">{s.ticker}</div>
                          <div className="text-[10px] text-nv-ink-muted truncate max-w-[130px]">{s.sector}</div>
                        </td>
                        <td className="px-2 py-2 font-mono text-[10.5px] font-semibold text-nv-ink-2">
                          {s.timeframe.toUpperCase()}
                        </td>
                        <td className="px-2 py-2 font-mono text-[10.5px] text-nv-ink-2 whitespace-nowrap">
                          <div>{s.entryDateIst}</div>
                          <div className="text-[10px] text-nv-ink-muted">
                            {s.entryTimeIst} IST{' '}
                            {btstWatch ? (
                              <span className="text-indigo-700 dark:text-indigo-300 font-bold">· BTST</span>
                            ) : sw.isLateSession ? (
                              <span className="text-amber-700 dark:text-amber-300 font-semibold">· Late</span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-center font-mono font-bold text-amber-600 dark:text-amber-300">
                          {s.stars}★
                        </td>
                        <td className="px-2 py-2">
                          <span
                            title={sig.shortDesc}
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap ${TONE_CLASSES[sig.tone]}`}
                          >
                            {s.side} · {sig.label}
                          </span>
                          <div className="flex flex-wrap items-center gap-1 text-[9.5px] mt-0.5">
                            <span className={`px-1.5 py-0 rounded border font-semibold ${TONE_CLASSES[cv.tone]}`}>
                              {cv.label}
                            </span>
                            {s.altronConfluence && (
                              <span className={`px-1.5 py-0 rounded border font-bold ${TONE_CLASSES.apex}`}>
                                {BRAND.engines.orb.badge}
                              </span>
                            )}
                            {s.vgmGrade && (
                              <span className="px-1.5 py-0 rounded border border-nv-border bg-nv-canvas text-nv-ink-2">
                                VGM {s.vgmGrade}
                              </span>
                            )}
                            {s.oiBuildup && (
                              <span className={`px-1.5 py-0 rounded border font-semibold ${TONE_CLASSES[oi.tone]}`}>
                                {oi.label}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <span
                            title={s.sizingReason}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold font-mono ${SIZING_STYLE[s.sizingMultiplier]}`}
                          >
                            {s.sizingMultiplier === 'SKIP' && <ShieldAlert className="w-3 h-3" />}
                            {s.sizingMultiplier}
                          </span>
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-bold text-nv-ink">
                          {s.intelScore}
                        </td>
                        <td className="px-2 py-2 text-right font-mono">
                          {s.optionCurrentGainPct != null ? (
                            <span
                              className={
                                s.optionCurrentGainPct >= 0
                                  ? 'text-emerald-700 dark:text-emerald-300 font-bold'
                                  : 'text-rose-700 dark:text-rose-300 font-bold'
                              }
                            >
                              {s.optionCurrentGainPct > 0 ? '+' : ''}
                              {s.optionCurrentGainPct.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="text-nv-ink-muted">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right font-mono">
                          {s.peakOptionGainPct != null ? (
                            <span
                              className={
                                s.peakOptionGainPct >= 0
                                  ? 'text-emerald-700 dark:text-emerald-300 font-bold'
                                  : 'text-rose-700 dark:text-rose-300 font-bold'
                              }
                            >
                              {s.peakOptionGainPct > 0 ? '+' : ''}
                              {s.peakOptionGainPct.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="text-nv-ink-muted">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2 font-mono text-[10px]">
                          <span
                            className={`px-1.5 py-0.5 rounded border font-semibold ${
                              s.status === 'OPEN' ? TONE_CLASSES.bull : TONE_CLASSES.neutral
                            }`}
                          >
                            {s.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onInspectStock(s.ticker)}
                            className="text-sky-700 dark:text-sky-400 hover:underline font-semibold cursor-pointer"
                          >
                            Inspect
                          </button>
                          {onOpenChart && (
                            <button
                              type="button"
                              onClick={() => onOpenChart(s.ticker, 'hilega-milega')}
                              className="text-emerald-700 dark:text-emerald-400 hover:underline font-semibold cursor-pointer"
                            >
                              Chart
                            </button>
                          )}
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

      {/* TAB 2: Morning Gameplan & Post-Market Scorecard */}
      {subTab === 'BRIEF' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBriefMode('morning')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                briefMode === 'morning'
                  ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/40'
                  : 'bg-nv-surface text-nv-ink-2 border-nv-border'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              09:05 IST Morning Gameplan
            </button>
            <button
              type="button"
              onClick={() => setBriefMode('post')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                briefMode === 'post'
                  ? 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border-indigo-500/40'
                  : 'bg-nv-surface text-nv-ink-2 border-nv-border'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              15:40 IST Post-Market Scorecard
            </button>
            <button
              type="button"
              onClick={copyBrief}
              className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-nv-surface border border-nv-border text-xs font-semibold text-nv-ink cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied for Telegram' : 'Copy for Telegram'}
            </button>
          </div>

          {briefData && (
            <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-2">
              <div className="text-base font-bold text-nv-ink">{briefData.title}</div>
              <div className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                {briefData.headline}
              </div>
              <ul className="space-y-1.5 pt-2 text-xs text-nv-ink-2">
                {briefData.bullets.map((b, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold">•</span>
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Head-to-Head + Conviction Edge (Every Column Sortable) */}
      {subTab === 'H2H' && h2hData && (
        <div className="space-y-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <div className="px-3 py-2 border-b border-nv-border flex items-center justify-between text-xs">
              <span className="font-bold text-nv-ink">
                {BRAND.engines.orb.name} vs {BRAND.engines.momentum.name} — Head-to-Head (setup_analytics.db)
              </span>
              <span className="font-mono text-nv-ink-muted">{h2hData.elapsedMs}ms local SQL</span>
            </div>
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-nv-canvas text-[10px] border-b border-nv-border">
                <tr>
                  <SortableTh label="Timeframe" sortKey="timeframe" sort={h2hSort} onSort={onH2hSort} defaultDir="asc" className="px-3" />
                  <SortableTh label={`${BRAND.engines.orb.name} Win% (1R)`} sortKey="altronHit1rPct" sort={h2hSort} onSort={onH2hSort} />
                  <SortableTh label={`${BRAND.engines.momentum.name} Win% (1R)`} sortKey="hilegaHit1rPct" sort={h2hSort} onSort={onH2hSort} />
                  <SortableTh label="ORB MFE" sortKey="altronAvgMfePct" sort={h2hSort} onSort={onH2hSort} align="right" />
                  <SortableTh label="Flow MFE" sortKey="hilegaAvgMfePct" sort={h2hSort} onSort={onH2hSort} align="right" />
                  <SortableTh label="Leader" sortKey="winner" sort={h2hSort} onSort={onH2hSort} defaultDir="asc" align="right" className="px-3" />
                </tr>
              </thead>
              <tbody>
                {sortedH2hRows.map((r) => (
                  <tr key={r.timeframe} className="border-b border-nv-border/50">
                    <td className="px-3 py-2 font-bold font-mono text-nv-ink">
                      {r.timeframe.toUpperCase()}
                    </td>
                    <td className="px-2 py-2">
                      <div className="font-bold text-nv-ink">
                        {r.altronHit1rPct.toFixed(1)}%{' '}
                        <span className="text-[10px] font-normal text-nv-ink-muted">
                          (5b close {r.altronWinRatePct.toFixed(0)}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-28 rounded-full bg-nv-canvas overflow-hidden mt-0.5">
                        <div className="h-full bg-sky-500" style={{ width: `${Math.min(100, r.altronHit1rPct)}%` }} />
                      </div>
                      <div className="text-[10px] text-nv-ink-muted">
                        {r.altronSignals.toLocaleString()} signals
                      </div>
                    </td>
                    <td className="px-2 py-2">
                      <div className="font-bold text-nv-ink">
                        {r.hilegaHit1rPct.toFixed(1)}%{' '}
                        <span className="text-[10px] font-normal text-nv-ink-muted">
                          (5b close {r.hilegaWinRatePct.toFixed(0)}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-28 rounded-full bg-nv-canvas overflow-hidden mt-0.5">
                        <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, r.hilegaHit1rPct)}%` }} />
                      </div>
                      <div className="text-[10px] text-nv-ink-muted">
                        {r.hilegaSignals.toLocaleString()} signals
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-mono text-sky-700 dark:text-sky-300 font-semibold">
                      +{r.altronAvgMfePct.toFixed(1)}%
                    </td>
                    <td className="px-2 py-2 text-right font-mono text-emerald-700 dark:text-emerald-300 font-semibold">
                      +{r.hilegaAvgMfePct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                          r.winner === 'ALTRON'
                            ? TONE_CLASSES.tailwind
                            : r.winner === 'HILEGA'
                            ? TONE_CLASSES.bull
                            : TONE_CLASSES.neutral
                        }`}
                      >
                        {r.winner === 'ALTRON' ? BRAND.engines.orb.name : r.winner === 'HILEGA' ? BRAND.engines.momentum.name : 'TIE'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <div className="px-3 py-2 border-b border-nv-border text-xs font-bold text-nv-ink">
              Conviction Tier Real Option Edge (hm_signal_lifecycle.db)
            </div>
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-nv-canvas text-[10px] border-b border-nv-border">
                <tr>
                  <SortableTh label="Conviction Tier" sortKey="tier" sort={convSort} onSort={onConvSort} className="px-3" />
                  <SortableTh label="Trades (Open)" sortKey="trades" sort={convSort} onSort={onConvSort} align="right" />
                  <SortableTh label="Live Opt Sample" sortKey="liveOptCount" sort={convSort} onSort={onConvSort} align="right" />
                  <SortableTh label="Avg Peak Gain" sortKey="avgPeakOptGainPct" sort={convSort} onSort={onConvSort} align="right" />
                  <SortableTh label="Win% (T1 Hit)" sortKey="t1HitRatePct" sort={convSort} onSort={onConvSort} align="right" />
                  <SortableTh label="Auto Size" sortKey="recommendedSize" sort={convSort} onSort={onConvSort} align="right" className="px-3" />
                </tr>
              </thead>
              <tbody>
                {sortedConvRows.map((c) => {
                  const cv = getConvictionDisplay(c.tier);
                  return (
                    <tr key={c.tier} className="border-b border-nv-border/50">
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${TONE_CLASSES[cv.tone]}`}>
                          {cv.label}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right text-nv-ink-2">
                        {c.trades} ({c.openCount})
                      </td>
                      <td className="px-2 py-2 text-right text-nv-ink-muted">{c.liveOptCount}</td>
                      <td
                        className={`px-2 py-2 text-right font-bold font-mono ${
                          c.avgPeakOptGainPct >= 0
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {c.avgPeakOptGainPct > 0 ? '+' : ''}
                        {c.avgPeakOptGainPct.toFixed(1)}%
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-nv-ink">
                        {c.t1HitRatePct.toFixed(1)}%
                      </td>
                      <td className="px-3 py-2 text-right">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-bold font-mono ${SIZING_STYLE[c.recommendedSize]}`}>
                          {c.recommendedSize}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: Stop-Loss Lab + Win% by Entry Window (Every Column Sortable) */}
      {subTab === 'SL' && (
        <div className="space-y-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {(['HILEGA', 'ALTRON'] as const).map((eng) => (
                <button
                  key={eng}
                  type="button"
                  onClick={() => setSlEngine(eng)}
                  className={`px-3 py-1 rounded-lg border font-bold cursor-pointer ${
                    slEngine === eng
                      ? 'bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600'
                      : 'bg-nv-canvas text-nv-ink-2 border-nv-border'
                  }`}
                >
                  {eng === 'HILEGA' ? BRAND.engines.momentum.name : BRAND.engines.orb.name}
                </button>
              ))}
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={beAfterT1}
                  onChange={(e) => setBeAfterT1(e.target.checked)}
                  className="accent-emerald-500"
                />
                Move SL → Breakeven after T1 (+10%)
              </label>
              <label
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink-2 cursor-pointer"
                title="Deducts 0.5% round-trip drag per trade for brokerage, STT, exchange fees, and bid/ask slippage"
              >
                <input
                  type="checkbox"
                  checked={includeCosts}
                  onChange={(e) => setIncludeCosts(e.target.checked)}
                  className="accent-indigo-500"
                />
                Net of Costs (-0.5% drag)
              </label>
              <select
                aria-label="Entry Time Cutoff"
                value={slCutoff}
                onChange={(e) => setSlCutoff(normalizeSessionCutoff(e.target.value, 'ALL'))}
                className="px-2.5 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink text-xs font-mono cursor-pointer"
              >
                {SESSION_CUTOFF_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    Entry: {opt.label}
                  </option>
                ))}
              </select>
            </div>
            {slSweep && (
              <span className="font-mono text-nv-ink-muted">
                n={slSweep.totalTrades.toLocaleString()}
                {slSweep.includeCosts ? ` · -${slSweep.costPct ?? 0.5}% drag` : ' · Gross'} · Best:{' '}
                <strong className="text-emerald-700 dark:text-emerald-300">
                  {slSweep.bestSlLabel}
                </strong>{' '}
                · {slSweep.elapsedMs}ms
              </span>
            )}
          </div>

          {slSweep && (
            <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="bg-nv-canvas text-[10px] border-b border-nv-border">
                  <tr>
                    <SortableTh label="Option Initial SL" sortKey="slPct" sort={slSort} onSort={onSlSort} defaultDir="asc" className="px-3" />
                    <SortableTh label="Win %" sortKey="winRatePct" sort={slSort} onSort={onSlSort} align="right" />
                    <SortableTh label="Avg Net %" sortKey="avgNetPct" sort={slSort} onSort={onSlSort} align="right" />
                    <SortableTh label="Profit Factor" sortKey="profitFactor" sort={slSort} onSort={onSlSort} align="right" />
                    <SortableTh label="Worst Loss" sortKey="worstLossPct" sort={slSort} onSort={onSlSort} align="right" />
                    <SortableTh label="Losses Capped" sortKey="cappedLossCount" sort={slSort} onSort={onSlSort} align="right" className="px-3" />
                  </tr>
                </thead>
                <tbody>
                  {sortedSlRows.map((r) => {
                    const isBest = r.slLabel === slSweep.bestSlLabel;
                    return (
                      <tr key={r.slLabel} className={`border-b border-nv-border/50 ${isBest ? 'bg-emerald-500/10' : ''}`}>
                        <td className="px-3 py-2 font-mono font-bold text-nv-ink">
                          {r.slLabel}{' '}
                          {isBest && (
                            <span className="ml-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[9px] border border-emerald-500/40">
                              BEST PF
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-nv-ink">{r.winRatePct.toFixed(1)}%</td>
                        <td
                          className={`px-2 py-2 text-right font-mono font-bold ${
                            r.avgNetPct >= 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {r.avgNetPct > 0 ? '+' : ''}
                          {r.avgNetPct.toFixed(2)}%
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-bold text-nv-ink">
                          {r.profitFactor.toFixed(2)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-rose-700 dark:text-rose-300">
                          {r.worstLossPct.toFixed(2)}%
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-nv-ink-muted">
                          {r.cappedLossCount.toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {sessionWinData && sessionWinData.rows.length > 0 && (
            <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
              <div className="px-3 py-2 border-b border-nv-border flex items-center justify-between text-xs">
                <span className="font-bold text-nv-ink">
                  Win% by Entry Window (IST) — {slEngine === 'ALTRON' ? BRAND.engines.orb.name : `${BRAND.engines.momentum.name} 15m`}
                </span>
                <span className="font-mono text-nv-ink-muted">
                  n={sessionWinData.totalTrades.toLocaleString()} · {sessionWinData.elapsedMs}ms
                </span>
              </div>
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="bg-nv-canvas text-[10px] border-b border-nv-border">
                  <tr>
                    <SortableTh label="Session Window" sortKey="bucket" sort={winSort} onSort={onWinSort} defaultDir="asc" className="px-3" />
                    <SortableTh label="Trades" sortKey="trades" sort={winSort} onSort={onWinSort} align="right" />
                    <SortableTh label="Hit +10% (T1)" sortKey="hit10Pct" sort={winSort} onSort={onWinSort} align="right" />
                    <SortableTh label="Hit +20% (T2)" sortKey="hit20Pct" sort={winSort} onSort={onWinSort} align="right" />
                    <SortableTh label="Avg Peak" sortKey="avgPeakPct" sort={winSort} onSort={onWinSort} align="right" />
                    <SortableTh label="Avg Close" sortKey="avgClosePct" sort={winSort} onSort={onWinSort} align="right" className="px-3" />
                  </tr>
                </thead>
                <tbody>
                  {sortedWinRows.map((w) => {
                    const isLate = w.bucket === 'LATE' || w.bucket === 'FINAL_HOUR';
                    return (
                      <tr
                        key={w.bucket}
                        className={`border-b border-nv-border/50 ${
                          w.bucket === 'MORNING_PRIME'
                            ? 'bg-emerald-500/10'
                            : isLate
                            ? 'bg-amber-500/5'
                            : ''
                        }`}
                      >
                        <td className="px-3 py-2 font-medium text-nv-ink">{w.label}</td>
                        <td className="px-2 py-2 text-right font-mono text-nv-ink-muted">
                          {w.trades.toLocaleString()}
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-bold text-emerald-700 dark:text-emerald-300">
                          {w.hit10Pct.toFixed(1)}%
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-nv-ink">
                          {w.hit20Pct.toFixed(1)}%
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-sky-700 dark:text-sky-300">
                          +{w.avgPeakPct.toFixed(2)}%
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-bold ${
                            w.avgClosePct >= 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {w.avgClosePct > 0 ? '+' : ''}
                          {w.avgClosePct.toFixed(2)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: Autonomous Algo Control Room (PAPER / SEMI_AUTO + F&O Mode) */}
      {subTab === 'AUTO' && <AlgoAutoPilotPanel />}
    </div>
  );
};
