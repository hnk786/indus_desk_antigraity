import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  BarChart2,
  Bookmark,
  BookmarkCheck,
  Calculator,
  CandlestickChart,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Crosshair,
  Eye,
  FileText,
  History,
  LayoutGrid,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import {
  computePeerPercentile,
  computeWeightedVgmScore,
  createDefaultVgmFilterState,
  DEFAULT_VGM_WEIGHTS,
  extractStockVgmFactors,
  getStockIntradayRvol,
  getStockSwingRvol,
  isDefaultVgmWeights,
  matchesVgmFilters,
  normalizeVgmWeights,
  percentileToGrade,
} from '../../../server/engines/vgmEngine';
import type {
  Grade,
  InstitutionalDeal,
  MomentumAlignmentTag,
  NlScreenerParseResult,
  NlScreenerPill,
  NlScreenerPillCategory,
  Reg30Disclosure,
  RrgQuadrant,
  SavedCustomScreen,
  StockMfOwnership,
  StockRecord,
  VgmFactorFilterState,
  WatchlistDailySnapshot,
} from '../../types/market';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import {
  computeSectorRankings,
  filterAndSortStocks,
  formatInr,
  formatInrCr,
  formatSignedPct,
  type ScreenerFilters,
  type ScreenerSortKey,
} from '../../utils/analytics';
import {
  applyClientNlPills,
  CLIENT_FIELD_META,
  DEFAULT_NL_PRESETS,
  formatClientPillLabel,
} from '../../utils/nlScreenerClient';
import {
  formatPiotroskiScore,
  getDisplaySector,
  getStockGroup,
  getStockIndustry,
  getStockPiotroskiScore,
} from '../../utils/stockDisplay';
import { getConglomerateProfile } from '../../data/conglomerateRegistry';
import { isNifty50Ticker, isNiftyFnoTicker } from '../../data/nseUniverses';
import {
  buildPlaybookContext,
  PLAYBOOK_BY_ID,
  PLAYBOOK_HORIZON_TAG,
  STRATEGY_PLAYBOOKS,
} from '../../utils/strategyPlaybooks';
import {
  evaluateVgmNearMiss,
  type NearMissDiagnostic,
} from '../../utils/vgmFormulaParser';
import { computeWatchlistDiffs } from '../../utils/watchlistDiffEngine';
import { GradeBadge, SectorBadge } from '../ui/Badges';
import { MethodologyPopover } from '../ui/MethodologyPopover';
import { VgmWeightFilterPanel } from '../ui/VgmWeightFilterPanel';
import { PlaybookPulsePanel } from './PlaybookPulsePanel';
import { StageBreakoutPanel } from './StageBreakoutPanel';
import { Phase4ConvictionStudio } from '../Screener/Phase4ConvictionStudio';
import { ChartPatternScreenerPanel } from '../Screener/ChartPatternScreenerPanel';
import {
  computeMarketStageStructure,
  computeSwingPullbackSetups,
  computeUniverseStageAnalyses,
} from '../../utils/stageAnalysisEngine';

type PhoenixScreenerPresetId =
  | 'NONE'
  | 'HIGH_52W'
  | 'LOW_52W'
  | 'EMA20_PULLBACK'
  | 'PIVOT_55D'
  | 'VOL_SPIKE'
  | 'GROWTH_STAGE2'
  | 'PENNY_MOMENTUM'
  | 'STAGE4_BREAKDOWN';

const PHOENIX_QUICK_PRESETS: Array<{ id: PhoenixScreenerPresetId; label: string; hint: string }> = [
  { id: 'NONE', label: 'All Equities', hint: 'Show all matching equities' },
  { id: 'HIGH_52W', label: '52W High ≤2%', hint: 'Trading within 2% of 52-week high with RS ≥65' },
  { id: 'LOW_52W', label: '52W Low ≤6%', hint: 'Near 52-week lows (within 6%)' },
  { id: 'EMA20_PULLBACK', label: '20-EMA Pullback', hint: 'Stage 2 / 1B leaders pulling back to 20 EMA' },
  { id: 'PIVOT_55D', label: '55D Breakout', hint: 'Confirmed or pending 55-session pivot breakout' },
  { id: 'VOL_SPIKE', label: 'Vol Spike ≥1.8x', hint: 'Session volume ≥ 1.8x 20-day average' },
  { id: 'GROWTH_STAGE2', label: 'Growth 20%+ S2', hint: 'Sales/EPS growth ≥ 20% + Stage 2 + RS ≥ 70' },
  { id: 'PENNY_MOMENTUM', label: 'Under ₹200 Leaders', hint: 'CMP < ₹200 with Stage 2 or RS ≥ 65' },
  { id: 'STAGE4_BREAKDOWN', label: 'Stage 4 Breakdowns', hint: 'Stage 4 downtrends below 150/200 DMA' },
];

interface ScreenerViewProps {
  stocks: StockRecord[];
  initialSector?: string;
  initialMode?: 'SCREENER' | 'STAGE2' | 'PATTERNS' | 'CONVICTION' | 'PULSE';
  onConsumedInitialMode?: () => void;
  stockMfOwnership?: Record<string, StockMfOwnership>;
  deals?: InstitutionalDeal[];
  disclosures?: Reg30Disclosure[];
  brokerConfig?: BrokerConfig;
  onStocksUpdated?: (nextStocks: StockRecord[]) => void;
  vgmFilterState?: VgmFactorFilterState;
  onChangeVgmFilterState?: (next: VgmFactorFilterState) => void;
  savedScreens?: SavedCustomScreen[];
  onSaveCustomScreen?: (screen: SavedCustomScreen) => Promise<void> | void;
  onDeleteCustomScreen?: (screenId: string) => Promise<void> | void;
  onSendToChartsWatchlist?: (name: string, tickers: string[]) => void;
  watchlistSet?: Set<string>;
  onToggleWatchlist?: (ticker: string) => void;
  onQuickChart?: (ticker: string) => void;
  onOpenPositionSizer?: (ticker: string, stopPrice?: number) => void;
  universeScope?: 'NIFTY500' | 'ALL_NSE';
  isLoadingAllNse?: boolean;
  onLoadAllNseUniverse?: () => void;
  onInspectStock: (ticker: string) => void;
  onOpenReport: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onAddToCompare: (ticker: string) => void;
  watchlistSnapshots?: WatchlistDailySnapshot[];
  isBackfillingSnapshots?: boolean;
  onCaptureWatchlistSnapshot?: () => void;
  onRunWatchlistBackfill?: () => void;
}

const GRADES: (Grade | 'ALL')[] = ['ALL', 'A', 'B', 'C', 'D', 'F'];

const GRADE_PILL_ACTIVE: Record<Grade | 'ALL', string> = {
  ALL: 'bg-nv-surface-2 text-nv-ink border-nv-border-strong',
  A: 'bg-nv-positive/20 text-nv-positive border-nv-positive/50',
  B: 'bg-sky-500/20 text-nv-info border-sky-400/50',
  C: 'bg-nv-accent/20 text-nv-accent border-nv-accent/50',
  D: 'bg-orange-500/20 text-orange-700 dark:text-orange-400 border-orange-400/50',
  F: 'bg-nv-negative/20 text-nv-negative border-nv-negative/50',
};

const PILL_CATEGORY_STYLES: Record<NlScreenerPillCategory, string> = {
  VGM: 'bg-nv-accent/15 text-nv-accent border-nv-accent/40',
  Valuation: 'bg-nv-info/15 text-nv-info border-nv-info/40',
  Quality: 'bg-nv-positive/15 text-nv-positive border-nv-positive/40',
  Forensics: 'bg-[#A78BFA]/15 text-[#A78BFA] border-[#A78BFA]/40',
  Technical: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/40',
  Sector: 'bg-slate-700/40 text-nv-ink border-nv-border-strong',
};

const ALIGNMENT_BADGE_MAP: Record<
  MomentumAlignmentTag,
  { short: string; cls: string }
> = {
  ALL_HORIZON_LEADER: {
    short: 'All-Horizon',
    cls: 'text-nv-positive',
  },
  PULLBACK_IN_UPTREND: {
    short: 'Pullback',
    cls: 'text-nv-info',
  },
  EARLY_TURNAROUND: {
    short: 'Turnaround',
    cls: 'text-nv-accent',
  },
  OVEREXTENDED_CLIMAX: {
    short: 'Spike',
    cls: 'text-nv-warn',
  },
  DOWNTREND_WEAKNESS: {
    short: 'Downtrend',
    cls: 'text-nv-negative',
  },
  MIXED_DRIFT: {
    short: 'Mixed',
    cls: 'text-nv-ink-subtle',
  },
};

export const ScreenerView: React.FC<ScreenerViewProps> = ({
  stocks,
  initialSector = 'ALL',
  initialMode,
  onConsumedInitialMode,
  stockMfOwnership,
  deals = [],
  disclosures = [],
  brokerConfig,
  onStocksUpdated,
  vgmFilterState,
  onChangeVgmFilterState,
  savedScreens = [],
  onSaveCustomScreen,
  onDeleteCustomScreen,
  onSendToChartsWatchlist,
  watchlistSet,
  onToggleWatchlist,
  onQuickChart,
  onOpenPositionSizer,
  universeScope = 'NIFTY500',
  isLoadingAllNse = false,
  onLoadAllNseUniverse,
  onInspectStock,
  onOpenReport,
  onOpenChart,
  onAddToCompare,
  watchlistSnapshots = [],
  isBackfillingSnapshots = false,
  onCaptureWatchlistSnapshot,
  onRunWatchlistBackfill,
}) => {
  const [screenerMode, setScreenerMode] = useState<'SCREENER' | 'STAGE2' | 'PATTERNS' | 'CONVICTION' | 'PULSE'>(
    initialMode ?? 'SCREENER'
  );
  React.useEffect(() => {
    if (initialMode) {
      setScreenerMode(initialMode);
      onConsumedInitialMode?.();
    }
  }, [initialMode, onConsumedInitialMode]);

  const stageAnalyses = useMemo(() => {
    const sectorRankings = computeSectorRankings(stocks);
    const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
    return computeUniverseStageAnalyses(stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      stockMfOwnership,
      disclosures,
    });
  }, [stocks, stockMfOwnership, disclosures]);

  const marketStageStructure = useMemo(
    () => computeMarketStageStructure(stageAnalyses),
    [stageAnalyses]
  );

  const [localVgmState, setLocalVgmState] = useState<VgmFactorFilterState>(() =>
    createDefaultVgmFilterState()
  );
  const activeVgmState = vgmFilterState ?? localVgmState;
  const activeHorizon = activeVgmState.momentumHorizon ?? 'canonical';
  const isCustomHorizon = activeHorizon !== 'canonical';
  const isCustomWeights = !isDefaultVgmWeights(activeVgmState.weights);
  const isCustomLensOrWeights = isCustomWeights || isCustomHorizon;

  const [isSyncingIntraday, setIsSyncingIntraday] = useState(false);
  const [isSyncingDwmRsi, setIsSyncingDwmRsi] = useState(false);
  const [intradaySyncNote, setIntradaySyncNote] = useState<string | null>(null);
  const autoSyncedIntradayRef = React.useRef(false);
  const autoSyncedDwmRsiRef = React.useRef(false);
  const [playbookDirectionFilter, setPlaybookDirectionFilter] = useState<
    'ALL' | 'BULLISH' | 'BEARISH'
  >('ALL');
  const [playbookHorizonFilter, setPlaybookHorizonFilter] = useState<
    'ALL' | 'intraday' | 'swing' | 'mediumTerm' | 'longTerm'
  >('ALL');

  const [filters, setFilters] = useState<ScreenerFilters>({
    query: '',
    sector: initialSector,
    group: 'ALL',
    industry: 'ALL',
    vgmGrade: 'ALL',
    minDeliveryPct: 0,
    above200Only: false,
    sortBy: 'weightedVgm',
    sortDir: 'desc',
  });

  const handleSyncIntradayMomentum = React.useCallback(
    async (explicitTickers?: string[]) => {
      if (isSyncingIntraday) return;
      setIsSyncingIntraday(true);
      try {
        const targetTickers =
          explicitTickers && explicitTickers.length > 0
            ? explicitTickers.slice(0, 200)
            : [...stocks]
                .sort((a, b) => b.marketCapCr - a.marketCapCr)
                .slice(0, 200)
                .map((s) => s.ticker);

        const res = await fetch('/api/momentum/sync-intraday', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            brokerConfig,
            tickers: targetTickers,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          stocks?: StockRecord[];
          stats?: {
            totalChecked: number;
            yahooRealtimeCount: number;
            brokerFallbackCount: number;
            unavailableCount: number;
            fyersCallsUsed: number;
          };
          fyersError?: string;
          rateLimited?: boolean;
          syncedAtIst?: string;
          error?: string;
        };

        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Intraday momentum sync failed.');
        }

        if (Array.isArray(data.stocks) && onStocksUpdated) {
          onStocksUpdated(data.stocks);
        }

        const st = data.stats;
        if (st) {
          const baseMsg = `Synced ${st.totalChecked} equities at ${data.syncedAtIst ?? 'IST'}: ${st.yahooRealtimeCount} Yahoo Real-Time · ${st.brokerFallbackCount} Fyers Broker (${st.fyersCallsUsed} calls) · ${st.unavailableCount} Unavailable (N/A).`;
          setIntradaySyncNote(data.fyersError ? `${baseMsg} Broker note: ${data.fyersError}` : baseMsg);
        }
      } catch (err) {
        setIntradaySyncNote(
          err instanceof Error ? err.message : 'Unable to sync intraday quotes.'
        );
      } finally {
        setIsSyncingIntraday(false);
      }
    },
    [isSyncingIntraday, stocks, brokerConfig, onStocksUpdated]
  );

  const handleSyncDwmRsi = React.useCallback(
    async (forceRefresh = false) => {
      if (isSyncingDwmRsi || !onStocksUpdated) return;
      setIsSyncingDwmRsi(true);
      try {
        const res = await fetch('/api/momentum/sync-dwm-rsi', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ forceRefresh }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          stocks?: StockRecord[];
          stats?: {
            totalChecked: number;
            dailyReady: number;
            weeklyReady: number;
            monthlyReady: number;
            gfsBearishMatches: number;
          };
          syncedAtIst?: string;
        };
        if (res.ok && data.ok && Array.isArray(data.stocks)) {
          onStocksUpdated(data.stocks);
          if (data.stats) {
            setIntradaySyncNote(
              `Synced DWM RSI(14) across ${data.stats.totalChecked} F&O stocks at ${data.syncedAtIst ?? 'IST'}: ${data.stats.gfsBearishMatches} GFS Bearish DWM matches.`
            );
          }
        }
      } catch {
        // non-fatal
      } finally {
        setIsSyncingDwmRsi(false);
      }
    },
    [isSyncingDwmRsi, onStocksUpdated]
  );

  const handleVgmStateChange = (next: VgmFactorFilterState) => {
    const weightsChanged =
      Math.abs(next.weights.value - activeVgmState.weights.value) > 0.01 ||
      Math.abs(next.weights.growth - activeVgmState.weights.growth) > 0.01 ||
      Math.abs(next.weights.momentum - activeVgmState.weights.momentum) > 0.01;
    const nextHorizon = next.momentumHorizon ?? 'canonical';
    const horizonChanged = nextHorizon !== activeHorizon;

    if (onChangeVgmFilterState) {
      onChangeVgmFilterState(next);
    } else {
      setLocalVgmState(next);
    }

    if (
      (weightsChanged || horizonChanged) &&
      (filters.sortBy === 'vgmScore' || filters.sortBy === 'compositeVgm')
    ) {
      setFilters((prev) => ({ ...prev, sortBy: 'weightedVgm', sortDir: 'desc' }));
    }

    if (nextHorizon === 'intraday' && !autoSyncedIntradayRef.current) {
      const readyCount = stocks.filter(
        (s) => s.vgmBreakdown?.momentumHorizons?.intraday?.score !== null &&
          s.vgmBreakdown?.momentumHorizons?.intraday?.score !== undefined
      ).length;
      if (readyCount < 5) {
        autoSyncedIntradayRef.current = true;
        void handleSyncIntradayMomentum();
      }
    }
  };

  const [forensicOnly, setForensicOnly] = useState(false);
  const [universeFilter, setUniverseFilter] = useState<'ALL' | 'NIFTY50' | 'FNO'>('ALL');
  const [activePlaybookId, setActivePlaybookId] = useState<string | null>(null);
  const [vMinusMMin, setVMinusMMin] = useState<number | null>(null);
  const [showNearMisses, setShowNearMisses] = useState(false);
  const [showMovementDetail, setShowMovementDetail] = useState(false);
  const [showPresetsDrawer, setShowPresetsDrawer] = useState(false);
  const [showPlaybooksDrawer, setShowPlaybooksDrawer] = useState(false);
  const [showVgmDrawer, setShowVgmDrawer] = useState(false);
  const [showFiltersDrawer, setShowFiltersDrawer] = useState(false);
  const [showOpportunityMap, setShowOpportunityMap] = useState(false);
  const [scatterPreset, setScatterPreset] = useState<'VM' | 'GM' | 'PEROE'>('VM');
  const [phoenixPreset, setPhoenixPreset] = useState<PhoenixScreenerPresetId>('NONE');
  const [screenerDisplayMode, setScreenerDisplayMode] = useState<'TABLE' | 'CHART_GRID'>('TABLE');
  const [copiedTicker, setCopiedTicker] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<number>(100);
  const [page, setPage] = useState<number>(1);

  const swingPullbackTickers = useMemo(
    () => new Set(computeSwingPullbackSetups(stocks, stageAnalyses).map((r) => r.stock.ticker)),
    [stocks, stageAnalyses]
  );

  const handleCopyTicker = (e: React.MouseEvent, ticker: string) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(ticker).catch(() => {});
    setCopiedTicker(ticker);
    window.setTimeout(() => setCopiedTicker((cur) => (cur === ticker ? null : cur)), 1600);
  };

  // AI Natural-Language Screener state
  const [nlInput, setNlInput] = useState('');
  const [activeNlPills, setActiveNlPills] = useState<NlScreenerPill[]>([]);
  const [nlExplanation, setNlExplanation] = useState<string | null>(null);
  const [nlMeta, setNlMeta] = useState<{
    parserSource: string;
    modelUsed: string;
    latencyMs: number;
  } | null>(null);
  const [isParsingNl, setIsParsingNl] = useState(false);
  const [nlError, setNlError] = useState<string | null>(null);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);

  // Inline editable pill state
  const [editingPillId, setEditingPillId] = useState<string | null>(null);
  const [editingPillVal, setEditingPillVal] = useState<string>('');

  // Save Custom Screen state
  const [showSavePrompt, setShowSavePrompt] = useState(false);
  const [customScreenName, setCustomScreenName] = useState('');
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  React.useEffect(() => {
    if (initialSector) {
      setFilters((prev) => ({
        ...prev,
        sector: initialSector,
        group: 'ALL',
        industry: 'ALL',
      }));
    }
  }, [initialSector]);

  // Deterministic Screener.in Sector > Group > Industry hierarchy options with counts (zero LLM)
  const sectorOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of stocks) {
      const sec = getDisplaySector(s);
      counts.set(sec, (counts.get(sec) ?? 0) + 1);
    }
    return [
      { value: 'ALL', label: `All Sectors (${stocks.length})` },
      ...Array.from(counts.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([value, count]) => ({ value, label: `${value} (${count})` })),
    ];
  }, [stocks]);

  const groupOptions = useMemo(() => {
    const scoped =
      filters.sector === 'ALL'
        ? stocks
        : stocks.filter((s) => getDisplaySector(s) === filters.sector);
    const counts = new Map<string, number>();
    for (const s of scoped) {
      const g = getStockGroup(s);
      if (g) counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return [
      { value: 'ALL', label: `All Groups (${counts.size})` },
      ...Array.from(counts.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([value, count]) => ({ value, label: `${value} (${count})` })),
    ];
  }, [stocks, filters.sector]);

  const industryOptions = useMemo(() => {
    const scoped = stocks.filter((s) => {
      if (filters.sector !== 'ALL' && getDisplaySector(s) !== filters.sector) return false;
      if (filters.group && filters.group !== 'ALL' && getStockGroup(s) !== filters.group) {
        return false;
      }
      return true;
    });
    const counts = new Map<string, number>();
    for (const s of scoped) {
      const ind = getStockIndustry(s);
      if (ind) counts.set(ind, (counts.get(ind) ?? 0) + 1);
    }
    return [
      { value: 'ALL', label: `All Industries (${counts.size})` },
      ...Array.from(counts.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([value, count]) => ({ value, label: `${value} (${count})` })),
    ];
  }, [stocks, filters.sector, filters.group]);

  const handleRunNlQuery = async (e?: React.FormEvent, overrideQuery?: string) => {
    if (e) e.preventDefault();
    const rawQuery = (overrideQuery ?? nlInput).trim();
    if (!rawQuery) return;

    setIsParsingNl(true);
    setNlError(null);
    setActivePresetId(null);
    setPhoenixPreset('NONE');
    setSaveFeedback(null);

    try {
      const res = await fetch('/api/ai/nl-screen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: rawQuery }),
      });
      const data = (await res.json()) as NlScreenerParseResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to parse natural-language screener query.');
      }
      setActiveNlPills(Array.isArray(data.pills) ? data.pills : []);
      setNlExplanation(data.explanation || null);
      setNlMeta({
        parserSource: data.parserSource,
        modelUsed: data.modelUsed,
        latencyMs: data.latencyMs,
      });
      if (Array.isArray(data.pills) && data.pills.length === 0) {
        setNlError(
          'No structured financial rules detected. Try specifying ROCE, Fwd P/E, VGM Grade, Piotroski, or 200-DMA.'
        );
      }
    } catch (err) {
      setNlError(err instanceof Error ? err.message : 'Unable to parse query.');
    } finally {
      setIsParsingNl(false);
    }
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = DEFAULT_NL_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setNlInput(preset.query);
    setActiveNlPills(preset.pills);
    setActivePresetId(preset.id);
    setNlExplanation(`Preset active: ${preset.description}`);
    setNlMeta({
      parserSource: 'PRESET_RULEBOOK',
      modelUsed: 'gemini-3.5-flash-lite',
      latencyMs: 1,
    });
    setNlError(null);
    setSaveFeedback(null);
    if (preset.momentumHorizon) {
      handleVgmStateChange({
        ...activeVgmState,
        momentumHorizon: preset.momentumHorizon,
      });
    }
    if (preset.defaultSortBy) {
      setFilters((prev) => ({
        ...prev,
        sortBy: preset.defaultSortBy as ScreenerSortKey,
        sortDir: 'desc',
      }));
    }
  };

  const handleApplySavedScreen = (screen: SavedCustomScreen) => {
    setNlInput(screen.query);
    setActiveNlPills(screen.pills ?? []);
    setActivePresetId(null);
    if (screen.vgmFilterState) {
      handleVgmStateChange(screen.vgmFilterState);
    }
    if (screen.universeFilter) {
      setUniverseFilter(screen.universeFilter);
    }
    setVMinusMMin(screen.vMinusMMin ?? null);
    setNlExplanation(`Loaded saved screen "${screen.name}".`);
    setNlMeta(null);
    setNlError(null);
  };

  const handleRemovePill = (pillId: string) => {
    setActiveNlPills((prev) => prev.filter((p) => p.id !== pillId));
    setActivePresetId(null);
  };

  const handleStartEditPill = (pill: NlScreenerPill) => {
    const meta = CLIENT_FIELD_META[pill.field];
    if (meta?.numeric && typeof pill.value === 'number') {
      setEditingPillId(pill.id);
      setEditingPillVal(String(pill.value));
      return;
    }
    // Toggle boolean pills on click
    if (pill.field === 'above200Dma' || pill.field === 'above50Dma') {
      const nextVal = !Boolean(pill.value);
      setActiveNlPills((prev) =>
        prev.map((p) =>
          p.id === pill.id
            ? {
                ...p,
                value: nextVal,
                label: formatClientPillLabel(p.field, p.operator, nextVal),
              }
            : p
        )
      );
      setActivePresetId(null);
      return;
    }
    // Cycle Beneish zone on click
    if (pill.field === 'beneishZone') {
      const cycle = ['CLEAN', 'GREY', 'HIGH_RISK'];
      const next = cycle[(cycle.indexOf(String(pill.value)) + 1) % cycle.length];
      setActiveNlPills((prev) =>
        prev.map((p) =>
          p.id === pill.id
            ? {
                ...p,
                value: next,
                label: formatClientPillLabel(p.field, p.operator, next),
              }
            : p
        )
      );
      setActivePresetId(null);
    }
  };

  const handleCommitEditPill = (pillId: string) => {
    const num = Number(editingPillVal);
    if (Number.isFinite(num)) {
      setActiveNlPills((prev) =>
        prev.map((p) =>
          p.id === pillId
            ? {
                ...p,
                value: num,
                label: formatClientPillLabel(p.field, p.operator, num),
              }
            : p
        )
      );
      setActivePresetId(null);
    }
    setEditingPillId(null);
    setEditingPillVal('');
  };

  const handleTogglePillOperator = (pillId: string) => {
    setActiveNlPills((prev) =>
      prev.map((p) => {
        if (p.id !== pillId || (p.operator !== 'gte' && p.operator !== 'lte')) return p;
        const nextOp = p.operator === 'gte' ? 'lte' : 'gte';
        return {
          ...p,
          operator: nextOp,
          label: formatClientPillLabel(p.field, nextOp, p.value),
        };
      })
    );
    setActivePresetId(null);
  };

  const hasActiveVgmBounds =
    activeVgmState.vRange.min !== null ||
    activeVgmState.vRange.max !== null ||
    activeVgmState.gRange.min !== null ||
    activeVgmState.gRange.max !== null ||
    activeVgmState.mRange.min !== null ||
    activeVgmState.mRange.max !== null ||
    activeVgmState.compositeRange.min !== null ||
    activeVgmState.compositeRange.max !== null ||
    activeVgmState.weightedRange.min !== null ||
    activeVgmState.weightedRange.max !== null ||
    vMinusMMin !== null;

  const canSaveCustomScreen =
    activeNlPills.length > 0 || hasActiveVgmBounds || universeFilter !== 'ALL';

  const handleConfirmSaveScreen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveCustomScreen) return;
    const summaryParts: string[] = [];
    if (activeVgmState.vRange.min !== null || activeVgmState.vRange.max !== null) {
      summaryParts.push(`V:${activeVgmState.vRange.min ?? 0}-${activeVgmState.vRange.max ?? 100}`);
    }
    if (activeVgmState.gRange.min !== null || activeVgmState.gRange.max !== null) {
      summaryParts.push(`G:${activeVgmState.gRange.min ?? 0}-${activeVgmState.gRange.max ?? 100}`);
    }
    if (activeVgmState.mRange.min !== null || activeVgmState.mRange.max !== null) {
      summaryParts.push(`M:${activeVgmState.mRange.min ?? 0}-${activeVgmState.mRange.max ?? 100}`);
    }
    if (activeVgmState.compositeRange.min !== null || activeVgmState.compositeRange.max !== null) {
      summaryParts.push(
        `Comp:${activeVgmState.compositeRange.min ?? 0}-${activeVgmState.compositeRange.max ?? 100}`
      );
    }
    if (vMinusMMin !== null) summaryParts.push(`V-M≥${vMinusMMin}`);
    if (universeFilter !== 'ALL') summaryParts.push(universeFilter);
    const trimmed =
      customScreenName.trim() ||
      (summaryParts.length > 0
        ? summaryParts.join(' ')
        : `Custom Screen (${activeNlPills.length} rules)`);
    const screen: SavedCustomScreen = {
      id: `scr_${Date.now()}`,
      name: trimmed.slice(0, 60),
      query: nlInput.trim() || summaryParts.join(' ') || activeNlPills.map((p) => p.label).join(', '),
      pills: activeNlPills,
      vgmFilterState: activeVgmState,
      universeFilter,
      vMinusMMin,
      createdAtIso: new Date().toISOString(),
    };
    if (onSaveCustomScreen) {
      await onSaveCustomScreen(screen);
    }
    setShowSavePrompt(false);
    setCustomScreenName('');
    setSaveFeedback(`Saved "${screen.name}" to My Custom Screens.`);
  };

  // Shared RRG & Institutional Playbook context
  const playbookCtx = useMemo(() => {
    const rankings = computeSectorRankings(stocks);
    const sectorQuadrantMap = new Map<string, RrgQuadrant>(
      rankings.map((r) => [r.sector, r.quadrant])
    );
    return buildPlaybookContext({
      stockMfOwnership,
      sectorQuadrantMap,
      deals,
      disclosures,
    });
  }, [stocks, stockMfOwnership, deals, disclosures]);

  const universeScopedStocks = useMemo(() => {
    if (universeFilter === 'NIFTY50') return stocks.filter((s) => isNifty50Ticker(s.ticker));
    if (universeFilter === 'FNO') return stocks.filter((s) => isNiftyFnoTicker(s.ticker));
    return stocks;
  }, [stocks, universeFilter]);

  const activePlaybook = activePlaybookId ? PLAYBOOK_BY_ID.get(activePlaybookId) ?? null : null;

  React.useEffect(() => {
    if (activePlaybook?.requiresDwmRsiSync && !autoSyncedDwmRsiRef.current && onStocksUpdated) {
      const readyCount = stocks.filter(
        (s) => typeof s.weeklyRsi14 === 'number' && typeof s.monthlyRsi14 === 'number'
      ).length;
      if (readyCount < 10) {
        autoSyncedDwmRsiRef.current = true;
        void handleSyncDwmRsi(false);
      }
    }
  }, [activePlaybook?.requiresDwmRsiSync, stocks, onStocksUpdated, handleSyncDwmRsi]);

  const playbookCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const pb of STRATEGY_PLAYBOOKS) {
      let c = 0;
      for (const s of universeScopedStocks) {
        if (pb.match(s, playbookCtx)) c += 1;
      }
      counts[pb.id] = c;
    }
    return counts;
  }, [universeScopedStocks, playbookCtx]);

  // Apply Universe -> Playbook -> NL pills -> granular VGM factor filters -> standard filters
  const playbookFilteredStocks = useMemo(() => {
    if (!activePlaybook) return universeScopedStocks;
    return universeScopedStocks.filter((s) => activePlaybook.match(s, playbookCtx));
  }, [universeScopedStocks, activePlaybook, playbookCtx]);

  const nlFilteredStocks = useMemo(
    () => applyClientNlPills(playbookFilteredStocks, activeNlPills),
    [playbookFilteredStocks, activeNlPills]
  );

  const vgmRangeFilteredStocks = useMemo(() => {
    const withoutGrade: VgmFactorFilterState = {
      ...activeVgmState,
      compositeGrade: 'ALL',
    };
    return nlFilteredStocks.filter((s) => {
      const factors = extractStockVgmFactors(s, activeHorizon);
      const weighted = computeWeightedVgmScore(factors, activeVgmState.weights);
      if (!matchesVgmFilters(factors, weighted, withoutGrade)) return false;
      if (vMinusMMin !== null) {
        const v = factors.vScore ?? 0;
        const m = factors.mScore ?? 0;
        if (v - m < vMinusMMin) return false;
      }
      return true;
    });
  }, [nlFilteredStocks, activeVgmState, activeHorizon, vMinusMMin]);

  // Near-Misses (±5 pts on active VGM numeric bounds)
  const nearMissEntries = useMemo<Array<{ stock: StockRecord; diag: NearMissDiagnostic }>>(() => {
    if (!showNearMisses || !hasActiveVgmBounds) return [];
    const exactTickers = new Set(vgmRangeFilteredStocks.map((s) => s.ticker));
    const candidates = filterAndSortStocks(nlFilteredStocks, {
      ...filters,
      vgmGrade: 'ALL',
      vgmWeights: activeVgmState.weights,
      momentumHorizon: activeHorizon,
    }).filter((s) => !exactTickers.has(s.ticker));

    const out: Array<{ stock: StockRecord; diag: NearMissDiagnostic }> = [];
    for (const s of candidates) {
      const diag = evaluateVgmNearMiss(s, activeVgmState, 5);
      if (diag) out.push({ stock: s, diag });
    }
    out.sort((a, b) => a.diag.totalGap - b.diag.totalGap || b.stock.vgmScore - a.stock.vgmScore);
    return out.slice(0, 25);
  }, [showNearMisses, hasActiveVgmBounds, vgmRangeFilteredStocks, nlFilteredStocks, filters, activeVgmState, activeHorizon]);

  const vgmFilteredStocks = useMemo(() => {
    if (activeVgmState.compositeGrade === 'ALL') return vgmRangeFilteredStocks;
    return vgmRangeFilteredStocks.filter(
      (s) => extractStockVgmFactors(s, 'canonical').vgmGrade === activeVgmState.compositeGrade
    );
  }, [vgmRangeFilteredStocks, activeVgmState.compositeGrade]);

  const effectiveFilters = useMemo<ScreenerFilters>(
    () => ({
      ...filters,
      vgmGrade: 'ALL',
      vgmWeights: activeVgmState.weights,
      momentumHorizon: activeHorizon,
    }),
    [filters, activeVgmState.weights, activeHorizon]
  );

  // When custom VGM weights or non-canonical horizon lens are active, compute cross-sectional
  // universe quintile grades while preserving Comp VGM as the uniform canonical baseline.
  const customWeightedGradeByTicker = useMemo(() => {
    const map = new Map<string, Grade>();
    if (!isCustomLensOrWeights) return map;
    const scored = stocks
      .map((s) => ({
        ticker: s.ticker,
        score: computeWeightedVgmScore(extractStockVgmFactors(s, activeHorizon), activeVgmState.weights),
      }))
      .filter((x): x is { ticker: string; score: number } => x.score !== null);
    const allScores = scored.map((x) => x.score);
    for (const item of scored) {
      const pct = computePeerPercentile(item.score, allScores, 'higher_better');
      map.set(item.ticker, percentileToGrade(pct));
    }
    return map;
  }, [stocks, isCustomLensOrWeights, activeVgmState.weights, activeHorizon]);

  const activeNormWeights = useMemo(
    () => normalizeVgmWeights(activeVgmState.weights),
    [activeVgmState.weights]
  );

  // Compute live VGM grade counts within current sector/search/NL/factor context
  const gradeCounts = useMemo(() => {
    const base = filterAndSortStocks(vgmRangeFilteredStocks, {
      ...effectiveFilters,
      vgmGrade: 'ALL',
    }).filter((s) => !forensicOnly || (s.forensicProfile?.activeRedFlags.length ?? 0) > 0);
    const counts: Record<Grade | 'ALL', number> = {
      ALL: base.length,
      A: 0,
      B: 0,
      C: 0,
      D: 0,
      F: 0,
    };
    for (const s of base) {
      const g = extractStockVgmFactors(s).vgmGrade ?? s.vgmGrade;
      counts[g] += 1;
    }
    return counts;
  }, [vgmRangeFilteredStocks, effectiveFilters, forensicOnly]);

  const matchesPhoenixPreset = React.useCallback(
    (s: StockRecord): boolean => {
      if (phoenixPreset === 'NONE') return true;
      const st = stageAnalyses.get(s.ticker);
      switch (phoenixPreset) {
        case 'HIGH_52W':
          return (st ? st.distFrom52wHighPct >= -2.2 : s.high52w > 0 && s.cmp >= s.high52w * 0.978) && (st?.rsRating ?? 50) >= 65;
        case 'LOW_52W':
          return st ? st.distFrom52wLowPct <= 6 : s.low52w > 0 && s.cmp <= s.low52w * 1.06;
        case 'EMA20_PULLBACK':
          return swingPullbackTickers.has(s.ticker);
        case 'PIVOT_55D':
          return st?.breakoutStatus === 'CONFIRMED' || st?.breakoutStatus === 'PENDING';
        case 'VOL_SPIKE':
          return (st?.volRatio ?? s.swingVolRatio20d ?? 1) >= 1.8;
        case 'GROWTH_STAGE2':
          return (
            st?.stage === 'STAGE_2' &&
            st.rsRating >= 70 &&
            (s.epsGrowthPct >= 20 || s.patCagr3yPct >= 20) &&
            (s.revGrowthPct >= 20 || s.revenueCagr3yPct >= 20)
          );
        case 'PENNY_MOMENTUM':
          return s.cmp > 0 && s.cmp <= 200 && ((st?.rsRating ?? 0) >= 65 || st?.stage === 'STAGE_2');
        case 'STAGE4_BREAKDOWN':
          return st?.stage === 'STAGE_4';
        default:
          return true;
      }
    },
    [phoenixPreset, stageAnalyses, swingPullbackTickers]
  );

  const results = useMemo(
    () =>
      filterAndSortStocks(vgmFilteredStocks, effectiveFilters).filter(
        (s) =>
          (!forensicOnly || (s.forensicProfile?.activeRedFlags.length ?? 0) > 0) &&
          matchesPhoenixPreset(s)
      ),
    [vgmFilteredStocks, effectiveFilters, forensicOnly, matchesPhoenixPreset]
  );

  const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(results.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const displayedResults = useMemo(() => {
    if (pageSize === 0) return results;
    const start = (safePage - 1) * pageSize;
    return results.slice(start, start + pageSize);
  }, [results, pageSize, safePage]);

  React.useEffect(() => {
    setPage(1);
  }, [
    filters.query,
    filters.sector,
    filters.group,
    filters.industry,
    filters.vgmGrade,
    filters.minDeliveryPct,
    filters.above200Only,
    forensicOnly,
    universeFilter,
    activePlaybookId,
    activeNlPills.length,
    activeVgmState,
  ]);

  const toggleSort = (col: ScreenerSortKey) => {
    setFilters((prev) => ({
      ...prev,
      sortBy: col,
      sortDir: prev.sortBy === col && prev.sortDir === 'desc' ? 'asc' : 'desc',
    }));
  };

  const renderSortIcon = (col: ScreenerSortKey) => {
    if (filters.sortBy !== col) return null;
    return filters.sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 inline ml-0.5 text-nv-accent" />
    ) : (
      <ArrowUp className="w-3 h-3 inline ml-0.5 text-nv-accent" />
    );
  };

  const screenerBreadth = useMemo(() => {
    const n = results.length;
    if (n === 0) return null;
    let sumV = 0;
    let sumG = 0;
    let sumM = 0;
    let sumPe = 0;
    let peCount = 0;
    let sumRoce = 0;
    let above200 = 0;
    for (const s of results) {
      const f = extractStockVgmFactors(s, activeHorizon);
      sumV += f.vScore ?? 0;
      sumG += f.gScore ?? 0;
      sumM += f.mScore ?? 0;
      if (s.fwdPe > 0 && s.fwdPe < 150) {
        sumPe += s.fwdPe;
        peCount += 1;
      }
      sumRoce += s.rocePct;
      if (s.above200Dma) above200 += 1;
    }
    return {
      avgV: Math.round(sumV / n),
      avgG: Math.round(sumG / n),
      avgM: Math.round(sumM / n),
      avgPe: peCount > 0 ? sumPe / peCount : 0,
      avgRoce: sumRoce / n,
      pctAbove200: Math.round((above200 / n) * 100),
    };
  }, [results, activeHorizon]);

  const scatterSeriesByGrade = useMemo(() => {
    const grouped: Record<
      Grade,
      Array<{
        ticker: string;
        name: string;
        sector: string;
        grade: Grade;
        x: number;
        y: number;
        zSize: number;
        cmp: number;
        change1dPct: number;
        marketCapCr: number;
        vScore: number | null;
        gScore: number | null;
        mScore: number | null;
        fwdPe: number;
        roePct: number;
      }>
    > = { A: [], B: [], C: [], D: [], F: [] };

    let plotted = 0;
    for (const s of results) {
      if (plotted >= 250) break;
      const f = extractStockVgmFactors(s, activeHorizon);
      let xVal: number | null = null;
      let yVal: number | null = null;

      if (scatterPreset === 'VM') {
        if (f.vScore !== null && f.mScore !== null) {
          xVal = Number(f.vScore.toFixed(1));
          yVal = Number(f.mScore.toFixed(1));
        }
      } else if (scatterPreset === 'GM') {
        if (f.gScore !== null && f.mScore !== null) {
          xVal = Number(f.gScore.toFixed(1));
          yVal = Number(f.mScore.toFixed(1));
        }
      } else {
        if (s.fwdPe > 0 && s.fwdPe <= 100 && Number.isFinite(s.roePct)) {
          xVal = Number(s.fwdPe.toFixed(1));
          yVal = Number(Math.max(-25, Math.min(65, s.roePct)).toFixed(1));
        }
      }

      if (xVal === null || yVal === null) continue;
      const g = f.vgmGrade ?? s.vgmGrade;
      const zSize = Math.max(25, Math.min(450, Math.round(Math.sqrt(Math.max(500, s.marketCapCr)) / 2.2)));
      grouped[g].push({
        ticker: s.ticker,
        name: s.name,
        sector: getDisplaySector(s),
        grade: g,
        x: xVal,
        y: yVal,
        zSize,
        cmp: s.cmp,
        change1dPct: s.change1dPct,
        marketCapCr: s.marketCapCr,
        vScore: f.vScore,
        gScore: f.gScore,
        mScore: f.mScore,
        fwdPe: s.fwdPe,
        roePct: s.roePct,
      });
      plotted += 1;
    }

    return { grouped, plotted };
  }, [results, scatterPreset, activeHorizon]);

  const handleResetAll = () => {
    setForensicOnly(false);
    setUniverseFilter('ALL');
    setActivePlaybookId(null);
    setVMinusMMin(null);
    setShowNearMisses(false);
    setActiveNlPills([]);
    setNlInput('');
    setNlExplanation(null);
    setNlMeta(null);
    setNlError(null);
    setActivePresetId(null);
    setPhoenixPreset('NONE');
    setSaveFeedback(null);
    handleVgmStateChange(createDefaultVgmFilterState());
    setFilters({
      query: '',
      sector: 'ALL',
      group: 'ALL',
      industry: 'ALL',
      vgmGrade: 'ALL',
      minDeliveryPct: 0,
      above200Only: false,
      sortBy: 'weightedVgm',
      sortDir: 'desc',
    });
  };

  const latestPulseStats = useMemo(() => {
    const sorted = [...watchlistSnapshots].sort((a, b) => a.date.localeCompare(b.date));
    if (sorted.length < 2) {
      return {
        total: 0,
        newIn: 0,
        grad: 0,
        dropped: 0,
        addedTickers: [] as string[],
        removedTickers: [] as string[],
        graduatedTickers: [] as string[],
        droppedOnlyTickers: [] as string[],
        prevDate: '',
        latestDate: sorted[0]?.date ?? '',
        prevSource: '' as string,
      };
    }
    const prevSnap = sorted[sorted.length - 2];
    const latestSnap = sorted[sorted.length - 1];
    const prevDate = prevSnap.date;
    const latestDate = latestSnap.date;
    const diffs = computeWatchlistDiffs({
      snapshots: sorted,
      currentStocks: stocks,
      fromDate: prevDate,
      toDate: latestDate,
    }).filter((e) => e.kind === 'PLAYBOOK_ALL' || e.kind === 'SAVED_SCREEN');

    const addedSet = new Set<string>();
    const removedSet = new Set<string>();
    const gradSet = new Set<string>();
    const dropOnlySet = new Set<string>();

    for (const ev of diffs) {
      if (ev.eventType === 'NEW_IN' || ev.eventType === 'PROMOTED') {
        addedSet.add(ev.ticker);
      } else {
        removedSet.add(ev.ticker);
        if (ev.eventType === 'GRADUATED') {
          gradSet.add(ev.ticker);
        } else {
          dropOnlySet.add(ev.ticker);
        }
      }
    }

    return {
      total: diffs.length,
      newIn: diffs.filter((e) => e.eventType === 'NEW_IN' || e.eventType === 'PROMOTED').length,
      grad: diffs.filter((e) => e.eventType === 'GRADUATED').length,
      dropped: diffs.filter((e) => e.eventType === 'DROPPED').length,
      addedTickers: Array.from(addedSet),
      removedTickers: Array.from(removedSet),
      graduatedTickers: Array.from(gradSet),
      droppedOnlyTickers: Array.from(dropOnlySet),
      prevDate,
      latestDate,
      prevSource: prevSnap.source,
    };
  }, [watchlistSnapshots, stocks]);

  const activeVgmBoundsCount = useMemo(() => {
    let count = vMinusMMin !== null ? 1 : 0;
    const keys = ['compositeRange', 'weightedRange', 'vRange', 'gRange', 'mRange'] as const;
    for (const k of keys) {
      if (activeVgmState[k].min !== null || activeVgmState[k].max !== null) count += 1;
    }
    return count;
  }, [activeVgmState, vMinusMMin]);

  const hasAnyActiveFilter =
    Boolean(filters.query) ||
    filters.sector !== 'ALL' ||
    (filters.group && filters.group !== 'ALL') ||
    (filters.industry && filters.industry !== 'ALL') ||
    activeVgmState.compositeGrade !== 'ALL' ||
    filters.minDeliveryPct > 0 ||
    filters.above200Only ||
    forensicOnly ||
    universeFilter !== 'ALL' ||
    Boolean(activePlaybookId) ||
    activeNlPills.length > 0 ||
    isCustomLensOrWeights ||
    activeVgmBoundsCount > 0;

  return (
    <div className="space-y-2" data-testid="screener-view">
      {/* Compact Top Mode Switcher + Inline Movement Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-nv-surface border border-nv-border rounded-lg px-2.5 py-1.5">
        <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5">
          <button
            type="button"
            onClick={() => setScreenerMode('SCREENER')}
            data-testid="screener-mode-vgm"
            className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              screenerMode === 'SCREENER'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            Equity VGM Screener ({stocks.length})
          </button>
          <button
            type="button"
            onClick={() => setScreenerMode('STAGE2')}
            data-testid="screener-mode-stage2"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              screenerMode === 'STAGE2'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <TrendingUp className="w-3 h-3" />
            <span>Stage 2+ &amp; Breakouts</span>
            <span className="num font-mono text-[11px] opacity-90">
              ({marketStageStructure.stage2Count})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setScreenerMode('PATTERNS')}
            data-testid="screener-mode-patterns"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              screenerMode === 'PATTERNS'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <CandlestickChart className="w-3 h-3" />
            <span>Chart Patterns</span>
          </button>
          <button
            type="button"
            onClick={() => setScreenerMode('CONVICTION')}
            data-testid="screener-mode-conviction"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              screenerMode === 'CONVICTION'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Crosshair className="w-3 h-3" />
            <span>Conviction &amp; Formula Lab</span>
          </button>
          <button
            type="button"
            onClick={() => setScreenerMode('PULSE')}
            data-testid="screener-mode-pulse"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              screenerMode === 'PULSE'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            <span>Playbook Pulse &amp; Diffs</span>
            {latestPulseStats.total > 0 && (
              <span className="num font-mono text-[11px] opacity-90">
                +{latestPulseStats.newIn} / ★{latestPulseStats.grad} / -{latestPulseStats.dropped}
              </span>
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-nv-ink-muted">
          {screenerMode === 'SCREENER' && (
            <>
              {watchlistSnapshots.length >= 2 ? (
                <button
                  type="button"
                  onClick={() => setShowMovementDetail((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-[11px] cursor-pointer whitespace-nowrap"
                  title="Expand daily added & removed ticker breakdown"
                >
                  <span className="font-mono text-nv-ink-subtle">
                    {latestPulseStats.prevDate}→{latestPulseStats.latestDate}
                  </span>
                  <span className="num font-semibold text-nv-positive">
                    +{latestPulseStats.addedTickers.length}
                  </span>
                  <span className="num font-semibold text-nv-negative">
                    -{latestPulseStats.removedTickers.length}
                  </span>
                  <span className="text-nv-ink-subtle">
                    (Net{' '}
                    {latestPulseStats.addedTickers.length - latestPulseStats.removedTickers.length >= 0
                      ? `+${latestPulseStats.addedTickers.length - latestPulseStats.removedTickers.length}`
                      : latestPulseStats.addedTickers.length - latestPulseStats.removedTickers.length}
                    )
                  </span>
                  {showMovementDetail ? (
                    <ChevronUp className="w-3 h-3 text-nv-ink-subtle" />
                  ) : (
                    <ChevronDown className="w-3 h-3 text-nv-ink-subtle" />
                  )}
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <span className="text-nv-ink-subtle hidden sm:inline">
                    {watchlistSnapshots.length} snapshot{watchlistSnapshots.length === 1 ? '' : 's'}
                  </span>
                  {onRunWatchlistBackfill && (
                    <button
                      type="button"
                      disabled={isBackfillingSnapshots}
                      onClick={onRunWatchlistBackfill}
                      className="inline-flex items-center gap-1 h-6.5 px-2 text-[11px] font-medium bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink rounded cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {isBackfillingSnapshots ? (
                        <Loader2 className="w-3 h-3 animate-spin text-nv-accent" />
                      ) : (
                        <History className="w-3 h-3 text-nv-info" />
                      )}
                      <span>{isBackfillingSnapshots ? 'Loading 5D...' : '5D Baseline'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowMovementDetail((v) => !v)}
                    className="inline-flex items-center gap-1 h-6.5 px-2 text-[11px] text-nv-ink-muted hover:text-nv-ink bg-nv-canvas border border-nv-border rounded cursor-pointer whitespace-nowrap"
                  >
                    <span>Movement</span>
                    {showMovementDetail ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setScreenerMode('PULSE')}
                className="inline-flex items-center gap-1 h-6.5 px-2 text-[11px] font-semibold text-nv-accent hover:bg-nv-accent/10 border border-nv-accent/35 rounded cursor-pointer whitespace-nowrap"
              >
                <span>Pulse</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </>
          )}
          {screenerMode === 'STAGE2' && (
            <span className="num font-mono">
              Inst. Clean S2: {marketStageStructure.institutionalCleanStage2Count} · 55D Conf:{' '}
              {marketStageStructure.confirmedBreakoutCount} · Pending:{' '}
              {marketStageStructure.pendingBreakoutCount}
            </span>
          )}
          {screenerMode === 'CONVICTION' && (
            <span className="num font-mono whitespace-nowrap">
              Stage + RS + Inst. + Theme/F&amp;O · Sizing &amp; Journal
            </span>
          )}
          {screenerMode === 'PULSE' && (
            <span>
              {watchlistSnapshots.length} daily snapshot{watchlistSnapshots.length === 1 ? '' : 's'} tracked
              {latestPulseStats.latestDate ? ` · Latest ${latestPulseStats.latestDate}` : ''}
            </span>
          )}
        </div>
      </div>

      {screenerMode === 'STAGE2' ? (
        <StageBreakoutPanel
          stocks={stocks}
          analyses={stageAnalyses}
          structure={marketStageStructure}
          watchlistSet={watchlistSet}
          onToggleWatchlist={onToggleWatchlist}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
          onQuickChart={onQuickChart}
          onOpenPositionSizer={onOpenPositionSizer}
          onSendToChartsWatchlist={onSendToChartsWatchlist}
        />
      ) : screenerMode === 'PATTERNS' ? (
        <ChartPatternScreenerPanel
          stocks={stocks}
          analyses={stageAnalyses}
          watchlistSet={watchlistSet}
          onToggleWatchlist={onToggleWatchlist}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
          onQuickChart={onQuickChart}
          onSendToChartsWatchlist={onSendToChartsWatchlist}
        />
      ) : screenerMode === 'CONVICTION' ? (
        <Phase4ConvictionStudio
          stocks={stocks}
          analyses={stageAnalyses}
          stockMfOwnership={stockMfOwnership}
          disclosures={disclosures}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
          onSendToChartsWatchlist={onSendToChartsWatchlist}
        />
      ) : screenerMode === 'PULSE' ? (
        <PlaybookPulsePanel
          stocks={stocks}
          savedScreens={savedScreens}
          snapshots={watchlistSnapshots}
          isBackfilling={isBackfillingSnapshots}
          onCaptureToday={() => onCaptureWatchlistSnapshot?.()}
          onRunBackfill={() => onRunWatchlistBackfill?.()}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
          onSendToChartsWatchlist={onSendToChartsWatchlist}
        />
      ) : (
        <>
          {/* Expandable Daily Movement Detail Card */}
          {showMovementDetail && (
            <div
              className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2"
              data-testid="daily-movement-summary-card"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xs font-semibold text-nv-ink font-display">
                    Session Movement Breakdown
                  </h2>
                  {latestPulseStats.prevDate && latestPulseStats.latestDate ? (
                    <span className="num text-[11px] font-mono text-nv-ink-muted">
                      {latestPulseStats.prevDate} → {latestPulseStats.latestDate}
                      {latestPulseStats.prevSource === 'PRICE_TECH_BACKFILL' ? ' (5D Baseline)' : ''}
                    </span>
                  ) : (
                    <span className="text-[11px] text-nv-ink-subtle">
                      Comparing today&apos;s capture against previous trading session
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setScreenerMode('PULSE')}
                  className="inline-flex items-center gap-1 h-6.5 px-2 text-[11px] font-semibold text-nv-accent bg-nv-accent/10 hover:bg-nv-accent/20 border border-nv-accent/35 rounded cursor-pointer whitespace-nowrap"
                >
                  <span>Full Pulse &amp; Diffs</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>

              {watchlistSnapshots.length >= 2 ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="bg-nv-canvas border border-nv-border rounded px-2.5 py-2 flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1 text-[11px] font-medium text-nv-positive">
                        <TrendingUp className="w-3 h-3 shrink-0" />
                        <span>Tickers Added</span>
                      </div>
                      <div className="text-[11px] text-nv-ink-subtle truncate">
                        {latestPulseStats.addedTickers.length > 0 ? (
                          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            {latestPulseStats.addedTickers.slice(0, 5).map((ticker) => (
                              <button
                                key={ticker}
                                type="button"
                                onClick={() => onInspectStock(ticker)}
                                className="font-mono text-nv-ink hover:text-nv-accent hover:underline cursor-pointer"
                              >
                                {ticker}
                              </button>
                            ))}
                            {latestPulseStats.addedTickers.length > 5 && (
                              <span className="num">+{latestPulseStats.addedTickers.length - 5}</span>
                            )}
                          </span>
                        ) : (
                          'No new entries since yesterday'
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="num text-base font-bold text-nv-positive leading-none">
                        +{latestPulseStats.addedTickers.length}
                      </div>
                      <div className="num text-[10.5px] text-nv-ink-subtle mt-0.5">
                        {latestPulseStats.newIn} hits
                      </div>
                    </div>
                  </div>

                  <div className="bg-nv-canvas border border-nv-border rounded px-2.5 py-2 flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1 text-[11px] font-medium text-nv-negative">
                        <TrendingDown className="w-3 h-3 shrink-0" />
                        <span>Tickers Removed</span>
                      </div>
                      <div className="text-[11px] text-nv-ink-subtle truncate">
                        {latestPulseStats.removedTickers.length > 0 ? (
                          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            {latestPulseStats.removedTickers.slice(0, 5).map((ticker) => (
                              <button
                                key={ticker}
                                type="button"
                                onClick={() => onInspectStock(ticker)}
                                className="font-mono text-nv-ink hover:text-nv-accent hover:underline cursor-pointer"
                              >
                                {ticker}
                              </button>
                            ))}
                            {latestPulseStats.removedTickers.length > 5 && (
                              <span className="num">+{latestPulseStats.removedTickers.length - 5}</span>
                            )}
                          </span>
                        ) : (
                          'No removals since yesterday'
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="num text-base font-bold text-nv-negative leading-none">
                        -{latestPulseStats.removedTickers.length}
                      </div>
                      <div className="num text-[10.5px] text-nv-ink-subtle mt-0.5">
                        {latestPulseStats.dropped} drop
                        {latestPulseStats.grad > 0 ? ` · ${latestPulseStats.grad} grad` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="bg-nv-canvas border border-nv-border rounded px-2.5 py-2 flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-[11px] font-medium text-nv-ink-2">Net Playbook Flow</div>
                      <div className="text-[11px] text-nv-ink-subtle">
                        {STRATEGY_PLAYBOOKS.length} Playbooks · {savedScreens.length} saved
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      {(() => {
                        const net =
                          latestPulseStats.addedTickers.length - latestPulseStats.removedTickers.length;
                        return (
                          <div
                            className={`num text-base font-bold leading-none ${
                              net > 0 ? 'text-nv-positive' : net < 0 ? 'text-nv-negative' : 'text-nv-ink-2'
                            }`}
                          >
                            {net > 0 ? `+${net}` : net}
                          </div>
                        );
                      })()}
                      <div className="num text-[10.5px] text-nv-ink-subtle mt-0.5">
                        {latestPulseStats.total} events
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-nv-ink-muted">
                  {isBackfillingSnapshots
                    ? 'Reconstructing yesterday’s closing snapshot from historical NSE OHLCV bars…'
                    : 'Today’s snapshot is captured. Click 5D Baseline to compare tickers added and removed.'}
                </div>
              )}
            </div>
          )}

          {/* TradingView-Style Unified Screener Command Bar + Collapsible Filters Drawer */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-2.5 space-y-2" data-testid="nl-screener-panel">
            {/* Primary Single-Row Bar: Search · AI Screen · Universe · Sector · Presets · Playbooks · Filters */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative w-40 sm:w-48 shrink-0">
                <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={filters.query}
                  onChange={(e) => setFilters((p) => ({ ...p, query: e.target.value }))}
                  placeholder="Filter symbol..."
                  aria-label="Filter screener stocks"
                  className="w-full h-8 pl-8 pr-6 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded-md text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none"
                />
                {filters.query && (
                  <button
                    type="button"
                    onClick={() => setFilters((p) => ({ ...p, query: '' }))}
                    aria-label="Clear quick filter"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <form onSubmit={handleRunNlQuery} className="flex items-center gap-1 flex-1 min-w-[220px]">
                <div className="relative flex-1">
                  <Sparkles className="w-3.5 h-3.5 text-nv-accent absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    data-testid="nl-screener-input"
                    value={nlInput}
                    onChange={(e) => setNlInput(e.target.value)}
                    placeholder="AI Screen: VGM A/B, ROCE > 20%, Fwd P/E < 25, >200 DMA..."
                    aria-label="Ask the Screener in natural language"
                    className="w-full h-8 pl-8 pr-2.5 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded-md text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isParsingNl || !nlInput.trim()}
                  data-testid="nl-screener-submit"
                  className="inline-flex items-center justify-center gap-1 h-8 px-3 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-45 rounded-md cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isParsingNl ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{isParsingNl ? 'Parsing' : 'Screen'}</span>
                </button>
              </form>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <select
                  data-testid="screener-sector-select"
                  aria-label="Filter by Sector"
                  value={filters.sector}
                  onChange={(e) =>
                    setFilters((p) => ({
                      ...p,
                      sector: e.target.value,
                      group: 'ALL',
                      industry: 'ALL',
                    }))
                  }
                  className="h-8 px-2 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink focus:outline-none focus:border-nv-accent max-w-[144px]"
                >
                  {sectorOptions.map((sec) => (
                    <option key={sec.value} value={sec.value}>
                      {sec.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setShowPresetsDrawer((v) => !v)}
                  aria-expanded={showPresetsDrawer}
                  className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-md border text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    activePresetId
                      ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/45'
                      : showPresetsDrawer
                      ? 'bg-nv-surface-2 text-nv-ink border-nv-border-strong'
                      : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
                  }`}
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span>Presets</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowPlaybooksDrawer((v) => !v)}
                  aria-expanded={showPlaybooksDrawer}
                  className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-md border text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    activePlaybook
                      ? activePlaybook.direction === 'BEARISH'
                        ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/45'
                        : 'bg-nv-accent/15 text-nv-accent border-nv-accent/45'
                      : showPlaybooksDrawer
                      ? 'bg-nv-surface-2 text-nv-ink border-nv-border-strong'
                      : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
                  }`}
                >
                  <span>
                    {activePlaybook
                      ? `${activePlaybook.shortName} (${playbookCounts[activePlaybook.id] ?? 0})`
                      : `Playbooks (${STRATEGY_PLAYBOOKS.length})`}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="screener-filters-toggle"
                  onClick={() => setShowFiltersDrawer((v) => !v)}
                  aria-expanded={showFiltersDrawer}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    showFiltersDrawer ||
                    universeFilter !== 'ALL' ||
                    activeVgmState.compositeGrade !== 'ALL' ||
                    filters.minDeliveryPct > 0 ||
                    filters.above200Only ||
                    forensicOnly ||
                    isCustomLensOrWeights ||
                    activeVgmBoundsCount > 0
                      ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/45'
                      : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Filters</span>
                  {showFiltersDrawer ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>

                {onSendToChartsWatchlist && results.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const label = activePlaybook
                        ? activePlaybook.shortName
                        : hasActiveVgmBounds
                        ? `VGM Screen (${results.length})`
                        : `Screener (${results.length})`;
                      onSendToChartsWatchlist(
                        label,
                        results.slice(0, 60).map((s) => s.ticker)
                      );
                    }}
                    className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md bg-nv-canvas hover:bg-nv-surface-2 border border-nv-border text-xs font-medium text-nv-ink-2 hover:text-nv-ink cursor-pointer whitespace-nowrap"
                    title="Send top matching stocks to Supercharts Watchlist"
                  >
                    <CandlestickChart className="w-3.5 h-3.5 text-nv-accent" />
                    <span className="hidden xl:inline">Watchlist</span>
                  </button>
                )}

                {canSaveCustomScreen && (
                  <button
                    type="button"
                    data-testid="nl-save-screen-btn"
                    onClick={() => setShowSavePrompt((v) => !v)}
                    className="inline-flex items-center gap-1 h-8 px-2 text-xs font-medium text-nv-accent bg-nv-accent/10 hover:bg-nv-accent/20 border border-nv-accent/35 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Bookmark className="w-3 h-3" />
                    <span>Save</span>
                  </button>
                )}

                {hasAnyActiveFilter && (
                  <button
                    type="button"
                    onClick={handleResetAll}
                    className="inline-flex items-center gap-1 h-8 px-2 text-xs text-nv-ink-muted hover:text-nv-ink bg-nv-canvas border border-nv-border rounded-md cursor-pointer whitespace-nowrap"
                    title="Reset all active screener filters"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}

                <span
                  className="num text-xs text-nv-ink-muted pl-1 whitespace-nowrap"
                  data-testid="screener-match-count"
                >
                  <strong className="text-nv-ink">{results.length}</strong>/{universeScopedStocks.length}
                </span>
              </div>
            </div>

            {/* Phoenix Quick-Preset Chips + Chart Grid / Table Toggle + All-NSE Universe Trigger */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-nv-border/60">
              <div className="flex flex-wrap items-center gap-1 overflow-x-auto no-scrollbar">
                {PHOENIX_QUICK_PRESETS.map((qp) => (
                  <button
                    key={qp.id}
                    type="button"
                    title={qp.hint}
                    data-testid={`phoenix-preset-${qp.id.toLowerCase()}`}
                    onClick={() => setPhoenixPreset(qp.id)}
                    className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer whitespace-nowrap transition-colors ${
                      phoenixPreset === qp.id
                        ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/45 font-semibold'
                        : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                    }`}
                  >
                    {qp.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {onLoadAllNseUniverse && (
                  <button
                    type="button"
                    disabled={isLoadingAllNse || universeScope === 'ALL_NSE'}
                    onClick={onLoadAllNseUniverse}
                    data-testid="load-all-nse-universe-btn"
                    title="Expand universe from Nifty 500 (~500 stocks) to Full NSE (~2,000+ equities)"
                    className={`inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded border cursor-pointer whitespace-nowrap disabled:opacity-70 ${
                      universeScope === 'ALL_NSE'
                        ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40 font-semibold'
                        : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
                    }`}
                  >
                    {isLoadingAllNse ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                    <span>{universeScope === 'ALL_NSE' ? `All NSE (${stocks.length})` : 'Expand All NSE'}</span>
                  </button>
                )}

                <div className="inline-flex items-center gap-0.5 bg-nv-canvas border border-nv-border rounded p-0.5">
                  <button
                    type="button"
                    onClick={() => setScreenerDisplayMode('TABLE')}
                    title="Table View"
                    data-testid="screener-view-table"
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded cursor-pointer ${
                      screenerDisplayMode === 'TABLE'
                        ? 'bg-nv-primary text-nv-on-primary font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    <Table2 className="w-3 h-3" />
                    <span>Table</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setScreenerDisplayMode('CHART_GRID')}
                    title="Visual Sparkline Chart Grid"
                    data-testid="screener-view-chart-grid"
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded cursor-pointer ${
                      screenerDisplayMode === 'CHART_GRID'
                        ? 'bg-nv-primary text-nv-on-primary font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    <LayoutGrid className="w-3 h-3" />
                    <span>Chart Grid</span>
                  </button>
                </div>

                <MethodologyPopover
                  title="Multi-Factor VGM & Technical Screener"
                  summary="Combines Value, Growth & Momentum percentiles with Weinstein Stage Analysis, Natural-Language AI filtering, and instant risk sizing."
                  rules={[
                    'V / G / M scores rank each stock (0–100) relative to its NSE peers.',
                    'Use Phoenix Preset Chips for 1-click 52W High/Low, 20-EMA Pullbacks, 55D Pivot Breakouts, Volume Spikes, or Growth ≥20% + Stage 2.',
                    'Toggle Chart Grid to visually scan 12-month price trajectories side by side.',
                    'Use row icons to Watchlist, Copy, Calculate Position Size, or open the Slide-Over Quick Chart without losing scroll position.',
                  ]}
                />
              </div>
            </div>

            {/* Collapsible Advanced Filters Drawer (Universe, VGM Grades, Delivery, >200D, Forensic, Group/Industry, Weights & Opp Map) */}
            {showFiltersDrawer && (
              <div
                data-testid="screener-advanced-filters-drawer"
                className="pt-2 border-t border-nv-border/80 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div
                      className="inline-flex items-center gap-0.5 bg-nv-canvas border border-nv-border rounded p-0.5"
                      role="group"
                      aria-label="Filter by NSE Universe"
                    >
                      {(
                        [
                          { id: 'ALL', label: 'All 500' },
                          { id: 'NIFTY50', label: 'Nifty 50' },
                          { id: 'FNO', label: 'F&O' },
                        ] as const
                      ).map((u) => {
                        const active = universeFilter === u.id;
                        return (
                          <button
                            key={u.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setUniverseFilter(u.id)}
                            className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                              active
                                ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                                : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                            }`}
                          >
                            {u.label}
                          </button>
                        );
                      })}
                    </div>

                    <div
                      className="inline-flex items-center gap-0.5 bg-nv-canvas border border-nv-border rounded p-0.5"
                      role="group"
                      aria-label="Filter by VGM Grade"
                    >
                      <span className="text-[10px] text-nv-ink-subtle px-1 uppercase tracking-wider font-medium">
                        VGM
                      </span>
                      {GRADES.map((g) => {
                        const active = activeVgmState.compositeGrade === g;
                        return (
                          <button
                            key={g}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              handleVgmStateChange({
                                ...activeVgmState,
                                compositeGrade: g,
                              })
                            }
                            className={`px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded border transition-colors cursor-pointer whitespace-nowrap ${
                              active
                                ? GRADE_PILL_ACTIVE[g]
                                : 'border-transparent text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                            }`}
                          >
                            {g === 'ALL' ? `All (${gradeCounts.ALL})` : `${g} (${gradeCounts[g]})`}
                          </button>
                        );
                      })}
                    </div>

                    <label className="inline-flex items-center gap-1 text-[11px] text-nv-ink-muted">
                      <span>Delivery</span>
                      <select
                        value={filters.minDeliveryPct}
                        onChange={(e) =>
                          setFilters((p) => ({ ...p, minDeliveryPct: Number(e.target.value) }))
                        }
                        aria-label="Minimum delivery percentage"
                        className="h-7 px-1.5 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink focus:outline-none focus:border-nv-accent"
                      >
                        <option value={0}>Any</option>
                        <option value={50}>≥50%</option>
                        <option value={60}>≥60%</option>
                        <option value={70}>≥70%</option>
                      </select>
                    </label>

                    <label className="inline-flex items-center gap-1 h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink-2 cursor-pointer whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={filters.above200Only}
                        onChange={(e) =>
                          setFilters((p) => ({ ...p, above200Only: e.target.checked }))
                        }
                        className="accent-nv-accent"
                      />
                      <span>Above 200-DMA</span>
                    </label>

                    <label
                      data-testid="screener-forensic-filter"
                      className={`inline-flex items-center gap-1 h-7 px-2 rounded text-[11px] cursor-pointer whitespace-nowrap border ${
                        forensicOnly
                          ? 'bg-nv-negative/15 border-nv-negative/40 text-nv-negative'
                          : 'bg-nv-canvas border-nv-border text-nv-ink-2'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={forensicOnly}
                        onChange={(e) => setForensicOnly(e.target.checked)}
                        className="accent-[#F23645]"
                      />
                      <span>Forensic Flags Only</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowVgmDrawer((v) => !v)}
                      aria-expanded={showVgmDrawer}
                      className={`inline-flex items-center gap-1 h-7 px-2 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                        isCustomLensOrWeights || activeVgmBoundsCount > 0 || showVgmDrawer
                          ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/45'
                          : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
                      }`}
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span className="num">
                        {isDefaultVgmWeights(activeVgmState.weights)
                          ? 'VGM Weights'
                          : `${Math.round(activeNormWeights.value)}/${Math.round(
                              activeNormWeights.growth
                            )}/${Math.round(activeNormWeights.momentum)}`}
                        {isCustomHorizon ? ` · ${activeHorizon.slice(0, 2).toUpperCase()}` : ''}
                      </span>
                    </button>

                    {results.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowOpportunityMap((v) => !v)}
                        aria-expanded={showOpportunityMap}
                        className={`inline-flex items-center gap-1 h-7 px-2 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                          showOpportunityMap
                            ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/45'
                            : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
                        }`}
                      >
                        <Crosshair className="w-3 h-3" />
                        <span>Opportunity Map</span>
                      </button>
                    )}

                    {hasActiveVgmBounds && (
                      <button
                        type="button"
                        onClick={() => setShowNearMisses((v) => !v)}
                        className={`inline-flex items-center gap-1 h-7 px-2 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                          showNearMisses
                            ? 'bg-amber-500/15 text-nv-warn border-amber-500/45'
                            : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
                        }`}
                      >
                        Near-Misses (±5)
                      </button>
                    )}
                  </div>
                </div>

                {/* Sub-sector Group › Industry + Screener Cohort Averages */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-nv-border/60">
                  <div
                    className="flex flex-wrap items-center gap-1.5 text-[11px] text-nv-ink-muted"
                    data-testid="screener-hierarchy-filters"
                  >
                    <span className="text-nv-ink-subtle">Sub-Sector:</span>
                    <select
                      data-testid="screener-group-select"
                      aria-label="Filter by Group"
                      value={filters.group ?? 'ALL'}
                      onChange={(e) =>
                        setFilters((p) => ({
                          ...p,
                          group: e.target.value,
                          industry: 'ALL',
                        }))
                      }
                      className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink focus:outline-none focus:border-nv-accent max-w-[160px]"
                    >
                      {groupOptions.map((grp) => (
                        <option key={grp.value} value={grp.value}>
                          {grp.label}
                        </option>
                      ))}
                    </select>
                    <span className="text-nv-border-strong">›</span>
                    <select
                      data-testid="screener-industry-select"
                      aria-label="Filter by Industry"
                      value={filters.industry ?? 'ALL'}
                      onChange={(e) =>
                        setFilters((p) => ({
                          ...p,
                          industry: e.target.value,
                        }))
                      }
                      className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink focus:outline-none focus:border-nv-accent max-w-[170px]"
                    >
                      {industryOptions.map((ind) => (
                        <option key={ind.value} value={ind.value}>
                          {ind.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {screenerBreadth && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-nv-ink-muted num">
                      <span>
                        Avg VGM <strong className="text-nv-info">{screenerBreadth.avgV}</strong>/
                        <strong className="text-nv-positive">{screenerBreadth.avgG}</strong>/
                        <strong className="text-nv-accent">{screenerBreadth.avgM}</strong>
                      </span>
                      <span className="text-nv-ink-subtle">·</span>
                      <span>
                        P/E{' '}
                        <strong className="text-nv-ink">
                          {screenerBreadth.avgPe > 0 ? `${screenerBreadth.avgPe.toFixed(1)}x` : '—'}
                        </strong>
                      </span>
                      <span className="text-nv-ink-subtle">·</span>
                      <span>
                        ROCE <strong className="text-nv-ink">{screenerBreadth.avgRoce.toFixed(1)}%</strong>
                      </span>
                      <span className="text-nv-ink-subtle">·</span>
                      <span>
                        &gt;200D <strong className="text-nv-positive">{screenerBreadth.pctAbove200}%</strong>
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Expandable Drawer: 1-Click NL Presets & Saved Screens */}
            {showPresetsDrawer && (
              <div className="pt-2 border-t border-nv-border/80 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] uppercase tracking-wider text-nv-ink-subtle font-semibold mr-0.5">
                    Presets
                  </span>
                  {DEFAULT_NL_PRESETS.map((preset) => {
                    const isActive = activePresetId === preset.id;
                    const hTag =
                      preset.momentumHorizon && preset.momentumHorizon !== 'canonical'
                        ? PLAYBOOK_HORIZON_TAG[preset.momentumHorizon].short
                        : null;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`nl-preset-${preset.id}`}
                        onClick={() => handleApplyPreset(preset.id)}
                        title={preset.description}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                          isActive
                            ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/50'
                            : 'bg-nv-canvas text-nv-ink-2 hover:text-nv-ink hover:border-nv-border-strong border-nv-border'
                        }`}
                      >
                        <span>{preset.name}</span>
                        {hTag && (
                          <span className="text-[10px] font-mono text-nv-ink-subtle">
                            · {hTag}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {savedScreens.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10.5px] uppercase tracking-wider text-nv-ink-subtle font-semibold mr-0.5">
                      Saved
                    </span>
                    {savedScreens.map((scr) => (
                      <div
                        key={scr.id}
                        className="inline-flex items-center bg-nv-canvas border border-nv-border rounded overflow-hidden"
                      >
                        <button
                          type="button"
                          data-testid={`saved-screen-${scr.id}`}
                          onClick={() => handleApplySavedScreen(scr)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-nv-positive hover:bg-nv-positive/10 cursor-pointer whitespace-nowrap"
                        >
                          <BookmarkCheck className="w-3 h-3" />
                          {scr.name}
                        </button>
                        {onDeleteCustomScreen && (
                          <button
                            type="button"
                            onClick={() => onDeleteCustomScreen(scr.id)}
                            aria-label={`Delete saved screen ${scr.name}`}
                            className="px-1.5 py-0.5 text-nv-ink-subtle hover:text-nv-negative border-l border-nv-border cursor-pointer"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Save Custom Screen inline form */}
            {showSavePrompt && canSaveCustomScreen && (
              <form
                onSubmit={handleConfirmSaveScreen}
                className="flex flex-wrap items-center gap-2 p-2 bg-nv-canvas border border-nv-accent/35 rounded"
              >
                <input
                  type="text"
                  data-testid="nl-save-screen-name"
                  value={customScreenName}
                  onChange={(e) => setCustomScreenName(e.target.value)}
                  placeholder="Name this custom screen (e.g., High ROCE Compounders)..."
                  className="flex-1 min-w-[220px] h-7 px-2 bg-nv-surface border border-nv-border focus:border-nv-accent rounded text-xs text-nv-ink focus:outline-none"
                />
                <button
                  type="submit"
                  data-testid="nl-save-screen-confirm"
                  className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-semibold text-white bg-nv-positive hover:bg-[#34D399] rounded cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setShowSavePrompt(false)}
                  className="h-7 px-2 text-xs text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                >
                  Cancel
                </button>
              </form>
            )}

            {/* Active AI Filter Pills (auto-shown whenever active) */}
            {activeNlPills.length > 0 && (
              <div
                className="pt-1.5 border-t border-nv-border/80 space-y-1"
                data-testid="nl-active-pills-bar"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-semibold">
                    AI Rules:
                  </span>
                  {activeNlPills.map((pill) => {
                    const isNumeric = Boolean(CLIENT_FIELD_META[pill.field]?.numeric);
                    const isEditing = editingPillId === pill.id;
                    const style = PILL_CATEGORY_STYLES[pill.category];

                    return (
                      <div
                        key={pill.id}
                        data-testid={`nl-pill-${pill.field}`}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-mono ${style}`}
                      >
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <span>{CLIENT_FIELD_META[pill.field].shortLabel}</span>
                            {(pill.operator === 'gte' || pill.operator === 'lte') && (
                              <button
                                type="button"
                                onClick={() => handleTogglePillOperator(pill.id)}
                                title="Toggle ≥ / ≤"
                                className="px-1 bg-nv-canvas rounded text-nv-ink cursor-pointer"
                              >
                                {pill.operator === 'gte' ? '≥' : '≤'}
                              </button>
                            )}
                            <input
                              type="number"
                              step="any"
                              autoFocus
                              value={editingPillVal}
                              onChange={(e) => setEditingPillVal(e.target.value)}
                              onBlur={() => handleCommitEditPill(pill.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleCommitEditPill(pill.id);
                                if (e.key === 'Escape') setEditingPillId(null);
                              }}
                              className="num w-14 h-5 px-1 bg-nv-canvas border border-nv-accent rounded text-[11px] text-nv-ink focus:outline-none"
                            />
                            <button
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => handleCommitEditPill(pill.id)}
                              className="text-nv-positive cursor-pointer"
                              aria-label="Apply edited threshold"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleStartEditPill(pill)}
                            title={
                              isNumeric
                                ? 'Click to edit numeric threshold inline'
                                : 'Click to toggle filter value'
                            }
                            className="inline-flex items-center gap-1 font-semibold cursor-pointer hover:underline"
                          >
                            <span>{pill.label}</span>
                            {isNumeric && <Pencil className="w-2.5 h-2.5 opacity-70" />}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemovePill(pill.id)}
                          aria-label={`Remove filter ${pill.label}`}
                          className="ml-0.5 opacity-75 hover:opacity-100 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveNlPills([]);
                      setActivePresetId(null);
                      setNlExplanation(null);
                      setNlMeta(null);
                    }}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                </div>

                {(nlExplanation || nlMeta) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-nv-ink-muted">
                    <span>{nlExplanation}</span>
                    {nlMeta && (
                      <span className="num text-[10.5px] text-nv-ink-subtle">
                        {nlMeta.modelUsed} · {nlMeta.latencyMs}ms
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {nlError && (
              <div className="text-[11px] text-nv-accent bg-nv-accent/10 border border-nv-accent/30 rounded px-2.5 py-1">
                {nlError}
              </div>
            )}
            {saveFeedback && (
              <div className="text-[11px] text-nv-positive bg-nv-positive/10 border border-nv-positive/30 rounded px-2.5 py-1">
                {saveFeedback}
              </div>
            )}
          </div>

          {/* Expandable Drawer: Desk Strategy Playbooks */}
          {showPlaybooksDrawer && (
            <div className="bg-nv-surface border border-nv-border rounded-lg p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink mr-1">
                    Strategy Playbooks
                  </span>
                  <div className="inline-flex items-center bg-nv-canvas border border-nv-border rounded p-0.5 text-[11px]">
                    {(
                      [
                        { id: 'ALL', label: `All (${STRATEGY_PLAYBOOKS.length})` },
                        {
                          id: 'BULLISH',
                          label: `Bullish (${STRATEGY_PLAYBOOKS.filter((p) => p.direction === 'BULLISH').length})`,
                        },
                        {
                          id: 'BEARISH',
                          label: `Bearish (${STRATEGY_PLAYBOOKS.filter((p) => p.direction === 'BEARISH').length})`,
                        },
                      ] as const
                    ).map((tab) => {
                      const isSelected = playbookDirectionFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          data-testid={`playbook-dir-${tab.id.toLowerCase()}`}
                          onClick={() => setPlaybookDirectionFilter(tab.id)}
                          className={`px-2 py-0.5 rounded font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            isSelected
                              ? tab.id === 'BEARISH'
                                ? 'bg-nv-negative/15 text-nv-negative'
                                : tab.id === 'BULLISH'
                                ? 'bg-nv-positive/15 text-nv-positive'
                                : 'bg-nv-accent/15 text-nv-accent'
                              : 'text-nv-ink-muted hover:text-nv-ink'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="inline-flex items-center bg-nv-canvas border border-nv-border rounded p-0.5 text-[11px]">
                    {(
                      [
                        { id: 'ALL', label: 'All Horizons' },
                        {
                          id: 'intraday',
                          label: `ID (${STRATEGY_PLAYBOOKS.filter((p) => p.momentumHorizon === 'intraday').length})`,
                        },
                        {
                          id: 'swing',
                          label: `SW (${STRATEGY_PLAYBOOKS.filter((p) => p.momentumHorizon === 'swing').length})`,
                        },
                        { id: 'mediumTerm', label: 'MT' },
                        { id: 'longTerm', label: 'LT' },
                      ] as const
                    ).map((htab) => {
                      const isSelected = playbookHorizonFilter === htab.id;
                      return (
                        <button
                          key={htab.id}
                          type="button"
                          data-testid={`playbook-horizon-${htab.id}`}
                          onClick={() => setPlaybookHorizonFilter(htab.id)}
                          className={`px-2 py-0.5 rounded font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            isSelected
                              ? htab.id === 'intraday'
                                ? 'bg-amber-500/15 text-nv-warn'
                                : htab.id === 'swing'
                                ? 'bg-sky-500/15 text-nv-info'
                                : 'bg-nv-accent/15 text-nv-accent'
                              : 'text-nv-ink-muted hover:text-nv-ink'
                          }`}
                        >
                          {htab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {playbookHorizonFilter === 'intraday' && (
                    <button
                      type="button"
                      onClick={() => void handleSyncIntradayMomentum()}
                      disabled={isSyncingIntraday}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-nv-warn hover:bg-amber-500/20 text-[11px] font-medium cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      {isSyncingIntraday ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : null}
                      <span>{isSyncingIntraday ? 'Syncing...' : 'Sync Intraday'}</span>
                    </button>
                  )}
                  {activePlaybook?.requiresDwmRsiSync && onStocksUpdated && (
                    <button
                      type="button"
                      onClick={() => void handleSyncDwmRsi(true)}
                      disabled={isSyncingDwmRsi}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-negative/40 bg-nv-negative/10 text-nv-negative hover:bg-nv-negative/20 text-[11px] font-medium cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      {isSyncingDwmRsi ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : null}
                      <span>{isSyncingDwmRsi ? 'Syncing DWM...' : 'Sync DWM RSI'}</span>
                    </button>
                  )}
                  {activePlaybook && (
                    <button
                      type="button"
                      onClick={() => {
                        setActivePlaybookId(null);
                        handleVgmStateChange({
                          ...activeVgmState,
                          momentumHorizon: 'canonical',
                          vRange: { min: null, max: null },
                          gRange: { min: null, max: null },
                          mRange: { min: null, max: null },
                        });
                        if (filters.sortBy === 'swingRvol' || filters.sortBy === 'intradayRvol') {
                          setFilters((prev) => ({ ...prev, sortBy: 'weightedVgm', sortDir: 'desc' }));
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-nv-ink-muted hover:text-nv-ink bg-nv-canvas border border-nv-border rounded cursor-pointer whitespace-nowrap"
                    >
                      <X className="w-3 h-3" />
                      <span>Clear</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-1.5 max-h-[196px] overflow-y-auto pr-0.5">
                {STRATEGY_PLAYBOOKS.filter((pb) => {
                  if (activePlaybookId === pb.id) return true;
                  const dirOk =
                    playbookDirectionFilter === 'ALL' || pb.direction === playbookDirectionFilter;
                  const horizonOk =
                    playbookHorizonFilter === 'ALL' ||
                    pb.momentumHorizon === playbookHorizonFilter ||
                    (playbookHorizonFilter === 'longTerm' && pb.momentumHorizon === 'canonical');
                  return dirOk && horizonOk;
                }).map((pb) => {
                  const isActive = activePlaybookId === pb.id;
                  const isBearish = pb.direction === 'BEARISH';
                  const isIntraday =
                    pb.category === 'INTRADAY_MOMENTUM' || pb.momentumHorizon === 'intraday';
                  const count = playbookCounts[pb.id] ?? 0;
                  const hMeta = PLAYBOOK_HORIZON_TAG[pb.momentumHorizon];
                  return (
                    <button
                      key={pb.id}
                      type="button"
                      data-testid={`playbook-${pb.id}`}
                      title={`${pb.name} (${isBearish ? 'Bearish / Short' : 'Bullish / Long'} · ${hMeta.label} · ${pb.formulaBadge}) — ${pb.rationale}`}
                      onClick={() => {
                        const nextId = activePlaybookId === pb.id ? null : pb.id;
                        setActivePlaybookId(nextId);
                        if (nextId) {
                          handleVgmStateChange({
                            ...activeVgmState,
                            momentumHorizon: pb.momentumHorizon,
                            vRange: pb.vgmRangePatch?.vRange ?? { min: null, max: null },
                            gRange: pb.vgmRangePatch?.gRange ?? { min: null, max: null },
                            mRange: pb.vgmRangePatch?.mRange ?? { min: null, max: null },
                          });
                          if (pb.defaultSortBy) {
                            setFilters((prev) => ({
                              ...prev,
                              sortBy: pb.defaultSortBy!,
                              sortDir: 'desc',
                            }));
                          } else if (
                            filters.sortBy === 'swingRvol' ||
                            filters.sortBy === 'intradayRvol'
                          ) {
                            setFilters((prev) => ({
                              ...prev,
                              sortBy: 'weightedVgm',
                              sortDir: 'desc',
                            }));
                          }
                        } else {
                          handleVgmStateChange({
                            ...activeVgmState,
                            momentumHorizon: 'canonical',
                            vRange: { min: null, max: null },
                            gRange: { min: null, max: null },
                            mRange: { min: null, max: null },
                          });
                          if (
                            filters.sortBy === 'swingRvol' ||
                            filters.sortBy === 'intradayRvol'
                          ) {
                            setFilters((prev) => ({
                              ...prev,
                              sortBy: 'weightedVgm',
                              sortDir: 'desc',
                            }));
                          }
                        }
                      }}
                      className={`flex items-center justify-between gap-1.5 px-2 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer text-left min-w-0 ${
                        isActive
                          ? isBearish
                            ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/50'
                            : isIntraday
                            ? 'bg-amber-500/15 text-nv-warn border-amber-500/50'
                            : 'bg-nv-accent/15 text-nv-accent border-nv-accent/50'
                          : isBearish
                          ? 'bg-nv-canvas text-nv-ink-2 hover:text-nv-negative hover:border-nv-negative/45 border-nv-negative/25'
                          : 'bg-nv-canvas text-nv-ink-2 hover:text-nv-ink hover:border-nv-border-strong border-nv-border'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1 min-w-0">
                        <span
                          className={`text-[10px] font-mono shrink-0 ${
                            isBearish
                              ? 'text-nv-negative'
                              : pb.momentumHorizon === 'intraday'
                              ? 'text-nv-warn'
                              : pb.momentumHorizon === 'swing'
                              ? 'text-nv-info'
                              : 'text-nv-ink-subtle'
                          }`}
                        >
                          {isBearish ? `↓${hMeta.short}` : hMeta.short}
                        </span>
                        <span className="truncate">{pb.shortName}</span>
                      </span>
                      <span
                        className={`num text-[10.5px] font-mono shrink-0 ${
                          isActive
                            ? ''
                            : count === 0
                            ? 'text-nv-ink-subtle/60'
                            : isBearish
                            ? 'text-nv-negative/80'
                            : 'text-nv-ink-subtle'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Active Playbook Telemetry Strip (shown whenever a playbook is selected, even when drawer is closed) */}
          {activePlaybook && (
            <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span
                  className={`font-mono font-semibold ${
                    activePlaybook.direction === 'BEARISH' ? 'text-nv-negative' : 'text-nv-positive'
                  }`}
                >
                  {activePlaybook.direction === 'BEARISH' ? 'SHORT' : 'LONG'}
                </span>
                <span className="text-nv-border-strong">·</span>
                <span className="font-semibold text-nv-ink">{activePlaybook.name}</span>
                <span className="text-nv-border-strong">·</span>
                <span className="font-mono text-nv-accent">{activePlaybook.formulaBadge}</span>
                <span className="text-nv-ink-muted hidden md:inline truncate">
                  — {activePlaybook.rationale}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {activePlaybook.momentumHorizon === 'intraday' && (
                  <button
                    type="button"
                    onClick={() => void handleSyncIntradayMomentum()}
                    disabled={isSyncingIntraday}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-accent/40 bg-nv-accent/10 text-nv-accent hover:bg-nv-accent/20 text-[11px] font-medium cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {isSyncingIntraday ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                    <span>{isSyncingIntraday ? 'Syncing...' : 'Sync Intraday'}</span>
                  </button>
                )}
                {activePlaybook.requiresDwmRsiSync && onStocksUpdated && (
                  <button
                    type="button"
                    onClick={() => void handleSyncDwmRsi(true)}
                    disabled={isSyncingDwmRsi}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-negative/40 bg-nv-negative/10 text-nv-negative hover:bg-nv-negative/20 text-[11px] font-medium cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {isSyncingDwmRsi ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                    <span>{isSyncingDwmRsi ? 'Syncing...' : 'Sync DWM RSI'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActivePlaybookId(null);
                    handleVgmStateChange({
                      ...activeVgmState,
                      momentumHorizon: 'canonical',
                      vRange: { min: null, max: null },
                      gRange: { min: null, max: null },
                      mRange: { min: null, max: null },
                    });
                    if (filters.sortBy === 'swingRvol' || filters.sortBy === 'intradayRvol') {
                      setFilters((prev) => ({ ...prev, sortBy: 'weightedVgm', sortDir: 'desc' }));
                    }
                  }}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              </div>
            </div>
          )}

          {/* Expandable Drawer: VGM Factor Weighting & Granular Score Bands */}
          {showVgmDrawer && (
            <VgmWeightFilterPanel
              state={activeVgmState}
              onChange={handleVgmStateChange}
              stocks={universeScopedStocks}
              vMinusMMin={vMinusMMin}
              onChangeVMinusMMin={setVMinusMMin}
              scopeLabel={`${universeFilter === 'NIFTY50' ? 'Nifty 50' : universeFilter === 'FNO' ? 'Nifty F&O' : 'Nifty 500'} · Live VGM Distributions`}
              matchSummary={`${results.length} of ${universeScopedStocks.length}`}
              defaultFiltersOpen={true}
              onSyncIntraday={() => void handleSyncIntradayMomentum(results.map((r) => r.ticker))}
              isSyncingIntraday={isSyncingIntraday}
              intradaySyncNote={intradaySyncNote}
            />
          )}

          {/* Expandable Drawer: Factor Opportunity Map (ScatterChart) */}
          {showOpportunityMap && results.length > 0 && (
            <div
              className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
              data-testid="screener-opportunity-map"
            >
              <div className="px-3 py-2 border-b border-nv-border/80 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Crosshair className="w-3.5 h-3.5 text-nv-accent shrink-0" />
                  <h3 className="text-xs font-semibold text-nv-ink font-sans tracking-[0.01em]">
                    Factor Opportunity Map
                  </h3>
                  <span className="num text-[11px] font-mono text-nv-ink-subtle">
                    {scatterSeriesByGrade.plotted} plotted · click bubble to inspect
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div
                    className="inline-flex items-center gap-0.5 bg-nv-canvas border border-nv-border rounded p-0.5 text-[11px]"
                    role="group"
                    aria-label="Scatter plot axes"
                  >
                    {(
                      [
                        { id: 'VM', label: 'V vs M' },
                        { id: 'GM', label: 'G vs M' },
                        { id: 'PEROE', label: 'Fwd P/E vs ROE' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setScatterPreset(opt.id)}
                        className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                          scatterPreset === opt.id
                            ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowOpportunityMap(false)}
                    className="inline-flex items-center gap-1 h-6.5 px-2 text-[11px] font-medium bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded text-nv-ink-2 cursor-pointer whitespace-nowrap"
                  >
                    <span>Hide</span>
                    <ChevronUp className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="p-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-nv-ink-muted">
                  <div className="flex flex-wrap items-center gap-3 font-mono">
                    {(
                      [
                        { g: 'A' as Grade, color: '#10B981', label: 'A' },
                        { g: 'B' as Grade, color: '#38BDF8', label: 'B' },
                        { g: 'C' as Grade, color: '#F59E0B', label: 'C' },
                        { g: 'D' as Grade, color: '#F97316', label: 'D' },
                        { g: 'F' as Grade, color: '#EF4444', label: 'F' },
                      ] as const
                    ).map((item) => (
                      <span key={item.g} className="inline-flex items-center gap-1">
                        <span
                          className="w-2 h-2 rounded-full inline-block"
                          style={{ backgroundColor: item.color }}
                        />
                        <span>
                          {item.label} ({scatterSeriesByGrade.grouped[item.g].length})
                        </span>
                      </span>
                    ))}
                  </div>
                  <span className="font-mono text-[10.5px] text-nv-ink-subtle">
                    {scatterPreset === 'PEROE'
                      ? 'Sweet Spot: Low P/E (<25x) + High ROE (>15%)'
                      : 'Sweet Spot: Top-Right (>50 on both)'}
                  </span>
                </div>

                <div className="h-[205px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart margin={{ top: 8, right: 14, bottom: 8, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" />
                      <XAxis
                        type="number"
                        dataKey="x"
                        name={
                          scatterPreset === 'VM'
                            ? 'Valuation (V)'
                            : scatterPreset === 'GM'
                            ? 'Growth (G)'
                            : 'Forward P/E'
                        }
                        domain={[0, 100]}
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'JetBrains Mono' }}
                        axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                        tickLine={false}
                        tickFormatter={(v) => (scatterPreset === 'PEROE' ? `${v}x` : `${v}`)}
                      />
                      <YAxis
                        type="number"
                        dataKey="y"
                        name={scatterPreset === 'PEROE' ? 'ROE %' : 'Momentum (M)'}
                        domain={scatterPreset === 'PEROE' ? [-25, 65] : [0, 100]}
                        width={40}
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'JetBrains Mono' }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) => (scatterPreset === 'PEROE' ? `${v}%` : `${v}`)}
                      />
                      <ZAxis type="number" dataKey="zSize" range={[28, 220]} />
                      <ReferenceLine
                        x={scatterPreset === 'PEROE' ? 25 : 50}
                        stroke="var(--nv-border-strong)"
                        strokeDasharray="4 4"
                      />
                      <ReferenceLine
                        y={scatterPreset === 'PEROE' ? 15 : 50}
                        stroke="var(--nv-border-strong)"
                        strokeDasharray="4 4"
                      />
                      <Tooltip
                        cursor={{ strokeDasharray: '3 3', stroke: 'var(--nv-border-strong)' }}
                        content={({ active, payload }) => {
                          if (!active || !payload || !payload[0]) return null;
                          const pt = payload[0].payload as
                            | (typeof scatterSeriesByGrade.grouped.A)[number]
                            | undefined;
                          if (!pt) return null;
                          return (
                            <div
                              className="px-2.5 py-2 rounded-md border shadow-sm text-[11px] font-mono space-y-1 max-w-[230px]"
                              style={{
                                backgroundColor: 'var(--nv-chart-tooltip-bg)',
                                borderColor: 'var(--nv-chart-tooltip-border)',
                                color: 'var(--nv-ink)',
                              }}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-nv-ink">
                                  {pt.ticker} · Grade {pt.grade}
                                </span>
                                <span
                                  className={
                                    pt.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                  }
                                >
                                  {formatSignedPct(pt.change1dPct)}
                                </span>
                              </div>
                              <div className="font-sans text-[11px] text-nv-ink-muted truncate">
                                {pt.name} ({pt.sector})
                              </div>
                              <div className="flex items-center justify-between text-[11px]">
                                <span>CMP {formatInr(pt.cmp)}</span>
                                <span>
                                  {pt.marketCapCr > 0 ? formatInrCr(pt.marketCapCr) : '—'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-nv-ink-2">
                                <span>
                                  V/G/M: {pt.vScore?.toFixed(0) ?? '—'}/
                                  {pt.gScore?.toFixed(0) ?? '—'}/
                                  {pt.mScore?.toFixed(0) ?? '—'}
                                </span>
                                <span>
                                  P/E {pt.fwdPe > 0 ? `${pt.fwdPe.toFixed(1)}x` : '—'} · ROE{' '}
                                  {pt.roePct.toFixed(1)}%
                                </span>
                              </div>
                            </div>
                          );
                        }}
                      />
                      {(
                        [
                          { g: 'F' as Grade, color: '#EF4444' },
                          { g: 'D' as Grade, color: '#F97316' },
                          { g: 'C' as Grade, color: '#F59E0B' },
                          { g: 'B' as Grade, color: '#38BDF8' },
                          { g: 'A' as Grade, color: '#10B981' },
                        ] as const
                      ).map((layer) => (
                        <Scatter
                          key={layer.g}
                          name={`Grade ${layer.g}`}
                          data={scatterSeriesByGrade.grouped[layer.g]}
                          fill={layer.color}
                          fillOpacity={0.78}
                          stroke={layer.color}
                          strokeWidth={1}
                          cursor="pointer"
                          onClick={(node: unknown) => {
                            const ticker =
                              (node as { ticker?: string; payload?: { ticker?: string } })?.ticker ??
                              (node as { payload?: { ticker?: string } })?.payload?.ticker;
                            if (ticker) onInspectStock(ticker);
                          }}
                        />
                      ))}
                    </ScatterChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

      {/* Screener Data Grid */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        {isCustomLensOrWeights && (
          <div
            role="status"
            data-testid="screener-custom-vgm-disclaimer"
            className="px-3.5 py-2 bg-amber-500/10 border-b border-amber-500/35 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                <strong className="font-semibold">
                  {isCustomHorizon && !isCustomWeights
                    ? 'Momentum Horizon Lens Disclaimer:'
                    : 'Custom VGM Disclaimer:'}
                </strong>{' '}
                {isCustomHorizon ? `Active Momentum Lens: ${activeHorizon}. ` : ''}
                Wtd VGM reflects your active simulation (
                <span className="font-mono tabular-nums">
                  {Math.round(activeNormWeights.value)}% V / {Math.round(activeNormWeights.growth)}% G /{' '}
                  {Math.round(activeNormWeights.momentum)}% M
                </span>
                ) and differs from the canonical 33.3% universe default (<span className="font-mono">Comp VGM</span>) used across Desk Briefing and Stock Inspect.
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                handleVgmStateChange({
                  ...activeVgmState,
                  momentumHorizon: 'canonical',
                  weights: { ...DEFAULT_VGM_WEIGHTS },
                })
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-600/50 dark:border-amber-400/50 bg-nv-surface text-[11px] font-medium text-amber-900 dark:text-amber-200 hover:bg-nv-surface-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset to Canonical</span>
            </button>
          </div>
        )}
        {screenerDisplayMode === 'CHART_GRID' ? (
          <div
            className="p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 max-h-[calc(100vh-225px)] overflow-y-auto"
            data-testid="screener-chart-grid"
          >
            {displayedResults.slice(0, 48).map((s) => {
              const st = stageAnalyses.get(s.ticker);
              const pts = (s.priceHistory12m?.map((m) => m.close) ?? s.priceHistory?.slice(-20).map((p) => p.close) ?? []).filter(
                (v) => Number.isFinite(v) && v > 0
              );
              const minP = pts.length > 0 ? Math.min(...pts) : s.cmp * 0.9;
              const maxP = pts.length > 0 ? Math.max(...pts) : s.cmp * 1.1;
              const span = Math.max(0.01, maxP - minP);
              const poly = pts
                .map((v, idx) => {
                  const x = pts.length > 1 ? (idx / (pts.length - 1)) * 180 : 90;
                  const y = 44 - ((v - minP) / span) * 38;
                  return `${x.toFixed(1)},${y.toFixed(1)}`;
                })
                .join(' ');
              const isPos = s.change1mPct >= 0;

              return (
                <div
                  key={s.ticker}
                  onClick={() => onInspectStock(s.ticker)}
                  className="bg-nv-canvas border border-nv-border hover:border-nv-border-strong rounded-lg p-3 space-y-2 cursor-pointer transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-xs text-nv-ink">{s.ticker}</span>
                        <GradeBadge grade={s.vgmGrade} />
                        {st && (
                          <span className="text-[10px] font-mono font-semibold text-nv-positive">
                            {st.stageShortBadge} · RS {st.rsRating}
                          </span>
                        )}
                      </div>
                      <div className="text-[10.5px] text-nv-ink-muted truncate">{s.name}</div>
                    </div>
                    <div className="text-right font-mono shrink-0">
                      <div className="text-xs font-bold text-nv-ink">{formatInr(s.cmp)}</div>
                      <div className={`text-[10.5px] font-semibold ${s.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                        {formatSignedPct(s.change1dPct)}
                      </div>
                    </div>
                  </div>

                  <div className="h-12 w-full bg-nv-surface/70 border border-nv-border/60 rounded flex items-center justify-center px-1">
                    {pts.length >= 2 ? (
                      <svg viewBox="0 0 180 48" className="w-full h-11 overflow-visible">
                        <polyline
                          fill="none"
                          stroke={isPos ? '#10b981' : '#f43f5e'}
                          strokeWidth="1.8"
                          points={poly}
                        />
                      </svg>
                    ) : (
                      <span className="text-[10px] text-nv-ink-subtle font-mono">No sparkline bars</span>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-[10px] font-mono text-nv-ink-muted pt-0.5">
                    <span>
                      50D {s.above50Dma ? '✓' : '×'} · 200D {s.above200Dma ? '✓' : '×'}
                    </span>
                    <div className="inline-flex items-center gap-1">
                      {onToggleWatchlist && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleWatchlist(s.ticker);
                          }}
                          title="Toggle Watchlist"
                          className={`p-1 rounded hover:bg-nv-surface cursor-pointer ${
                            watchlistSet?.has(s.ticker) ? 'text-nv-positive' : 'text-nv-ink-muted'
                          }`}
                        >
                          {watchlistSet?.has(s.ticker) ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
                        </button>
                      )}
                      {onOpenPositionSizer && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenPositionSizer(s.ticker, st?.setup.stopLoss);
                          }}
                          title="Size Position"
                          className="p-1 rounded text-nv-ink-muted hover:text-nv-accent hover:bg-nv-surface cursor-pointer"
                        >
                          <Calculator className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {onQuickChart && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickChart(s.ticker);
                          }}
                          title="Slide-Over Quick Chart"
                          className="p-1 rounded text-nv-ink-muted hover:text-nv-info hover:bg-nv-surface cursor-pointer"
                        >
                          <BarChart2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
        <div className="overflow-x-auto max-h-[calc(100vh-225px)] overflow-y-auto" data-testid="screener-table-scroll">
          <table className="w-full text-[11.5px] border-collapse">
            <thead className="sticky top-0 z-10 bg-nv-chrome shadow-[0_1px_0_0_var(--nv-border)]">
              <tr className="bg-nv-chrome border-b border-nv-border text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                <th className="text-left font-medium px-2.5 py-2">
                  <button type="button" onClick={() => toggleSort('ticker')} className="cursor-pointer hover:text-nv-ink whitespace-nowrap">
                    Ticker{renderSortIcon('ticker')}
                  </button>
                </th>
                <th className="text-left font-medium px-1.5 py-2.5">Sector</th>
                <th
                  className="text-left font-medium px-1.5 py-2.5 whitespace-nowrap"
                  title="Weinstein Stage (ES2/MS2/LS2/S1B/S3/S4) and IBD RS Rating (1–99)"
                >
                  Stage · RS
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button type="button" onClick={() => toggleSort('cmp')} className="cursor-pointer hover:text-nv-ink whitespace-nowrap">
                    CMP{renderSortIcon('cmp')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button type="button" onClick={() => toggleSort('change1dPct')} className="cursor-pointer hover:text-nv-ink whitespace-nowrap">
                    1D %{renderSortIcon('change1dPct')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button type="button" onClick={() => toggleSort('change1mPct')} className="cursor-pointer hover:text-nv-ink whitespace-nowrap">
                    1M %{renderSortIcon('change1mPct')}
                  </button>
                </th>
                <th className="hidden 2xl:table-cell text-right font-medium px-1.5 py-2.5">
                  <button type="button" onClick={() => toggleSort('change3mPct')} className="cursor-pointer hover:text-nv-ink whitespace-nowrap">
                    3M %{renderSortIcon('change3mPct')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('vScore')}
                    title="Valuation (V) percentile score (0-100)"
                    className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                  >
                    V{renderSortIcon('vScore')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('gScore')}
                    title="Growth (G) percentile score (0-100)"
                    className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                  >
                    G{renderSortIcon('gScore')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('mScore')}
                    title={`Momentum (M) percentile score for active lens: ${activeHorizon}`}
                    className={`cursor-pointer hover:text-nv-ink whitespace-nowrap ${
                      isCustomHorizon ? 'text-nv-accent' : ''
                    }`}
                  >
                    {activeHorizon === 'canonical'
                      ? 'M'
                      : activeHorizon === 'longTerm'
                      ? 'M·LT'
                      : activeHorizon === 'mediumTerm'
                      ? 'M·MT'
                      : activeHorizon === 'swing'
                      ? 'M·SW'
                      : 'M·ID'}
                    {renderSortIcon('mScore')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('compositeVgm')}
                    title="Canonical Equal-Weighted Composite VGM baseline score and grade"
                    className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                  >
                    Comp VGM{renderSortIcon('compositeVgm')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('weightedVgm')}
                    title="Dynamically calculated Weighted / Horizon Lens VGM score"
                    className={`cursor-pointer hover:text-nv-ink whitespace-nowrap ${
                      isCustomLensOrWeights ? 'text-nv-accent' : ''
                    }`}
                  >
                    {isCustomHorizon ? 'Lens VGM' : 'Wtd VGM'}
                    {renderSortIcon('weightedVgm')}
                  </button>
                </th>
                <th className="text-left font-medium px-1.5 py-2.5 whitespace-nowrap">
                  <div className="inline-flex items-center gap-1" title="Sort by Long-Term, Medium-Term, Swing, Intraday Momentum, or Relative Volume">
                    <button
                      type="button"
                      onClick={() => toggleSort('mLongTermScore')}
                      className="cursor-pointer hover:text-nv-ink"
                    >
                      LT{renderSortIcon('mLongTermScore')}
                    </button>
                    <span className="text-nv-ink-subtle">·</span>
                    <button
                      type="button"
                      onClick={() => toggleSort('mMediumTermScore')}
                      className="cursor-pointer hover:text-nv-ink"
                    >
                      MT{renderSortIcon('mMediumTermScore')}
                    </button>
                    <span className="text-nv-ink-subtle">·</span>
                    <button
                      type="button"
                      onClick={() => toggleSort('mSwingScore')}
                      className="cursor-pointer hover:text-nv-ink"
                    >
                      SW{renderSortIcon('mSwingScore')}
                    </button>
                    <span className="text-nv-ink-subtle">·</span>
                    <button
                      type="button"
                      onClick={() => toggleSort('mIntradayScore')}
                      className="cursor-pointer hover:text-nv-ink"
                    >
                      ID{renderSortIcon('mIntradayScore')}
                    </button>
                    <span className="text-nv-ink-subtle">·</span>
                    <button
                      type="button"
                      onClick={() =>
                        toggleSort(activeHorizon === 'intraday' ? 'intradayRvol' : 'swingRvol')
                      }
                      title={
                        activeHorizon === 'intraday'
                          ? 'Sort by Intraday Session RVol (vs 10D Avg)'
                          : 'Sort by Swing RVol (vs 20D Avg)'
                      }
                      className={`cursor-pointer hover:text-nv-ink ${
                        filters.sortBy === 'swingRvol' || filters.sortBy === 'intradayRvol'
                          ? 'text-nv-accent'
                          : ''
                      }`}
                    >
                      RVol
                      {renderSortIcon(
                        activeHorizon === 'intraday' ? 'intradayRvol' : 'swingRvol'
                      )}
                    </button>
                  </div>
                </th>
                <th className="hidden 2xl:table-cell text-right font-medium px-1.5 py-2.5">
                  <button type="button" onClick={() => toggleSort('marketCapCr')} className="cursor-pointer hover:text-nv-ink whitespace-nowrap">
                    Mkt Cap{renderSortIcon('marketCapCr')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button type="button" onClick={() => toggleSort('fwdPe')} className="cursor-pointer hover:text-nv-ink whitespace-nowrap">
                    Fwd P/E{renderSortIcon('fwdPe')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('evEbitda')}
                    title="EV/EBITDA for audited non-BFSI stocks; live P/B (or P/ABV) for BFSI and non-audited equities"
                    className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                  >
                    EV/EB · P/B{renderSortIcon('evEbitda')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button type="button" onClick={() => toggleSort('roePct')} className="cursor-pointer hover:text-nv-ink whitespace-nowrap">
                    ROE %{renderSortIcon('roePct')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('patCagr3yPct')}
                    title="Audited 3Y PAT CAGR where loaded; live forward FY EPS growth % otherwise"
                    className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                  >
                    PAT / EPS Gr{renderSortIcon('patCagr3yPct')}
                  </button>
                </th>
                <th className="text-right font-medium px-1.5 py-2.5">
                  <button type="button" onClick={() => toggleSort('deliveryPct')} className="cursor-pointer hover:text-nv-ink whitespace-nowrap">
                    Deliv %{renderSortIcon('deliveryPct')}
                  </button>
                </th>
                <th className="text-left font-medium px-1.5 py-2.5 whitespace-nowrap">
                  Forensics / Quality
                </th>
                <th className="text-right font-medium px-2.5 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {results.length === 0 ? (
                <tr>
                  <td colSpan={21} className="py-10 text-center text-xs text-nv-ink-muted">
                    No equities match the active VGM and Natural-Language screening filters. Click any active filter pill to relax thresholds or reset.
                  </td>
                </tr>
              ) : (
                displayedResults.map((s) => (
                  <tr
                    key={s.ticker}
                    onClick={() => onInspectStock(s.ticker)}
                    className="odd:bg-nv-canvas/25 hover:bg-nv-surface-hover/85 transition-colors cursor-pointer"
                  >
                    <td className="px-2.5 py-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspectStock(s.ticker);
                        }}
                        className="text-left group cursor-pointer"
                      >
                        <div className="flex items-center gap-1 whitespace-nowrap">
                          <span className="font-mono font-semibold text-nv-ink group-hover:text-nv-accent transition-colors">
                            {s.ticker}
                          </span>
                          {isNiftyFnoTicker(s.ticker) && (
                            <span
                              title="NSE F&O Derivatives Eligible"
                              className="text-[10px] font-mono text-nv-ink-subtle leading-tight whitespace-nowrap shrink-0"
                            >
                              · F&amp;O
                            </span>
                          )}
                          {(() => {
                            const cong = getConglomerateProfile(s.ticker);
                            if (!cong) return null;
                            return (
                              <span
                                title={`${cong.headline} — ${cong.applesToOrangesNote}`}
                                className={`text-[10px] font-mono font-semibold leading-tight whitespace-nowrap shrink-0 ${
                                  cong.archetype === 'HOLDCO'
                                    ? 'text-nv-info'
                                    : 'text-nv-accent'
                                }`}
                              >
                                · {cong.shortTag}
                              </span>
                            );
                          })()}
                        </div>
                        <div className="text-[10.5px] text-nv-ink-muted truncate max-w-[130px] leading-tight">
                          {s.name}
                        </div>
                      </button>
                    </td>
                    <td
                      className="px-1.5 py-1.5"
                      title={[getDisplaySector(s), getStockGroup(s), getStockIndustry(s)]
                        .filter(Boolean)
                        .join(' › ')}
                    >
                      <div className="text-[11px] font-medium text-nv-ink-2 whitespace-nowrap truncate max-w-[135px]">
                        {getDisplaySector(s)}
                      </div>
                      {(getStockGroup(s) || getStockIndustry(s)) && (
                        <div className="text-[10px] text-nv-ink-subtle truncate max-w-[135px] leading-tight">
                          {[getStockGroup(s), getStockIndustry(s)].filter(Boolean).join(' › ')}
                        </div>
                      )}
                    </td>
                    <td className="px-1.5 py-1.5 whitespace-nowrap">
                      {(() => {
                        const st = stageAnalyses.get(s.ticker);
                        if (!st) return <span className="text-nv-ink-subtle">—</span>;
                        const stCls =
                          st.stage === 'STAGE_2'
                            ? 'text-nv-positive'
                            : st.stage === 'STAGE_1B'
                            ? 'text-nv-info'
                            : st.stage === 'STAGE_3'
                            ? 'text-nv-accent'
                            : st.stage === 'STAGE_4'
                            ? 'text-nv-negative'
                            : 'text-nv-ink-muted';
                        return (
                          <div
                            title={`${st.stageLabel} (${st.checklistPassed}/8) · RS ${st.rsRating}/99 · Inst. ${st.institutional.score}/4`}
                          >
                            <div className="num font-mono text-[11px] leading-tight">
                              <span className={`font-bold ${stCls}`}>{st.stageShortBadge}</span>
                              <span className="text-nv-ink-subtle mx-1">·</span>
                              <span
                                className={
                                  st.rsRating >= 80
                                    ? 'font-bold text-nv-positive'
                                    : 'text-nv-ink-2'
                                }
                              >
                                RS {st.rsRating}
                              </span>
                            </div>
                            <div className="text-[10px] text-nv-ink-subtle leading-tight">
                              Inst {st.institutional.score}/4
                              {st.breakoutStatus === 'CONFIRMED'
                                ? ' · 55D B/O'
                                : st.breakoutStatus === 'PENDING'
                                ? ' · Pend B/O'
                                : ''}
                            </div>
                          </div>
                        );
                      })()}
                    </td>
                    <td className="num text-right px-1.5 py-1.5 font-semibold text-nv-ink whitespace-nowrap">
                      {formatInr(s.cmp)}
                    </td>
                    <td
                      className={`num text-right px-1.5 py-1.5 font-semibold whitespace-nowrap ${
                        s.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(s.change1dPct)}
                    </td>
                    <td
                      className={`num text-right px-1.5 py-1.5 whitespace-nowrap ${
                        s.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(s.change1mPct, 1)}
                    </td>
                    <td
                      className={`hidden 2xl:table-cell num text-right px-1.5 py-1.5 whitespace-nowrap ${
                        s.change3mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(s.change3mPct, 1)}
                    </td>
                    {(() => {
                      const canonicalFactors = extractStockVgmFactors(s, 'canonical');
                      const factors = isCustomHorizon
                        ? extractStockVgmFactors(s, activeHorizon)
                        : canonicalFactors;
                      const weighted = computeWeightedVgmScore(factors, activeVgmState.weights);
                      const delta =
                        weighted !== null && canonicalFactors.compositeVgm !== null
                          ? Math.round((weighted - canonicalFactors.compositeVgm) * 10) / 10
                          : 0;
                      const mh = s.vgmBreakdown?.momentumHorizons;
                      const alignMeta = mh ? ALIGNMENT_BADGE_MAP[mh.alignmentTag] : null;
                      const tone = (val: number | null) =>
                        val === null
                          ? 'text-nv-ink-subtle'
                          : val >= 75
                          ? 'text-nv-positive'
                          : val >= 55
                          ? 'text-nv-ink'
                          : val >= 40
                          ? 'text-nv-ink-muted'
                          : 'text-nv-negative';
                      return (
                        <>
                          <td
                            className={`font-mono tabular-nums text-right px-1.5 py-1.5 whitespace-nowrap ${tone(
                              factors.vScore
                            )}`}
                            title={`Valuation (V): ${factors.vScore?.toFixed(1) ?? '—'} (Grade ${factors.vGrade ?? '—'})`}
                          >
                            {factors.vScore !== null ? factors.vScore.toFixed(1) : '—'}
                          </td>
                          <td
                            className={`font-mono tabular-nums text-right px-1.5 py-1.5 whitespace-nowrap ${tone(
                              factors.gScore
                            )}`}
                            title={`Growth (G): ${factors.gScore?.toFixed(1) ?? '—'} (Grade ${factors.gGrade ?? '—'})`}
                          >
                            {factors.gScore !== null ? factors.gScore.toFixed(1) : '—'}
                          </td>
                          <td
                            className={`font-mono tabular-nums text-right px-1.5 py-1.5 whitespace-nowrap ${tone(
                              factors.mScore
                            )}`}
                            title={`Momentum (${activeHorizon}): ${factors.mScore !== null ? factors.mScore.toFixed(1) : 'N/A'} (Grade ${factors.mGrade ?? 'N/A'})`}
                          >
                            {factors.mScore !== null ? factors.mScore.toFixed(1) : 'N/A'}
                          </td>
                          <td
                            className="font-mono tabular-nums text-right px-1.5 py-1.5 whitespace-nowrap"
                            title={`Canonical Equal-Weighted Composite VGM (33.3% each): ${canonicalFactors.compositeVgm?.toFixed(1) ?? '—'} · Universe Rank ${s.vgmScore}p (Grade ${canonicalFactors.vgmGrade ?? '—'})`}
                          >
                            <div className="inline-flex flex-col items-end gap-0.5">
                              <span className="inline-flex items-center justify-end gap-1 text-nv-ink-2">
                                <span>
                                  {canonicalFactors.compositeVgm !== null
                                    ? canonicalFactors.compositeVgm.toFixed(1)
                                    : '—'}
                                </span>
                                {canonicalFactors.vgmGrade && <GradeBadge grade={canonicalFactors.vgmGrade} />}
                              </span>
                              <div className="flex flex-col gap-[1.5px] w-11" aria-hidden="true">
                                <div className="h-[2px] w-full bg-nv-canvas rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#38BDF8]"
                                    style={{ width: `${Math.max(4, Math.min(100, canonicalFactors.vScore ?? 0))}%` }}
                                  />
                                </div>
                                <div className="h-[2px] w-full bg-nv-canvas rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#10B981]"
                                    style={{ width: `${Math.max(4, Math.min(100, canonicalFactors.gScore ?? 0))}%` }}
                                  />
                                </div>
                                <div className="h-[2px] w-full bg-nv-canvas rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#F59E0B]"
                                    style={{ width: `${Math.max(4, Math.min(100, canonicalFactors.mScore ?? 0))}%` }}
                                  />
                                </div>
                              </div>
                            </div>
                          </td>
                          <td
                            className={`font-mono tabular-nums text-right px-1.5 py-1.5 font-semibold whitespace-nowrap ${
                              isCustomLensOrWeights ? 'text-nv-accent' : 'text-nv-ink'
                            }`}
                            title={
                              isCustomLensOrWeights
                                ? `Lens / Weighted VGM (${Math.round(activeNormWeights.value)}% V / ${Math.round(
                                    activeNormWeights.growth
                                  )}% G / ${Math.round(activeNormWeights.momentum)}% M · ${activeHorizon}): ${
                                    weighted?.toFixed(1) ?? 'N/A'
                                  } (Grade ${
                                    customWeightedGradeByTicker.get(s.ticker) ?? '—'
                                  }, ${delta >= 0 ? '+' : ''}${delta.toFixed(
                                    1
                                  )} vs canonical 33.3% baseline)`
                                : 'Weighted VGM (matches Uniform 33.3% Canonical Default)'
                            }
                          >
                            <span className="inline-flex items-center justify-end gap-1">
                              <span>{weighted !== null ? weighted.toFixed(1) : '—'}</span>
                              {isCustomLensOrWeights && customWeightedGradeByTicker.get(s.ticker) && (
                                <GradeBadge grade={customWeightedGradeByTicker.get(s.ticker)!} />
                              )}
                              {isCustomLensOrWeights && Math.abs(delta) >= 0.5 && (
                                <span
                                  className={`text-[11px] font-normal ${
                                    delta > 0 ? 'text-nv-positive' : 'text-nv-negative'
                                  }`}
                                >
                                  {delta > 0 ? `+${delta.toFixed(0)}` : delta.toFixed(0)}
                                </span>
                              )}
                            </span>
                          </td>
                          <td
                            className="font-mono tabular-nums px-1.5 py-1.5 whitespace-nowrap"
                            title={
                              mh
                                ? `${mh.alignmentLabel}: ${mh.alignmentSummary} | Intraday source: ${mh.intraday.source}`
                                : '4-Horizon Momentum Term Structure'
                            }
                          >
                            {(() => {
                              const swingRvol = getStockSwingRvol(s);
                              const intradayRvol = getStockIntradayRvol(s);
                              const displayRvol =
                                activeHorizon === 'intraday' || filters.sortBy === 'intradayRvol'
                                  ? intradayRvol
                                  : swingRvol;
                              const rvolTag =
                                activeHorizon === 'intraday' || filters.sortBy === 'intradayRvol'
                                  ? 'ID'
                                  : 'SW';

                              if (!mh && displayRvol === null) {
                                return <span className="text-nv-ink-subtle">—</span>;
                              }

                              return (
                                <div className="flex flex-col gap-0.5 leading-tight">
                                  {mh && (
                                    <div className="text-[11px] flex items-center gap-1">
                                      <span className={tone(mh.longTerm.score)}>
                                        {mh.longTerm.score !== null ? Math.round(mh.longTerm.score) : '—'}
                                      </span>
                                      <span className="text-nv-ink-subtle">/</span>
                                      <span className={tone(mh.mediumTerm.score)}>
                                        {mh.mediumTerm.score !== null ? Math.round(mh.mediumTerm.score) : '—'}
                                      </span>
                                      <span className="text-nv-ink-subtle">/</span>
                                      <span className={tone(mh.swing.score)}>
                                        {mh.swing.score !== null ? Math.round(mh.swing.score) : '—'}
                                      </span>
                                      <span className="text-nv-ink-subtle">/</span>
                                      <span className={tone(mh.intraday.score)}>
                                        {mh.intraday.score !== null ? Math.round(mh.intraday.score) : 'N/A'}
                                      </span>
                                    </div>
                                  )}
                                  <div className="flex items-center gap-1.5 text-[11px] font-sans">
                                    {alignMeta && (
                                      <span className={`font-medium ${alignMeta.cls}`}>
                                        {alignMeta.short}
                                      </span>
                                    )}
                                    {displayRvol !== null ? (
                                      <span
                                        title={`${rvolTag === 'ID' ? 'Live Session' : '20D Swing'} Relative Volume`}
                                        className={`font-mono ${
                                          displayRvol >= 1.5
                                            ? 'text-nv-positive font-semibold'
                                            : 'text-nv-ink-subtle'
                                        }`}
                                      >
                                        {displayRvol.toFixed(1)}x {rvolTag}
                                      </span>
                                    ) : activeHorizon === 'intraday' ? (
                                      <span className="font-mono text-nv-ink-subtle">N/A ID</span>
                                    ) : null}
                                  </div>
                                </div>
                              );
                            })()}
                          </td>
                        </>
                      );
                    })()}
                    <td className="hidden 2xl:table-cell num text-right px-1.5 py-1.5 text-nv-ink-2 whitespace-nowrap">
                      {s.marketCapCr > 0 ? formatInrCr(s.marketCapCr) : '—'}
                    </td>
                    <td className="num text-right px-1.5 py-1.5 text-nv-ink-2 whitespace-nowrap">
                      {s.fwdPe > 0 ? `${s.fwdPe.toFixed(1)}x` : '—'}
                    </td>
                    <td className="num text-right px-1.5 py-1.5 text-nv-ink-2 whitespace-nowrap">
                      {(() => {
                        const isBfsiStock =
                          Boolean(s.forensicProfile?.isBfsi) ||
                          (s.sector ?? '').toLowerCase() === 'financial services';
                        if (isBfsiStock) {
                          if (s.forensicProfile?.bfsiMetrics?.pAbv) {
                            return (
                              <span title="BFSI Polymorphic Multiple: Price / Adjusted Book Value">
                                {s.forensicProfile.bfsiMetrics.pAbv.toFixed(2)}x{' '}
                                <span className="text-[11px] text-nv-info">P/ABV</span>
                              </span>
                            );
                          }
                          if (s.pbRatio > 0) {
                            return (
                              <span title="BFSI Valuation Multiple: Live Price / Book Value">
                                {s.pbRatio.toFixed(2)}x{' '}
                                <span className="text-[11px] text-nv-info">P/B</span>
                              </span>
                            );
                          }
                          return <span className="text-nv-ink-subtle">—</span>;
                        }
                        if (s.evEbitda > 0) {
                          return (
                            <span title="Live Enterprise Value / EBITDA">
                              {s.evEbitda.toFixed(1)}x{' '}
                              <span className="text-[11px] text-nv-ink-subtle">EV</span>
                            </span>
                          );
                        }
                        if (s.pbRatio > 0) {
                          return (
                            <span title="Live Price / Book Value (click row to load audited EV/EBITDA)">
                              {s.pbRatio.toFixed(2)}x{' '}
                              <span className="text-[11px] text-nv-ink-subtle">P/B</span>
                            </span>
                          );
                        }
                        return <span className="text-nv-ink-subtle">—</span>;
                      })()}
                    </td>
                    <td className="num text-right px-1.5 py-1.5 text-nv-ink-2 whitespace-nowrap">
                      {s.roePct !== 0 ? `${s.roePct.toFixed(1)}%` : <span className="text-nv-ink-subtle">—</span>}
                    </td>
                    <td
                      className={`num text-right px-1.5 py-1.5 whitespace-nowrap ${
                        (s.patCagr3yPct !== 0 ? s.patCagr3yPct : s.epsGrowthPct) >= 15
                          ? 'text-nv-positive'
                          : (s.patCagr3yPct !== 0 ? s.patCagr3yPct : s.epsGrowthPct) < 0
                          ? 'text-nv-negative'
                          : 'text-nv-ink-2'
                      }`}
                    >
                      {s.patCagr3yPct !== 0 ? (
                        <span title="Audited 3-Year PAT CAGR">
                          {formatSignedPct(s.patCagr3yPct, 1)}{' '}
                          <span className="text-[11px] text-nv-ink-subtle">3Y</span>
                        </span>
                      ) : s.epsGrowthPct !== 0 ? (
                        <span title="Live Forward EPS Growth vs TTM EPS">
                          {formatSignedPct(s.epsGrowthPct, 1)}{' '}
                          <span className="text-[11px] text-nv-ink-subtle">FY</span>
                        </span>
                      ) : (
                        <span className="text-nv-ink-subtle">—</span>
                      )}
                    </td>
                    <td className="num text-right px-1.5 py-1.5 text-nv-accent whitespace-nowrap">
                      {s.deliveryPct > 0 ? (
                        `${s.deliveryPct.toFixed(1)}%`
                      ) : (
                        <span className="text-nv-ink-subtle">—</span>
                      )}
                    </td>
                    <td className="px-1.5 py-1.5 whitespace-nowrap">
                      {(() => {
                        const fp = s.forensicProfile;
                        const piotroskiScore = getStockPiotroskiScore(s);
                        const piotroskiText = formatPiotroskiScore(piotroskiScore);
                        const isBfsiStock =
                          Boolean(fp?.isBfsi) ||
                          (s.sector ?? '').toLowerCase() === 'financial services';

                        if (fp && fp.activeRedFlags.length > 0) {
                          const top = fp.activeRedFlags[0];
                          const isCrit = top.severity === 'CRITICAL';
                          return (
                            <div className="inline-flex items-center gap-1">
                              <span
                                title={fp.activeRedFlags.map((f) => f.detail).join(' | ')}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono font-semibold ${
                                  isCrit
                                    ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/35'
                                    : 'bg-nv-accent/15 text-nv-accent border-nv-accent/35'
                                }`}
                              >
                                <AlertTriangle className="w-2.5 h-2.5" />
                                {top.label}
                              </span>
                              <span className="num text-[11px] text-nv-ink-muted">
                                {piotroskiText}
                              </span>
                              {fp.activeRedFlags.length > 1 && (
                                <span className="num text-[11px] text-nv-ink-muted">
                                  +{fp.activeRedFlags.length - 1}
                                </span>
                              )}
                            </div>
                          );
                        }
                        if (isBfsiStock) {
                          return (
                            <span
                              title="Financial Services (Piotroski F-Score N/A for BFSI)"
                              className="num inline-flex items-center gap-1 text-[11px] text-nv-info"
                            >
                              {fp?.bfsiMetrics ? (
                                <>
                                  BFSI · GNPA {fp.bfsiMetrics.gnpaPct.toFixed(2)}% ·{' '}
                                </>
                              ) : (
                                <>BFSI · </>
                              )}
                              <span className="text-nv-ink-muted">{piotroskiText}</span>
                            </span>
                          );
                        }
                        if (piotroskiScore !== null) {
                          return (
                            <span className="num inline-flex items-center gap-1 text-[11px] text-nv-positive">
                              <ShieldCheck className="w-3 h-3" />
                              Clean · {piotroskiText}
                            </span>
                          );
                        }
                        return (
                          <span
                            title="Click row to load 4-year audited Piotroski F-Score & Altman Z forensics"
                            className="num inline-flex items-center gap-1 text-[11px] text-nv-ink-muted"
                          >
                            <span className={s.above200Dma ? 'text-nv-positive' : 'text-nv-ink-subtle'}>
                              {s.above200Dma ? '>200D' : '<200D'}
                            </span>
                            <span className="text-nv-ink-subtle">·</span>
                            <span className="text-nv-ink-subtle">{piotroskiText}</span>
                          </span>
                        );
                      })()}
                    </td>
                    <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {onToggleWatchlist && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleWatchlist(s.ticker);
                            }}
                            title={watchlistSet?.has(s.ticker) ? `Remove ${s.ticker} from Watchlist` : `Add ${s.ticker} to Watchlist`}
                            aria-label={`Toggle ${s.ticker} watchlist`}
                            className={`p-1 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer ${
                              watchlistSet?.has(s.ticker) ? 'text-nv-positive' : 'text-nv-ink-2'
                            }`}
                          >
                            {watchlistSet?.has(s.ticker) ? (
                              <BookmarkCheck className="w-3.5 h-3.5" />
                            ) : (
                              <Bookmark className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => handleCopyTicker(e, s.ticker)}
                          title={`Copy ${s.ticker}`}
                          aria-label={`Copy ${s.ticker}`}
                          className="p-1 text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                        >
                          {copiedTicker === s.ticker ? (
                            <Check className="w-3.5 h-3.5 text-nv-positive" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {onOpenPositionSizer && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenPositionSizer(s.ticker, stageAnalyses.get(s.ticker)?.setup.stopLoss);
                            }}
                            title={`Calculate position size for ${s.ticker}`}
                            aria-label={`Size position for ${s.ticker}`}
                            className="p-1 text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                          >
                            <Calculator className="w-3.5 h-3.5 text-nv-accent" />
                          </button>
                        )}
                        {onQuickChart && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onQuickChart(s.ticker);
                            }}
                            title={`Quick Chart ${s.ticker}`}
                            aria-label={`Quick chart ${s.ticker}`}
                            className="p-1 text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                          >
                            <BarChart2 className="w-3.5 h-3.5 text-nv-info" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspectStock(s.ticker);
                          }}
                          title={`Inspect ${s.ticker} VGM breakdown`}
                          aria-label={`Inspect ${s.ticker}`}
                          className="p-1 text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {onOpenChart && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenChart(s.ticker);
                            }}
                            title={`Open ${s.ticker} in Charts Terminal`}
                            aria-label={`Open ${s.ticker} in Charts`}
                            className="p-1 text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                          >
                            <CandlestickChart className="w-3.5 h-3.5 text-nv-accent" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddToCompare(s.ticker);
                          }}
                          title={`Same-sector compare ${s.ticker}`}
                          aria-label={`Add ${s.ticker} to peer compare`}
                          className="p-1 text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenReport(s.ticker);
                          }}
                          title={`Research report for ${s.ticker}`}
                          aria-label={`Open report for ${s.ticker}`}
                          className="p-1 text-nv-accent bg-nv-accent/10 hover:bg-nv-accent/20 border border-nv-accent/30 rounded cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}

              {showNearMisses && nearMissEntries.length > 0 && (
                <>
                  <tr className="bg-amber-500/10 border-t-2 border-amber-500/30">
                    <td
                      colSpan={21}
                      className="px-3 py-1.5 text-[11px] font-semibold text-nv-warn tracking-wide"
                    >
                      NEAR-MISS RADAR (±5 pts VGM shortfall · {nearMissEntries.length} borderline candidates — closest first)
                    </td>
                  </tr>
                  {nearMissEntries.slice(0, 25).map(({ stock: s, diag }) => {
                    const factors = extractStockVgmFactors(s, activeHorizon);
                    const weighted = computeWeightedVgmScore(factors, activeVgmState.weights);
                    const mh = s.vgmBreakdown?.momentumHorizons;
                    return (
                      <tr
                        key={`nm_${s.ticker}`}
                        onClick={() => onInspectStock(s.ticker)}
                        className="bg-amber-500/[0.03] hover:bg-amber-500/10 transition-colors cursor-pointer"
                      >
                        <td className="px-2.5 py-2">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-nv-ink">
                              {s.ticker}
                            </span>
                            {isNiftyFnoTicker(s.ticker) && (
                              <span className="px-1 py-0 text-[11px] font-mono rounded bg-nv-canvas border border-nv-border text-nv-ink-subtle leading-tight">
                                F&amp;O
                              </span>
                            )}
                            <span className="px-1 py-0 text-[11px] font-mono font-semibold rounded bg-amber-500/15 text-nv-warn border border-amber-500/35 leading-tight">
                              NEAR
                            </span>
                          </div>
                          <div className="text-[11px] font-mono text-nv-warn truncate max-w-[165px]">
                            {diag.missedReasons.join(' · ')}
                          </div>
                        </td>
                        <td className="px-1.5 py-2">
                          <SectorBadge sector={s.sector ?? 'Unclassified'} />
                        </td>
                        <td className="num text-right px-1.5 py-2 font-semibold text-nv-ink whitespace-nowrap">
                          {formatInr(s.cmp)}
                        </td>
                        <td
                          className={`num text-right px-1.5 py-2 font-semibold whitespace-nowrap ${
                            s.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(s.change1dPct)}
                        </td>
                        <td
                          className={`num text-right px-1.5 py-2 whitespace-nowrap ${
                            s.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(s.change1mPct, 1)}
                        </td>
                        <td
                          className={`hidden 2xl:table-cell num text-right px-1.5 py-2 whitespace-nowrap ${
                            s.change3mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(s.change3mPct, 1)}
                        </td>
                        <td className="font-mono tabular-nums text-right px-1.5 py-2 whitespace-nowrap text-nv-ink-2">
                          {factors.vScore !== null ? factors.vScore.toFixed(1) : '—'}
                        </td>
                        <td className="font-mono tabular-nums text-right px-1.5 py-2 whitespace-nowrap text-nv-ink-2">
                          {factors.gScore !== null ? factors.gScore.toFixed(1) : '—'}
                        </td>
                        <td className="font-mono tabular-nums text-right px-1.5 py-2 whitespace-nowrap text-nv-ink-2">
                          {factors.mScore !== null ? factors.mScore.toFixed(1) : 'N/A'}
                        </td>
                        <td className="font-mono tabular-nums text-right px-1.5 py-2 whitespace-nowrap text-nv-ink-2">
                          {factors.compositeVgm !== null ? factors.compositeVgm.toFixed(1) : '—'}
                        </td>
                        <td className="font-mono tabular-nums text-right px-1.5 py-2 font-semibold whitespace-nowrap text-nv-warn">
                          {weighted !== null ? weighted.toFixed(1) : '—'}
                        </td>
                        <td className="font-mono tabular-nums px-1.5 py-2 whitespace-nowrap text-[11px] text-nv-ink-muted">
                          {mh
                            ? `${mh.longTerm.score !== null ? Math.round(mh.longTerm.score) : '—'}/${
                                mh.mediumTerm.score !== null ? Math.round(mh.mediumTerm.score) : '—'
                              }/${mh.swing.score !== null ? Math.round(mh.swing.score) : '—'}/${
                                mh.intraday.score !== null ? Math.round(mh.intraday.score) : 'N/A'
                              }`
                            : '—'}
                        </td>
                        <td className="hidden 2xl:table-cell num text-right px-1.5 py-2 text-nv-ink-muted whitespace-nowrap">
                          {s.marketCapCr > 0 ? formatInrCr(s.marketCapCr) : '—'}
                        </td>
                        <td className="num text-right px-1.5 py-2 text-nv-ink-2 whitespace-nowrap">
                          {s.fwdPe > 0 ? `${s.fwdPe.toFixed(1)}x` : '—'}
                        </td>
                        <td className="num text-right px-1.5 py-2 text-nv-ink-2 whitespace-nowrap">
                          {s.evEbitda > 0
                            ? `${s.evEbitda.toFixed(1)}x`
                            : s.pbRatio > 0
                            ? `${s.pbRatio.toFixed(2)}x`
                            : '—'}
                        </td>
                        <td className="num text-right px-1.5 py-2 text-nv-ink-2 whitespace-nowrap">
                          {s.roePct !== 0 ? `${s.roePct.toFixed(1)}%` : '—'}
                        </td>
                        <td className="num text-right px-1.5 py-2 text-nv-ink-2 whitespace-nowrap">
                          {s.patCagr3yPct !== 0
                            ? formatSignedPct(s.patCagr3yPct, 1)
                            : s.epsGrowthPct !== 0
                            ? formatSignedPct(s.epsGrowthPct, 1)
                            : '—'}
                        </td>
                        <td className="num text-right px-1.5 py-2 text-nv-accent whitespace-nowrap">
                          {s.deliveryPct > 0 ? `${s.deliveryPct.toFixed(1)}%` : '—'}
                        </td>
                        <td className="px-1.5 py-2 whitespace-nowrap text-[11px] font-mono text-nv-warn">
                          Δ {diag.totalGap.toFixed(1)} pts
                        </td>
                        <td className="px-2.5 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectStock(s.ticker);
                              }}
                              title={`Inspect ${s.ticker}`}
                              className="p-1 text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {onOpenChart && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenChart(s.ticker);
                                }}
                                title={`Open ${s.ticker} in Charts Terminal`}
                                className="p-1 text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                              >
                                <CandlestickChart className="w-3.5 h-3.5 text-nv-accent" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </>
              )}
            </tbody>
          </table>
        </div>
        )}

        {/* Pagination Footer for full 500+ Nifty 500 Universe */}
        {results.length > 50 && (
          <div className="px-2.5 py-2 pr-48 bg-nv-chrome border-t border-nv-border flex flex-wrap items-center justify-between gap-2 text-[11px] text-nv-ink-muted">
            <div className="flex items-center gap-2">
              <span>Rows per page:</span>
              {[50, 100, 250, 0].map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => {
                    setPageSize(size);
                    setPage(1);
                  }}
                  className={`px-2 py-0.5 rounded font-mono text-[11px] border cursor-pointer ${
                    pageSize === size
                      ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                      : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                  }`}
                >
                  {size === 0 ? `All (${results.length})` : size}
                </button>
              ))}
            </div>
            {pageSize > 0 && totalPages > 1 && (
              <div className="flex items-center gap-2 num">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-2 disabled:opacity-40 cursor-pointer"
                >
                  Prev
                </button>
                <span>
                  Page <strong className="text-nv-ink">{safePage}</strong> / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-2 disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
};
