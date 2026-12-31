import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import {
  Activity,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  Layers,
  RefreshCw,
  Scale,
  Search,
  TrendingUp,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';
import { compareNullable, SortableTh, toggleSort, type SortState } from '../ui/SortableTh';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { FuturesLadderBar } from './FuturesLadderBar';
import { BuiltUpCyclePanel } from './BuiltUpCyclePanel';
import {
  FUT_DEFAULT_SL_BY_TF,
  FUT_DEFAULT_TARGETS_BY_TF,
  FUT_TARGET_PRESETS_BY_TF,
  normalizeJournalTimeframe,
  type FuturesTargetMode,
  type TargetTriple,
} from '../../../shared/quantTargetPresets';
import { WEIGHTING_MODE_LABELS, type WeightingMode } from '../../../shared/portfolioWeighting';

export type FuturesEngineScope = 'ORB_STRIKE' | 'MOMENTUM_FLOW' | 'EDGE_APEX' | 'ALL';

interface FuturesDeskPanelProps {
  engineScope: FuturesEngineScope;
  brokerConfig?: BrokerConfig | null;
  onInspectStock?: (ticker: string) => void;
  onOpenChart?: (ticker: string, preset?: string) => void;
}

interface FuturesSignalRow {
  id: string;
  engine: string;
  ticker: string;
  sector: string;
  timeframe: string;
  side: 'LONG' | 'SHORT';
  contractKey: string | null;
  lotSize: number | null;
  entryDateIst: string;
  entryTimeIst: string;
  entryFutPx: number | null;
  entrySpotPx: number | null;
  entryBasisPct: number | null;
  entryOi: number | null;
  entryOiChgPct: number | null;
  entryBuildupTag: string | null;
  stopLossFut: number | null;
  slFutPx?: number | null;
  t1FutPx?: number | null;
  t2FutPx?: number | null;
  t3FutPx?: number | null;
  t1Hit?: boolean;
  t2Hit?: boolean;
  t3Hit?: boolean;
  t1TouchedAfter?: boolean;
  t2TouchedAfter?: boolean;
  t3TouchedAfter?: boolean;
  t1HitTimeIst?: string | null;
  t2HitTimeIst?: string | null;
  t3HitTimeIst?: string | null;
  t1HitDateIst?: string | null;
  t2HitDateIst?: string | null;
  t3HitDateIst?: string | null;
  stopHitDateIst?: string | null;
  stopHitTimeIst?: string | null;
  peakFutPx?: number | null;
  peakFutTimeIst?: string | null;
  peakFutDateIst?: string | null;
  closingFutPx?: number | null;
  closingFutTimeIst?: string | null;
  closingReason?: string | null;
  notionalValueInr?: number | null;
  estMarginInr?: number | null;
  mfeCapturePct?: number | null;
  slHit?: boolean;
  targetLadderLabel?: string | null;
  costBreakdown?: {
    brokerageInr: number;
    sttInr: number;
    exchangeTxnInr: number;
    sebiInr: number;
    gstInr: number;
    stampDutyInr: number;
    slippageInr: number;
    totalInr: number;
  } | null;
  lastBarClosePx?: number | null;
  exitFutPx: number | null;
  exitReason: string | null;
  rawRetPct: number | null;
  marginRetPct: number | null;
  rupeePnlPerLot: number | null;
  chargesSlippageInr: number | null;
  netPnlPerLotInr: number | null;
  netMarginRetPct: number | null;
  mfePct: number | null;
  maePct: number | null;
  rMultiple: number | null;
  dteAtEntry: number | null;
  basisRegime: string;
  dteBucket: string;
  qualityGrade: string | null;
  stage?: string | null;
  prior3dOiChgPct?: number | null;
  intraOiChg3bPct?: number | null;
  isCrownJewel?: boolean;
  isCrownJewelUltra?: boolean;
  crownJewelReasons?: string[];
  priceStatus: 'LIVE' | 'AWAITING_FUT_BARS';
  quoteReason: string | null;
}

interface FuturesJournalAttrRow {
  key: string;
  trades: number;
  wins: number;
  winRatePct: number;
  avgRawRetPct: number;
  avgNetMarginRetPct: number;
  avgNetPnlInr: number;
  totalNetPnlInr: number;
  avgR: number;
  profitFactor: number;
}

interface FuturesRadarRow {
  underlying: string;
  contractKey: string;
  expiryDateIst: string;
  dte?: number | null;
  lotSize: number;
  isIndex: boolean;
  futClose: number | null;
  spotClose: number | null;
  basisInr: number | null;
  basisPct: number | null;
  annualizedBasisPct: number | null;
  isExpiryWeekCarryDistorted?: boolean;
  basisRegime: string;
  oi: number | null;
  oiChangePct: number | null;
  buildupTag: string;
  rollSpreadPct: number | null;
  rollSpreadStatus?: 'LIVE' | 'NO_NEXT_BARS';
  lastDateIst: string | null;
  source: string | null;
}

interface InstrumentCompareRow {
  instrument: string;
  label: string;
  trades: number;
  winRatePct: number;
  avgNetRetPct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  estCapitalPerTradeInr: number;
  thetaDecayDrag: string;
  bestWhen: string;
}

interface DbStatusPayload {
  stats: {
    totalContracts: number;
    activeNearContracts: number;
    activeNextContracts: number;
    totalBars: number;
    byInterval: Record<'15m' | '1h' | '1d', { contractCount: number; barCount: number; latestDateIst: string | null }>;
    oiCoveragePct: number;
    basisCoveragePct: number;
    totalSignals: number;
  };
  backfill: {
    running: boolean;
    processedJobs: number;
    totalJobs: number;
    barsWritten: number;
    skippedFresh: number;
    rateLimited: boolean;
    currentContract: string | null;
    stopReason: string | null;
  };
  wsRecorder: {
    registeredFuturesContracts: number;
    futuresBarsFlushed: number;
  };
}

function buildupBadgeClass(tag: string | null | undefined): string {
  switch (tag) {
    case 'LONG_BUILDUP':
      return TONE_CLASSES.bull;
    case 'SHORT_BUILDUP':
      return TONE_CLASSES.bear;
    case 'SHORT_COVERING':
      return TONE_CLASSES.apex;
    case 'LONG_UNWINDING':
      return TONE_CLASSES.caution;
    default:
      return TONE_CLASSES.neutral;
  }
}

function fmtInr(val: number | null | undefined): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  return `${sign}₹${Math.abs(Math.round(val)).toLocaleString('en-IN')}`;
}

function fmtInrCompact(val: number | null | undefined): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)}L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(0)}k`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

function formatFutHitStamp(
  dateIst?: string | null,
  timeIst?: string | null,
  entryDateIst?: string | null
): string | null {
  const cleanTime = timeIst && timeIst !== '00:00' ? timeIst : null;
  const shortDate = dateIst && dateIst.length >= 10 ? dateIst.slice(5) : null;
  const multiDay = Boolean(dateIst && entryDateIst && dateIst !== entryDateIst);
  if (cleanTime && multiDay && shortDate) return `${shortDate} ${cleanTime}`;
  if (cleanTime) return cleanTime;
  if (shortDate) return shortDate;
  return null;
}

function buildTargetHitTooltip(params: {
  label: string;
  px: number;
  hit?: boolean;
  after?: boolean;
  dateIst?: string | null;
  timeIst?: string | null;
  stopDateIst?: string | null;
  stopTimeIst?: string | null;
  closingReason?: string | null;
}): string {
  const when = [params.dateIst, params.timeIst && params.timeIst !== '00:00' ? `${params.timeIst} IST` : null]
    .filter(Boolean)
    .join(' ');
  const stopWhen = [params.stopDateIst, params.stopTimeIst && params.stopTimeIst !== '00:00' ? `${params.stopTimeIst} IST` : null]
    .filter(Boolean)
    .join(' ');
  if (params.hit) {
    return `${params.label} ₹${params.px.toFixed(2)} hit cleanly${when ? ` on ${when}` : ''} (before stop)`;
  }
  if (params.after) {
    return `${params.label} ₹${params.px.toFixed(2)} touched AFTER ${params.closingReason ?? 'STOP'}${when ? ` (${when})` : ''}${stopWhen ? ` · stopped at ${stopWhen}` : ''}`;
  }
  return `${params.label} ₹${params.px.toFixed(2)} not reached`;
}

export const FuturesDeskPanel: React.FC<FuturesDeskPanelProps> = ({
  engineScope,
  brokerConfig,
  onInspectStock,
  onOpenChart,
}) => {
  const [subView, setSubView] = useState<'DESK' | 'JOURNAL' | 'RADAR' | 'COMPARE' | 'CYCLE'>('DESK');
  const [engineFilter, setEngineFilter] = useState<FuturesEngineScope>(engineScope);
  const [timeframe, setTimeframe] = useState<'ALL' | '15m' | '1h' | '1d'>('15m');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'LIVE' | 'AWAITING_FUT_BARS'>('ALL');
  const [buildupFilter, setBuildupFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [marginPct, setMarginPct] = useState<number>(20);
  const [slippageBps, setSlippageBps] = useState<number>(2);
  const [targetMode, setTargetMode] = useState<FuturesTargetMode>('PERCENT');
  const [futTargets, setFutTargets] = useState<TargetTriple>(FUT_DEFAULT_TARGETS_BY_TF['15m']);
  const [futSlPct, setFutSlPct] = useState<number>(FUT_DEFAULT_SL_BY_TF['15m']);
  const [sessionCutoff, setSessionCutoff] = useState<'ALL' | 'BEFORE_1415'>('ALL');
  const [excludePending, setExcludePending] = useState<boolean>(true);
  const [gradeFilter, setGradeFilter] = useState<'ALL' | 'APPP' | 'APPP_ULTRA' | 'APP' | 'APP_PLUS' | 'A' | 'B' | 'AVOID'>('ALL');
  const [weightingMode, setWeightingMode] = useState<WeightingMode>('TRADE_WEIGHTED_DAILY');
  const [beBufferPct, setBeBufferPct] = useState<number>(0.1);
  const [exitMode, setExitMode] = useState<'WHOLE_LOT_TRAIL' | 'SCALED_THIRDS' | 'HOLD_TO_3R'>('WHOLE_LOT_TRAIL');
  const [quickFilter, setQuickFilter] = useState<'ALL' | 'T1_HIT' | 'T2_HIT' | 'T3_HIT' | 'SL_HIT' | 'DISCOUNT' | 'BUILDUP' | 'LE5_DTE'>('ALL');
  const [density, setDensity] = useState<'COMPACT' | 'FULL'>('FULL');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [attrDim, setAttrDim] = useState<'OI_BUILDUP' | 'BASIS_REGIME' | 'DTE_BUCKET' | 'SESSION' | 'SIDE' | 'SECTOR' | 'ENGINE'>('OI_BUILDUP');

  const [dbStatus, setDbStatus] = useState<DbStatusPayload | null>(null);
  const [deskSummary, setDeskSummary] = useState<{
    total: number;
    totalMatchedInDb?: number;
    live: number;
    pending?: number;
    excludedSplitCount?: number;
    awaiting: number;
    tradingDays?: number;
    avgBasisPct: number | null;
    longBuildupCount: number;
    shortBuildupCount: number;
    shortCoveringCount: number;
    longUnwindingCount: number;
    t1HitRatePct?: number;
    t2HitRatePct?: number;
    t3HitRatePct?: number;
    avgMarginInr?: number;
    avgPeakPct?: number;
    avgClosePct?: number;
    avgMfeCapturePct?: number;
    totalNetPnlInr?: number;
    avgChargesInr?: number;
  } | null>(null);
  const [deskRows, setDeskRows] = useState<FuturesSignalRow[]>([]);
  const [journalData, setJournalData] = useState<{
    summary: Record<string, number | string | null>;
    pendingCount?: number;
    equityCurve: Array<{
      dateIst: string;
      dayWeightPct?: number;
      avgDayMarginRetPct?: number;
      dailyMarginRetPct?: number;
      dailyNetPnlInr?: number;
      grossCapitalInr?: number | null;
      peakConcurrentCapitalInr?: number | null;
      peakConcurrentTrades?: number;
      carryInTrades?: number;
      cumMarginRetPct: number;
      cumNetPnlInr: number;
      drawdownPct: number;
      tradesCount?: number;
    }>;
    matrices: Record<string, FuturesJournalAttrRow[]>;
  } | null>(null);
  const [radarRows, setRadarRows] = useState<FuturesRadarRow[]>([]);
  const [radarMeta, setRadarMeta] = useState<{ nextBarsCount: number; totalWithBars: number }>({ nextBarsCount: 0, totalWithBars: 0 });
  const [compareRows, setCompareRows] = useState<InstrumentCompareRow[]>([]);
  const [compareMatched, setCompareMatched] = useState<number>(0);

  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [deskSort, setDeskSort] = useState<SortState<keyof FuturesSignalRow>>({ key: 'entryDateIst', dir: 'desc' });
  const [radarSort, setRadarSort] = useState<SortState<keyof FuturesRadarRow>>({ key: 'basisPct', dir: 'desc' });

  useEffect(() => {
    setEngineFilter(engineScope);
  }, [engineScope]);

  const activeTfKey = normalizeJournalTimeframe(timeframe === 'ALL' ? '15m' : timeframe);
  const handleTfChange = useCallback((nextTf: 'ALL' | '15m' | '1h' | '1d') => {
    setTimeframe(nextTf);
    const key = normalizeJournalTimeframe(nextTf === 'ALL' ? '15m' : nextTf);
    setFutTargets([...FUT_DEFAULT_TARGETS_BY_TF[key]] as TargetTriple);
    setFutSlPct(FUT_DEFAULT_SL_BY_TF[key]);
  }, []);

  const loadDbStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/futures/db/status');
      const json = await res.json();
      if (json.ok) setDbStatus(json);
    } catch {
      // non-fatal
    }
  }, []);

  const loadActiveView = useCallback(async () => {
    setLoading(true);
    try {
      if (subView === 'DESK') {
        const qs = new URLSearchParams({
          engine: engineFilter,
          timeframe,
          status: statusFilter,
          buildup: buildupFilter,
          targetMode,
          slPct: String(futSlPct),
          targets: futTargets.join(','),
          marginPct: String(marginPct),
          slippageBps: String(slippageBps),
          beBufferPct: String(beBufferPct),
          sessionCutoff,
          excludePending: String(excludePending),
          gradeFilter,
        });
        if (search.trim()) qs.set('search', search.trim());
        const res = await authFetch(`/api/futures/desk?${qs.toString()}`);
        const json = await res.json();
        if (json.ok) {
          setDeskSummary(json.summary);
          setDeskRows(json.rows ?? []);
        }
      } else if (subView === 'JOURNAL') {
        const qs = new URLSearchParams({
          engine: engineFilter,
          timeframe,
          marginPct: String(marginPct),
          slippageBps: String(slippageBps),
          sessionCutoff,
          excludePending: String(excludePending),
          gradeFilter,
          weightingMode,
        });
        if (search.trim()) qs.set('search', search.trim());
        const res = await authFetch(`/api/futures/journal?${qs.toString()}`);
        const json = await res.json();
        if (json.ok) setJournalData(json);
      } else if (subView === 'RADAR') {
        const res = await authFetch('/api/futures/radar?limit=200');
        const json = await res.json();
        if (json.ok) {
          setRadarRows(json.rows ?? []);
          setRadarMeta({ nextBarsCount: Number(json.nextBarsCount ?? 0), totalWithBars: Number(json.totalWithBars ?? 0) });
        }
      } else if (subView === 'COMPARE') {
        const qs = new URLSearchParams({
          engine: engineFilter,
          timeframe: timeframe === 'ALL' ? '15m' : timeframe,
        });
        const res = await authFetch(`/api/futures/compare-instruments?${qs.toString()}`);
        const json = await res.json();
        if (json.ok) {
          setCompareRows(json.rows ?? []);
          setCompareMatched(Number(json.matchedSignals ?? 0));
        }
      }
    } finally {
      setLoading(false);
    }
  }, [subView, engineFilter, timeframe, statusFilter, buildupFilter, search, marginPct, slippageBps, beBufferPct, targetMode, futSlPct, futTargets, sessionCutoff, excludePending, gradeFilter, weightingMode]);

  useEffect(() => {
    void loadDbStatus();
    void loadActiveView();
  }, [loadDbStatus, loadActiveView]);

  useEffect(() => {
    if (!dbStatus?.backfill.running) return;
    const t = setTimeout(() => {
      void loadDbStatus();
    }, 3000);
    return () => clearTimeout(t);
  }, [dbStatus?.backfill.running, loadDbStatus]);

  const handleSyncContracts = async () => {
    setActionBusy('sync');
    setNotice(null);
    try {
      const res = await authFetch('/api/futures/db/sync-contracts', { method: 'POST' });
      const json = await res.json();
      if (json.ok) {
        setNotice({
          tone: 'ok',
          text: `Synced ${json.nearCount} NEAR + ${json.nextCount} NEXT contracts (${json.wsSync?.registered ?? 0} live WS).`,
        });
        await loadDbStatus();
      } else {
        setNotice({ tone: 'err', text: json.error || 'Contract sync failed.' });
      }
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Contract sync failed.' });
    } finally {
      setActionBusy(null);
    }
  };

  const handleToggleBackfill = async () => {
    if (dbStatus?.backfill.running) {
      await authFetch('/api/futures/db/backfill/stop', { method: 'POST' });
      setNotice({ tone: 'warn', text: 'Stopped futures backfill.' });
      await loadDbStatus();
      return;
    }
    setActionBusy('backfill');
    setNotice(null);
    try {
      const res = await authFetch('/api/futures/db/backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intervals: ['15m', '1h', '1d'],
          paceMs: 2500,
          brokerConfig: brokerConfig ?? undefined,
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setNotice({ tone: json.started ? 'ok' : 'warn', text: json.message });
        await loadDbStatus();
      } else {
        setNotice({ tone: 'err', text: json.error || 'Could not start futures backfill.' });
      }
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Backfill failed.' });
    } finally {
      setActionBusy(null);
    }
  };

  const handleRebuild = async () => {
    setActionBusy('rebuild');
    setNotice(null);
    try {
      const res = await authFetch('/api/futures/db/rebuild', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marginPct, slippageBps, exitMode, beBufferPct }),
      });
      const json = await res.json();
      if (json.ok) {
        setNotice({
          tone: 'ok',
          text: `Rebuilt ${json.totalProcessed} signals in ${json.elapsedMs}ms (${json.liveEvaluated} LIVE · ${json.openPending ?? 0} Pending 0-bar · ${json.purgedSplitBars ?? 0} split bars purged · ${json.hourlyOiRecovered ?? 0} 1h OI recovered).`,
        });
        await Promise.all([loadDbStatus(), loadActiveView()]);
      } else {
        setNotice({ tone: 'err', text: json.error || 'Rebuild failed.' });
      }
    } catch (err) {
      setNotice({ tone: 'err', text: err instanceof Error ? err.message : 'Rebuild failed.' });
    } finally {
      setActionBusy(null);
    }
  };

  const sortedDeskRows = useMemo(() => {
    const dir = deskSort.dir;
    const filtered = deskRows.filter((r) => {
      if (quickFilter === 'T1_HIT') return Boolean(r.t1Hit);
      if (quickFilter === 'T2_HIT') return Boolean(r.t2Hit);
      if (quickFilter === 'T3_HIT') return Boolean(r.t3Hit);
      if (quickFilter === 'SL_HIT') return Boolean(r.slHit);
      if (quickFilter === 'DISCOUNT') return r.basisRegime === 'DISCOUNT';
      if (quickFilter === 'BUILDUP') return r.entryBuildupTag === 'LONG_BUILDUP' || r.entryBuildupTag === 'SHORT_BUILDUP';
      if (quickFilter === 'LE5_DTE') return r.dteAtEntry !== null && r.dteAtEntry <= 5;
      return true;
    });
    return [...filtered].sort((a, b) => {
      // Surface LIVE Futures rows above AWAITING_FUT_BARS when showing All Status
      if (statusFilter === 'ALL') {
        const la = a.priceStatus === 'LIVE' ? 0 : 1;
        const lb = b.priceStatus === 'LIVE' ? 0 : 1;
        if (la !== lb) return la - lb;
      }
      const av = a[deskSort.key];
      const bv = b[deskSort.key];
      if (typeof av === 'number' || typeof bv === 'number') {
        return compareNullable(typeof av === 'number' ? av : null, typeof bv === 'number' ? bv : null, dir);
      }
      const sa = String(av ?? '');
      const sb = String(bv ?? '');
      return dir === 'asc' ? sa.localeCompare(sb) : sb.localeCompare(sa);
    });
  }, [deskRows, deskSort, statusFilter, quickFilter]);

  const exportFutCsv = () => {
    const headers = [
      'Engine', 'Ticker', 'TF', 'Side', 'EntryDate', 'EntryTimeIST', 'Lot', 'MarginReqINR', 'NotionalINR',
      'EntryFUT', 'SL_FUT', 'T1_FUT', 'T1_Hit', 'T2_FUT', 'T2_Hit', 'T3_FUT', 'T3_Hit',
      'PeakFUT', 'PeakPct', 'PeakTimeIST', 'CloseFUT', 'ClosePct', 'CloseReason',
      'BasisPct', 'OIChgPct', 'Buildup', 'ChargesINR', 'NetPnlPerLotINR', 'RoMPct', 'MfeCapturePct', 'Status',
    ];
    const lines = sortedDeskRows.map((r) =>
      [
        r.engine, r.ticker, r.timeframe, r.side, r.entryDateIst, r.entryTimeIst,
        r.lotSize ?? '', r.estMarginInr ?? '', r.notionalValueInr ?? '',
        r.entryFutPx ?? '', r.slFutPx ?? '', r.t1FutPx ?? '', r.t1Hit ? '1' : '0',
        r.t2FutPx ?? '', r.t2Hit ? '1' : '0', r.t3FutPx ?? '', r.t3Hit ? '1' : '0',
        r.peakFutPx ?? '', r.mfePct ?? '', r.peakFutTimeIst ?? '',
        r.closingFutPx ?? '', r.rawRetPct ?? '', r.closingReason ?? '',
        r.entryBasisPct ?? '', r.entryOiChgPct ?? '', r.entryBuildupTag ?? '',
        r.chargesSlippageInr ?? '', r.netPnlPerLotInr ?? '', r.netMarginRetPct ?? '',
        r.mfeCapturePct ?? '', r.priceStatus,
      ].join(',')
    );
    const blob = new Blob([[headers.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vectoredge_futures_${engineFilter}_${timeframe}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const buildFutTgText = (r: FuturesSignalRow) =>
    [
      `⚡ *VectorEdge Futures · ${r.ticker} (${r.timeframe.toUpperCase()} ${r.side})*`,
      `Contract: ${r.contractKey ?? '—'} · Lot: ${r.lotSize ?? '—'} · Margin: ${r.estMarginInr ? `₹${Math.round(r.estMarginInr).toLocaleString('en-IN')}` : '—'}`,
      `Entry: ₹${r.entryFutPx?.toFixed(2) ?? '—'} · SL: ₹${r.slFutPx?.toFixed(2) ?? '—'}`,
      `T1: ₹${r.t1FutPx?.toFixed(2) ?? '—'} ${r.t1Hit ? '✓' : ''} | T2: ₹${r.t2FutPx?.toFixed(2) ?? '—'} ${r.t2Hit ? '✓' : ''} | T3: ₹${r.t3FutPx?.toFixed(2) ?? '—'} ${r.t3Hit ? '✓' : ''}`,
      `Peak: ₹${r.peakFutPx?.toFixed(2) ?? '—'} (+${(r.mfePct ?? 0).toFixed(2)}%) · Close: ₹${r.closingFutPx?.toFixed(2) ?? '—'} (${(r.rawRetPct ?? 0) > 0 ? '+' : ''}${(r.rawRetPct ?? 0).toFixed(2)}%)`,
      `Basis: ${r.entryBasisPct != null ? `${r.entryBasisPct > 0 ? '+' : ''}${r.entryBasisPct.toFixed(2)}%` : '—'} · OI: ${r.entryBuildupTag ?? '—'} · Net: ${fmtInr(r.netPnlPerLotInr)}/lot (${(r.netMarginRetPct ?? 0).toFixed(1)}% RoM)`,
    ].join('\n');

  const sortedRadarRows = useMemo(() => {
    const dir = radarSort.dir;
    const q = search.trim().toUpperCase();
    return radarRows
      .filter((r) => !q || r.underlying.includes(q))
      .sort((a, b) => {
        const av = a[radarSort.key];
        const bv = b[radarSort.key];
        if (typeof av === 'number' || typeof bv === 'number') {
          return compareNullable(typeof av === 'number' ? av : null, typeof bv === 'number' ? bv : null, dir);
        }
        const sa = String(av ?? '');
        const sb = String(bv ?? '');
        return dir === 'asc' ? sa.localeCompare(sb) : sb.localeCompare(sa);
      });
  }, [radarRows, radarSort, search]);

  const attrRows = journalData?.matrices?.[attrDim] ?? [];

  return (
    <div className="space-y-3" data-testid={`futures-desk-${engineScope.toLowerCase()}`}>
      {/* DB Health & Action Toolbar */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-bold text-nv-ink">
              <Database className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              Futures Warehouse (NSE F&amp;O)
            </span>
            {dbStatus && (
              <>
                <span className={`px-2 py-0.5 rounded border font-mono text-[10px] font-semibold ${TONE_CLASSES.neutral}`}>
                  {dbStatus.stats.activeNearContracts} NEAR · {dbStatus.stats.activeNextContracts} NEXT
                </span>
                <span className={`px-2 py-0.5 rounded border font-mono text-[10px] font-semibold ${dbStatus.stats.totalBars > 0 ? TONE_CLASSES.bull : TONE_CLASSES.caution}`}>
                  15m: {dbStatus.stats.byInterval['15m'].barCount.toLocaleString('en-IN')} · 1h: {dbStatus.stats.byInterval['1h'].barCount.toLocaleString('en-IN')} · 1d: {dbStatus.stats.byInterval['1d'].barCount.toLocaleString('en-IN')}
                </span>
                <span className={`px-2 py-0.5 rounded border font-mono text-[10px] font-semibold ${TONE_CLASSES.apex}`}>
                  OI {dbStatus.stats.oiCoveragePct}% · Basis {dbStatus.stats.basisCoveragePct}% · WS {dbStatus.wsRecorder.registeredFuturesContracts}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => void handleSyncContracts()}
              disabled={actionBusy !== null}
              className="px-2.5 py-1 rounded-md border border-sky-600/35 dark:border-sky-400/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-semibold cursor-pointer disabled:opacity-50"
            >
              {actionBusy === 'sync' ? 'Syncing...' : 'Sync Contracts'}
            </button>
            <button
              type="button"
              onClick={() => void handleToggleBackfill()}
              disabled={actionBusy === 'sync' || actionBusy === 'rebuild'}
              className={`px-2.5 py-1 rounded-md border font-semibold cursor-pointer disabled:opacity-50 ${
                dbStatus?.backfill.running ? TONE_CLASSES.bear : TONE_CLASSES.caution
              }`}
              title="Polite NEAR-month 15m/1h/1d + OI backfill (2.5s pacing, auto-pause on HTTP 429)"
            >
              {dbStatus?.backfill.running
                ? `Stop Backfill (${dbStatus.backfill.processedJobs}/${dbStatus.backfill.totalJobs})`
                : 'Backfill FUT Bars (429-Safe)'}
            </button>
            <button
              type="button"
              onClick={() => void handleRebuild()}
              disabled={actionBusy !== null}
              className="px-2.5 py-1 rounded-md border border-emerald-600/35 dark:border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer disabled:opacity-50"
              title="Evaluate ORB Strike, Momentum Flow & Edge Desk signals against futures_warehouse.db (0 API calls)"
            >
              {actionBusy === 'rebuild' ? 'Rebuilding...' : 'Rebuild Signals (0 API)'}
            </button>
          </div>
        </div>

        {(notice || dbStatus?.backfill.running) && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            {dbStatus?.backfill.running && (
              <span className={`px-2 py-0.5 rounded border ${dbStatus.backfill.rateLimited ? TONE_CLASSES.caution : TONE_CLASSES.neutral}`}>
                {dbStatus.backfill.rateLimited
                  ? `429 paused · ${dbStatus.backfill.processedJobs}/${dbStatus.backfill.totalJobs}`
                  : `${dbStatus.backfill.currentContract ?? '...'} · ${dbStatus.backfill.barsWritten} bars written · ${dbStatus.backfill.skippedFresh} fresh`}
              </span>
            )}
            {notice && (
              <span
                className={`px-2 py-0.5 rounded border ${
                  notice.tone === 'ok' ? TONE_CLASSES.bull : notice.tone === 'warn' ? TONE_CLASSES.caution : TONE_CLASSES.bear
                }`}
              >
                {notice.text}
              </span>
            )}
          </div>
        )}

        {/* Sub-view & Filter Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-nv-border/60">
          <div className="flex flex-wrap items-center gap-1 text-xs">
            {(
              [
                { id: 'DESK', label: 'Futures Setups', icon: Layers },
                { id: 'JOURNAL', label: 'Futures Quant Journal', icon: TrendingUp },
                { id: 'RADAR', label: 'Basis & OI Radar', icon: Activity },
                { id: 'CYCLE', label: 'Built-Up Cycle', icon: BarChart3 },
                { id: 'COMPARE', label: 'Cash vs Options vs Futures', icon: Scale },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = subView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubView(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-semibold cursor-pointer ${
                    active
                      ? 'bg-sky-600 dark:bg-sky-500 text-white border-sky-600 dark:border-sky-400'
                      : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {engineScope === 'EDGE_APEX' || engineScope === 'ALL' ? (
              <select
                value={engineFilter}
                onChange={(e) => setEngineFilter(e.target.value as FuturesEngineScope)}
                className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono"
              >
                <option value="EDGE_APEX">Edge Desk Only</option>
                <option value="ORB_STRIKE">ORB Strike Only</option>
                <option value="MOMENTUM_FLOW">Momentum Flow Only</option>
                <option value="ALL">All 3 Engines</option>
              </select>
            ) : null}
            <select
              value={timeframe}
              onChange={(e) => handleTfChange(e.target.value as 'ALL' | '15m' | '1h' | '1d')}
              className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono"
            >
              <option value="15m">15m</option>
              <option value="1h">1h</option>
              <option value="1d">1d</option>
              <option value="ALL">All TFs</option>
            </select>
            {subView === 'DESK' && (
              <>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'LIVE' | 'AWAITING_FUT_BARS')}
                  className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono"
                >
                  <option value="ALL">All Status</option>
                  <option value="LIVE">LIVE FUT Bars</option>
                  <option value="AWAITING_FUT_BARS">Awaiting FUT Bars</option>
                </select>
                <select
                  value={buildupFilter}
                  onChange={(e) => setBuildupFilter(e.target.value)}
                  className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono"
                >
                  <option value="ALL">All OI Buildup</option>
                  <option value="LONG_BUILDUP">Long Buildup</option>
                  <option value="SHORT_BUILDUP">Short Buildup</option>
                  <option value="SHORT_COVERING">Short Covering</option>
                  <option value="LONG_UNWINDING">Long Unwinding</option>
                </select>
              </>
            )}
            <label className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-canvas font-mono text-nv-ink-2">
              Margin%
              <input
                type="number"
                min={5}
                max={100}
                value={marginPct}
                onChange={(e) => setMarginPct(Math.max(5, Math.min(100, Number(e.target.value) || 20)))}
                className="w-10 bg-transparent text-nv-ink font-bold outline-none text-right"
              />
            </label>
            <label className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-canvas font-mono text-nv-ink-2">
              Slip(bps)
              <input
                type="number"
                min={0}
                max={25}
                value={slippageBps}
                onChange={(e) => setSlippageBps(Math.max(0, Math.min(25, Number(e.target.value) || 0)))}
                className="w-9 bg-transparent text-nv-ink font-bold outline-none text-right"
              />
            </label>
            <label className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-canvas font-mono text-nv-ink-2" title="Fee-buffer % above/below entry on BE stop after T1 (0.10% covers ~0.073% NSE statutory charges)">
              BE+%
              <input
                type="number"
                min={0}
                max={0.5}
                step={0.02}
                value={beBufferPct}
                onChange={(e) => setBeBufferPct(Math.max(0, Math.min(0.5, Number(e.target.value) || 0)))}
                className="w-11 bg-transparent text-nv-ink font-bold outline-none text-right"
              />
            </label>
            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value as 'ALL' | 'APPP' | 'APPP_ULTRA' | 'APP' | 'APP_PLUS' | 'A' | 'B' | 'AVOID')}
              className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono"
              title="Filter setups by zero-lookahead Apex Quality Grade or A+++ Crown Jewel (Stage + OI)"
            >
              <option value="ALL">All Grades</option>
              <option value="APPP">👑 A+++ Balanced</option>
              <option value="APPP_ULTRA">👑 A+++ Ultra Squeeze</option>
              <option value="APP">A++ Only</option>
              <option value="APP_PLUS">A++ &amp; A+</option>
              <option value="A">A</option>
              <option value="B">B</option>
              <option value="AVOID">AVOID</option>
            </select>
            <div className="relative">
              <Search className="w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 text-nv-ink-muted" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Ticker..."
                className="pl-6 pr-2 py-1 w-28 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-[11px]"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadActiveView()}
              className="p-1.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink cursor-pointer"
              title="Reload active Futures view"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* DESK VIEW */}
      {subView === 'DESK' && (
        <div className="space-y-2.5">
          {deskSummary && (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs tabular-nums">
              {[
                { label: 'LIVE / Total', val: `${deskSummary.live}/${deskSummary.total}`, cls: TONE_CLASSES.bull },
                { label: 'Avg Margin ₹', val: deskSummary.avgMarginInr ? `₹${(deskSummary.avgMarginInr / 1000).toFixed(0)}k` : '—', cls: TONE_CLASSES.neutral },
                { label: 'T1 / T2 / T3', val: `${deskSummary.t1HitRatePct ?? 0}/${deskSummary.t2HitRatePct ?? 0}/${deskSummary.t3HitRatePct ?? 0}%`, cls: TONE_CLASSES.apex },
                { label: 'Avg Peak %', val: `+${(deskSummary.avgPeakPct ?? 0).toFixed(2)}%`, cls: TONE_CLASSES.bull },
                { label: 'Avg Close %', val: `${(deskSummary.avgClosePct ?? 0) > 0 ? '+' : ''}${(deskSummary.avgClosePct ?? 0).toFixed(2)}%`, cls: (deskSummary.avgClosePct ?? 0) >= 0 ? TONE_CLASSES.bull : TONE_CLASSES.bear },
                { label: 'MFE Capture', val: deskSummary.avgMfeCapturePct != null ? `${deskSummary.avgMfeCapturePct.toFixed(1)}%` : '—', cls: TONE_CLASSES.tailwind },
                { label: 'Total Net ₹', val: fmtInr(deskSummary.totalNetPnlInr), cls: (deskSummary.totalNetPnlInr ?? 0) >= 0 ? TONE_CLASSES.bull : TONE_CLASSES.bear },
                { label: 'Avg Cost/Lot', val: deskSummary.avgChargesInr ? `₹${deskSummary.avgChargesInr}` : '—', cls: TONE_CLASSES.caution },
              ].map((k) => (
                <div key={k.label} className={`rounded-lg border px-2.5 py-1.5 ${k.cls}`}>
                  <div className="text-[10px] opacity-80">{k.label}</div>
                  <div className="font-mono font-bold text-sm truncate">{k.val}</div>
                </div>
              ))}
            </div>
          )}

          {/* Target Ladder + Quick Filters + Density + CSV Bar */}
          <div className="rounded-lg border border-nv-border bg-nv-surface px-2.5 py-2 flex flex-wrap items-center gap-1.5 text-[11px]">
            <div className="inline-flex rounded border border-nv-border bg-nv-canvas p-0.5 font-mono text-[10px]">
              {([
                { id: 'PERCENT', label: 'Flat %' },
                { id: 'R_MULTIPLE', label: '1R/2R/3R' },
              ] as const).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setTargetMode(m.id)}
                  className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                    targetMode === m.id ? 'bg-indigo-600 text-white' : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {targetMode === 'PERCENT' &&
              FUT_TARGET_PRESETS_BY_TF[activeTfKey].map((preset) => {
                const active = futTargets[0] === preset[0] && futTargets[1] === preset[1] && futTargets[2] === preset[2];
                return (
                  <button
                    key={preset.join('/')}
                    type="button"
                    onClick={() => setFutTargets([...preset] as TargetTriple)}
                    className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold cursor-pointer ${
                      active ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-nv-border bg-nv-canvas text-nv-ink-2'
                    }`}
                  >
                    {preset.join('/')}%
                  </button>
                );
              })}
            <span className="text-[10px] font-mono text-nv-ink-muted ml-1">
              {timeframe === 'ALL' ? 'Per-TF Ladder' : `SL ${futSlPct}%`}
            </span>
            <select
              value={exitMode}
              onChange={(e) => setExitMode(e.target.value as 'WHOLE_LOT_TRAIL' | 'SCALED_THIRDS' | 'HOLD_TO_3R')}
              className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-[10px]"
              title="Exit model used when clicking Rebuild Signals (0 API)"
            >
              <option value="WHOLE_LOT_TRAIL">Whole Lot + Trail BE</option>
              <option value="SCALED_THIRDS">Scaled 1/3</option>
              <option value="HOLD_TO_3R">Legacy Hold 3R</option>
            </select>
            <button
              type="button"
              onClick={() => setSessionCutoff((c) => (c === 'ALL' ? 'BEFORE_1415' : 'ALL'))}
              className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold cursor-pointer ${
                sessionCutoff === 'BEFORE_1415' ? TONE_CLASSES.bull : 'border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
              }`}
              title="Filter out late 15m entries (>= 14:15 IST) that struggle to clear round-trip costs before EOD"
            >
              &lt;14:15 IST
            </button>
            <button
              type="button"
              onClick={() => setExcludePending((v) => !v)}
              className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold cursor-pointer ${
                excludePending ? TONE_CLASSES.apex : 'border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
              }`}
              title="Hide unmatured 0-bar trades (PENDING_NEXT_BAR) from P&L & hit-rate math"
            >
              {excludePending ? '0-Bar Hidden' : 'Show 0-Bar'}
            </button>
            {deskSummary && ((deskSummary.pending ?? 0) > 0 || (deskSummary.excludedSplitCount ?? 0) > 0) && (
              <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${TONE_CLASSES.caution}`}>
                {deskSummary.pending ? `Pending: ${deskSummary.pending}` : ''}
                {deskSummary.pending && deskSummary.excludedSplitCount ? ' · ' : ''}
                {deskSummary.excludedSplitCount ? `Split Excl: ${deskSummary.excludedSplitCount}` : ''}
              </span>
            )}
            <div className="h-4 w-px bg-nv-border mx-1" />
            {([
              { id: 'ALL', label: 'All' },
              { id: 'T1_HIT', label: 'T1+ Hit' },
              { id: 'T2_HIT', label: 'T2+ Hit' },
              { id: 'T3_HIT', label: 'T3 Hit' },
              { id: 'SL_HIT', label: 'SL Hit' },
              { id: 'DISCOUNT', label: 'Discount' },
              { id: 'BUILDUP', label: 'Buildup' },
              { id: 'LE5_DTE', label: '≤5 DTE' },
            ] as const).map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => setQuickFilter(q.id)}
                className={`px-2 py-0.5 rounded border font-semibold cursor-pointer ${
                  quickFilter === q.id ? TONE_CLASSES.apex : 'border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {q.label}
              </button>
            ))}
            <div className="ml-auto flex items-center gap-1.5">
              <div className="inline-flex rounded border border-nv-border bg-nv-canvas p-0.5 text-[10px] font-mono">
                {(['COMPACT', 'FULL'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDensity(d)}
                    className={`px-1.5 py-0.5 rounded font-bold cursor-pointer ${
                      density === d ? 'bg-slate-700 text-white' : 'text-nv-ink-muted'
                    }`}
                  >
                    {d === 'COMPACT' ? 'Compact' : 'Full'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={exportFutCsv}
                disabled={sortedDeskRows.length === 0}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink cursor-pointer disabled:opacity-40"
              >
                <Download className="w-3 h-3" /> CSV
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead className="bg-nv-canvas border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
                <tr>
                  <SortableTh label="Ticker" sortKey="ticker" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} className="sticky left-0 z-10 bg-nv-canvas" />
                  <SortableTh label="Date" sortKey="entryDateIst" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} />
                  <SortableTh label="Side" sortKey="side" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} />
                  <SortableTh label="Lot" sortKey="lotSize" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} align="right" />
                  <SortableTh label="Entry FUT" sortKey="entryFutPx" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} align="right" />
                  <SortableTh label="T1 Price" sortKey="t1FutPx" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} align="right" />
                  <SortableTh label="T2 Price" sortKey="t2FutPx" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} align="right" />
                  <SortableTh label="T3 Price" sortKey="t3FutPx" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} align="right" />
                  <SortableTh label="Peak FUT" sortKey="peakFutPx" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} align="right" />
                  <SortableTh label="Close FUT" sortKey="closingFutPx" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} align="right" />
                  <SortableTh label="Net ₹/Lot" sortKey="netPnlPerLotInr" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} align="right" />
                  <SortableTh label="RoM %" sortKey="netMarginRetPct" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} align="right" />
                  {density === 'FULL' && (
                    <>
                      <SortableTh label="Margin ₹" sortKey="estMarginInr" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} align="right" />
                      <SortableTh label="Basis %" sortKey="entryBasisPct" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} align="right" />
                      <SortableTh label="Buildup" sortKey="entryBuildupTag" sort={deskSort} onSort={(k) => setDeskSort((p) => toggleSort(p, k))} />
                    </>
                  )}
                  <th className="px-2 py-2 text-right">Plan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50">
                {sortedDeskRows.length === 0 ? (
                  <tr>
                    <td colSpan={density === 'FULL' ? 16 : 13} className="px-4 py-8 text-center text-nv-ink-muted">
                      No Futures signals match these filters. Try resetting quick filters or clicking <strong>Rebuild Signals (0 API)</strong>.
                    </td>
                  </tr>
                ) : (
                  sortedDeskRows.map((r) => {
                    const isOpen = expandedId === r.id;
                    const renderTarget = (
                      label: string,
                      px: number | null | undefined,
                      hit?: boolean,
                      after?: boolean,
                      dateIst?: string | null,
                      timeIst?: string | null
                    ) => {
                      const stamp = hit || after ? formatFutHitStamp(dateIst, timeIst, r.entryDateIst) : null;
                      const tip =
                        px != null
                          ? buildTargetHitTooltip({
                              label,
                              px,
                              hit,
                              after,
                              dateIst,
                              timeIst,
                              stopDateIst: r.stopHitDateIst,
                              stopTimeIst: r.stopHitTimeIst,
                              closingReason: r.closingReason,
                            })
                          : undefined;
                      return (
                        <td className="px-2 py-2 text-right font-mono whitespace-nowrap" title={tip}>
                          {px != null ? (
                            <div className="leading-tight">
                              <span className={hit ? 'text-emerald-700 dark:text-emerald-300 font-bold' : after ? 'text-sky-700 dark:text-sky-300 font-semibold' : 'text-nv-ink-2'}>
                                ₹{px.toFixed(1)} {hit ? '✓' : after ? '✓*' : ''}
                              </span>
                              {stamp && (
                                <div className={`text-[8.5px] ${after ? 'text-sky-700/80 dark:text-sky-300/80' : 'text-nv-ink-muted'}`}>
                                  {stamp}
                                </div>
                              )}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                      );
                    };
                    return (
                      <React.Fragment key={r.id}>
                        <tr className={`hover:bg-nv-canvas/60 ${isOpen ? 'bg-indigo-500/5' : ''}`}>
                          <td className="sticky left-0 z-10 bg-nv-surface px-2 py-2 font-mono font-bold text-nv-ink whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <button type="button" onClick={() => onInspectStock?.(r.ticker)} className="hover:underline cursor-pointer text-left">
                                {r.ticker}
                              </button>
                              {(r.isCrownJewel || r.qualityGrade) && (
                                <span
                                  title={`Stage: ${r.stage ?? '—'} · 3d OI: ${r.prior3dOiChgPct ?? '—'}% · 3b OI: ${r.intraOiChg3bPct ?? '—'}%${r.isCrownJewel ? `\n${(r.crownJewelReasons ?? []).join(', ')}` : ''}`}
                                  className={`px-1 py-0 rounded border text-[8.5px] font-bold ${
                                    r.isCrownJewel
                                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                      : r.qualityGrade === 'A++'
                                      ? TONE_CLASSES.bull
                                      : r.qualityGrade === 'A+'
                                      ? TONE_CLASSES.apex
                                      : r.qualityGrade === 'AVOID'
                                      ? TONE_CLASSES.bear
                                      : TONE_CLASSES.neutral
                                  }`}
                                >
                                  {r.isCrownJewelUltra ? 'A+++U' : r.isCrownJewel ? 'A+++' : r.qualityGrade}
                                </span>
                              )}
                              {onOpenChart && (
                                <button type="button" onClick={() => onOpenChart(r.ticker, `${r.ticker}!1!`)} className="text-[9.5px] text-sky-600 dark:text-sky-400 hover:underline cursor-pointer">
                                  Chart
                                </button>
                              )}
                            </div>
                            <div className="text-[9.5px] font-normal text-nv-ink-muted">{r.timeframe.toUpperCase()} · {r.dteAtEntry ?? '—'}d DTE</div>
                          </td>
                          <td className="px-2 py-2 font-mono text-[10.5px] text-nv-ink-2 whitespace-nowrap">
                            {r.entryDateIst}
                            <div className="text-[9.5px] text-nv-ink-muted">{r.entryTimeIst} IST</div>
                          </td>
                          <td className="px-2 py-2">
                            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${r.side === 'LONG' ? TONE_CLASSES.bull : TONE_CLASSES.bear}`}>
                              {r.side}
                            </span>
                          </td>
                          <td className="px-2 py-2 text-right font-mono font-bold text-nv-ink">{r.lotSize ?? '—'}</td>
                          <td className="px-2 py-2 text-right font-mono whitespace-nowrap">
                            {r.entryFutPx != null ? `₹${r.entryFutPx.toFixed(1)}` : '—'}
                          </td>
                          {renderTarget('T1', r.t1FutPx, r.t1Hit, r.t1TouchedAfter, r.t1HitDateIst, r.t1HitTimeIst)}
                          {renderTarget('T2', r.t2FutPx, r.t2Hit, r.t2TouchedAfter, r.t2HitDateIst, r.t2HitTimeIst)}
                          {renderTarget('T3', r.t3FutPx, r.t3Hit, r.t3TouchedAfter, r.t3HitDateIst, r.t3HitTimeIst)}
                          <td className="px-2 py-2 text-right font-mono whitespace-nowrap">
                            {r.peakFutPx != null ? (
                              <div className="leading-tight">
                                <div className="text-emerald-700 dark:text-emerald-300 font-bold">₹{r.peakFutPx.toFixed(1)}</div>
                                <div className="text-[9px] text-nv-ink-muted">
                                  +{(r.mfePct ?? 0).toFixed(2)}%
                                  {formatFutHitStamp(r.peakFutDateIst, r.peakFutTimeIst, r.entryDateIst)
                                    ? ` · ${formatFutHitStamp(r.peakFutDateIst, r.peakFutTimeIst, r.entryDateIst)}`
                                    : ''}
                                </div>
                              </div>
                            ) : '—'}
                          </td>
                          <td className="px-2 py-2 text-right font-mono whitespace-nowrap">
                            {r.closingFutPx != null ? (
                              <div className="leading-tight">
                                <div className="font-bold text-nv-ink">₹{r.closingFutPx.toFixed(1)}</div>
                                <div className={`text-[9px] ${(r.rawRetPct ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                                  {(r.rawRetPct ?? 0) > 0 ? '+' : ''}{(r.rawRetPct ?? 0).toFixed(2)}% · {r.closingReason ?? ''}
                                </div>
                              </div>
                            ) : '—'}
                          </td>
                          <td className={`px-2 py-2 text-right font-mono font-bold whitespace-nowrap ${(r.netPnlPerLotInr ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                            {fmtInr(r.netPnlPerLotInr)}
                            {r.mfeCapturePct != null && (
                              <div className="text-[8.5px] font-normal text-nv-ink-muted">Cap {r.mfeCapturePct.toFixed(0)}%</div>
                            )}
                          </td>
                          <td className={`px-2 py-2 text-right font-mono font-bold whitespace-nowrap ${(r.netMarginRetPct ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                            {r.netMarginRetPct != null ? `${r.netMarginRetPct > 0 ? '+' : ''}${r.netMarginRetPct.toFixed(1)}%` : '—'}
                          </td>
                          {density === 'FULL' && (
                            <>
                              <td className="px-2 py-2 text-right font-mono text-nv-ink-2 whitespace-nowrap">
                                {r.estMarginInr != null ? `₹${(r.estMarginInr / 1000).toFixed(0)}k` : '—'}
                              </td>
                              <td className="px-2 py-2 text-right font-mono whitespace-nowrap">
                                {r.entryBasisPct != null ? `${r.entryBasisPct > 0 ? '+' : ''}${r.entryBasisPct.toFixed(2)}%` : '—'}
                              </td>
                              <td className="px-2 py-2 whitespace-nowrap">
                                {r.entryBuildupTag ? (
                                  <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono ${buildupBadgeClass(r.entryBuildupTag)}`}>
                                    {r.entryBuildupTag.replace('_', ' ')}
                                  </span>
                                ) : '—'}
                              </td>
                            </>
                          )}
                          <td className="px-2 py-2 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setExpandedId(isOpen ? null : r.id)}
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-bold cursor-pointer ${
                                isOpen ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-indigo-600/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-200'
                              }`}
                            >
                              {isOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                              Receipt
                            </button>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-nv-canvas/70">
                            <td colSpan={density === 'FULL' ? 16 : 13} className="p-3">
                              <div className="grid md:grid-cols-3 gap-3 text-[11px]">
                                <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5 space-y-2">
                                  <div className="font-bold text-nv-ink">Price Ladder ({r.targetLadderLabel ?? '—'})</div>
                                  <FuturesLadderBar
                                    side={r.side}
                                    slPx={r.slFutPx}
                                    entryPx={r.entryFutPx}
                                    t1Px={r.t1FutPx}
                                    t2Px={r.t2FutPx}
                                    t3Px={r.t3FutPx}
                                    peakPx={r.peakFutPx}
                                    closePx={r.closingFutPx}
                                    t1Hit={r.t1Hit}
                                    t2Hit={r.t2Hit}
                                    t3Hit={r.t3Hit}
                                    slHit={r.slHit}
                                  />
                                </div>
                                <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5 font-mono text-[10px] space-y-1">
                                  <div className="font-sans font-bold text-[11px] text-nv-ink">Contract &amp; Charge Receipt</div>
                                  <div>Contract: <strong>{r.contractKey ?? '—'}</strong> · Lot <strong>{r.lotSize ?? '—'}</strong></div>
                                  <div>Notional: <strong>{r.notionalValueInr ? `₹${Math.round(r.notionalValueInr).toLocaleString('en-IN')}` : '—'}</strong> · Margin: <strong>{r.estMarginInr ? `₹${Math.round(r.estMarginInr).toLocaleString('en-IN')}` : '—'}</strong></div>
                                  {r.costBreakdown && (
                                    <div className="text-nv-ink-muted">
                                      Brok ₹{r.costBreakdown.brokerageInr} · STT ₹{r.costBreakdown.sttInr} · Txn ₹{r.costBreakdown.exchangeTxnInr} · GST ₹{r.costBreakdown.gstInr} · Stamp ₹{r.costBreakdown.stampDutyInr} · Slip ₹{r.costBreakdown.slippageInr}
                                    </div>
                                  )}
                                  <div>Total Charges: <strong className="text-rose-700 dark:text-rose-300">−₹{r.chargesSlippageInr ?? 0}</strong> · Net: <strong className={(r.netPnlPerLotInr ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>{fmtInr(r.netPnlPerLotInr)}/lot</strong></div>
                                </div>
                                <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5 flex flex-col justify-between gap-2 text-[10px]">
                                  <div className="font-mono text-nv-ink-2 space-y-0.5">
                                    <div>Exit Fill: <strong>{r.closingFutPx != null ? `₹${r.closingFutPx.toFixed(2)}` : '—'}</strong> ({r.closingReason ?? '—'}){r.lastBarClosePx != null && r.closingFutPx !== r.lastBarClosePx ? <span className="text-nv-ink-muted"> · Day Close ₹{r.lastBarClosePx.toFixed(2)}</span> : null}</div>
                                    <div>Spot Entry: <strong>{r.entrySpotPx != null ? `₹${r.entrySpotPx.toFixed(2)}` : '—'}</strong> · Basis: <strong>{r.entryBasisPct != null ? `${r.entryBasisPct > 0 ? '+' : ''}${r.entryBasisPct.toFixed(2)}%` : '—'}</strong></div>
                                    <div>OI Chg: <strong>{r.entryOiChgPct != null ? `${r.entryOiChgPct > 0 ? '+' : ''}${r.entryOiChgPct.toFixed(1)}%` : '—'}</strong> · MFE Capture: <strong>{r.mfeCapturePct != null ? `${r.mfeCapturePct.toFixed(1)}%` : '—'}</strong></div>
                                    <div>Peak Time: <strong>{r.peakFutDateIst ?? ''} {r.peakFutTimeIst ?? '—'} IST</strong></div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void navigator.clipboard.writeText(buildFutTgText(r));
                                      setCopiedId(r.id);
                                      setTimeout(() => setCopiedId(null), 1500);
                                    }}
                                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded bg-indigo-600 text-white font-bold cursor-pointer"
                                  >
                                    {copiedId === r.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                    {copiedId === r.id ? 'Copied TG Futures Card' : 'Copy TG Futures Card'}
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* JOURNAL VIEW */}
      {subView === 'JOURNAL' && journalData && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className={`px-2 py-0.5 rounded border ${Number(journalData.summary.tradingDays ?? 0) < 10 ? TONE_CLASSES.caution : TONE_CLASSES.bull}`}>
              Sample: {String(journalData.summary.tradingDays ?? 0)} trading days{Number(journalData.summary.tradingDays ?? 0) < 10 ? ' (Sharpe/Sortino withheld <10d)' : ''}
            </span>
            {(journalData.pendingCount ?? 0) > 0 && (
              <span className={`px-2 py-0.5 rounded border ${TONE_CLASSES.neutral}`}>
                {journalData.pendingCount} unmatured 0-bar trades excluded
              </span>
            )}
            <button
              type="button"
              onClick={() => setSessionCutoff((c) => (c === 'ALL' ? 'BEFORE_1415' : 'ALL'))}
              className={`px-2 py-0.5 rounded border font-bold cursor-pointer ${
                sessionCutoff === 'BEFORE_1415' ? TONE_CLASSES.bull : TONE_CLASSES.neutral
              }`}
            >
              {sessionCutoff === 'BEFORE_1415' ? '15m Cutoff: <14:15 IST' : '15m Cutoff: All Hours'}
            </button>
            <select
              aria-label="Futures journal weighting mode"
              value={weightingMode}
              onChange={(e) => setWeightingMode(e.target.value as WeightingMode)}
              className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-[11px] cursor-pointer"
            >
              {(Object.keys(WEIGHTING_MODE_LABELS) as WeightingMode[]).map((m) => (
                <option key={m} value={m}>
                  {WEIGHTING_MODE_LABELS[m]}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-xs">
            {[
              { label: 'Trades (LIVE)', val: String(journalData.summary.totalTrades ?? 0) },
              { label: 'Win Rate', val: `${Number(journalData.summary.winRatePct ?? 0).toFixed(1)}%` },
              { label: 'Net ₹/Lot Avg', val: fmtInr(journalData.summary.avgNetPnlPerLotInr as number | null) },
              { label: 'Profit Factor', val: Number(journalData.summary.profitFactor ?? 0).toFixed(2) },
              { label: 'Avg RoM %', val: `${Number(journalData.summary.avgNetMarginRetPct ?? 0) >= 0 ? '+' : ''}${Number(journalData.summary.avgNetMarginRetPct ?? 0).toFixed(2)}%` },
              { label: 'Max DD (RoM)', val: `-${Number(journalData.summary.maxDrawdownPct ?? 0).toFixed(2)}%` },
              { label: 'Total Net ₹', val: fmtInr(journalData.summary.totalNetPnlPerLotInr as number | null) },
              { label: 'Charges ₹', val: fmtInr(-(Number(journalData.summary.totalChargesInr ?? 0))) },
              { label: 'Avg R', val: `${Number(journalData.summary.avgRMultiple ?? 0).toFixed(2)}R` },
              {
                label: 'Sharpe / Sortino',
                val:
                  journalData.summary.sharpeRatio == null || journalData.summary.sortinoRatio == null
                    ? `— (<10d)`
                    : `${Number(journalData.summary.sharpeRatio).toFixed(2)} / ${Number(journalData.summary.sortinoRatio).toFixed(2)}`,
              },
              { label: '1R / 2R / 3R', val: `${journalData.summary.hit1rPct ?? 0}% / ${journalData.summary.hit2rPct ?? 0}% / ${journalData.summary.hit3rPct ?? 0}%` },
              { label: 'Avg MFE / MAE', val: `${fmtInr(journalData.summary.avgMfeInr as number | null)} / ${fmtInr(journalData.summary.avgMaeInr as number | null)}` },
              { label: 'Peak Cap (1L)', val: `${fmtInrCompact(journalData.summary.peakConcurrentCapitalInr as number | null)} (G ${fmtInrCompact(journalData.summary.peakDailyGrossCapitalInr as number | null)})` },
              { label: 'ROC @ Peak', val: journalData.summary.returnOnPeakCapitalPct != null ? `${Number(journalData.summary.returnOnPeakCapitalPct) >= 0 ? '+' : ''}${Number(journalData.summary.returnOnPeakCapitalPct).toFixed(2)}%` : '—' },
            ].map((kpi) => (
              <div key={kpi.label} className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] text-nv-ink-muted">{kpi.label}</div>
                <div className="font-mono font-bold text-sm text-nv-ink">{kpi.val}</div>
              </div>
            ))}
          </div>

          {journalData.equityCurve.length > 0 && (
            <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-3">
              <div className="text-xs font-bold text-nv-ink">
                {WEIGHTING_MODE_LABELS[weightingMode]} Cumulative Margin RoM %
                {journalData.summary.maxTradesInDay ? ` · Peak ${journalData.summary.maxTradesInDay} trades/day (${journalData.summary.slotWeightPct}%/trade)` : ''}
              </div>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={journalData.equityCurve}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis dataKey="dateIst" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} unit="%" />
                    <Tooltip />
                    <Area type="monotone" dataKey="cumMarginRetPct" stroke="#0284c7" fill="#0284c7" fillOpacity={0.18} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <div className="overflow-x-auto border-t border-nv-border/60 pt-2.5">
                <div className="text-[11px] font-bold text-nv-ink mb-1.5">
                  Day-by-Day Profit &amp; Equity Log ({journalData.equityCurve.length} trading days)
                </div>
                <table className="w-full text-[11px] tabular-nums">
                  <thead className="bg-nv-canvas border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
                    <tr>
                      <th className="px-2 py-1.5 text-left">Date (IST)</th>
                      <th className="px-2 py-1.5 text-right">Trades (Wt%)</th>
                      <th className="px-2 py-1.5 text-right">Avg RoM%</th>
                      <th className="px-2 py-1.5 text-right">Wtd RoM%</th>
                      <th className="px-2 py-1.5 text-right" title="Gross NRML margin entered on this IST date / simultaneous peak open margin incl. multi-day carry">Day Cap · Peak</th>
                      <th className="px-2 py-1.5 text-right">Day Profit</th>
                      <th className="px-2 py-1.5 text-right">Cum Profit</th>
                      <th className="px-2 py-1.5 text-right">Cum RoM%</th>
                      <th className="px-2 py-1.5 text-right">DD%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50 font-mono">
                    {[...journalData.equityCurve].reverse().map((row) => (
                      <tr key={row.dateIst} className="hover:bg-nv-canvas/50">
                        <td className="px-2 py-1.5 font-semibold text-nv-ink">{row.dateIst}</td>
                        <td className="px-2 py-1.5 text-right text-nv-ink-2">
                          {row.tradesCount} <span className="text-[9.5px] text-nv-ink-muted">({row.dayWeightPct?.toFixed(0) ?? 100}%)</span>
                        </td>
                        <td className={`px-2 py-1.5 text-right ${(row.avgDayMarginRetPct ?? 0) >= 0 ? 'text-emerald-700/80 dark:text-emerald-300/80' : 'text-rose-700/80 dark:text-rose-300/80'}`}>
                          {(row.avgDayMarginRetPct ?? 0) >= 0 ? '+' : ''}{(row.avgDayMarginRetPct ?? 0).toFixed(2)}%
                        </td>
                        <td className={`px-2 py-1.5 text-right font-bold ${(row.dailyMarginRetPct ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                          {(row.dailyMarginRetPct ?? 0) >= 0 ? '+' : ''}{(row.dailyMarginRetPct ?? 0).toFixed(2)}%
                        </td>
                        <td
                          className="px-2 py-1.5 text-right whitespace-nowrap"
                          title={
                            row.grossCapitalInr != null
                              ? `Gross margin entries: ₹${row.grossCapitalInr.toLocaleString('en-IN')} | Peak open margin: ₹${(row.peakConcurrentCapitalInr ?? 0).toLocaleString('en-IN')} (${row.peakConcurrentTrades ?? 0} open${(row.carryInTrades ?? 0) > 0 ? `, ${row.carryInTrades} carried in` : ''})`
                              : undefined
                          }
                        >
                          {row.grossCapitalInr != null ? (
                            <div className="leading-tight">
                              <div className="font-bold text-amber-700 dark:text-amber-300">{fmtInrCompact(row.grossCapitalInr)}</div>
                              <div className="text-[9px] text-nv-ink-muted">
                                Pk {fmtInrCompact(row.peakConcurrentCapitalInr)}
                                {(row.carryInTrades ?? 0) > 0 ? ` · +${row.carryInTrades}c` : (row.peakConcurrentTrades ?? 0) > 0 ? ` · ${row.peakConcurrentTrades}o` : ''}
                              </div>
                            </div>
                          ) : '—'}
                        </td>
                        <td className={`px-2 py-1.5 text-right font-bold whitespace-nowrap ${(row.dailyNetPnlInr ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                          {fmtInr(row.dailyNetPnlInr)}
                        </td>
                        <td className={`px-2 py-1.5 text-right font-bold whitespace-nowrap ${(row.cumNetPnlInr ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                          {fmtInr(row.cumNetPnlInr)}
                        </td>
                        <td className={`px-2 py-1.5 text-right font-bold ${(row.cumMarginRetPct ?? 0) >= 0 ? 'text-sky-700 dark:text-sky-300' : 'text-rose-700 dark:text-rose-300'}`}>
                          {(row.cumMarginRetPct ?? 0) >= 0 ? '+' : ''}{(row.cumMarginRetPct ?? 0).toFixed(2)}%
                        </td>
                        <td className="px-2 py-1.5 text-right text-rose-700 dark:text-rose-300">
                          -{Math.abs(row.drawdownPct ?? 0).toFixed(2)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <BarChart3 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span className="font-bold text-nv-ink mr-2">Futures Attribution:</span>
              {(['OI_BUILDUP', 'BASIS_REGIME', 'DTE_BUCKET', 'SESSION', 'SIDE', 'SECTOR', 'ENGINE'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setAttrDim(d)}
                  className={`px-2 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                    attrDim === d ? TONE_CLASSES.apex : TONE_CLASSES.neutral
                  }`}
                >
                  {d.replace('_', ' ')}
                </button>
              ))}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
                  <tr>
                    <th className="px-2 py-1.5 text-left">Bucket</th>
                    <th className="px-2 py-1.5 text-right">Trades</th>
                    <th className="px-2 py-1.5 text-right">WR %</th>
                    <th className="px-2 py-1.5 text-right">Avg Raw %</th>
                    <th className="px-2 py-1.5 text-right">Avg RoM %</th>
                    <th className="px-2 py-1.5 text-right">Avg ₹/Lot</th>
                    <th className="px-2 py-1.5 text-right">Total ₹</th>
                    <th className="px-2 py-1.5 text-right">Avg R</th>
                    <th className="px-2 py-1.5 text-right">PF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/50 font-mono">
                  {attrRows.length === 0 ? (
                    <tr><td colSpan={9} className="px-3 py-5 text-center text-nv-ink-muted">No evaluated Futures trades yet.</td></tr>
                  ) : (
                    attrRows.map((a) => (
                      <tr key={a.key}>
                        <td className="px-2 py-1.5 font-semibold text-nv-ink">{a.key}</td>
                        <td className="px-2 py-1.5 text-right">{a.trades}</td>
                        <td className="px-2 py-1.5 text-right">{a.winRatePct.toFixed(1)}%</td>
                        <td className="px-2 py-1.5 text-right">{a.avgRawRetPct > 0 ? '+' : ''}{a.avgRawRetPct.toFixed(2)}%</td>
                        <td className={`px-2 py-1.5 text-right font-bold ${a.avgNetMarginRetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>{a.avgNetMarginRetPct > 0 ? '+' : ''}{a.avgNetMarginRetPct.toFixed(2)}%</td>
                        <td className="px-2 py-1.5 text-right">{fmtInr(a.avgNetPnlInr)}</td>
                        <td className={`px-2 py-1.5 text-right font-bold ${a.totalNetPnlInr >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>{fmtInr(a.totalNetPnlInr)}</td>
                        <td className="px-2 py-1.5 text-right">{a.avgR.toFixed(2)}R</td>
                        <td className="px-2 py-1.5 text-right font-bold">{a.profitFactor.toFixed(2)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* BASIS & OI RADAR */}
      {subView === 'RADAR' && (
        <div className="space-y-2">
          {radarMeta.nextBarsCount === 0 && (
            <div className={`rounded-lg border px-3 py-1.5 text-[11px] font-mono ${TONE_CLASSES.caution}`}>
              0 NEXT-month contracts have bars cached yet — Roll Spread % stays blank until NEXT-month 1d bars are backfilled. Annualized Carry % is withheld when DTE ≤ 7d to prevent expiry-week distortion.
            </div>
          )}
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-nv-canvas border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
              <tr>
                <SortableTh label="Underlying" sortKey="underlying" sort={radarSort} onSort={(k) => setRadarSort((p) => toggleSort(p, k))} />
                <SortableTh label="Lot" sortKey="lotSize" sort={radarSort} onSort={(k) => setRadarSort((p) => toggleSort(p, k))} align="right" />
                <SortableTh label="Fut Close" sortKey="futClose" sort={radarSort} onSort={(k) => setRadarSort((p) => toggleSort(p, k))} align="right" />
                <SortableTh label="Spot" sortKey="spotClose" sort={radarSort} onSort={(k) => setRadarSort((p) => toggleSort(p, k))} align="right" />
                <SortableTh label="Basis %" sortKey="basisPct" sort={radarSort} onSort={(k) => setRadarSort((p) => toggleSort(p, k))} align="right" />
                <SortableTh label="Ann. Carry %" sortKey="annualizedBasisPct" sort={radarSort} onSort={(k) => setRadarSort((p) => toggleSort(p, k))} align="right" />
                <SortableTh label="Roll Spread %" sortKey="rollSpreadPct" sort={radarSort} onSort={(k) => setRadarSort((p) => toggleSort(p, k))} align="right" />
                <SortableTh label="OI Chg %" sortKey="oiChangePct" sort={radarSort} onSort={(k) => setRadarSort((p) => toggleSort(p, k))} align="right" />
                <SortableTh label="Buildup" sortKey="buildupTag" sort={radarSort} onSort={(k) => setRadarSort((p) => toggleSort(p, k))} />
                <SortableTh label="Date" sortKey="lastDateIst" sort={radarSort} onSort={(k) => setRadarSort((p) => toggleSort(p, k))} />
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/50 font-mono">
              {sortedRadarRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-nv-ink-muted">
                    No Futures bars recorded yet. Run <strong>Backfill FUT Bars (429-Safe)</strong> with a connected broker session or wait for Monday&apos;s live WS session.
                  </td>
                </tr>
              ) : (
                sortedRadarRows.map((r) => (
                  <tr key={r.contractKey} className="hover:bg-nv-canvas/60">
                    <td className="px-2 py-2 font-bold text-nv-ink">{r.underlying}</td>
                    <td className="px-2 py-2 text-right">{r.lotSize}</td>
                    <td className="px-2 py-2 text-right">{r.futClose != null ? `₹${r.futClose.toFixed(1)}` : '—'}</td>
                    <td className="px-2 py-2 text-right">{r.spotClose != null ? `₹${r.spotClose.toFixed(1)}` : '—'}</td>
                    <td className={`px-2 py-2 text-right font-bold ${(r.basisPct ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                      {r.basisPct != null ? `${r.basisPct > 0 ? '+' : ''}${r.basisPct.toFixed(2)}%` : '—'}
                    </td>
                    <td className="px-2 py-2 text-right">
                      {r.annualizedBasisPct != null ? `${r.annualizedBasisPct.toFixed(1)}%` : r.isExpiryWeekCarryDistorted ? '— (≤7d)' : '—'}
                    </td>
                    <td className="px-2 py-2 text-right">{r.rollSpreadPct != null ? `${r.rollSpreadPct > 0 ? '+' : ''}${r.rollSpreadPct.toFixed(2)}%` : '—'}</td>
                    <td className="px-2 py-2 text-right">{r.oiChangePct != null ? `${r.oiChangePct > 0 ? '+' : ''}${r.oiChangePct.toFixed(1)}%` : '—'}</td>
                    <td className="px-2 py-2">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] ${buildupBadgeClass(r.buildupTag)}`}>
                        {r.buildupTag.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-nv-ink-muted">{r.lastDateIst ?? '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        </div>
      )}

      {/* CASH VS OPTIONS VS FUTURES */}
      {subView === 'COMPARE' && (
        <div className="space-y-2">
          <div className="text-[11px] font-mono text-nv-ink-muted px-1">
            Strictly matched cohort: <strong>{compareMatched}</strong> identical LIVE Futures signals (fixed 10% per-position DD scaling across all legs).
          </div>
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-nv-canvas border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
              <tr>
                <th className="px-3 py-2 text-left">Instrument</th>
                <th className="px-3 py-2 text-right">Trades</th>
                <th className="px-3 py-2 text-right">Win Rate</th>
                <th className="px-3 py-2 text-right">Avg Net Ret %</th>
                <th className="px-3 py-2 text-right">Profit Factor</th>
                <th className="px-3 py-2 text-right">Max DD %</th>
                <th className="px-3 py-2 text-right">Est. Capital / Trade</th>
                <th className="px-3 py-2 text-left">Theta Drag</th>
                <th className="px-3 py-2 text-left">Best Regime</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/50">
              {compareRows.map((c) => (
                <tr key={c.instrument} className={c.instrument === 'NEAR_FUTURES' ? 'bg-sky-500/5' : ''}>
                  <td className="px-3 py-2.5 font-bold text-nv-ink">{c.label}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{c.trades}</td>
                  <td className="px-3 py-2.5 text-right font-mono font-bold">{c.winRatePct.toFixed(1)}%</td>
                  <td className={`px-3 py-2.5 text-right font-mono font-bold ${c.avgNetRetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                    {c.avgNetRetPct > 0 ? '+' : ''}{c.avgNetRetPct.toFixed(2)}%
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono font-bold">{c.profitFactor.toFixed(2)}</td>
                  <td className="px-3 py-2.5 text-right font-mono">{c.maxDrawdownPct.toFixed(2)}%</td>
                  <td className="px-3 py-2.5 text-right font-mono">₹{c.estCapitalPerTradeInr.toLocaleString('en-IN')}</td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-nv-ink-2">{c.thetaDecayDrag}</td>
                  <td className="px-3 py-2.5 text-[11px] text-nv-ink-2">{c.bestWhen}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </div>
      )}

      {subView === 'CYCLE' && (
        <BuiltUpCyclePanel onInspectStock={onInspectStock} onOpenChart={onOpenChart} />
      )}
    </div>
  );
};
