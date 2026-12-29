import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BRAND } from '../../../shared/brand';
import {
  getSessionWindowMeta,
  isBeforeCutoff,
  isBtstWatchCandidate,
  normalizeSessionCutoff,
  SESSION_CUTOFF_OPTIONS,
  type SessionCutoff,
} from '../../../shared/sessionWindow';
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  Layers,
  Moon,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Sun,
} from 'lucide-react';
import type {
  ApexDeskSetup,
  ChronoAuditRow,
  ConvictionEdgeRow,
  HeadToHeadRow,
  MarketRegimeSnapshot,
  SectorBiasItem,
  SessionWindowStatRow,
  SizingRecommendation,
  SlExitSplitPreset,
  SlSweepRow,
} from '../../../server/services/apexDeskService';
import type { ApexQualityGrade } from '../../../server/engines/apexQualityEngine';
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
import { EdgeDeskQuantJournalPanel } from './EdgeDeskQuantJournalPanel';
import { FuturesDeskPanel } from '../Futures/FuturesDeskPanel';
import { FuturesLadderBar } from '../Futures/FuturesLadderBar';
import {
  FUT_DEFAULT_SL_BY_TF,
  FUT_DEFAULT_TARGETS_BY_TF,
  FUT_TARGET_PRESETS_BY_TF,
  normalizeJournalTimeframe,
  type FuturesTargetMode,
  type TargetTriple,
} from '../../../shared/quantTargetPresets';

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
  CONTRARIAN_TURN: 2,
  CONFLICT: 1,
};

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

function formatRelativeAge(iso?: string | null): string | null {
  if (!iso) return null;
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return null;
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function buildSetupTelegramText(s: ApexDeskSetup): string {
  const [t1, t2, t3] = s.targetLadder ?? [10, 20, 30];
  const slPct = s.defaultSlPct ?? 12;
  const cv = getConvictionDisplay(s.convictionTier);
  const f = s.futures;
  const futLine =
    f?.futPriceStatus === 'LIVE' && f.entryFutPrice != null
      ? `Near FUT (${f.expiryDateIst ?? ''}): ₹${f.entryFutPrice.toFixed(2)} → ₹${(f.currentFutPrice ?? f.entryFutPrice).toFixed(2)} (${(f.futCurrentGainPct ?? 0) > 0 ? '+' : ''}${(f.futCurrentGainPct ?? 0).toFixed(2)}% raw · Pk +${(f.futPeakGainPct ?? 0).toFixed(2)}% · RoM ${(f.futMarginCurrentPct ?? 0) > 0 ? '+' : ''}${(f.futMarginCurrentPct ?? 0).toFixed(1)}%)`
      : f?.futPriceStatus === 'AWAITING_FUT_BARS'
      ? 'Near FUT: Awaiting FUT bars'
      : 'Near FUT: N/A';
  return [
    `⚡ *${BRAND.name} ${s.sizingMultiplier} Setup*`,
    `*${s.ticker}* (${s.sector || 'NSE'}) · ${s.timeframe.toUpperCase()} ${s.side} · ${s.stars}★`,
    `Tier: ${cv.label} (Score ${s.intelScore}) · ${s.entryDateIst} ${s.entryTimeIst} IST`,
    `VGM: ${s.vgmGrade ?? '—'} · RRG: ${s.rrgQuadrant ?? '—'} · OI: ${s.oiBuildup ?? '—'} · ${s.altronConfluence ? `${BRAND.engines.orb.badge}` : 'No ORB'}`,
    `Spot: ₹${s.entrySpotPrice.toFixed(2)} → ₹${s.currentSpotPrice.toFixed(2)}`,
    s.entryOptionPrice != null
      ? `Option: ₹${s.entryOptionPrice.toFixed(2)} → ₹${(s.currentOptionPrice ?? s.entryOptionPrice).toFixed(2)} (${s.optionCurrentGainPct != null ? `${s.optionCurrentGainPct > 0 ? '+' : ''}${s.optionCurrentGainPct.toFixed(1)}%` : '—'})`
      : 'Option: Pending mark',
    futLine,
    `Initial SL: -${slPct}% · Ladder: +${t1}% / +${t2}% / +${t3}%`,
  ].join('\n');
}

const WINDOW_RANK: Record<string, number> = {
  MORNING_PRIME: 1,
  MID_MORNING: 2,
  MIDDAY: 3,
  LATE: 4,
  FINAL_HOUR: 5,
};

const APEX_GRADE_STYLE: Record<ApexQualityGrade, string> = {
  'A++': TONE_CLASSES.bull,
  'A+': TONE_CLASSES.tailwind,
  A: TONE_CLASSES.apex,
  B: TONE_CLASSES.neutral,
  AVOID: TONE_CLASSES.bear,
};

const APEX_GRADE_RANK: Record<ApexQualityGrade, number> = {
  'A++': 5,
  'A+': 4,
  A: 3,
  B: 2,
  AVOID: 1,
};

type DeskSortKey =
  | 'ticker'
  | 'timeframe'
  | 'entryTimestampMs'
  | 'stars'
  | 'entrySignal'
  | 'apexScore'
  | 'sizing'
  | 'intelScore'
  | 'optionCurrentGainPct'
  | 'peakOptionGainPct'
  | 'futCurrPct'
  | 'futPeakPct'
  | 'futPnlPerLotInr'
  | 'futLotSize'
  | 'futEntryPx'
  | 'futT1Px'
  | 'futT2Px'
  | 'futT3Px'
  | 'futPeakPx'
  | 'futClosePx'
  | 'futNetPnlPerLotInr'
  | 'futNetMarginRetPct'
  | 'futEstMarginInr'
  | 'side'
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
  | 'avgFutPeakGainPct'
  | 't1HitRatePct'
  | 'recommendedSize';

type SlSortKey =
  | 'slPct'
  | 'winRatePct'
  | 'avgNetPct'
  | 'avgWinPct'
  | 'avgLossPct'
  | 'expectancyPct'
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
  const [subTab, setSubTab] = useState<'DESK' | 'BRIEF' | 'H2H' | 'JOURNAL' | 'SL' | 'FUTURES' | 'AUTO'>('DESK');
  const [slEngine, setSlEngine] = useState<'HILEGA' | 'ALTRON'>('HILEGA');
  const [beAfterT1, setBeAfterT1] = useState<boolean>(true);
  const [includeCosts, setIncludeCosts] = useState<boolean>(true);
  const [costStressPct, setCostStressPct] = useState<number>(1.2);
  const [slCutoff, setSlCutoff] = useState<SessionCutoff>('13:30');
  const [slExitSplit, setSlExitSplit] = useState<SlExitSplitPreset>('EVEN_THIRDS');
  const [timeframe, setTimeframe] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'OPEN' | 'ALL'>('OPEN');
  const [sizingFilter, setSizingFilter] = useState<SizingRecommendation | 'ALL'>('ALL');
  const [sideFilter, setSideFilter] = useState<'ALL' | 'LONG' | 'SHORT'>('ALL');
  const [minStarsFilter, setMinStarsFilter] = useState<'ALL' | '5' | '6'>('ALL');
  const [convictionFilter, setConvictionFilter] = useState<string>('ALL');
  const [sessionFilter, setSessionFilter] = useState<'ALL' | 'BEFORE_1330' | 'BTST_WATCH'>('ALL');
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [gradeFilter, setGradeFilter] = useState<'ALL' | 'APPP_ULTRA' | 'APPP' | 'APP' | 'AP_PLUS'>('ALL');
  const [regimeOnly, setRegimeOnly] = useState<boolean>(false);
  const [deskMode, setDeskMode] = useState<'OPTIONS' | 'FUTURES'>(() => {
    try {
      return window.localStorage.getItem('vectoredge_desk_mode') === 'FUTURES' ? 'FUTURES' : 'OPTIONS';
    } catch {
      return 'OPTIONS';
    }
  });
  const handleDeskMode = useCallback((next: 'OPTIONS' | 'FUTURES') => {
    setDeskMode(next);
    try {
      window.localStorage.setItem('vectoredge_desk_mode', next);
    } catch {
      // ignore storage errors
    }
  }, []);
  const [futUnit, setFutUnit] = useState<'RAW' | 'ROM'>('RAW');
  const [futTargetMode, setFutTargetMode] = useState<FuturesTargetMode>('PERCENT');
  const [futTargets, setFutTargets] = useState<TargetTriple>(FUT_DEFAULT_TARGETS_BY_TF['15m']);
  const [futSlPct, setFutSlPct] = useState<number>(FUT_DEFAULT_SL_BY_TF['15m']);
  const [chronoSlPct, setChronoSlPct] = useState<number>(20);
  const [chronoAudit, setChronoAudit] = useState<{
    slPct: number;
    matchedContracts: number;
    elapsedMs: number;
    rows: ChronoAuditRow[];
  } | null>(null);
  const [orbOnly, setOrbOnly] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedRowId, setCopiedRowId] = useState<string | null>(null);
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
      sectorBias?: SectorBiasItem[];
      apexPpCount?: number;
      futLiveCount?: number;
      avgFutCurrPct?: number | null;
      avgFutPeakPct?: number | null;
      futT1HitRatePct?: number | null;
      futT2HitRatePct?: number | null;
      futT3HitRatePct?: number | null;
      futAvgMarginInr?: number | null;
      futAvgChargesInr?: number | null;
      futAvgMfeCapturePct?: number | null;
      futTotalNetPnlInr?: number | null;
      latestRegime?: MarketRegimeSnapshot;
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
  const [backfillPollKey, setBackfillPollKey] = useState(0);
  const [backfillStatus, setBackfillStatus] = useState<{
    running: boolean;
    processed: number;
    totalPending: number;
    quotedLive: number;
    brokerCalls: number;
    cacheHits: number;
    currentTicker: string | null;
    rateLimited: boolean;
    stopReason: string | null;
  } | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const loadDesk = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        timeframe,
        status: statusFilter,
        sizing: sizingFilter,
        limit: '300',
        futTargetMode,
        futSlPct: String(futSlPct),
        futTargets: futTargets.join(','),
      });
      const res = await fetch(`/api/apex/desk?${qs.toString()}`);
      const json = await res.json();
      if (json.ok) setDeskData(json);
    } finally {
      setLoading(false);
    }
  }, [timeframe, statusFilter, sizingFilter, futTargetMode, futSlPct, futTargets]);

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
      const [sweepRes, winRes, chronoRes] = await Promise.all([
        fetch(
          `/api/apex/sl-sweep?engine=${slEngine}&beAfterT1=${beAfterT1 ? 'true' : 'false'}&includeCosts=${includeCosts ? 'true' : 'false'}&costPct=${costStressPct}&cutoff=${encodeURIComponent(slCutoff)}&exitSplit=${encodeURIComponent(slExitSplit)}`
        ),
        fetch(`/api/apex/session-windows?engine=${slEngine}`),
        fetch(`/api/apex/chrono-audit?slPct=${chronoSlPct}&exitSplit=${encodeURIComponent(slExitSplit)}&costPct=${includeCosts ? costStressPct : 0}`),
      ]);
      const [sweepJson, winJson, chronoJson] = await Promise.all([
        sweepRes.json(),
        winRes.json(),
        chronoRes.json(),
      ]);
      if (sweepJson.ok) setSlSweep(sweepJson);
      if (winJson.ok) setSessionWinData(winJson);
      if (chronoJson.ok) setChronoAudit(chronoJson);
    } finally {
      setLoading(false);
    }
  }, [slEngine, beAfterT1, includeCosts, costStressPct, slCutoff, slExitSplit, chronoSlPct]);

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

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let wasRunning = false;
    const poll = async () => {
      try {
        const res = await fetch('/api/hilega-milega/lifecycle/backfill-closed/status');
        const json = await res.json();
        if (!active || !json?.ok || !json.status) return;
        setBackfillStatus(json.status);
        if (json.status.running) {
          wasRunning = true;
          timer = setTimeout(() => void poll(), 3000);
        } else if (wasRunning) {
          wasRunning = false;
          await loadDesk();
        }
      } catch {
        // non-fatal status poll miss
      }
    };
    void poll();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [syncingBroker, backfillPollKey, loadDesk]);

  const handleToggleBackfill = async () => {
    if (backfillStatus?.running) {
      try {
        await fetch('/api/hilega-milega/lifecycle/backfill-closed/stop', { method: 'POST' });
        const res = await fetch('/api/hilega-milega/lifecycle/backfill-closed/status');
        const json = await res.json();
        if (json?.ok && json.status) setBackfillStatus(json.status);
        setStatusMsg({ tone: 'warn', text: 'Stopped missing-option backfill.' });
        await loadDesk();
      } catch {
        setStatusMsg({ tone: 'err', text: 'Failed to stop backfill.' });
      }
      return;
    }
    try {
      const res = await fetch('/api/hilega-milega/lifecycle/backfill-closed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeframe: timeframe === 'ALL' ? 'ALL' : timeframe,
          maxTrades: 5000,
          paceMs: 2500,
          brokerConfig: brokerConfig ?? undefined,
        }),
      });
      const json = await res.json();
      if (json?.ok && json.status) {
        setBackfillStatus(json.status);
        setStatusMsg({ tone: 'ok', text: json.message || 'Started backfill.' });
        setBackfillPollKey((k) => k + 1);
      } else {
        setStatusMsg({ tone: 'err', text: json?.error || 'Could not start backfill.' });
      }
    } catch (err) {
      setStatusMsg({ tone: 'err', text: err instanceof Error ? err.message : 'Backfill failed.' });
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
      if (sideFilter !== 'ALL' && s.side !== sideFilter) return false;
      if (minStarsFilter !== 'ALL' && s.stars < Number(minStarsFilter)) return false;
      if (convictionFilter !== 'ALL' && s.convictionTier !== convictionFilter) return false;
      if (sectorFilter !== 'ALL' && s.sector !== sectorFilter) return false;
      if (gradeFilter === 'APPP_ULTRA' && !s.isCrownJewelUltra) return false;
      if (gradeFilter === 'APPP' && !s.isCrownJewel) return false;
      if (gradeFilter === 'APP' && s.apexGrade !== 'A++') return false;
      if (gradeFilter === 'AP_PLUS' && s.apexGrade !== 'A++' && s.apexGrade !== 'A+') return false;
      if (regimeOnly && s.regimeAligned !== true) return false;
      if (sessionFilter === 'BEFORE_1330' && !isBeforeCutoff(s.entryTimeIst, '13:30')) return false;
      if (sessionFilter === 'BTST_WATCH' && !isBtstWatchCandidate({ timeIst: s.entryTimeIst, stars: s.stars, minStars: 6 })) {
        return false;
      }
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
        case 'apexScore':
          return compareNullable(
            (APEX_GRADE_RANK[a.apexGrade] ?? 0) * 1000 + (a.apexScore ?? 0),
            (APEX_GRADE_RANK[b.apexGrade] ?? 0) * 1000 + (b.apexScore ?? 0),
            dir
          );
        case 'sizing':
          return compareNullable(SIZE_RANK[a.sizingMultiplier], SIZE_RANK[b.sizingMultiplier], dir);
        case 'intelScore':
          return compareNullable(a.intelScore, b.intelScore, dir);
        case 'optionCurrentGainPct':
          return compareNullable(a.optionCurrentGainPct, b.optionCurrentGainPct, dir);
        case 'peakOptionGainPct':
          return compareNullable(a.peakOptionGainPct, b.peakOptionGainPct, dir);
        case 'futCurrPct':
          return compareNullable(
            futUnit === 'ROM' ? a.futMarginCurrPct : a.futCurrPct,
            futUnit === 'ROM' ? b.futMarginCurrPct : b.futCurrPct,
            dir
          );
        case 'futPeakPct':
          return compareNullable(
            futUnit === 'ROM' ? a.futMarginPeakPct : a.futPeakPct,
            futUnit === 'ROM' ? b.futMarginPeakPct : b.futPeakPct,
            dir
          );
        case 'futPnlPerLotInr':
          return compareNullable(a.futPnlPerLotInr, b.futPnlPerLotInr, dir);
        case 'futLotSize':
          return compareNullable(a.futLotSize, b.futLotSize, dir);
        case 'futEntryPx':
          return compareNullable(a.futEntryPx, b.futEntryPx, dir);
        case 'futT1Px':
          return compareNullable(a.futT1Px, b.futT1Px, dir);
        case 'futT2Px':
          return compareNullable(a.futT2Px, b.futT2Px, dir);
        case 'futT3Px':
          return compareNullable(a.futT3Px, b.futT3Px, dir);
        case 'futPeakPx':
          return compareNullable(a.futPeakPx, b.futPeakPx, dir);
        case 'futClosePx':
          return compareNullable(a.futClosePx, b.futClosePx, dir);
        case 'futNetPnlPerLotInr':
          return compareNullable(a.futNetPnlPerLotInr, b.futNetPnlPerLotInr, dir);
        case 'futNetMarginRetPct':
          return compareNullable(a.futNetMarginRetPct, b.futNetMarginRetPct, dir);
        case 'futEstMarginInr':
          return compareNullable(a.futEstMarginInr, b.futEstMarginInr, dir);
        case 'side':
          return compareNullable(a.side, b.side, dir);
        case 'status':
          return compareNullable(a.status, b.status, dir);
        default:
          return 0;
      }
    });
  }, [deskData, search, orbOnly, sideFilter, minStarsFilter, convictionFilter, sessionFilter, sectorFilter, gradeFilter, regimeOnly, deskSort, futUnit]);

  const exportDeskCsv = () => {
    const headers = [
      'Ticker',
      'Sector',
      'Timeframe',
      'Side',
      'EntryDateIST',
      'EntryTimeIST',
      'Stars',
      'Signal',
      'ConvictionTier',
      'Size',
      'IntelScore',
      'VGM',
      'RRG',
      'OI',
      'ORBConfluence',
      'EntrySpot',
      'CurrSpot',
      'EntryOpt',
      'CurrOpt',
      'CurrGainPct',
      'PeakGainPct',
      'FutContract',
      'FutLotSize',
      'FutEstMarginINR',
      'EntryFut',
      'SL_Fut',
      'T1_Fut',
      'T1_Hit',
      'T2_Fut',
      'T2_Hit',
      'T3_Fut',
      'T3_Hit',
      'PeakFut',
      'PeakTimeIST',
      'CloseFut',
      'CurrFut',
      'FutCurrRawPct',
      'FutPeakRawPct',
      'FutMarginCurrPct',
      'FutMarginPeakPct',
      'FutChargesINR',
      'FutNetPnlPerLotINR',
      'FutNetRoMPct',
      'FutMfeCapturePct',
      'FutBasisPct',
      'FutEntryOiBuildup',
      'FutStatus',
      'Status',
      'DefaultSLPct',
      'TargetLadder',
    ];
    const lines = sortedDeskRows.map((s) =>
      [
        s.ticker,
        `"${(s.sector || '').replace(/"/g, '""')}"`,
        s.timeframe,
        s.side,
        s.entryDateIst,
        s.entryTimeIst,
        s.stars,
        s.entrySignal,
        s.convictionTier,
        s.sizingMultiplier,
        s.intelScore,
        s.vgmGrade ?? '',
        s.rrgQuadrant ?? '',
        s.oiBuildup ?? '',
        s.altronConfluence ? 'YES' : 'NO',
        s.entrySpotPrice,
        s.currentSpotPrice,
        s.entryOptionPrice ?? '',
        s.currentOptionPrice ?? '',
        s.optionCurrentGainPct ?? '',
        s.peakOptionGainPct ?? '',
        s.futures?.contractKey ?? '',
        s.futures?.lotSize ?? '',
        s.futures?.estMarginInr ?? '',
        s.futures?.entryFutPrice ?? '',
        s.futures?.slFutPrice ?? '',
        s.futures?.t1FutPrice ?? '',
        s.futures?.t1Hit ? '1' : '0',
        s.futures?.t2FutPrice ?? '',
        s.futures?.t2Hit ? '1' : '0',
        s.futures?.t3FutPrice ?? '',
        s.futures?.t3Hit ? '1' : '0',
        s.futures?.peakFutPrice ?? '',
        s.futures?.peakFutTimeIst ?? '',
        s.futures?.closingFutPrice ?? '',
        s.futures?.currentFutPrice ?? '',
        s.futures?.futCurrentGainPct ?? '',
        s.futures?.futPeakGainPct ?? '',
        s.futures?.futMarginCurrentPct ?? '',
        s.futures?.futMarginPeakPct ?? '',
        s.futures?.chargesInr ?? '',
        s.futures?.netPnlPerLotInr ?? '',
        s.futures?.netMarginRetPct ?? '',
        s.futures?.mfeCapturePct ?? '',
        s.futures?.entryBasisPct ?? '',
        s.futures?.entryOiBuildup ?? '',
        s.futures?.futPriceStatus ?? 'N_A',
        s.status,
        s.defaultSlPct ?? '',
        (s.targetLadder ?? []).join('/'),
      ].join(',')
    );
    const blob = new Blob([[headers.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vectoredge_edge_desk_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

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
    <div className="space-y-1.5">
      {/* Top Cockpit Header + 3-Tier Refresh Toolbar */}
      <div className="rounded-lg border border-nv-border bg-nv-surface px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1.5">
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
          {formatRelativeAge(deskData?.summary.latestUpdatedAtIso) && (
            <span className="text-[10px] px-2 py-0.5 rounded-full border border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-mono">
              Updated {formatRelativeAge(deskData?.summary.latestUpdatedAtIso)}
            </span>
          )}
          {/* Top-Level 2-Mode Dashboard Switch: Options Mode | Futures Mode */}
          {subTab === 'DESK' && (
            <div className="inline-flex rounded-lg border-2 border-indigo-600/40 bg-nv-canvas p-0.5 text-[11px] font-bold ml-1">
              <button
                type="button"
                data-testid="desk-mode-options"
                onClick={() => handleDeskMode('OPTIONS')}
                className={`px-3 py-1 rounded-md cursor-pointer transition-colors ${
                  deskMode === 'OPTIONS'
                    ? 'bg-emerald-600 dark:bg-emerald-500 text-white shadow-sm'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Options Mode
              </button>
              <button
                type="button"
                data-testid="desk-mode-futures"
                onClick={() => handleDeskMode('FUTURES')}
                className={`px-3 py-1 rounded-md cursor-pointer transition-colors ${
                  deskMode === 'FUTURES'
                    ? 'bg-sky-600 dark:bg-sky-500 text-white shadow-sm'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Futures Mode
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { id: 'DESK', label: "Today's Edge", icon: Layers },
              { id: 'JOURNAL', label: 'Quant Journal', icon: TrendingUp },
              { id: 'FUTURES', label: 'Futures Desk', icon: Database },
              { id: 'H2H', label: 'Lab & H2H', icon: BarChart3 },
              { id: 'BRIEF', label: 'Morning / EOD Brief', icon: Sun },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active =
              t.id === 'H2H' ? subTab === 'H2H' || subTab === 'SL' : subTab === t.id;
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
          <span
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
            title="Auto-Pilot controls are unified under Portfolio → Algo & Auto-Pilot"
          >
            <Sparkles className="w-3 h-3" />
            Auto-Pilot → Portfolio
          </span>
        </div>
      </div>

      {(subTab === 'H2H' || subTab === 'SL') && (
        <div className="flex items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setSubTab('H2H')}
            className={`px-2.5 py-1 rounded border font-medium cursor-pointer ${
              subTab === 'H2H'
                ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 border-indigo-500/40'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
            }`}
          >
            {BRAND.engines.orb.name} vs {BRAND.engines.momentum.name}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('SL')}
            className={`px-2.5 py-1 rounded border font-medium cursor-pointer ${
              subTab === 'SL'
                ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 border-indigo-500/40'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
            }`}
          >
            Stop-Loss Lab
          </button>
        </div>
      )}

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
        <a
          href="/api/hilega-milega/lifecycle/export-csv"
          download
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-600/35 dark:border-emerald-400/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200 font-semibold hover:bg-emerald-500/20 cursor-pointer"
          title="Download ALL trades (OPEN + CLOSED, all timeframes & columns) from SQLite as CSV for offline analysis"
        >
          <Download className="w-3.5 h-3.5" />
          Export All Trades (CSV)
        </a>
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
          onClick={() => void handleToggleBackfill()}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-semibold cursor-pointer ${
            backfillStatus?.running
              ? 'border-rose-600/40 dark:border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              : 'border-amber-600/40 dark:border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
          }`}
          title="Background polite backfill for all unvalidated / cleared AWAITING_QUOTE trades using shared cache + 429 auto-pause"
        >
          <Database className={`w-3.5 h-3.5 ${backfillStatus?.running ? 'animate-pulse' : ''}`} />
          {backfillStatus?.running
            ? `Stop Backfill (${backfillStatus.processed}/${backfillStatus.totalPending})`
            : `Backfill Missing (${timeframe})`}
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

        {backfillStatus?.running && (
          <span
            className={`px-2 py-0.5 rounded border text-[11px] font-mono ${
              backfillStatus.rateLimited ? TONE_CLASSES.caution : TONE_CLASSES.neutral
            }`}
          >
            {backfillStatus.rateLimited
              ? `429 paused · ${backfillStatus.processed}/${backfillStatus.totalPending}`
              : `${backfillStatus.currentTicker ?? '...'} · ${backfillStatus.quotedLive} live · ${backfillStatus.cacheHits} cached`}
          </span>
        )}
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
          {deskData?.summary.latestRegime && deskData.summary.latestRegime.label !== 'UNKNOWN' && (
            <div
              className={`rounded-lg border px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                deskData.summary.latestRegime.label === 'BULLISH'
                  ? TONE_CLASSES.bull
                  : deskData.summary.latestRegime.label === 'BEARISH'
                  ? TONE_CLASSES.bear
                  : TONE_CLASSES.neutral
              }`}
            >
              <span>
                <strong>Live Intraday Regime ({deskData.summary.latestRegime.dateIst} {deskData.summary.latestRegime.timeIst} IST):</strong>{' '}
                <strong>{deskData.summary.latestRegime.pctGreen?.toFixed(1)}%</strong> F&amp;O green →{' '}
                <strong>{deskData.summary.latestRegime.label}</strong> tape.{' '}
                {deskData.summary.latestRegime.preferredSide !== 'BOTH'
                  ? `Prefer ${deskData.summary.latestRegime.preferredSide} setups; counter-regime trades are downgraded from A++.`
                  : 'Mixed tape — demand extra RVOL & ORB ✓ confluence.'}
              </span>
              <span className="font-mono font-bold">
                Apex A++ Ready: {deskData.summary.apexPpCount ?? 0}
              </span>
            </div>
          )}

          {deskData && deskMode === 'FUTURES' && (
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 tabular-nums">
              <div className="rounded-lg border border-sky-600/35 bg-sky-500/10 p-2.5">
                <div className="text-[10px] text-sky-700 dark:text-sky-300 uppercase font-semibold">LIVE FUT</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.futLiveCount ?? 0}</div>
                <div className="text-[10px] text-nv-ink-muted">Near-month real bars</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] text-nv-ink-muted uppercase">Avg Margin / Lot</div>
                <div className="text-lg font-bold text-nv-ink">
                  {deskData.summary.futAvgMarginInr ? `₹${(deskData.summary.futAvgMarginInr / 1000).toFixed(0)}k` : '—'}
                </div>
                <div className="text-[10px] text-nv-ink-muted">NRML est. capital</div>
              </div>
              <div className="rounded-lg border border-indigo-600/30 bg-indigo-500/10 p-2.5">
                <div className="text-[10px] text-indigo-700 dark:text-indigo-200 uppercase font-semibold">T1 / T2 / T3 Hit</div>
                <div className="text-base font-bold font-mono text-nv-ink">
                  {deskData.summary.futT1HitRatePct ?? 0}/{deskData.summary.futT2HitRatePct ?? 0}/{deskData.summary.futT3HitRatePct ?? 0}%
                </div>
                <div className="text-[10px] text-nv-ink-muted">Before SL</div>
              </div>
              <div className="rounded-lg border border-emerald-600/30 bg-emerald-500/10 p-2.5">
                <div className="text-[10px] text-emerald-700 dark:text-emerald-300 uppercase font-semibold">Avg Peak %</div>
                <div className="text-lg font-bold text-nv-ink">
                  {deskData.summary.avgFutPeakPct != null ? `+${deskData.summary.avgFutPeakPct.toFixed(2)}%` : '—'}
                </div>
                <div className="text-[10px] text-nv-ink-muted">Curr: {(deskData.summary.avgFutCurrPct ?? 0) > 0 ? '+' : ''}{(deskData.summary.avgFutCurrPct ?? 0).toFixed(2)}%</div>
              </div>
              <div className="rounded-lg border border-amber-600/30 bg-amber-500/10 p-2.5">
                <div className="text-[10px] text-amber-800 dark:text-amber-300 uppercase font-semibold">MFE Capture</div>
                <div className="text-lg font-bold text-nv-ink">
                  {deskData.summary.futAvgMfeCapturePct != null ? `${deskData.summary.futAvgMfeCapturePct.toFixed(1)}%` : '—'}
                </div>
                <div className="text-[10px] text-nv-ink-muted">Avg cost ₹{deskData.summary.futAvgChargesInr ?? 0}</div>
              </div>
              <div className={`rounded-lg border p-2.5 ${(deskData.summary.futTotalNetPnlInr ?? 0) >= 0 ? 'border-emerald-600/35 bg-emerald-500/10' : 'border-rose-600/35 bg-rose-500/10'}`}>
                <div className="text-[10px] uppercase font-semibold text-nv-ink-muted">Total Net ₹ (1 Lot)</div>
                <div className={`text-base font-bold font-mono ${(deskData.summary.futTotalNetPnlInr ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                  {(deskData.summary.futTotalNetPnlInr ?? 0) >= 0 ? '+' : '-'}₹{Math.abs(deskData.summary.futTotalNetPnlInr ?? 0).toLocaleString('en-IN')}
                </div>
                <div className="text-[10px] text-nv-ink-muted">After NSE taxes</div>
              </div>
            </div>
          )}

          {deskData && deskMode === 'OPTIONS' && (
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

          {/* Compact Sector Flow Strip */}
          {deskData?.summary.sectorBias && deskData.summary.sectorBias.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
              <span className="text-[10px] uppercase font-bold text-nv-ink-muted mr-1">Sector Flow:</span>
              {deskData.summary.sectorBias.map((sb) => {
                const active = sectorFilter === sb.sector;
                return (
                  <button
                    key={sb.sector}
                    type="button"
                    onClick={() => setSectorFilter(active ? 'ALL' : sb.sector)}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border font-mono cursor-pointer transition-colors ${
                      active
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-nv-border bg-nv-surface text-nv-ink-2 hover:border-indigo-500/40'
                    }`}
                  >
                    <span className="truncate max-w-[130px] font-sans font-semibold">{sb.sector}</span>
                    <span className={active ? 'text-emerald-200' : 'text-emerald-700 dark:text-emerald-300 font-bold'}>
                      {sb.longCount}L
                    </span>
                    <span className={active ? 'text-rose-200' : 'text-rose-700 dark:text-rose-300 font-bold'}>
                      {sb.shortCount}S
                    </span>
                  </button>
                );
              })}
              {sectorFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setSectorFilter('ALL')}
                  className="px-2 py-0.5 rounded-full border border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                >
                  Clear Sector
                </button>
              )}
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
                className="pl-7 pr-2 py-1 rounded-lg bg-nv-surface border border-nv-border text-nv-ink w-36"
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
              <option value="ALL">All TFs</option>
              <option value="15m">15m</option>
              <option value="1h">1H</option>
              <option value="1d">1D</option>
              <option value="1w">1W</option>
            </select>
            <select
              value={sideFilter}
              onChange={(e) => setSideFilter(e.target.value as 'ALL' | 'LONG' | 'SHORT')}
              aria-label="Side filter"
              className="px-2 py-1 rounded-lg bg-nv-surface border border-nv-border text-nv-ink"
            >
              <option value="ALL">All Sides</option>
              <option value="LONG">Long / CE</option>
              <option value="SHORT">Short / PE</option>
            </select>
            <select
              value={minStarsFilter}
              onChange={(e) => setMinStarsFilter(e.target.value as 'ALL' | '5' | '6')}
              aria-label="Minimum stars filter"
              className="px-2 py-1 rounded-lg bg-nv-surface border border-nv-border text-nv-ink font-mono"
            >
              <option value="ALL">All Stars</option>
              <option value="5">5★+</option>
              <option value="6">6★+</option>
            </select>
            <select
              value={convictionFilter}
              onChange={(e) => setConvictionFilter(e.target.value)}
              aria-label="Conviction filter"
              className="px-2 py-1 rounded-lg bg-nv-surface border border-nv-border text-nv-ink"
            >
              <option value="ALL">All Tiers</option>
              <option value="DOUBLE_ALIGNED_PLUS">Edge Triple</option>
              <option value="ALIGNED">Aligned</option>
              <option value="SECTOR_RIDE">Sector Ride</option>
              <option value="CONTRARIAN_TURN">Contrarian</option>
              <option value="CONFLICT">Conflict</option>
            </select>
            <select
              value={sessionFilter}
              onChange={(e) => setSessionFilter(e.target.value as 'ALL' | 'BEFORE_1330' | 'BTST_WATCH')}
              aria-label="Session filter"
              className="px-2 py-1 rounded-lg bg-nv-surface border border-nv-border text-nv-ink font-mono"
            >
              <option value="ALL">All Windows</option>
              <option value="BEFORE_1330">&lt; 13:30 IST</option>
              <option value="BTST_WATCH">BTST Watch</option>
            </select>
            {(['ALL', '1.5x', '1.0x', '0.5x', 'SKIP'] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setSizingFilter(sz)}
                className={`px-2 py-1 rounded-lg border font-bold cursor-pointer ${
                  sizingFilter === sz
                    ? 'bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600'
                    : 'bg-nv-surface text-nv-ink-2 border-nv-border'
                }`}
              >
                {sz === 'ALL' ? 'All Sizes' : sz}
              </button>
            ))}
            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value as 'ALL' | 'APPP_ULTRA' | 'APPP' | 'APP' | 'AP_PLUS')}
              aria-label="Apex Grade filter"
              className="px-2 py-1 rounded-lg bg-nv-surface border border-nv-border text-nv-ink font-mono font-bold"
            >
              <option value="ALL">All Grades</option>
              <option value="APPP">👑 A+++ Crown Jewel</option>
              <option value="APPP_ULTRA">👑 A+++ Ultra</option>
              <option value="APP">A++ Only (80%+)</option>
              <option value="AP_PLUS">A+ &amp; A++</option>
            </select>
            <button
              type="button"
              onClick={() => setRegimeOnly((v) => !v)}
              className={`px-2 py-1 rounded-lg border font-bold cursor-pointer ${
                regimeOnly ? TONE_CLASSES.bull : 'bg-nv-surface text-nv-ink-2 border-nv-border'
              }`}
            >
              Regime Aligned
            </button>
            <button
              type="button"
              onClick={() => setOrbOnly((v) => !v)}
              className={`px-2 py-1 rounded-lg border font-bold cursor-pointer ${
                orbOnly ? TONE_CLASSES.apex : 'bg-nv-surface text-nv-ink-2 border-nv-border'
              }`}
            >
              {BRAND.engines.orb.badge} Only
            </button>
            {deskMode === 'FUTURES' && (() => {
              const tfKey = normalizeJournalTimeframe(timeframe === 'ALL' ? '15m' : timeframe);
              return (
                <>
                  <div className="inline-flex rounded-lg border border-nv-border bg-nv-canvas p-0.5 text-[10.5px] font-mono">
                    {([
                      { id: 'PERCENT', label: 'Flat %' },
                      { id: 'R_MULTIPLE', label: '1R/2R/3R' },
                    ] as const).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setFutTargetMode(m.id)}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          futTargetMode === m.id ? 'bg-sky-600 text-white' : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  {futTargetMode === 'PERCENT' &&
                    FUT_TARGET_PRESETS_BY_TF[tfKey].map((preset) => {
                      const active =
                        futTargets[0] === preset[0] && futTargets[1] === preset[1] && futTargets[2] === preset[2];
                      return (
                        <button
                          key={preset.join('/')}
                          type="button"
                          onClick={() => {
                            setFutTargets([...preset] as TargetTriple);
                            setFutSlPct(FUT_DEFAULT_SL_BY_TF[tfKey]);
                          }}
                          className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold cursor-pointer ${
                            active ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-nv-border bg-nv-canvas text-nv-ink-2'
                          }`}
                        >
                          {preset.join('/')}%
                        </button>
                      );
                    })}
                  <div className="inline-flex rounded-lg border border-nv-border bg-nv-canvas p-0.5 text-[10.5px] font-mono">
                    {(['RAW', 'ROM'] as const).map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setFutUnit(u)}
                        className={`px-1.5 py-0.5 rounded font-bold cursor-pointer ${
                          futUnit === u ? 'bg-emerald-600 text-white' : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        {u === 'RAW' ? 'Raw%' : 'RoM%'}
                      </button>
                    ))}
                  </div>
                </>
              );
            })()}
            <button
              type="button"
              onClick={exportDeskCsv}
              disabled={sortedDeskRows.length === 0}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-nv-border bg-nv-surface text-nv-ink-2 hover:text-nv-ink cursor-pointer disabled:opacity-40"
              title="Export filtered rows to CSV"
            >
              <Download className="w-3 h-3" />
              CSV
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
                {deskMode === 'OPTIONS' ? (
                  <tr>
                    <SortableTh label="Stock" sortKey="ticker" sort={deskSort} onSort={onDeskSort} defaultDir="asc" className="px-3" />
                    <SortableTh label="TF" sortKey="timeframe" sort={deskSort} onSort={onDeskSort} defaultDir="asc" />
                    <SortableTh label="Entry Time" sortKey="entryTimestampMs" sort={deskSort} onSort={onDeskSort} />
                    <SortableTh label="Stars" sortKey="stars" sort={deskSort} onSort={onDeskSort} align="center" />
                    <SortableTh label="Setup" sortKey="entrySignal" sort={deskSort} onSort={onDeskSort} defaultDir="asc" />
                    <SortableTh label="Apex" sortKey="apexScore" sort={deskSort} onSort={onDeskSort} align="center" />
                    <SortableTh label="Size" sortKey="sizing" sort={deskSort} onSort={onDeskSort} />
                    <SortableTh label="Score" sortKey="intelScore" sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label="Curr %" sortKey="optionCurrentGainPct" sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label="Peak %" sortKey="peakOptionGainPct" sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label="Status" sortKey="status" sort={deskSort} onSort={onDeskSort} defaultDir="asc" />
                    <th className="px-3 py-2 text-right uppercase text-nv-ink-muted">Action</th>
                  </tr>
                ) : (
                  <tr>
                    <SortableTh label="Stock" sortKey="ticker" sort={deskSort} onSort={onDeskSort} defaultDir="asc" className="px-3 sticky left-0 z-10 bg-nv-canvas" />
                    <SortableTh label="Entry Time" sortKey="entryTimestampMs" sort={deskSort} onSort={onDeskSort} />
                    <SortableTh label="Side" sortKey="side" sort={deskSort} onSort={onDeskSort} defaultDir="asc" />
                    <SortableTh label="Lot" sortKey="futLotSize" sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label="Entry FUT" sortKey="futEntryPx" sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label="T1 Price" sortKey="futT1Px" sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label="T2 Price" sortKey="futT2Px" sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label="T3 Price" sortKey="futT3Px" sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label="Peak FUT" sortKey="futPeakPx" sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label="Close FUT" sortKey="futClosePx" sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label="Net ₹/Lot" sortKey="futNetPnlPerLotInr" sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label={futUnit === 'ROM' ? 'Net RoM%' : 'Raw %'} sortKey={futUnit === 'ROM' ? 'futNetMarginRetPct' : 'futCurrPct'} sort={deskSort} onSort={onDeskSort} align="right" />
                    <SortableTh label="Margin ₹" sortKey="futEstMarginInr" sort={deskSort} onSort={onDeskSort} align="right" />
                    <th className="px-3 py-2 text-right uppercase text-nv-ink-muted">Action</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {sortedDeskRows.length === 0 ? (
                  <tr>
                    <td colSpan={deskMode === 'FUTURES' ? 14 : 12} className="px-4 py-8 text-center text-nv-ink-muted">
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
                    const isExpanded = expandedId === s.id;
                    const [t1, t2, t3] = s.targetLadder ?? [10, 20, 30];
                    const defSl = s.defaultSlPct ?? 12;
                    return (
                      <React.Fragment key={s.id}>
                      <tr className={`border-b border-nv-border/50 hover:bg-nv-canvas/50 ${isExpanded ? 'bg-indigo-500/5' : ''}`}>
                        {deskMode === 'OPTIONS' ? (
                        <>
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
                        <td className="px-2 py-2 text-center font-mono">
                          <span
                            title={`Passed: ${(s.passedGates ?? []).join(', ') || 'None'}\nFailed: ${(s.failedGates ?? []).join(', ') || 'None'}\nStage: ${s.stage ?? '—'} · Ext: ${s.extFromEma20Atr ?? '—'} ATR · 3d OI: ${s.prior3dOiChgPct ?? '—'}% · Live VGM: ${s.vgmGrade ?? '—'}${s.isCrownJewel ? `\nA+++ ${s.isCrownJewelUltra ? 'ULTRA' : 'BALANCED'}: ${(s.crownJewelReasons ?? []).join(', ')}` : ''}`}
                            className={`inline-flex flex-col items-center px-1.5 py-0.5 rounded border text-[9.5px] font-bold leading-tight ${
                              s.isCrownJewel
                                ? 'border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                : APEX_GRADE_STYLE[s.apexGrade ?? 'B']
                            }`}
                          >
                            <span>{s.isCrownJewelUltra ? 'A+++U' : s.isCrownJewel ? 'A+++' : s.apexGrade ?? 'B'}</span>
                            <span className="text-[8.5px] opacity-80">{s.apexScore ?? 0}</span>
                          </span>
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
                            <span
                              className="inline-block px-1.5 py-0.5 rounded border border-amber-600/30 dark:border-amber-500/35 bg-amber-500/10 text-[9px] font-semibold text-amber-800 dark:text-amber-200 cursor-help"
                              title={
                                s.optionQuoteReason === 'REPRICE_TAINTED_CROSS_DAY'
                                  ? 'Cleared cross-day price — click Backfill Missing to re-fetch true same-day 15m option bars.'
                                  : s.optionQuoteReason === 'REPRICE_MISSING_ENTRY_DAY'
                                  ? 'Cleared prior-day flat price — click Backfill Missing to fetch true entry-day option bars.'
                                  : s.optionQuoteReason === 'NO_TRADES_ON_STRIKE'
                                  ? 'No broker trades recorded on this strike/day.'
                                  : s.optionQuoteReason || 'Awaiting validated broker option bars.'
                              }
                            >
                              {s.optionQuoteReason?.startsWith('REPRICE_')
                                ? 'Re-sync'
                                : s.optionQuoteReason === 'NO_TRADES_ON_STRIKE'
                                ? 'No Bars'
                                : 'Pending'}
                            </span>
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
                        </>
                        ) : (() => {
                          const f = s.futures;
                          const renderT = (
                            label: string,
                            px: number | null | undefined,
                            hit?: boolean,
                            after?: boolean,
                            dateIst?: string | null,
                            timeIst?: string | null
                          ) => {
                            const stamp = hit || after ? formatFutHitStamp(dateIst, timeIst, s.entryDateIst) : null;
                            const tip =
                              f?.futPriceStatus === 'LIVE' && px != null
                                ? buildTargetHitTooltip({
                                    label,
                                    px,
                                    hit,
                                    after,
                                    dateIst,
                                    timeIst,
                                    stopDateIst: f.stopHitDateIst,
                                    stopTimeIst: f.stopHitTimeIst,
                                    closingReason: f.closingReason,
                                  })
                                : undefined;
                            return (
                              <td className="px-2 py-2 text-right font-mono whitespace-nowrap" title={tip}>
                                {f?.futPriceStatus === 'LIVE' && px != null ? (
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
                                  <span className="text-nv-ink-muted">—</span>
                                )}
                              </td>
                            );
                          };
                          return (
                            <>
                              <td className="px-3 py-2 sticky left-0 z-10 bg-nv-surface">
                                <div className="font-bold text-nv-ink font-mono">{s.ticker}</div>
                                <div className="text-[9.5px] text-nv-ink-muted whitespace-nowrap">
                                  {s.timeframe.toUpperCase()} · {f?.dteAtEntry != null ? `${f.dteAtEntry}d DTE` : s.sector}
                                </div>
                              </td>
                              <td className="px-2 py-2 font-mono text-[10.5px] text-nv-ink-2 whitespace-nowrap">
                                <div>{s.entryDateIst}</div>
                                <div className="text-[9.5px] text-nv-ink-muted">{s.entryTimeIst} IST</div>
                              </td>
                              <td className="px-2 py-2 whitespace-nowrap">
                                <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${s.side === 'LONG' ? TONE_CLASSES.bull : TONE_CLASSES.bear}`}>
                                  {s.side}
                                </span>
                                <div className="text-[9px] text-nv-ink-muted mt-0.5">{s.stars}★ · {s.apexGrade}</div>
                              </td>
                              <td className="px-2 py-2 text-right font-mono font-bold text-nv-ink">{f?.lotSize ?? '—'}</td>
                              <td className="px-2 py-2 text-right font-mono whitespace-nowrap">
                                {f?.entryFutPrice != null ? (
                                  <div className="leading-tight">
                                    <div className="font-semibold text-nv-ink">₹{f.entryFutPrice.toFixed(1)}</div>
                                    <div className="text-[8.5px] text-nv-ink-muted">
                                      {f.entryBasisPct != null ? `B ${f.entryBasisPct > 0 ? '+' : ''}${f.entryBasisPct.toFixed(2)}%` : ''}
                                    </div>
                                  </div>
                                ) : '—'}
                              </td>
                              {renderT('T1', f?.t1FutPrice, f?.t1Hit, f?.t1TouchedAfter, f?.t1HitDateIst, f?.t1HitTimeIst)}
                              {renderT('T2', f?.t2FutPrice, f?.t2Hit, f?.t2TouchedAfter, f?.t2HitDateIst, f?.t2HitTimeIst)}
                              {renderT('T3', f?.t3FutPrice, f?.t3Hit, f?.t3TouchedAfter, f?.t3HitDateIst, f?.t3HitTimeIst)}
                              <td className="px-2 py-2 text-right font-mono whitespace-nowrap">
                                {f?.peakFutPrice != null ? (
                                  <div className="leading-tight">
                                    <div className="text-emerald-700 dark:text-emerald-300 font-bold">₹{f.peakFutPrice.toFixed(1)}</div>
                                    <div className="text-[9px] text-nv-ink-muted">
                                      +{(f.futPeakGainPct ?? 0).toFixed(2)}%
                                      {formatFutHitStamp(f.peakFutDateIst, f.peakFutTimeIst, s.entryDateIst)
                                        ? ` · ${formatFutHitStamp(f.peakFutDateIst, f.peakFutTimeIst, s.entryDateIst)}`
                                        : ''}
                                    </div>
                                  </div>
                                ) : '—'}
                              </td>
                              <td className="px-2 py-2 text-right font-mono whitespace-nowrap">
                                {f?.closingFutPrice != null ? (
                                  <div className="leading-tight">
                                    <div className="font-bold text-nv-ink">₹{f.closingFutPrice.toFixed(1)}</div>
                                    <div className={`text-[9px] ${(f.futCurrentGainPct ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                                      {(f.futCurrentGainPct ?? 0) > 0 ? '+' : ''}{(f.futCurrentGainPct ?? 0).toFixed(2)}%
                                    </div>
                                  </div>
                                ) : '—'}
                              </td>
                              <td className={`px-2 py-2 text-right font-mono font-bold whitespace-nowrap ${(f?.netPnlPerLotInr ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                                {f?.netPnlPerLotInr != null
                                  ? `${f.netPnlPerLotInr >= 0 ? '+' : '-'}₹${Math.abs(Math.round(f.netPnlPerLotInr)).toLocaleString('en-IN')}`
                                  : '—'}
                                {f?.mfeCapturePct != null && (
                                  <div className="text-[8.5px] font-normal text-nv-ink-muted">Cap {f.mfeCapturePct.toFixed(0)}%</div>
                                )}
                              </td>
                              <td className={`px-2 py-2 text-right font-mono font-bold whitespace-nowrap ${
                                ((futUnit === 'ROM' ? f?.netMarginRetPct : f?.futCurrentGainPct) ?? 0) >= 0
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : 'text-rose-700 dark:text-rose-300'
                              }`}>
                                {futUnit === 'ROM'
                                  ? f?.netMarginRetPct != null
                                    ? `${f.netMarginRetPct > 0 ? '+' : ''}${f.netMarginRetPct.toFixed(1)}%`
                                    : '—'
                                  : f?.futCurrentGainPct != null
                                  ? `${f.futCurrentGainPct > 0 ? '+' : ''}${f.futCurrentGainPct.toFixed(2)}%`
                                  : '—'}
                              </td>
                              <td className="px-2 py-2 text-right font-mono text-nv-ink-2 whitespace-nowrap">
                                {f?.estMarginInr != null ? `₹${(f.estMarginInr / 1000).toFixed(0)}k` : '—'}
                              </td>
                            </>
                          );
                        })()}
                        <td className="px-3 py-2 text-right space-x-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : s.id)}
                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-bold cursor-pointer ${
                              isExpanded
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-indigo-600/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-200'
                            }`}
                          >
                            Plan
                            {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </button>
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
                      {isExpanded && (
                        <tr className="border-b border-nv-border bg-nv-canvas/80">
                          <td colSpan={deskMode === 'FUTURES' ? 14 : 12} className="p-3">
                            <div className="grid md:grid-cols-4 gap-2.5 text-[11px]">
                              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5 space-y-1">
                                <div className="font-bold text-nv-ink flex items-center justify-between">
                                  <span>Apex A++ Quality Gates ({s.apexScore ?? 0}/100)</span>
                                  <span className={`px-1.5 py-0 rounded border text-[9.5px] font-mono font-bold ${APEX_GRADE_STYLE[s.apexGrade ?? 'B']}`}>
                                    {s.apexGrade ?? 'B'}
                                  </span>
                                </div>
                                <div className="font-mono text-[10px] space-y-0.5">
                                  <div>
                                    RVOL: <strong className="text-nv-ink">{s.rvol != null ? `${s.rvol.toFixed(1)}×` : '—'}</strong> · VRP:{' '}
                                    <strong className={s.vrpPct != null && s.vrpPct < 5 ? 'text-emerald-700 dark:text-emerald-300' : 'text-nv-ink'}>
                                      {s.vrpPct != null ? `${s.vrpPct > 0 ? '+' : ''}${s.vrpPct.toFixed(1)}%` : '—'}
                                    </strong>{' '}
                                    · Breadth: <strong className="text-nv-ink">{s.liveBreadthPct != null ? `${s.liveBreadthPct.toFixed(0)}%` : '—'}</strong>
                                  </div>
                                  {(s.passedGates ?? []).length > 0 && (
                                    <div className="text-emerald-700 dark:text-emerald-300">
                                      ✅ {(s.passedGates ?? []).join(' · ')}
                                    </div>
                                  )}
                                  {(s.failedGates ?? []).length > 0 && (
                                    <div className="text-rose-700 dark:text-rose-300">
                                      ❌ {(s.failedGates ?? []).join(' · ')}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5 space-y-1">
                                <div className="font-bold text-nv-ink">Calibrated Execution Plan ({s.timeframe.toUpperCase()})</div>
                                <div className="font-mono text-nv-ink-2 space-y-0.5">
                                  <div>Rec SL: <strong className="text-rose-700 dark:text-rose-300">-{s.recommendedSlPct ?? defSl}%</strong> · Targets: <strong className="text-emerald-700 dark:text-emerald-300">+{t1}% / +{t2}% / +{t3}%</strong></div>
                                  <div>Spot: ₹{s.entrySpotPrice.toFixed(2)} → ₹{s.currentSpotPrice.toFixed(2)}</div>
                                  <div>Option: {s.entryOptionPrice != null ? `₹${s.entryOptionPrice.toFixed(2)} → ₹${(s.currentOptionPrice ?? s.entryOptionPrice).toFixed(2)}` : 'Pending broker mark'}</div>
                                </div>
                              </div>
                              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5 space-y-1">
                                <div className="font-bold text-nv-ink flex items-center justify-between">
                                  <span>Near-Month Futures</span>
                                  {s.futures?.futPriceStatus === 'LIVE' && s.optionCurrentGainPct != null && s.futures.futMarginCurrentPct != null && (
                                    <span className={`px-1.5 py-0 rounded border text-[9px] font-mono font-bold ${
                                      s.futures.futMarginCurrentPct > s.optionCurrentGainPct ? TONE_CLASSES.tailwind : TONE_CLASSES.apex
                                    }`}>
                                      {s.futures.futMarginCurrentPct > s.optionCurrentGainPct ? 'FUT Cleaner' : 'OPT Higher'}
                                    </span>
                                  )}
                                </div>
                                {s.futures?.futPriceStatus === 'LIVE' ? (
                                  <div className="font-mono text-[10px] text-nv-ink-2 space-y-1.5">
                                    <div>
                                      {s.futures.tradingSymbol ?? s.futures.contractKey} · Lot <strong>{s.futures.lotSize}</strong> · Mgn <strong>{s.futures.estMarginInr ? `₹${Math.round(s.futures.estMarginInr).toLocaleString('en-IN')}` : `${s.futures.marginPct}%`}</strong>
                                    </div>
                                    <FuturesLadderBar
                                      side={s.side}
                                      slPx={s.futures.slFutPrice}
                                      entryPx={s.futures.entryFutPrice}
                                      t1Px={s.futures.t1FutPrice}
                                      t2Px={s.futures.t2FutPrice}
                                      t3Px={s.futures.t3FutPrice}
                                      peakPx={s.futures.peakFutPrice}
                                      closePx={s.futures.closingFutPrice}
                                      t1Hit={s.futures.t1Hit}
                                      t2Hit={s.futures.t2Hit}
                                      t3Hit={s.futures.t3Hit}
                                      slHit={s.futures.slHit}
                                    />
                                    <div>
                                      Cost <strong>−₹{s.futures.chargesInr ?? 0}</strong> · Net <strong className={(s.futures.netPnlPerLotInr ?? 0) >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>{s.futures.netPnlPerLotInr != null ? `${s.futures.netPnlPerLotInr >= 0 ? '+' : '-'}₹${Math.abs(Math.round(s.futures.netPnlPerLotInr)).toLocaleString('en-IN')}` : '—'}/lot</strong> · Cap <strong>{s.futures.mfeCapturePct != null ? `${s.futures.mfeCapturePct.toFixed(0)}%` : '—'}</strong>
                                    </div>
                                    <div>
                                      Basis <strong>{s.futures.entryBasisPct != null ? `${s.futures.entryBasisPct > 0 ? '+' : ''}${s.futures.entryBasisPct.toFixed(2)}%` : '—'}</strong> · OI <strong>{s.futures.entryOiBuildup ?? '—'}</strong> · {s.futures.futPnlPerLotInr != null ? `${s.futures.futPnlPerLotInr >= 0 ? '+' : '-'}₹${Math.abs(Math.round(s.futures.futPnlPerLotInr)).toLocaleString('en-IN')}/lot` : '—'}
                                    </div>
                                  </div>
                                ) : (
                                  <div className="font-mono text-[10px] text-nv-ink-muted">
                                    {s.futures?.futPriceStatus === 'AWAITING_FUT_BARS'
                                      ? `Awaiting real Futures bars (${s.futures.futQuoteReason ?? 'sync pending'})`
                                      : 'Cash-only symbol (no active NSE Futures contract)'}
                                  </div>
                                )}
                              </div>
                              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5 flex flex-col justify-between gap-2">
                                <div className="text-[10.5px] text-nv-ink-muted">
                                  T1 hits → move SL to Breakeven (0%). T2 hits → lock SL at +{t1}%.
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void navigator.clipboard.writeText(buildSetupTelegramText(s));
                                      setCopiedRowId(s.id);
                                      setTimeout(() => setCopiedRowId(null), 1500);
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 dark:bg-indigo-500 text-white font-bold cursor-pointer"
                                  >
                                    {copiedRowId === s.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                    {copiedRowId === s.id ? 'Copied TG Card' : 'Copy TG Card'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setSubTab('AUTO')}
                                    className="px-2.5 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 font-semibold cursor-pointer"
                                  >
                                    Open Auto-Pilot
                                  </button>
                                </div>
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
                  <SortableTh label="Opt Avg Peak" sortKey="avgPeakOptGainPct" sort={convSort} onSort={onConvSort} align="right" />
                  <SortableTh label="FUT Avg Peak" sortKey="avgFutPeakGainPct" sort={convSort} onSort={onConvSort} align="right" />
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
                      <td className="px-2 py-2 text-right font-mono">
                        {c.avgFutPeakGainPct != null ? (
                          <span className={c.avgFutPeakGainPct >= 0 ? 'text-emerald-700 dark:text-emerald-300 font-bold' : 'text-rose-700 dark:text-rose-300 font-bold'}>
                            {c.avgFutPeakGainPct > 0 ? '+' : ''}{c.avgFutPeakGainPct.toFixed(2)}%
                            <span className="ml-1 text-[9px] font-normal text-nv-ink-muted">({c.futLiveCount ?? 0})</span>
                          </span>
                        ) : (
                          <span className="text-nv-ink-muted">—</span>
                        )}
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
                Net Costs
              </label>
              <select
                aria-label="Cost Drag Stress Pct"
                value={costStressPct}
                onChange={(e) => setCostStressPct(Number(e.target.value))}
                disabled={!includeCosts}
                className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink text-xs font-mono cursor-pointer disabled:opacity-40"
              >
                <option value={0.5}>-0.5% (Light)</option>
                <option value={1.0}>-1.0% (Std)</option>
                <option value={1.2}>-1.2% (Real)</option>
                <option value={1.5}>-1.5% (Stress)</option>
              </select>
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
              <select
                aria-label="Exit Split Preset"
                value={slExitSplit}
                onChange={(e) => setSlExitSplit(e.target.value as SlExitSplitPreset)}
                className="px-2.5 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink text-xs font-mono cursor-pointer"
              >
                <option value="EVEN_THIRDS">Split: 33/33/34%</option>
                <option value="FRONT_LOADED">Split: 50/30/20%</option>
                <option value="TWO_STEP">Split: 50/50/0%</option>
                <option value="ALL_AT_T1">Split: 100/0/0%</option>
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
                    <SortableTh label="Avg Win" sortKey="avgWinPct" sort={slSort} onSort={onSlSort} align="right" />
                    <SortableTh label="Avg Loss" sortKey="avgLossPct" sort={slSort} onSort={onSlSort} align="right" />
                    <SortableTh label="Expectancy" sortKey="expectancyPct" sort={slSort} onSort={onSlSort} align="right" />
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
                        <td className="px-2 py-2 text-right font-mono text-emerald-700 dark:text-emerald-300">
                          +{(r.avgWinPct ?? 0).toFixed(2)}%
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-rose-700 dark:text-rose-300">
                          {(r.avgLossPct ?? 0).toFixed(2)}%
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono font-bold ${
                            (r.expectancyPct ?? 0) >= 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {(r.expectancyPct ?? 0) > 0 ? '+' : ''}
                          {(r.expectancyPct ?? 0).toFixed(2)}%
                        </td>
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

          {chronoAudit && (
            <div className="rounded-xl border border-emerald-600/35 bg-nv-surface overflow-x-auto">
              <div className="px-3 py-2 border-b border-nv-border flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-nv-ink">
                    Honest Chronological Audit: Touch +10% vs Real T1-before-SL
                  </span>
                  <span className="text-[10px] font-mono text-nv-ink-muted">
                    n={chronoAudit.matchedContracts.toLocaleString()} real 15m option bar paths · net -{includeCosts ? costStressPct : 0}% drag
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {[12, 15, 20, 25].map((lv) => (
                    <button
                      key={lv}
                      type="button"
                      onClick={() => setChronoSlPct(lv)}
                      className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold cursor-pointer ${
                        chronoSlPct === lv
                          ? 'bg-emerald-600 dark:bg-emerald-500 text-white border-emerald-600'
                          : 'bg-nv-canvas text-nv-ink-2 border-nv-border'
                      }`}
                    >
                      SL -{lv}%
                    </button>
                  ))}
                </div>
              </div>
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                  <tr>
                    <th className="px-3 py-2">Filter Cohort</th>
                    <th className="px-2 py-2 text-right">n</th>
                    <th className="px-2 py-2 text-right">Touch +10%</th>
                    <th className="px-2 py-2 text-right">Real Win% (T1&lt;SL)</th>
                    <th className="px-2 py-2 text-right">SL First %</th>
                    <th className="px-2 py-2 text-right">Avg Net %</th>
                    <th className="px-3 py-2 text-right">Profit Factor</th>
                  </tr>
                </thead>
                <tbody>
                  {chronoAudit.rows.map((cr) => (
                    <tr
                      key={cr.cohort}
                      className={`border-b border-nv-border/50 ${
                        cr.cohort.includes('Apex A++')
                          ? 'bg-emerald-500/15'
                          : cr.isRegimeHint
                          ? 'bg-emerald-500/5'
                          : cr.cohort.includes('Avoid')
                          ? 'bg-rose-500/5'
                          : ''
                      }`}
                    >
                      <td className="px-3 py-2 font-semibold text-nv-ink">{cr.cohort}</td>
                      <td className="px-2 py-2 text-right font-mono text-nv-ink-muted">{cr.n}</td>
                      <td className="px-2 py-2 text-right font-mono text-nv-ink-muted">{cr.touch10Pct.toFixed(1)}%</td>
                      <td
                        className={`px-2 py-2 text-right font-mono font-bold ${
                          cr.realWinPct >= 75
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : cr.realWinPct < 50
                            ? 'text-rose-700 dark:text-rose-300'
                            : 'text-nv-ink'
                        }`}
                      >
                        {cr.realWinPct.toFixed(1)}%
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-rose-700 dark:text-rose-300">
                        {cr.slFirstPct.toFixed(1)}%
                      </td>
                      <td
                        className={`px-2 py-2 text-right font-mono font-bold ${
                          cr.avgNetPct >= 0
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {cr.avgNetPct > 0 ? '+' : ''}
                        {cr.avgNetPct.toFixed(2)}%
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-bold text-nv-ink">
                        {cr.profitFactor.toFixed(2)}
                      </td>
                    </tr>
                  ))}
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
      {subTab === 'JOURNAL' && (
        <EdgeDeskQuantJournalPanel onInspectStock={onInspectStock} onOpenChart={onOpenChart} />
      )}

      {subTab === 'FUTURES' && (
        <FuturesDeskPanel
          engineScope="EDGE_APEX"
          brokerConfig={brokerConfig}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      )}

      {subTab === 'AUTO' && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-5 text-xs text-nv-ink space-y-2">
          <div className="font-semibold text-sm text-emerald-700 dark:text-emerald-300">
            Auto-Pilot has been unified into Portfolio → Algo &amp; Auto-Pilot
          </div>
          <p className="text-nv-ink-muted">
            To prevent duplicate controls or accidental double-arming, all Auto-Pilot presets, Kill Switch, paper ledger, and broker execution now live in one place: <strong>Portfolio &amp; Quant Lab → Algo &amp; Auto-Pilot</strong>.
          </p>
        </div>
      )}
    </div>
  );
};
