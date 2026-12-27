import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BRAND } from '../../../shared/brand';
import { authFetch } from '../../lib/authFetch';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bookmark,
  BookmarkCheck,
  Calculator,
  CandlestickChart,
  ChevronDown,
  Download,
  Eye,
  FileText,
  History,
  Layers,
  Loader2,
  MoreHorizontal,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { GfsWatchlistScanItem } from '../../../server/services/gfsService';
import {
  createDefaultVgmFilterState,
  isDefaultVgmWeights,
} from '../../../server/engines/vgmEngine';
import type {
  InstitutionalDeal,
  NlScreenerParseResult,
  Reg30Disclosure,
  RrgQuadrant,
  SavedCustomScreen,
  ScreenerHorizon,
  ScreenerTimeframe,
  StockMfOwnership,
  StockRecord,
  TechnicalScanRecord,
  VgmFactorFilterState,
  WatchlistDailySnapshot,
} from '../../types/market';
import { getConglomerateProfile } from '../../data/conglomerateRegistry';
import { isNifty50Ticker, isNiftyFnoTicker } from '../../data/nseUniverses';
import { computeSectorRankings, formatInr } from '../../utils/analytics';
import { computeConvictionLeaderboard } from '../../utils/phase4Engines';
import { computeUniverseStageAnalyses } from '../../utils/stageAnalysisEngine';
import { getDisplaySector } from '../../utils/stockDisplay';
import { LiveTickPrice } from '../ui/LiveTickPrice';
import { AltronCombinedScreener } from '../Screener/AltronCombinedScreener';
import { HilegaMilegaScreener } from '../Screener/HilegaMilegaScreener';
import { ApexCommandDeskView } from '../Screener/ApexCommandDeskView';
import { ThetaDeskView } from '../Screener/ThetaDeskView';
import { ConfluenceVerdictPanel } from '../Screener/ConfluenceVerdictPanel';
import { Stage2TimeMachinePanel } from '../Screener/Stage2TimeMachinePanel';
import { addLiveTrackedTrade } from '../../utils/liveTradeJournal';
import { computePositionSize } from '../../utils/positionSizing';
import { getEventRiskBadges } from '../../utils/eventRiskGuard';
import {
  COLUMN_DEF_BY_ID,
  COLUMN_SET_DEFAULTS,
  formatScreenerColHeader,
  getScreenerCellDisplay,
  loadSavedScreenerCols,
  makeScreenerColKey,
  parseScreenerColKey,
  saveScreenerCols,
  SCREENER_COLUMN_CATALOG,
  type ScreenerColKey,
} from '../../utils/screenerColumns';
import {
  deriveVelaIntentFromScreener,
  evaluateStockForScreener,
  FIELD_DEF_BY_KEY,
  formatCrossPillarRuleLabel,
  getQuickDcfSummary,
  HORIZON_META,
  HORIZON_TIMEFRAMES,
  mapInitialModeToPresetId,
  nlPillsToCrossPillarRules,
  PRESET_BY_ID,
  SCREENER_TIMEFRAMES,
  sortEvaluatedRows,
  UNIFIED_SCREEN_PRESETS,
  type CrossPillarFieldKey,
  type CrossPillarRule,
  type EvaluatedScreenerRow,
  type RuleOperator,
  type ScreenerEvaluationContext,
  type ScreenerPillar,
  type UnifiedColumnSetId,
  type UnifiedScreenPreset,
  type UnifiedSortKey,
} from '../../utils/unifiedScreenerEngine';
import { computeWatchlistDiffs } from '../../utils/watchlistDiffEngine';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import type { QuickChartOpenOptions } from '../Modals/QuickChartDrawer';
import { FilterExplorerModal } from '../Screener/FilterExplorerModal';
import { ScreenerColumnsPopover } from '../Screener/ScreenerColumnsPopover';
import { ScreenerQuickViewSplitPane } from '../Screener/ScreenerQuickViewSplitPane';
import { TopDownPlaybookDrawer } from '../Screener/TopDownPlaybookDrawer';
import { GradeBadge } from '../ui/Badges';
import { VgmWeightFilterPanel } from '../ui/VgmWeightFilterPanel';

interface ScreenerViewProps {
  stocks: StockRecord[];
  initialSector?: string;
  initialMode?: 'SCREENER' | 'STAGE2' | 'PATTERNS' | 'CONVICTION' | 'PULSE' | 'GFS';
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
  onQuickChart?: (ticker: string, options?: QuickChartOpenOptions) => void;
  onOpenPositionSizer?: (ticker: string, stopPrice?: number) => void;
  onLaunchOptionStrategy?: (
    ticker: string,
    strategy: 'BULL_CALL_SPREAD' | 'BEAR_PUT_SPREAD' | 'IRON_CONDOR'
  ) => void;
  universeScope?: 'NIFTY500' | 'ALL_NSE';
  isLoadingAllNse?: boolean;
  onLoadAllNseUniverse?: () => void;
  onInspectStock: (ticker: string) => void;
  onOpenReport: (ticker: string) => void;
  onOpenChart?: (
    ticker: string,
    strategyId?: string,
    options?: { enablePatterns?: boolean; patternId?: string }
  ) => void;
  onAddToCompare: (ticker: string) => void;
  watchlistSnapshots?: WatchlistDailySnapshot[];
  isBackfillingSnapshots?: boolean;
  onCaptureWatchlistSnapshot?: () => void;
  onRunWatchlistBackfill?: () => void;
}

const COLUMN_SETS: Array<{ id: UnifiedColumnSetId; label: string }> = [
  { id: 'OVERVIEW', label: 'Overview' },
  { id: 'THREE_PILLAR', label: '3-Pillar' },
  { id: 'FUNDAMENTAL', label: 'Fundamental' },
  { id: 'TECHNICAL', label: 'Technical' },
  { id: 'CANDLESTICKS', label: 'Candles' },
  { id: 'PATTERNS', label: 'Patterns' },
  { id: 'GFS', label: 'GFS M/W/D' },
  { id: 'INTELLIGENCE', label: 'Intel & DCF' },
];

const HORIZON_ORDER: ScreenerHorizon[] = ['INTRADAY', 'SWING', 'INVESTING'];

const PILLAR_STYLES: Record<ScreenerPillar, string> = {
  FUNDAMENTAL: 'bg-nv-info/12 text-nv-info border-nv-info/35',
  TECHNICAL: 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 border-cyan-500/35',
  INTELLIGENCE: 'bg-nv-accent/12 text-nv-accent border-nv-accent/35',
};

let memTechMtfCache: Partial<Record<ScreenerTimeframe, Record<string, TechnicalScanRecord>>> = {};
let memGfsScanCache: Record<string, GfsWatchlistScanItem> = {};

interface QuickRulePreset {
  label: string;
  op: RuleOperator;
  value: number;
  valueMax?: number;
}

function getQuickPresetsForField(field: CrossPillarFieldKey): QuickRulePreset[] {
  switch (field) {
    case 'rsi14':
      return [
        { label: '<30 Oversold', op: 'lte', value: 30 },
        { label: '40–60 Pullback', op: 'between', value: 40, valueMax: 60 },
        { label: '↗50 Bull Cross', op: 'cross_up', value: 50 },
        { label: '>60 Strong', op: 'gte', value: 60 },
        { label: '>70 Overbought', op: 'gte', value: 70 },
      ];
    case 'stochK':
      return [
        { label: '<20 Oversold', op: 'lte', value: 20 },
        { label: '↗20 Reversal', op: 'cross_up', value: 20 },
        { label: '>80 Overbought', op: 'gte', value: 80 },
      ];
    case 'cci20':
      return [
        { label: '≤-100 Oversold', op: 'lte', value: -100 },
        { label: '≥+100 Breakout', op: 'gte', value: 100 },
      ];
    case 'williamsR':
      return [
        { label: '≤-80 Oversold', op: 'lte', value: -80 },
        { label: '≥-20 Strong', op: 'gte', value: -20 },
      ];
    case 'mfi14':
      return [
        { label: '≤25 Accumulation', op: 'lte', value: 25 },
        { label: '≥60 Inflow', op: 'gte', value: 60 },
      ];
    case 'cmf20':
      return [
        { label: '≥0.10 Inflow', op: 'gte', value: 0.1 },
        { label: '≤-0.10 Outflow', op: 'lte', value: -0.1 },
      ];
    case 'adx14':
      return [
        { label: '≥20 Emerging', op: 'gte', value: 20 },
        { label: '≥25 Trending', op: 'gte', value: 25 },
        { label: '≥35 Strong Trend', op: 'gte', value: 35 },
      ];
    case 'cprWidthPct':
      return [
        { label: '≤0.35% Ultra Narrow', op: 'lte', value: 0.35 },
        { label: '≤0.55% Narrow Coil', op: 'lte', value: 0.55 },
        { label: '≤0.80% Moderate', op: 'lte', value: 0.8 },
      ];
    case 'fibRetracementPct':
      return [
        { label: '0–38.2% Shallow', op: 'between', value: 0, valueMax: 38.2 },
        { label: '38.2–61.8% Golden', op: 'between', value: 38.2, valueMax: 61.8 },
        { label: '≤55% Pullback', op: 'lte', value: 55 },
      ];
    case 'bbPercentB':
      return [
        { label: '≥0.85 Upper Walk', op: 'gte', value: 0.85 },
        { label: '≥1.00 Breakout', op: 'gte', value: 1.0 },
        { label: '≤0.15 Lower Band', op: 'lte', value: 0.15 },
      ];
    case 'donchianPosPct':
      return [
        { label: '≥85% Upper Zone', op: 'gte', value: 85 },
        { label: '≥95% Breakout', op: 'gte', value: 95 },
      ];
    case 'vwapDistPct':
      return [
        { label: '0–2% Above VWAP', op: 'between', value: 0, valueMax: 2 },
        { label: '≥0% Above VWAP', op: 'gte', value: 0 },
      ];
    case 'supertrendDistPct':
      return [
        { label: '0–3% Fresh Support', op: 'between', value: 0, valueMax: 3 },
        { label: '0–6% Healthy Trend', op: 'between', value: 0, valueMax: 6 },
      ];
    case 'maScore':
    case 'oscScore':
      return [
        { label: '≥40 Strong Buy', op: 'gte', value: 40 },
        { label: '≥10 Bullish', op: 'gte', value: 10 },
        { label: '≤-40 Strong Sell', op: 'lte', value: -40 },
      ];
    case 'fwdPe':
      return [
        { label: '≤18 Value', op: 'lte', value: 18 },
        { label: '≤28 Reasonable', op: 'lte', value: 28 },
        { label: '15–30 GARP', op: 'between', value: 15, valueMax: 30 },
      ];
    case 'rocePct':
    case 'roePct':
      return [
        { label: '≥15%', op: 'gte', value: 15 },
        { label: '≥20%', op: 'gte', value: 20 },
        { label: '≥25%', op: 'gte', value: 25 },
      ];
    case 'rvol20d':
      return [
        { label: '≥1.5x Vol', op: 'gte', value: 1.5 },
        { label: '≥2.5x Spike', op: 'gte', value: 2.5 },
      ];
    case 'rsRating':
      return [
        { label: '≥75', op: 'gte', value: 75 },
        { label: '≥85 Leaders', op: 'gte', value: 85 },
      ];
    case 'dcfUpsidePct':
      return [
        { label: '≥15%', op: 'gte', value: 15 },
        { label: '≥25%', op: 'gte', value: 25 },
      ];
    default:
      return [];
  }
}

function toneScore(val: number | null): string {
  if (val === null) return 'text-nv-ink-subtle';
  if (val >= 75) return 'text-nv-positive';
  if (val >= 55) return 'text-nv-ink';
  if (val >= 40) return 'text-nv-ink-muted';
  return 'text-nv-negative';
}

function looksLikeAiFilterQuery(q: string): boolean {
  const s = q.trim();
  if (!s) return false;
  if (/[><=,%]/.test(s)) return true;
  if (/\d/.test(s) && s.includes(' ')) return true;
  return /\b(above|below|under|over|roce|roe|pe|p\/e|vgm|dma|rsi|macd|cpr|fib|adx|obv|supertrend|vwap|piotroski|beneish|altman|dcf|clean|dividend)\b/i.test(
    s
  );
}

export const ScreenerView: React.FC<ScreenerViewProps> = ({
  stocks,
  brokerConfig,
  initialSector = 'ALL',
  initialMode,
  onConsumedInitialMode,
  stockMfOwnership,
  deals = [],
  disclosures = [],
  vgmFilterState,
  onChangeVgmFilterState,
  savedScreens = [],
  onSaveCustomScreen,
  onDeleteCustomScreen,
  onSendToChartsWatchlist,
  watchlistSet,
  onToggleWatchlist,
  onOpenPositionSizer,
  onLaunchOptionStrategy,
  universeScope = 'NIFTY500',
  isLoadingAllNse = false,
  onLoadAllNseUniverse,
  onInspectStock,
  onOpenReport,
  onOpenChart,
  watchlistSnapshots = [],
  isBackfillingSnapshots = false,
  onCaptureWatchlistSnapshot,
  onRunWatchlistBackfill,
}) => {
  const initialPresetId = mapInitialModeToPresetId(initialMode);
  const [activePresetId, setActivePresetId] = useState<string>(initialPresetId);
  const activePreset = PRESET_BY_ID[activePresetId] ?? UNIFIED_SCREEN_PRESETS[0];

  const [activeHorizon, setActiveHorizon] = useState<ScreenerHorizon>(
    () => activePreset.horizon
  );
  const allowedTimeframes = useMemo(
    () => HORIZON_TIMEFRAMES[activeHorizon],
    [activeHorizon]
  );

  const [activeRules, setActiveRules] = useState<CrossPillarRule[]>(
    () => activePreset.rules
  );
  const [ruleLogic, setRuleLogic] = useState<'AND' | 'OR'>('AND');
  const [showNearMiss, setShowNearMiss] = useState<boolean>(false);
  const [columnSet, setColumnSet] = useState<UnifiedColumnSetId>(
    activePreset.defaultColumnSet
  );
  const [customColsBySet, setCustomColsBySet] = useState<
    Partial<Record<UnifiedColumnSetId, ScreenerColKey[]>>
  >(() => loadSavedScreenerCols());
  const activeColumns = useMemo<ScreenerColKey[]>(
    () => customColsBySet[columnSet] ?? COLUMN_SET_DEFAULTS[columnSet],
    [customColsBySet, columnSet]
  );
  const isColumnsCustomized = Boolean(customColsBySet[columnSet]);

  const handleChangeActiveColumns = useCallback(
    (next: ScreenerColKey[]) => {
      setCustomColsBySet((prev) => {
        const updated = { ...prev, [columnSet]: next };
        saveScreenerCols(updated);
        return updated;
      });
    },
    [columnSet]
  );

  const handleResetActiveColumns = useCallback(() => {
    setCustomColsBySet((prev) => {
      const updated = { ...prev };
      delete updated[columnSet];
      saveScreenerCols(updated);
      return updated;
    });
  }, [columnSet]);

  const [sortBy, setSortBy] = useState<UnifiedSortKey>(activePreset.defaultSortBy);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(activePreset.defaultSortDir);

  // Unified Smart Search + AI Filter Query
  const [smartQuery, setSmartQuery] = useState('');
  const [isParsingNl, setIsParsingNl] = useState(false);
  const [nlStatusMsg, setNlStatusMsg] = useState<string | null>(null);

  const [sectorFilter, setSectorFilter] = useState<string>(initialSector);
  const [universeFilter, setUniverseFilter] = useState<'ALL' | 'NIFTY50' | 'FNO'>('ALL');
  const [pageSize, setPageSize] = useState<number>(100);
  const [page, setPage] = useState<number>(1);

  // Modals & Menus: Playbook Library, Filter Explorer, Desk Tools
  const [showPlaybookDrawer, setShowPlaybookDrawer] = useState(false);
  const [showFilterExplorer, setShowFilterExplorer] = useState(false);
  const [showDeskTools, setShowDeskTools] = useState(false);
  const [altronScannerMode, setAltronScannerMode] = useState(false);
  const [hilegaScannerMode, setHilegaScannerMode] = useState(false);
  const [apexDeskMode, setApexDeskMode] = useState(false);
  const [thetaDeskMode, setThetaDeskMode] = useState(false);
  const [confluenceMode, setConfluenceMode] = useState(false);
  const [stage2TmMode, setStage2TmMode] = useState(false);
  const [tgPushStatus, setTgPushStatus] = useState<string | null>(null);
  const [isPushingTg, setIsPushingTg] = useState(false);
  const deskToolsRef = useRef<HTMLDivElement | null>(null);

  // Global Technical Timeframe + Inline Filter Popover State
  const [globalTechTf, setGlobalTechTf] = useState<ScreenerTimeframe>(
    () => activePreset.velaIntent.timeframe ?? HORIZON_META[activePreset.horizon].defaultScanTf
  );
  const [activePopoverRuleId, setActivePopoverRuleId] = useState<string | null>(null);
  const [popoverShowAllTfs, setPopoverShowAllTfs] = useState(false);
  const inlinePopoverRef = useRef<HTMLDivElement | null>(null);

  // Optional VGM Weights / Pulse Diff / Save Screen Drawers
  const [localVgmState, setLocalVgmState] = useState<VgmFactorFilterState>(() =>
    createDefaultVgmFilterState()
  );
  const activeVgmState = vgmFilterState ?? localVgmState;
  const [showVgmPanel, setShowVgmPanel] = useState(false);
  const [showPulseStrip, setShowPulseStrip] = useState(initialMode === 'PULSE');
  const [showSavePrompt, setShowSavePrompt] = useState(false);
  const [customScreenName, setCustomScreenName] = useState('');

  // Row Multi-Selection for Bulk Watchlist Actions
  const [selectedTickers, setSelectedTickers] = useState<Set<string>>(() => new Set());

  // Live Backend Multi-Timeframe Technical/Candlestick Scan & GFS Scan Caches
  const [techByTimeframe, setTechByTimeframe] = useState<
    Partial<Record<ScreenerTimeframe, Record<string, TechnicalScanRecord>>>
  >(() => memTechMtfCache);
  const techByTicker = useMemo(
    () => techByTimeframe['1D'] ?? {},
    [techByTimeframe]
  );
  const [isScanningTech, setIsScanningTech] = useState(false);
  const [scanningTfsLabel, setScanningTfsLabel] = useState<string>('1D');
  const [techScanProgress, setTechScanProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const attemptedTfsRef = useRef<Set<string>>(new Set());

  const [gfsByTicker, setGfsByTicker] = useState<Record<string, GfsWatchlistScanItem>>(
    () => memGfsScanCache
  );
  const [isScanningGfs, setIsScanningGfs] = useState(false);

  // Side Split-Panel Vela Quick View Selection
  const [quickViewTicker, setQuickViewTicker] = useState<string | null>(null);

  // Close Desk Tools & Inline Pill Popovers on outside click / Escape
  useEffect(() => {
    if (!showDeskTools) return;
    const onDown = (e: MouseEvent) => {
      if (deskToolsRef.current && !deskToolsRef.current.contains(e.target as Node)) {
        setShowDeskTools(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showDeskTools]);

  useEffect(() => {
    if (!activePopoverRuleId) {
      setPopoverShowAllTfs(false);
      return;
    }
    const onDown = (e: MouseEvent) => {
      if (
        inlinePopoverRef.current &&
        !inlinePopoverRef.current.contains(e.target as Node)
      ) {
        setActivePopoverRuleId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActivePopoverRuleId(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [activePopoverRuleId]);

  useEffect(() => {
    if (initialSector) setSectorFilter(initialSector);
  }, [initialSector]);

  // Scoped base tickers for live technical / GFS scans
  const universeScopedStocks = useMemo(() => {
    if (universeFilter === 'NIFTY50') return stocks.filter((s) => isNifty50Ticker(s.ticker));
    if (universeFilter === 'FNO') return stocks.filter((s) => isNiftyFnoTicker(s.ticker));
    return stocks;
  }, [stocks, universeFilter]);

  useEffect(() => {
    attemptedTfsRef.current.clear();
  }, [universeFilter]);

  // Trigger live scans automatically when rules, presets, OR user-picked columns need them
  const needsTechScan = useMemo(
    () =>
      Boolean(activePreset.autoScanTech) ||
      columnSet === 'CANDLESTICKS' ||
      columnSet === 'PATTERNS' ||
      columnSet === 'TECHNICAL' ||
      activeColumns.some((colKey) => {
        const { colId } = parseScreenerColKey(colKey);
        return Boolean(COLUMN_DEF_BY_ID[colId]?.requiresTechScan);
      }) ||
      activeRules.some((r) => FIELD_DEF_BY_KEY[r.field]?.requiresTechScan),
    [activePreset.autoScanTech, columnSet, activeColumns, activeRules]
  );

  const requiredTimeframes = useMemo<ScreenerTimeframe[]>(() => {
    const set = new Set<ScreenerTimeframe>();
    if (needsTechScan) {
      set.add('1D');
      if (allowedTimeframes.includes(globalTechTf)) {
        set.add(globalTechTf);
      }
    }
    for (const r of activeRules) {
      if (FIELD_DEF_BY_KEY[r.field]?.supportsTimeframe) {
        set.add(r.timeframe ?? '1D');
      }
    }
    for (const colKey of activeColumns) {
      const { colId, tf } = parseScreenerColKey(colKey);
      if (COLUMN_DEF_BY_ID[colId]?.supportsTimeframe) {
        set.add(tf);
      }
    }
    return SCREENER_TIMEFRAMES.filter((tf) => set.has(tf));
  }, [needsTechScan, allowedTimeframes, globalTechTf, activeRules, activeColumns]);

  const runLiveTechScan = useCallback(
    async (forceRefresh = false, requestedTfs?: ScreenerTimeframe[]) => {
      if (isScanningTech || universeScopedStocks.length === 0) return;
      const tfsToScan: ScreenerTimeframe[] =
        requestedTfs && requestedTfs.length > 0
          ? requestedTfs
          : requiredTimeframes.length > 0
          ? requiredTimeframes
          : ['1D'];

      const targets = [...universeScopedStocks]
        .sort((a, b) => b.marketCapCr - a.marketCapCr)
        .slice(0, 250)
        .map((s) => s.ticker.toUpperCase());

      if (forceRefresh) {
        for (const tf of tfsToScan) attemptedTfsRef.current.delete(tf);
      }
      for (const tf of tfsToScan) attemptedTfsRef.current.add(tf);

      setIsScanningTech(true);
      setScanningTfsLabel(tfsToScan.join(','));
      setTechScanProgress({ done: 0, total: targets.length });

      const mergedByTf: Partial<Record<ScreenerTimeframe, Record<string, TechnicalScanRecord>>> = {
        ...techByTimeframe,
      };
      if (forceRefresh) {
        for (const tf of tfsToScan) {
          mergedByTf[tf] = {};
        }
      }

      try {
        const batchSize = 250;
        for (let i = 0; i < targets.length; i += batchSize) {
          const batch = targets.slice(i, i + batchSize);
          const resp = await fetch('/api/charts/technical-scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              tickers: batch,
              forceRefresh,
              timeframes: tfsToScan,
            }),
          });
          if (resp.ok) {
            const json = (await resp.json()) as {
              records?: Record<string, TechnicalScanRecord>;
              recordsByTimeframe?: Partial<
                Record<ScreenerTimeframe, Record<string, TechnicalScanRecord>>
              >;
            };

            if (json.recordsByTimeframe) {
              for (const [tfKey, recMap] of Object.entries(json.recordsByTimeframe)) {
                if (!recMap) continue;
                const tf = tfKey as ScreenerTimeframe;
                const bucket = { ...(mergedByTf[tf] ?? {}) };
                for (const [k, rec] of Object.entries(recMap)) {
                  bucket[k.toUpperCase()] = rec;
                }
                mergedByTf[tf] = bucket;
              }
            } else if (json.records) {
              const bucket = { ...(mergedByTf['1D'] ?? {}) };
              for (const [k, rec] of Object.entries(json.records)) {
                bucket[k.toUpperCase()] = rec;
              }
              mergedByTf['1D'] = bucket;
            }

            memTechMtfCache = { ...mergedByTf };
            setTechByTimeframe({ ...mergedByTf });
          }
          setTechScanProgress({
            done: Math.min(i + batch.length, targets.length),
            total: targets.length,
          });
        }
      } catch {
        // non-fatal
      } finally {
        setIsScanningTech(false);
      }
    },
    [isScanningTech, universeScopedStocks, techByTimeframe, requiredTimeframes]
  );

  const runLiveGfsScan = useCallback(async () => {
    if (isScanningGfs || stocks.length === 0) return;
    const targets = (
      universeFilter === 'NIFTY50'
        ? stocks.filter((s) => isNifty50Ticker(s.ticker))
        : stocks.filter((s) => isNiftyFnoTicker(s.ticker) || s.marketCapCr >= 4000)
    )
      .slice(0, 220)
      .map((s) => s.ticker.toUpperCase());

    if (targets.length === 0) return;
    setIsScanningGfs(true);

    let brokerHeaders: Record<string, string> = {};
    try {
      const raw = localStorage.getItem('nv_broker_config_v1');
      if (raw) {
        const cfg = JSON.parse(raw);
        if (cfg?.brokerId && (cfg?.apiKey || cfg?.accessToken)) {
          brokerHeaders = {
            'x-broker-id': cfg.brokerId,
            'x-broker-key': cfg.apiKey || '',
            'x-broker-token': cfg.accessToken || cfg.apiSecret || '',
          };
        }
      }
    } catch {}

    try {
      const res = await fetch('/api/charts/gfs-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...brokerHeaders },
        body: JSON.stringify({ tickers: targets, params: { useConfirmed: true } }),
      });
      const data = (await res.json()) as { items?: GfsWatchlistScanItem[] };
      if (res.ok && Array.isArray(data.items)) {
        const nextMap: Record<string, GfsWatchlistScanItem> = { ...gfsByTicker };
        for (const item of data.items) {
          nextMap[item.symbol.toUpperCase()] = item;
        }
        memGfsScanCache = nextMap;
        setGfsByTicker(nextMap);
      }
    } catch {
      // non-fatal
    } finally {
      setIsScanningGfs(false);
    }
  }, [isScanningGfs, stocks, universeFilter, gfsByTicker]);

  const needsGfsScan = useMemo(
    () =>
      Boolean(activePreset.autoScanGfs) ||
      columnSet === 'GFS' ||
      activeColumns.some((colKey) => {
        const { colId } = parseScreenerColKey(colKey);
        return Boolean(COLUMN_DEF_BY_ID[colId]?.requiresGfsScan);
      }) ||
      activeRules.some((r) => FIELD_DEF_BY_KEY[r.field]?.requiresGfsScan),
    [activePreset.autoScanGfs, columnSet, activeColumns, activeRules]
  );

  useEffect(() => {
    if (isScanningTech || requiredTimeframes.length === 0) return;
    const missing = requiredTimeframes.filter((tf) => {
      if (attemptedTfsRef.current.has(tf)) return false;
      const bucket = techByTimeframe[tf];
      const count = bucket ? Object.keys(bucket).length : 0;
      if (tf === '1D' && count >= 20) {
        const first = Object.values(bucket!)[0];
        return !Array.isArray(first?.candlestickPatterns) || first?.cprPosition === undefined;
      }
      return count < 20;
    });
    if (missing.length > 0) {
      void runLiveTechScan(false, missing);
    }
  }, [requiredTimeframes, techByTimeframe, isScanningTech, runLiveTechScan]);

  useEffect(() => {
    if (needsGfsScan && Object.keys(gfsByTicker).length < 15 && !isScanningGfs) {
      void runLiveGfsScan();
    }
  }, [needsGfsScan, gfsByTicker, isScanningGfs, runLiveGfsScan]);

  const applyPreset = useCallback((presetId: string) => {
    const preset = PRESET_BY_ID[presetId];
    if (!preset) return;
    setActivePresetId(preset.id);
    setActiveHorizon(preset.horizon);
    setActiveRules(preset.rules);
    setRuleLogic('AND');
    setShowNearMiss(false);
    setColumnSet(preset.defaultColumnSet);
    setSortBy(preset.defaultSortBy);
    setSortDir(preset.defaultSortDir);
    setGlobalTechTf(
      preset.velaIntent.timeframe ?? HORIZON_META[preset.horizon].defaultScanTf
    );
    setPage(1);
    setNlStatusMsg(null);
  }, []);

  const handleSelectHorizon = useCallback((nextHorizon: ScreenerHorizon) => {
    setActiveHorizon(nextHorizon);
    const allowed = HORIZON_TIMEFRAMES[nextHorizon];
    setGlobalTechTf((prev) =>
      allowed.includes(prev) ? prev : HORIZON_META[nextHorizon].defaultScanTf
    );
    setPage(1);
  }, []);

  useEffect(() => {
    if (initialMode) {
      if (initialMode === 'PULSE') {
        setShowPulseStrip(true);
      } else {
        applyPreset(mapInitialModeToPresetId(initialMode));
      }
      onConsumedInitialMode?.();
    }
  }, [initialMode, onConsumedInitialMode, applyPreset]);

  // Shared Stage, Sector RRG, Conviction & Intelligence Context
  const evaluationCtx = useMemo<ScreenerEvaluationContext>(() => {
    const rankings = computeSectorRankings(stocks);
    const sectorRrgBySector = new Map<string, RrgQuadrant>(
      rankings.map((r) => [r.sector, r.quadrant])
    );
    const stageByTicker = computeUniverseStageAnalyses(stocks, {
      sectorQuadrantBySector: sectorRrgBySector,
      stockMfOwnership,
      disclosures,
    });
    const conv = computeConvictionLeaderboard({
      stocks,
      analyses: stageByTicker,
      stockMfOwnership,
      disclosures,
    });
    const convictionByTicker = new Map(conv.rows.map((r) => [r.ticker, r]));
    const dcfByTicker = new Map<string, NonNullable<ReturnType<typeof getQuickDcfSummary>>>();
    for (const s of stocks) {
      const q = getQuickDcfSummary(s);
      if (q) dcfByTicker.set(s.ticker, q);
    }
    const dealTickers = new Set(deals.map((d) => d.ticker.toUpperCase()));
    const reg30BeatTickers = new Set(
      disclosures
        .filter((d) => d.impact === 'BEAT / POSITIVE')
        .map((d) => d.ticker.toUpperCase())
    );
    return {
      stageByTicker,
      techByTicker,
      techByTimeframe,
      gfsByTicker,
      sectorRrgBySector,
      convictionByTicker,
      dcfByTicker,
      mfOwnership: stockMfOwnership,
      dealTickers,
      reg30BeatTickers,
      vgmState: activeVgmState,
    };
  }, [
    stocks,
    stockMfOwnership,
    disclosures,
    deals,
    techByTicker,
    techByTimeframe,
    gfsByTicker,
    activeVgmState,
  ]);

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

  // Live text filter matches symbol/name/industry when query is not an AI metric expression
  const activeTextFilter = useMemo(() => {
    const trimmed = smartQuery.trim();
    if (!trimmed || looksLikeAiFilterQuery(trimmed)) return '';
    return trimmed.toUpperCase();
  }, [smartQuery]);

  // Evaluate + filter + sort
  const evaluatedAll = useMemo(() => {
    const scoped = universeScopedStocks.filter((s) => {
      if (sectorFilter !== 'ALL' && getDisplaySector(s) !== sectorFilter) return false;
      if (activeVgmState.compositeGrade !== 'ALL' && s.vgmGrade !== activeVgmState.compositeGrade) {
        return false;
      }
      if (
        activeTextFilter &&
        !s.ticker.toUpperCase().includes(activeTextFilter) &&
        !s.name.toUpperCase().includes(activeTextFilter) &&
        !(s.industry ?? '').toUpperCase().includes(activeTextFilter)
      ) {
        return false;
      }
      return true;
    });

    const rows = scoped.map((s) =>
      evaluateStockForScreener(s, activeRules, evaluationCtx)
    );

    const exactMatches: EvaluatedScreenerRow[] = [];
    const nearMisses: EvaluatedScreenerRow[] = [];

    for (const r of rows) {
      if (activeRules.length === 0) {
        exactMatches.push(r);
      } else if (ruleLogic === 'AND') {
        if (r.matchedRulesCount === r.totalRulesCount) {
          exactMatches.push(r);
        } else if (
          showNearMiss &&
          r.totalRulesCount >= 2 &&
          r.matchedRulesCount === r.totalRulesCount - 1
        ) {
          nearMisses.push(r);
        }
      } else {
        if (r.matchedRulesCount >= 1) {
          exactMatches.push(r);
        }
      }
    }

    return {
      exactMatches: sortEvaluatedRows(exactMatches, sortBy, sortDir),
      nearMisses: sortEvaluatedRows(nearMisses, sortBy, sortDir).slice(0, 25),
      scopedCount: scoped.length,
    };
  }, [
    universeScopedStocks,
    sectorFilter,
    activeVgmState.compositeGrade,
    activeTextFilter,
    activeRules,
    evaluationCtx,
    ruleLogic,
    showNearMiss,
    sortBy,
    sortDir,
  ]);

  const combinedRows = useMemo(
    () =>
      showNearMiss && evaluatedAll.nearMisses.length > 0
        ? [...evaluatedAll.exactMatches, ...evaluatedAll.nearMisses]
        : evaluatedAll.exactMatches,
    [evaluatedAll, showNearMiss]
  );

  const totalPages =
    pageSize === 0 ? 1 : Math.max(1, Math.ceil(combinedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const displayedRows = useMemo(() => {
    if (pageSize === 0) return combinedRows;
    const start = (safePage - 1) * pageSize;
    return combinedRows.slice(start, start + pageSize);
  }, [combinedRows, pageSize, safePage]);

  const quickViewIndex = useMemo(() => {
    if (!quickViewTicker) return -1;
    return combinedRows.findIndex((r) => r.stock.ticker === quickViewTicker);
  }, [quickViewTicker, combinedRows]);

  const quickViewRow = quickViewIndex >= 0 ? combinedRows[quickViewIndex] : null;
  const velaIntent = useMemo(
    () =>
      deriveVelaIntentFromScreener(
        activePreset,
        activeRules,
        allowedTimeframes.includes(globalTechTf) ? globalTechTf : undefined
      ),
    [activePreset, activeRules, allowedTimeframes, globalTechTf]
  );

  const breadthStats = useMemo(() => {
    const list = evaluatedAll.exactMatches;
    if (list.length === 0) return null;
    let sumV = 0;
    let sumG = 0;
    let sumM = 0;
    let sumPe = 0;
    let peCnt = 0;
    let sumRoce = 0;
    let above200 = 0;
    for (const r of list) {
      sumV += r.vScore ?? 0;
      sumG += r.gScore ?? 0;
      sumM += r.mScore ?? 0;
      if (r.stock.fwdPe > 0 && r.stock.fwdPe < 150) {
        sumPe += r.stock.fwdPe;
        peCnt++;
      }
      sumRoce += r.stock.rocePct;
      if (r.stock.above200Dma) above200++;
    }
    const n = list.length;
    return {
      avgV: Math.round(sumV / n),
      avgG: Math.round(sumG / n),
      avgM: Math.round(sumM / n),
      avgPe: peCnt > 0 ? sumPe / peCnt : 0,
      avgRoce: sumRoce / n,
      pct200: Math.round((above200 / n) * 100),
    };
  }, [evaluatedAll.exactMatches]);

  const latestPulseStats = useMemo(() => {
    const sorted = [...watchlistSnapshots].sort((a, b) => a.date.localeCompare(b.date));
    if (sorted.length < 2) {
      return {
        total: 0,
        added: [] as string[],
        removed: [] as string[],
        prevDate: '',
        latestDate: sorted[0]?.date ?? '',
      };
    }
    const prevDate = sorted[sorted.length - 2].date;
    const latestDate = sorted[sorted.length - 1].date;
    const diffs = computeWatchlistDiffs({
      snapshots: sorted,
      currentStocks: stocks,
      fromDate: prevDate,
      toDate: latestDate,
    }).filter((e) => e.kind === 'PLAYBOOK_ALL' || e.kind === 'SAVED_SCREEN');

    const added = Array.from(
      new Set(
        diffs
          .filter((d) => d.eventType === 'NEW_IN' || d.eventType === 'PROMOTED')
          .map((d) => d.ticker)
      )
    );
    const removed = Array.from(
      new Set(
        diffs
          .filter((d) => d.eventType === 'DROPPED' || d.eventType === 'GRADUATED')
          .map((d) => d.ticker)
      )
    );
    return { total: diffs.length, added, removed, prevDate, latestDate };
  }, [watchlistSnapshots, stocks]);

  // Rule Manipulation Handlers
  const applyGlobalTechTimeframe = useCallback((nextTf: ScreenerTimeframe) => {
    setGlobalTechTf(nextTf);
    setActiveRules((prev) =>
      prev.map((r) => {
        const def = FIELD_DEF_BY_KEY[r.field];
        if (!def?.supportsTimeframe) return r;
        return {
          ...r,
          timeframe: nextTf,
          label: formatCrossPillarRuleLabel(r.field, r.op, r.value, r.valueMax, nextTf),
        };
      })
    );
    setPage(1);
  }, []);

  const updateRuleById = useCallback(
    (
      id: string,
      patch: Partial<
        Pick<CrossPillarRule, 'op' | 'value' | 'valueMax' | 'timeframe'>
      >
    ) => {
      setActiveRules((prev) =>
        prev.map((r) => {
          if (r.id !== id) return r;
          const nextOp = patch.op ?? r.op;
          const nextVal = patch.value !== undefined ? patch.value : r.value;
          const nextMax =
            nextOp === 'between'
              ? patch.valueMax !== undefined
                ? patch.valueMax
                : r.valueMax ?? Number(nextVal) + 15
              : undefined;
          const nextTf =
            patch.timeframe !== undefined ? patch.timeframe : r.timeframe;
          return {
            ...r,
            op: nextOp,
            value: nextVal,
            valueMax: nextMax,
            timeframe: nextTf,
            label: formatCrossPillarRuleLabel(
              r.field,
              nextOp,
              nextVal,
              nextMax,
              nextTf
            ),
          };
        })
      );
      setPage(1);
    },
    []
  );

  const handleRemoveRule = (id: string) => {
    setActiveRules((prev) => prev.filter((r) => r.id !== id));
    if (activePopoverRuleId === id) setActivePopoverRuleId(null);
    setPage(1);
  };

  const runAiFilterParse = useCallback(
    async (queryStr: string) => {
      const q = queryStr.trim();
      if (!q || isParsingNl) return;
      setIsParsingNl(true);
      setNlStatusMsg(null);
      try {
        const res = await authFetch('/api/ai/nl-screen', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: q }),
        });
        const data = (await res.json()) as NlScreenerParseResult & { error?: string };
        if (!res.ok) throw new Error(data.error || 'Unable to parse screen query');
        const converted = nlPillsToCrossPillarRules(data.pills ?? []);
        if (converted.length > 0) {
          setActiveRules(converted);
          setPage(1);
          setNlStatusMsg(data.explanation || `Applied ${converted.length} rules`);
        } else {
          setNlStatusMsg(
            'No structured metrics recognized — try ROCE > 20, Fwd PE < 25, >200 DMA'
          );
        }
      } catch (err) {
        setNlStatusMsg(err instanceof Error ? err.message : 'Query parse failed');
      } finally {
        setIsParsingNl(false);
      }
    },
    [isParsingNl]
  );

  const handleSmartFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = smartQuery.trim();
    if (!q) return;
    if (looksLikeAiFilterQuery(q) || evaluatedAll.exactMatches.length === 0) {
      void runAiFilterParse(q);
    }
  };

  const handleVgmChange = (next: VgmFactorFilterState) => {
    if (onChangeVgmFilterState) onChangeVgmFilterState(next);
    else setLocalVgmState(next);
  };

  const handleSaveScreenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name =
      customScreenName.trim() ||
      `${activePreset.shortName} (${activeRules.length} rules)`;
    const screen: SavedCustomScreen = {
      id: `scr_${Date.now()}`,
      name: name.slice(0, 60),
      query: JSON.stringify(activeRules),
      pills: [],
      vgmFilterState: activeVgmState,
      universeFilter,
      createdAtIso: new Date().toISOString(),
    };
    await onSaveCustomScreen?.(screen);
    setShowSavePrompt(false);
    setCustomScreenName('');
  };

  const handleApplySaved = (scr: SavedCustomScreen) => {
    try {
      const parsed = JSON.parse(scr.query);
      if (Array.isArray(parsed)) {
        setActiveRules(parsed as CrossPillarRule[]);
      }
    } catch {
      if (scr.pills?.length) setActiveRules(nlPillsToCrossPillarRules(scr.pills));
    }
    if (scr.universeFilter) setUniverseFilter(scr.universeFilter);
    if (scr.vgmFilterState) handleVgmChange(scr.vgmFilterState);
    setPage(1);
  };

  const handleExportCsv = () => {
    const headers = [
      'Ticker',
      'Name',
      'CMP',
      ...activeColumns.map((colKey) => {
        const hdr = formatScreenerColHeader(colKey);
        return hdr.tfBadge ? `${hdr.title} [${hdr.tfBadge}]` : hdr.title;
      }),
    ];
    const lines = [headers.map((h) => `"${h}"`).join(',')];
    for (const r of evaluatedAll.exactMatches.slice(0, 500)) {
      lines.push(
        [
          r.stock.ticker,
          `"${r.stock.name.replace(/"/g, '""')}"`,
          r.stock.cmp,
          ...activeColumns.map((colKey) => {
            const cell = getScreenerCellDisplay(colKey, r, techByTimeframe);
            return `"${cell.primary.replace(/"/g, '""')}"`;
          }),
        ].join(',')
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `screener_${activePresetId.toLowerCase()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const toggleSort = (col: UnifiedSortKey) => {
    setSortBy((prev) => {
      if (prev === col) {
        setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
        return prev;
      }
      setSortDir('desc');
      return col;
    });
  };

  const sortArrow = (col: UnifiedSortKey) => {
    if (sortBy !== col) return null;
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 inline ml-0.5 text-nv-accent" />
    ) : (
      <ArrowUp className="w-3 h-3 inline ml-0.5 text-nv-accent" />
    );
  };

  const toggleRowSelection = (ticker: string) => {
    setSelectedTickers((prev) => {
      const next = new Set(prev);
      if (next.has(ticker)) next.delete(ticker);
      else next.add(ticker);
      return next;
    });
  };

  const allDisplayedSelected =
    displayedRows.length > 0 &&
    displayedRows.every((r) => selectedTickers.has(r.stock.ticker));

  const toggleSelectAllDisplayed = () => {
    setSelectedTickers((prev) => {
      const next = new Set(prev);
      if (allDisplayedSelected) {
        for (const r of displayedRows) next.delete(r.stock.ticker);
      } else {
        for (const r of displayedRows) next.add(r.stock.ticker);
      }
      return next;
    });
  };

  const isSplitOpen = Boolean(quickViewRow);
  const hasActiveToolsState =
    !isDefaultVgmWeights(activeVgmState.weights) || showVgmPanel || showPulseStrip;

  return (
    <div className="space-y-2" data-testid="screener-view">
      {/* Row 1 & Row 2: Slim Top-Down Command Header & Filter Ribbon */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-2.5 space-y-2">
        {/* Row 1: Playbook Library Trigger + Unified Smart Search/AI + Universe/Sector + Desk Tools */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Playbook Library Drawer Button */}
          <button
            type="button"
            data-testid="playbook-library-btn"
            onClick={() => setShowPlaybookDrawer(true)}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border-strong rounded-md text-xs font-semibold text-nv-ink cursor-pointer whitespace-nowrap max-w-[270px]"
            title={activePreset.description}
          >
            <Layers className="w-3.5 h-3.5 text-nv-accent shrink-0" />
            <span className="truncate">{activePreset.shortName}</span>
            <span className="text-[10px] font-mono text-nv-ink-muted shrink-0">
              {activePreset.badge}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-nv-ink-muted shrink-0" />
          </button>

          {/* Unified Smart Search + AI Query Bar */}
          <form
            onSubmit={handleSmartFormSubmit}
            className="flex items-center gap-1 flex-1 min-w-[220px]"
          >
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                data-testid="nl-screener-input"
                value={smartQuery}
                onChange={(e) => {
                  setSmartQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search symbol/sector OR type AI screen: ROCE > 20, Fwd PE < 25..."
                aria-label="Search stocks or run AI metric query"
                className="w-full h-8 pl-8 pr-7 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded-md text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none"
              />
              {smartQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSmartQuery('');
                    setNlStatusMsg(null);
                    setPage(1);
                  }}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={isParsingNl || !smartQuery.trim()}
              data-testid="nl-screener-submit"
              onClick={() => void runAiFilterParse(smartQuery)}
              className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-45 rounded-md cursor-pointer whitespace-nowrap shrink-0"
              title="Parse natural-language metric filters into structured rules"
            >
              {isParsingNl ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>AI Filter</span>
            </button>
          </form>

          {/* Universe Segmented Filter + Explicit F&O Only Checkbox */}
          <div className="inline-flex items-center gap-1.5 shrink-0">
            <div className="inline-flex items-center bg-nv-canvas border border-nv-border rounded-md p-0.5 shrink-0">
              {(['ALL', 'NIFTY50', 'FNO'] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => {
                    setUniverseFilter(u);
                    setPage(1);
                  }}
                  className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer whitespace-nowrap ${
                    universeFilter === u
                      ? 'bg-nv-primary text-nv-on-primary font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {u === 'ALL' ? 'All' : u === 'NIFTY50' ? 'Nifty 50' : 'F&O'}
                </button>
              ))}
            </div>
            <label
              className={`inline-flex items-center gap-1.5 h-8 px-2 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap select-none transition-colors ${
                universeFilter === 'FNO'
                  ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent'
                  : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:text-nv-ink'
              }`}
              title="Screen F&O eligible stocks only"
            >
              <input
                type="checkbox"
                data-testid="screener-fno-only-checkbox"
                checked={universeFilter === 'FNO'}
                onChange={(e) => {
                  setUniverseFilter(e.target.checked ? 'FNO' : 'ALL');
                  setPage(1);
                }}
                className="accent-nv-accent cursor-pointer"
              />
              <span>F&amp;O Only</span>
            </label>
          </div>

          {/* Sector Filter */}
          <select
            aria-label="Filter by Sector"
            data-testid="screener-sector-select"
            value={sectorFilter}
            onChange={(e) => {
              setSectorFilter(e.target.value);
              setPage(1);
            }}
            className="h-8 px-2 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink focus:outline-none focus:border-nv-accent max-w-[148px]"
          >
            {sectorOptions.map((sec) => (
              <option key={sec.value} value={sec.value}>
                {sec.label}
              </option>
            ))}
          </select>

          {/* Direct Hero VGM Weights Button */}
          <button
            type="button"
            data-testid="vgm-hero-toggle-btn"
            onClick={() => setShowVgmPanel((v) => !v)}
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              showVgmPanel || !isDefaultVgmWeights(activeVgmState.weights) || activeVgmState.compositeGrade !== 'ALL'
                ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent'
                : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:text-nv-ink hover:border-nv-accent/40'
            }`}
            title="Show/Hide VGM Factor Weights, Ranges & Composite Grade Controls"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>VGM Weights</span>
            {!isDefaultVgmWeights(activeVgmState.weights) && (
              <span className="text-[9.5px] font-mono px-1 rounded bg-nv-accent/20 text-nv-accent">
                Custom
              </span>
            )}
          </button>

          {/* Collapsed Desk Tools Menu */}
          {tgPushStatus && (
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-2">
              {tgPushStatus}
            </span>
          )}
          <div className="relative shrink-0" ref={deskToolsRef}>
            <button
              type="button"
              data-testid="desk-tools-btn"
              onClick={() => setShowDeskTools((v) => !v)}
              className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-md border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                hasActiveToolsState || showDeskTools
                  ? 'bg-nv-accent/15 border-nv-accent/45 text-nv-accent'
                  : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:text-nv-ink'
              }`}
              title="Weights, Pulse Diff, Save Screen, Watchlist, Universe & Export"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
              <span>Desk Tools</span>
            </button>

            {showDeskTools && (
              <div
                data-testid="desk-tools-menu"
                className="absolute right-0 top-9 z-50 w-56 bg-nv-surface border border-nv-border-strong rounded-lg shadow-2xl p-1.5 space-y-0.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => {
                    setShowVgmPanel((v) => !v);
                    setShowDeskTools(false);
                  }}
                  className="w-full px-2.5 py-1.5 rounded flex items-center justify-between hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-nv-accent" />
                    VGM Factor Weights
                  </span>
                  {!isDefaultVgmWeights(activeVgmState.weights) && (
                    <span className="text-[10px] font-mono text-nv-accent">Custom</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowPulseStrip((v) => !v);
                    setShowDeskTools(false);
                  }}
                  className="w-full px-2.5 py-1.5 rounded flex items-center justify-between hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <History className="w-3.5 h-3.5 text-nv-info" />
                    Playbook Pulse Diff
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isPushingTg}
                  onClick={async () => {
                    setShowDeskTools(false);
                    setIsPushingTg(true);
                    setTgPushStatus(null);
                    try {
                      let botToken = '';
                      let chatId = '';
                      try {
                        const raw = localStorage.getItem('nv_telegram_alert_cfg_v1');
                        if (raw) {
                          const parsed = JSON.parse(raw);
                          botToken = parsed.botToken || '';
                          chatId = parsed.chatId || '';
                        }
                      } catch {}
                      const topList = evaluatedAll.exactMatches.slice(0, 10);
                      const title = `${HORIZON_META[activeHorizon].shortLabel} Nifty 500 Screen`;
                      const lines = topList.map(
                        (r, idx) =>
                          `${idx + 1}. *${r.stock.ticker}* ₹${r.stock.cmp.toFixed(1)} (${r.stock.change1dPct >= 0 ? '+' : ''}${r.stock.change1dPct.toFixed(2)}%) · VGM ${r.stock.vgmGrade} (${r.stock.vgmScore})`
                      );
                      const message = `📊 *${BRAND.name} Screener Alert*\n*${title}* (${evaluatedAll.exactMatches.length} matches)\n\n${lines.join('\n') || 'No matching stocks.'}`;
                      const res = await authFetch('/api/alerts/telegram-send', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ botToken, chatId, message }),
                      });
                      const json = await res.json().catch(() => null);
                      if (res.ok && json?.ok) {
                        setTgPushStatus(`Sent ${topList.length} setups to Telegram.`);
                      } else {
                        setTgPushStatus(json?.error || 'Configure Telegram Chat ID in Alerts/Bot first.');
                      }
                    } catch {
                      setTgPushStatus('Failed to push setups to Telegram.');
                    } finally {
                      setIsPushingTg(false);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 rounded flex items-center justify-between hover:bg-nv-surface-hover text-nv-ink cursor-pointer disabled:opacity-50"
                >
                  <span className="inline-flex items-center gap-2">
                    <Send className="w-3.5 h-3.5 text-nv-positive" />
                    Push Setups to Telegram
                  </span>
                </button>

                {onSaveCustomScreen && activeRules.length > 0 && (
                  <button
                    type="button"
                    data-testid="nl-save-screen-btn"
                    onClick={() => {
                      setShowSavePrompt(true);
                      setShowDeskTools(false);
                    }}
                    className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
                  >
                    <Bookmark className="w-3.5 h-3.5 text-nv-positive" />
                    <span>Save Custom Screen</span>
                  </button>
                )}

                {onSendToChartsWatchlist && evaluatedAll.exactMatches.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onSendToChartsWatchlist(
                        `${activePreset.shortName} (${evaluatedAll.exactMatches.length})`,
                        evaluatedAll.exactMatches.slice(0, 60).map((r) => r.stock.ticker)
                      );
                      setShowDeskTools(false);
                    }}
                    className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
                  >
                    <CandlestickChart className="w-3.5 h-3.5 text-nv-accent" />
                    <span>Send Top 60 to Watchlist</span>
                  </button>
                )}

                {onLoadAllNseUniverse && (
                  <button
                    type="button"
                    disabled={isLoadingAllNse || universeScope === 'ALL_NSE'}
                    onClick={() => {
                      onLoadAllNseUniverse();
                      setShowDeskTools(false);
                    }}
                    className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 hover:bg-nv-surface-hover text-nv-ink cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-nv-info" />
                    <span>
                      {universeScope === 'ALL_NSE'
                        ? `All NSE Loaded (${stocks.length})`
                        : 'Load Full NSE Universe'}
                    </span>
                  </button>
                )}

                <div className="my-1 border-t border-nv-border/60" />

                <button
                  type="button"
                  onClick={() => {
                    handleExportCsv();
                    setShowDeskTools(false);
                  }}
                  className="w-full px-2.5 py-1.5 rounded flex items-center gap-2 hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-nv-ink-muted" />
                  <span>Export Table CSV</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Row 2: Top-Down Horizon Switcher + Horizon-Scoped Timeframes + Filter Pills */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-nv-border/70">
          <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
            {/* Top-Down Horizon Segmented Control */}
            <div
              data-testid="screener-horizon-switcher"
              className="inline-flex items-center bg-nv-canvas border border-nv-border rounded p-0.5 shrink-0"
              title={HORIZON_META[activeHorizon].description}
            >
              {HORIZON_ORDER.map((h) => {
                const meta = HORIZON_META[h];
                const isActive = !altronScannerMode && !hilegaScannerMode && !apexDeskMode && !thetaDeskMode && !confluenceMode && !stage2TmMode && activeHorizon === h;
                return (
                  <button
                    key={h}
                    type="button"
                    data-testid={`horizon-tab-${h.toLowerCase()}`}
                    onClick={() => {
                      setAltronScannerMode(false);
                      setHilegaScannerMode(false);
                      setApexDeskMode(false);
                      setThetaDeskMode(false);
                      setConfluenceMode(false);
                      setStage2TmMode(false);
                      handleSelectHorizon(h);
                    }}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                      isActive
                        ? 'bg-nv-primary text-nv-on-primary'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {meta.shortLabel}
                  </button>
                );
              })}
              <button
                type="button"
                data-testid="altron-combined-screener-tab"
                onClick={() => {
                  setHilegaScannerMode(false);
                  setApexDeskMode(false);
                  setThetaDeskMode(false);
                  setConfluenceMode(false);
                  setStage2TmMode(false);
                  setAltronScannerMode((v) => !v);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  altronScannerMode
                    ? 'bg-nv-accent text-slate-950 font-bold'
                    : 'text-nv-accent hover:bg-nv-accent/15'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                {BRAND.engines.orb.tabLabel}
              </button>
              <button
                type="button"
                data-testid="hilega-milega-screener-tab"
                onClick={() => {
                  setAltronScannerMode(false);
                  setApexDeskMode(false);
                  setThetaDeskMode(false);
                  setConfluenceMode(false);
                  setStage2TmMode(false);
                  setHilegaScannerMode((v) => !v);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  hilegaScannerMode
                    ? 'bg-emerald-500 text-slate-950 font-bold'
                    : 'text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                {BRAND.engines.momentum.tabLabel}
              </button>
              <button
                type="button"
                data-testid="apex-command-desk-tab"
                onClick={() => {
                  setAltronScannerMode(false);
                  setHilegaScannerMode(false);
                  setThetaDeskMode(false);
                  setConfluenceMode(false);
                  setStage2TmMode(false);
                  setApexDeskMode((v) => !v);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  apexDeskMode
                    ? 'bg-indigo-600 dark:bg-indigo-500 text-white font-bold'
                    : 'text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/15'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                {BRAND.engines.desk.name}
              </button>
              <button
                type="button"
                data-testid="theta-desk-tab"
                onClick={() => {
                  setAltronScannerMode(false);
                  setHilegaScannerMode(false);
                  setApexDeskMode(false);
                  setConfluenceMode(false);
                  setStage2TmMode(false);
                  setThetaDeskMode((v) => !v);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  thetaDeskMode
                    ? 'bg-emerald-600 dark:bg-emerald-500 text-white font-bold'
                    : 'text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                {BRAND.engines.thetaDesk.name}
              </button>
              <button
                type="button"
                data-testid="confluence-verdict-tab"
                onClick={() => {
                  setAltronScannerMode(false);
                  setHilegaScannerMode(false);
                  setApexDeskMode(false);
                  setThetaDeskMode(false);
                  setStage2TmMode(false);
                  setConfluenceMode((v) => !v);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  confluenceMode
                    ? 'bg-sky-600 dark:bg-sky-500 text-white font-bold'
                    : 'text-sky-700 dark:text-sky-300 hover:bg-sky-500/15'
                }`}
              >
                <Layers className="w-3 h-3" />
                Confluence &amp; Verdict
              </button>
              <button
                type="button"
                data-testid="stage2-timemachine-tab"
                onClick={() => {
                  setAltronScannerMode(false);
                  setHilegaScannerMode(false);
                  setApexDeskMode(false);
                  setThetaDeskMode(false);
                  setConfluenceMode(false);
                  setStage2TmMode((v) => !v);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  stage2TmMode
                    ? 'bg-amber-600 dark:bg-amber-500 text-white font-bold'
                    : 'text-amber-700 dark:text-amber-300 hover:bg-amber-500/15'
                }`}
              >
                <History className="w-3 h-3" />
                Stage 2 Time Machine
              </button>
            </div>

            {/* Horizon-Scoped Timeframe Switcher */}
            <div
              data-testid="screener-global-tf-bar"
              className="inline-flex items-center bg-nv-canvas border border-nv-border rounded p-0.5 shrink-0"
              title={`Top-down cascade: ${HORIZON_META[activeHorizon].topDownFlow.join(' → ')}`}
            >
              {allowedTimeframes.map((tfOption) => (
                <button
                  key={tfOption}
                  type="button"
                  data-testid={`screener-global-tf-${tfOption}`}
                  onClick={() => applyGlobalTechTimeframe(tfOption)}
                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono cursor-pointer whitespace-nowrap ${
                    globalTechTf === tfOption
                      ? 'bg-nv-accent text-white font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {tfOption}
                </button>
              ))}
            </div>

            {/* + Add Filter (Opens 2-Pane Filter Explorer Modal) */}
            <button
              type="button"
              data-testid="cross-pillar-add-filter-btn"
              onClick={() => setShowFilterExplorer(true)}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-nv-accent/45 bg-nv-accent/12 text-nv-accent hover:bg-nv-accent/20 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Filter</span>
            </button>

            {/* Active Filter Pills with TradingView Inline Popover Controls */}
            {activeRules.map((rule) => {
              const def = FIELD_DEF_BY_KEY[rule.field];
              const isPopoverOpen = activePopoverRuleId === rule.id;
              const ruleTf = rule.timeframe ?? '1D';
              const popoverTfList = popoverShowAllTfs
                ? SCREENER_TIMEFRAMES
                : allowedTimeframes.includes(ruleTf)
                ? allowedTimeframes
                : [...allowedTimeframes, ruleTf];
              const matchingColDef = SCREENER_COLUMN_CATALOG.find((c) =>
                c.ruleFields?.includes(rule.field)
              );
              const pinColKey = matchingColDef
                ? makeScreenerColKey(
                    matchingColDef.id,
                    matchingColDef.supportsTimeframe ? ruleTf : '1D'
                  )
                : null;
              const isColPinned = pinColKey ? activeColumns.includes(pinColKey) : false;
              const quickPresets = getQuickPresetsForField(rule.field);

              return (
                <div
                  key={rule.id}
                  data-testid={`screener-rule-pill-${rule.field}`}
                  className="relative"
                  ref={isPopoverOpen ? inlinePopoverRef : undefined}
                >
                  <div
                    className={`inline-flex items-center gap-1 h-7 px-2 rounded border text-[11px] font-mono transition-colors ${
                      PILLAR_STYLES[rule.pillar]
                    } ${isPopoverOpen ? 'ring-1 ring-nv-accent' : ''}`}
                  >
                    <button
                      type="button"
                      data-testid={`screener-rule-trigger-${rule.field}`}
                      onClick={() =>
                        setActivePopoverRuleId((cur) => (cur === rule.id ? null : rule.id))
                      }
                      title="Click to configure Timeframe, Operator, Value, Presets, or Pin Column"
                      className="inline-flex items-center gap-1 font-medium cursor-pointer hover:underline whitespace-nowrap"
                    >
                      <span>{rule.label}</span>
                      <ChevronDown className="w-3 h-3 opacity-70" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveRule(rule.id)}
                      aria-label={`Remove ${rule.label}`}
                      className="opacity-70 hover:opacity-100 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>

                  {isPopoverOpen && def && (
                    <div
                      data-testid={`screener-rule-popover-${rule.field}`}
                      className="absolute left-0 top-8 z-50 w-[300px] sm:w-[340px] bg-nv-surface border border-nv-border-strong rounded-lg shadow-2xl p-2.5 space-y-2 text-[11px]"
                    >
                      <div className="flex items-start justify-between gap-2 pb-1.5 border-b border-nv-border/70">
                        <div className="min-w-0">
                          <div className="font-semibold text-nv-ink truncate">
                            {def.label}
                          </div>
                          <div className="text-[10px] font-mono text-nv-ink-muted">
                            {def.pillar}
                            {def.supportsTimeframe ? ` · Active TF: ${ruleTf}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActivePopoverRuleId(null)}
                          className="p-0.5 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                          aria-label="Close filter popover"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Timeframe Bar */}
                      {def.supportsTimeframe && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[10px] font-mono">
                            <span className="uppercase tracking-wider text-nv-ink-subtle">
                              Timeframe ({HORIZON_META[activeHorizon].shortLabel})
                            </span>
                            <button
                              type="button"
                              onClick={() => setPopoverShowAllTfs((v) => !v)}
                              className="text-nv-info hover:underline cursor-pointer"
                            >
                              {popoverShowAllTfs ? 'Horizon Only' : 'All 7 TFs'}
                            </button>
                          </div>
                          <div
                            data-testid="rule-popover-tf-bar"
                            className="flex flex-wrap gap-0.5 bg-nv-canvas border border-nv-border rounded p-0.5"
                          >
                            {popoverTfList.map((tfOption) => (
                              <button
                                key={tfOption}
                                type="button"
                                data-testid={`rule-popover-tf-${tfOption}`}
                                onClick={() =>
                                  updateRuleById(rule.id, { timeframe: tfOption })
                                }
                                className={`flex-1 min-w-[34px] py-1 rounded text-[10.5px] font-mono cursor-pointer ${
                                  ruleTf === tfOption
                                    ? 'bg-nv-accent text-white font-semibold'
                                    : 'text-nv-ink-muted hover:text-nv-ink'
                                }`}
                              >
                                {tfOption}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Numeric Controls */}
                      {def.valueType === 'number' && (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label="Filter Operator"
                              value={rule.op}
                              onChange={(e) =>
                                updateRuleById(rule.id, {
                                  op: e.target.value as RuleOperator,
                                })
                              }
                              className="h-7 px-1.5 bg-nv-canvas border border-nv-border rounded text-[11px] font-mono text-nv-ink"
                            >
                              <option value="gte">≥ At least</option>
                              <option value="lte">≤ At most</option>
                              <option value="between">Between</option>
                              {def.supportsCross && (
                                <>
                                  <option value="cross_up">↗ Cross Above</option>
                                  <option value="cross_down">↘ Cross Below</option>
                                </>
                              )}
                            </select>

                            <input
                              type="number"
                              step={def.step ?? 'any'}
                              value={Number(rule.value)}
                              onChange={(e) => {
                                const n = Number(e.target.value);
                                if (Number.isFinite(n)) {
                                  updateRuleById(rule.id, { value: n });
                                }
                              }}
                              className="num flex-1 min-w-[56px] h-7 px-2 bg-nv-canvas border border-nv-border rounded text-xs font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
                            />

                            {rule.op === 'between' && (
                              <>
                                <span className="text-[10px] font-mono text-nv-ink-muted">
                                  –
                                </span>
                                <input
                                  type="number"
                                  step={def.step ?? 'any'}
                                  value={Number(rule.valueMax ?? Number(rule.value) + 15)}
                                  onChange={(e) => {
                                    const m = Number(e.target.value);
                                    if (Number.isFinite(m)) {
                                      updateRuleById(rule.id, { valueMax: m });
                                    }
                                  }}
                                  className="num flex-1 min-w-[56px] h-7 px-2 bg-nv-canvas border border-nv-border rounded text-xs font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
                                />
                              </>
                            )}
                            {def.unit && (
                              <span className="text-[10.5px] font-mono text-nv-ink-muted">
                                {def.unit}
                              </span>
                            )}
                          </div>

                          {quickPresets.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {quickPresets.map((qp) => (
                                <button
                                  key={qp.label}
                                  type="button"
                                  onClick={() =>
                                    updateRuleById(rule.id, {
                                      op: qp.op,
                                      value: qp.value,
                                      valueMax: qp.valueMax,
                                    })
                                  }
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                                    rule.op === qp.op &&
                                    Number(rule.value) === qp.value &&
                                    (qp.op !== 'between' ||
                                      Number(rule.valueMax) === qp.valueMax)
                                      ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                                      : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:text-nv-ink'
                                  }`}
                                >
                                  {qp.label}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Enum Options Multi-Select Checklist */}
                      {def.valueType === 'enum' && (
                        <div className="max-h-40 overflow-y-auto flex flex-wrap gap-1">
                          {(def.options ?? []).map((opt) => {
                            const selectedList = Array.isArray(rule.value)
                              ? rule.value.map(String)
                              : [String(rule.value)];
                            const isChecked = selectedList.includes(opt.value);
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => {
                                  if (rule.op === 'eq' && def.defaultOp !== 'in') {
                                    updateRuleById(rule.id, {
                                      op: 'eq',
                                      value: opt.value,
                                    });
                                    return;
                                  }
                                  const nextList = isChecked
                                    ? selectedList.length > 1
                                      ? selectedList.filter((v) => v !== opt.value)
                                      : selectedList
                                    : [...selectedList, opt.value];
                                  updateRuleById(rule.id, {
                                    op: 'in',
                                    value: nextList,
                                  });
                                }}
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer text-left ${
                                  isChecked
                                    ? 'bg-nv-accent/15 border-nv-accent/45 text-nv-accent font-semibold'
                                    : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                                }`}
                              >
                                {isChecked ? '✓ ' : ''}
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Boolean Toggle */}
                      {def.valueType === 'boolean' && (
                        <div className="grid grid-cols-2 gap-1 bg-nv-canvas border border-nv-border rounded p-0.5 font-mono">
                          {[true, false].map((bv) => (
                            <button
                              key={String(bv)}
                              type="button"
                              onClick={() => updateRuleById(rule.id, { value: bv })}
                              className={`py-1 rounded text-[11px] cursor-pointer ${
                                Boolean(rule.value) === bv
                                  ? 'bg-nv-primary text-nv-on-primary font-semibold'
                                  : 'text-nv-ink-muted hover:text-nv-ink'
                              }`}
                            >
                              {bv ? 'Yes / True' : 'No / False'}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Popover Footer: Pin to Table Column + Delete */}
                      <div className="pt-1.5 border-t border-nv-border/70 flex items-center justify-between gap-1.5">
                        {pinColKey && matchingColDef ? (
                          <button
                            type="button"
                            data-testid="rule-popover-pin-col-btn"
                            onClick={() => {
                              if (isColPinned) {
                                if (activeColumns.length > 1) {
                                  handleChangeActiveColumns(
                                    activeColumns.filter((k) => k !== pinColKey)
                                  );
                                }
                              } else {
                                handleChangeActiveColumns([...activeColumns, pinColKey]);
                              }
                            }}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[10.5px] font-mono cursor-pointer ${
                              isColPinned
                                ? 'bg-nv-positive/15 border-nv-positive/40 text-nv-positive font-semibold'
                                : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:text-nv-ink'
                            }`}
                          >
                            <Pin className="w-3 h-3" />
                            <span>
                              {isColPinned
                                ? `${matchingColDef.shortLabel}${
                                    matchingColDef.supportsTimeframe && ruleTf !== '1D'
                                      ? ` [${ruleTf}]`
                                      : ''
                                  } Pinned`
                                : `Pin ${matchingColDef.shortLabel}${
                                    matchingColDef.supportsTimeframe && ruleTf !== '1D'
                                      ? ` [${ruleTf}]`
                                      : ''
                                  } Col`}
                            </span>
                          </button>
                        ) : (
                          <span />
                        )}

                        <button
                          type="button"
                          onClick={() => handleRemoveRule(rule.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-mono text-nv-negative hover:bg-nv-negative/10 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {activeRules.length >= 2 && (
              <div className="inline-flex items-center gap-1 ml-0.5">
                <button
                  type="button"
                  onClick={() => setRuleLogic((l) => (l === 'AND' ? 'OR' : 'AND'))}
                  className="h-7 px-2 rounded border border-nv-border bg-nv-canvas text-[11px] font-mono text-nv-ink-2 hover:text-nv-ink cursor-pointer whitespace-nowrap"
                  title="Switch between requiring ALL rules (AND) vs ANY rule (OR)"
                >
                  Logic: <strong className="text-nv-accent">{ruleLogic}</strong>
                </button>
                {ruleLogic === 'AND' && (
                  <button
                    type="button"
                    onClick={() => setShowNearMiss((v) => !v)}
                    className={`h-7 px-2 rounded border text-[11px] font-mono cursor-pointer whitespace-nowrap ${
                      showNearMiss
                        ? 'bg-amber-500/15 border-amber-500/45 text-nv-warn font-semibold'
                        : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                    }`}
                    title="Include stocks passing N-1 filters at the bottom"
                  >
                    Near-Miss
                  </button>
                )}
              </div>
            )}

            {activeRules.length > 0 && (
              <button
                type="button"
                onClick={() => applyPreset('ALL_STOCKS')}
                className="inline-flex items-center gap-1 h-7 px-2 text-[11px] text-nv-ink-muted hover:text-nv-ink cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
          </div>

          {/* Right Match Counter & Quiet Refresh Trigger */}
          <div className="flex items-center gap-1.5 text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => void runLiveTechScan(true)}
              disabled={isScanningTech}
              className="inline-flex items-center gap-1 h-7 px-2 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 cursor-pointer whitespace-nowrap disabled:opacity-60"
              title="Refresh live Multi-Timeframe Indicators, Candles & Chart Patterns"
            >
              {isScanningTech ? (
                <Loader2 className="w-3 h-3 animate-spin text-nv-accent" />
              ) : (
                <RefreshCw className="w-3 h-3 text-nv-info" />
              )}
              <span className="num">
                {isScanningTech
                  ? `${scanningTfsLabel} ${techScanProgress.done}/${techScanProgress.total}`
                  : 'Refresh MTF'}
              </span>
            </button>

            <span className="num font-mono text-nv-ink-muted pl-1 whitespace-nowrap">
              <strong className="text-nv-ink">{evaluatedAll.exactMatches.length}</strong> /{' '}
              {evaluatedAll.scopedCount}
            </span>
          </div>
        </div>

        {/* AI Query Explanation / Save Screen Prompt / Optional VGM Weights & Pulse Diff */}
        {nlStatusMsg && (
          <div className="text-[11px] text-nv-accent font-mono px-2 py-1 bg-nv-canvas border border-nv-border rounded flex items-center justify-between gap-2">
            <span>{nlStatusMsg}</span>
            <button
              type="button"
              onClick={() => setNlStatusMsg(null)}
              className="text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {showSavePrompt && (
          <form
            onSubmit={handleSaveScreenSubmit}
            className="flex flex-wrap items-center gap-2 p-2 bg-nv-canvas border border-nv-accent/35 rounded"
          >
            <input
              type="text"
              value={customScreenName}
              onChange={(e) => setCustomScreenName(e.target.value)}
              placeholder="Name this custom screen..."
              className="flex-1 min-w-[200px] h-7 px-2 bg-nv-surface border border-nv-border rounded text-xs text-nv-ink focus:outline-none focus:border-nv-accent"
            />
            <button
              type="submit"
              className="h-7 px-3 bg-nv-positive text-white text-xs font-semibold rounded cursor-pointer"
            >
              Save Screen
            </button>
            <button
              type="button"
              onClick={() => setShowSavePrompt(false)}
              className="h-7 px-2 text-xs text-nv-ink-muted hover:text-nv-ink cursor-pointer"
            >
              Cancel
            </button>
            {savedScreens.length > 0 && onDeleteCustomScreen && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {savedScreens.slice(0, 4).map((scr) => (
                  <span
                    key={scr.id}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-nv-surface border border-nv-border rounded"
                  >
                    <BookmarkCheck className="w-3 h-3 text-nv-positive" />
                    <span>{scr.name}</span>
                    <button
                      type="button"
                      onClick={() => onDeleteCustomScreen(scr.id)}
                      className="text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </form>
        )}

        {/* Hero VGM Rankings Strip (Always Visible) */}
        {(() => {
          const gradeCounts: Record<'ALL' | 'A' | 'B' | 'C' | 'D' | 'F', number> = {
            ALL: universeScopedStocks.length,
            A: 0,
            B: 0,
            C: 0,
            D: 0,
            F: 0,
          };
          let vgmSum = 0;
          let vgmN = 0;
          for (const s of universeScopedStocks) {
            if (s.vgmGrade in gradeCounts) gradeCounts[s.vgmGrade] += 1;
            if (Number.isFinite(s.vgmScore)) {
              vgmSum += s.vgmScore;
              vgmN += 1;
            }
          }
          const avgVgm = vgmN > 0 ? Math.round(vgmSum / vgmN) : 0;
          const wV = Math.round(activeVgmState.weights.value);
          const wG = Math.round(activeVgmState.weights.growth);
          const wM = Math.round(activeVgmState.weights.momentum);

          return (
            <div
              data-testid="vgm-hero-ranking-strip"
              className="pt-2 border-t border-nv-border/80 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-nv-accent px-1.5 py-0.5 rounded bg-nv-accent/12 border border-nv-accent/30">
                  VGM Rankings
                </span>
                {(['ALL', 'A', 'B', 'C', 'D', 'F'] as const).map((g) => {
                  const active = activeVgmState.compositeGrade === g;
                  return (
                    <button
                      key={g}
                      type="button"
                      data-testid={`vgm-grade-pill-${g}`}
                      onClick={() => {
                        handleVgmChange({ ...activeVgmState, compositeGrade: g });
                        setPage(1);
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-mono cursor-pointer transition-colors ${
                        active
                          ? g === 'A'
                            ? 'bg-nv-positive/20 border-nv-positive/60 text-nv-positive font-bold'
                            : g === 'F'
                            ? 'bg-nv-negative/20 border-nv-negative/60 text-nv-negative font-bold'
                            : 'bg-nv-accent/15 border-nv-accent/55 text-nv-accent font-bold'
                          : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong'
                      }`}
                    >
                      <span>{g === 'ALL' ? 'All' : `Grade ${g}`}</span>
                      <span className="opacity-75">{gradeCounts[g]}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="num font-mono text-nv-ink-muted">
                  Avg VGM: <strong className="text-nv-ink">{avgVgm}</strong>
                </span>
                <span className="num font-mono text-nv-ink-muted">
                  Weights: <strong className="text-nv-ink">V{wV} / G{wG} / M{wM}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSortBy('weightedVgm');
                    setSortDir('desc');
                    setPage(1);
                  }}
                  className={`px-2 py-0.5 rounded border text-[10.5px] font-semibold cursor-pointer ${
                    sortBy === 'weightedVgm' && sortDir === 'desc'
                      ? 'bg-nv-primary/15 border-nv-primary/45 text-nv-primary'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:text-nv-ink'
                  }`}
                >
                  Rank by VGM ↓
                </button>
                <button
                  type="button"
                  onClick={() => setShowVgmPanel((v) => !v)}
                  className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-[10.5px] font-medium text-nv-ink-2 hover:text-nv-ink hover:border-nv-accent/40 cursor-pointer"
                >
                  {showVgmPanel ? 'Hide Weights' : 'Tune Weights'}
                </button>
              </div>
            </div>
          );
        })()}

        {showVgmPanel && (
          <div className="pt-2 border-t border-nv-border">
            <VgmWeightFilterPanel
              state={activeVgmState}
              onChange={handleVgmChange}
              stocks={universeScopedStocks}
              vMinusMMin={null}
              onChangeVMinusMMin={() => {}}
              scopeLabel={`${universeFilter} · VGM Weight Simulation`}
              matchSummary={`${evaluatedAll.exactMatches.length} matches`}
              defaultFiltersOpen={false}
            />
          </div>
        )}

        {showPulseStrip && (
          <div className="pt-2 border-t border-nv-border/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-nv-ink">Playbook Pulse Diff</span>
              {watchlistSnapshots.length >= 2 ? (
                <span className="num font-mono text-nv-ink-muted">
                  {latestPulseStats.prevDate} → {latestPulseStats.latestDate} · Added{' '}
                  <strong className="text-nv-positive">+{latestPulseStats.added.length}</strong> ·
                  Removed{' '}
                  <strong className="text-nv-negative">-{latestPulseStats.removed.length}</strong>
                </span>
              ) : (
                <span className="text-nv-ink-muted">
                  {watchlistSnapshots.length} snapshot captured. Run 5D Baseline to diff sessions.
                </span>
              )}
              {latestPulseStats.added.slice(0, 5).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setQuickViewTicker(t)}
                  className="font-mono text-nv-positive hover:underline cursor-pointer"
                >
                  +{t}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              {onCaptureWatchlistSnapshot && (
                <button
                  type="button"
                  onClick={onCaptureWatchlistSnapshot}
                  className="h-6.5 px-2 bg-nv-canvas border border-nv-border rounded text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                >
                  Capture Today
                </button>
              )}
              {onRunWatchlistBackfill && (
                <button
                  type="button"
                  disabled={isBackfillingSnapshots}
                  onClick={onRunWatchlistBackfill}
                  className="h-6.5 px-2 bg-nv-canvas border border-nv-border rounded text-nv-ink-2 hover:text-nv-ink cursor-pointer disabled:opacity-50"
                >
                  {isBackfillingSnapshots ? 'Loading 5D...' : '5D Baseline'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {stage2TmMode ? (
        <Stage2TimeMachinePanel onInspectStock={onInspectStock} />
      ) : confluenceMode ? (
        <ConfluenceVerdictPanel onInspectStock={onInspectStock} />
      ) : thetaDeskMode ? (
        <ThetaDeskView
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      ) : apexDeskMode ? (
        <ApexCommandDeskView
          brokerConfig={brokerConfig}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      ) : altronScannerMode ? (
        <AltronCombinedScreener
          stocks={stocks}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      ) : hilegaScannerMode ? (
        <HilegaMilegaScreener
          stocks={stocks}
          brokerConfig={brokerConfig}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      ) : (
        <>
      {/* Row 3: Column Set Tabs + Horizon-Scoped Columns Popover + Cohort Breadth Strip */}
      <div className="bg-nv-surface border border-nv-border rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {COLUMN_SETS.map((cs) => (
              <button
                key={cs.id}
                type="button"
                data-testid={`screener-colset-${cs.id.toLowerCase()}`}
                onClick={() => setColumnSet(cs.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  columnSet === cs.id
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas'
                }`}
              >
                {cs.label}
                {customColsBySet[cs.id] && (
                  <span className="ml-1 text-[10px] opacity-80">
                    ({customColsBySet[cs.id]!.length})
                  </span>
                )}
              </button>
            ))}
          </div>

          <ScreenerColumnsPopover
            columnSet={columnSet}
            activeColumns={activeColumns}
            activeRules={activeRules}
            isCustomized={isColumnsCustomized}
            allowedTimeframes={allowedTimeframes}
            onChangeColumns={handleChangeActiveColumns}
            onResetDefault={handleResetActiveColumns}
          />
        </div>

        {breadthStats && (
          <div className="flex items-center gap-2 text-[11px] font-mono text-nv-ink-muted num whitespace-nowrap shrink-0">
            <span>
              VGM <strong className="text-nv-info">{breadthStats.avgV}</strong>/
              <strong className="text-nv-positive">{breadthStats.avgG}</strong>/
              <strong className="text-nv-accent">{breadthStats.avgM}</strong>
            </span>
            <span className="text-nv-border-strong">·</span>
            <span>
              P/E{' '}
              <strong className="text-nv-ink">
                {breadthStats.avgPe > 0 ? `${breadthStats.avgPe.toFixed(1)}x` : '—'}
              </strong>
            </span>
            <span className="text-nv-border-strong">·</span>
            <span>
              ROCE <strong className="text-nv-ink">{breadthStats.avgRoce.toFixed(1)}%</strong>
            </span>
            <span className="text-nv-border-strong">·</span>
            <span>
              &gt;200D <strong className="text-nv-positive">{breadthStats.pct200}%</strong>
            </span>
          </div>
        )}
      </div>

      {/* Contextual Multi-Select Bulk Action Bar */}
      {selectedTickers.size > 0 && (
        <div
          data-testid="screener-bulk-bar"
          className="bg-nv-chrome border border-nv-accent/45 rounded-lg px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <span className="font-mono font-semibold text-nv-ink num">
            {selectedTickers.size} stock{selectedTickers.size > 1 ? 's' : ''} selected
          </span>
          <div className="flex items-center gap-1.5">
            {onSendToChartsWatchlist && (
              <button
                type="button"
                onClick={() =>
                  onSendToChartsWatchlist(
                    `Selected (${selectedTickers.size})`,
                    Array.from(selectedTickers)
                  )
                }
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary text-[11px] font-semibold cursor-pointer whitespace-nowrap"
              >
                <CandlestickChart className="w-3.5 h-3.5" />
                <span>Send {selectedTickers.size} to Watchlist</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedTickers(new Set())}
              className="h-7 px-2 rounded border border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink text-[11px] cursor-pointer whitespace-nowrap"
            >
              Clear Selection
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace: Sticky Quant Table + Right Split-Panel Vela Quick View */}
      <div className="flex flex-col lg:flex-row gap-2.5 items-stretch">
        {/* Table Pane */}
        <div
          className={`bg-nv-surface border border-nv-border rounded-lg overflow-hidden min-w-0 flex flex-col ${
            isSplitOpen ? 'w-full lg:w-[54%] xl:w-[55%]' : 'w-full'
          }`}
        >
          <div
            className="overflow-x-auto overflow-y-auto max-h-[calc(100vh-225px)]"
            data-testid="screener-table-scroll"
          >
            <table className="w-full text-[11.5px] border-collapse">
              <thead className="sticky top-0 z-20 bg-nv-chrome shadow-[0_1px_0_0_var(--nv-border)]">
                <tr className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                  <th className="sticky left-0 z-30 bg-nv-chrome text-left font-medium px-2.5 py-2 shadow-[1px_0_0_0_var(--nv-border)]">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label="Select all visible stocks"
                        checked={allDisplayedSelected}
                        onChange={toggleSelectAllDisplayed}
                        className="accent-nv-accent cursor-pointer"
                      />
                      <button
                        type="button"
                        onClick={() => toggleSort('ticker')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        Ticker{sortArrow('ticker')}
                      </button>
                    </div>
                  </th>
                  <th className="text-right font-medium px-1.5 py-2">
                    <button
                      type="button"
                      onClick={() => toggleSort('cmp')}
                      className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                    >
                      CMP · 52W{sortArrow('cmp')}
                    </button>
                  </th>

                  {activeColumns.map((colKey) => {
                    const { colId, tf } = parseScreenerColKey(colKey);
                    const col = COLUMN_DEF_BY_ID[colId];
                    if (!col) return null;
                    const hdr = formatScreenerColHeader(colKey);
                    const canSort = Boolean(col.sortKey) && tf === '1D';
                    return (
                      <th
                        key={colKey}
                        className={`group font-medium px-1.5 py-2 whitespace-nowrap ${
                          col.align === 'right' ? 'text-right' : 'text-left'
                        }`}
                      >
                        <div
                          className={`inline-flex items-center gap-1 ${
                            col.align === 'right' ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          {canSort ? (
                            <button
                              type="button"
                              onClick={() => toggleSort(col.sortKey!)}
                              className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                              title={col.label}
                            >
                              {hdr.title}
                              {sortArrow(col.sortKey!)}
                            </button>
                          ) : (
                            <span title={`${col.label}${hdr.tfBadge ? ` [${hdr.tfBadge}]` : ''}`}>
                              {hdr.title}
                            </span>
                          )}
                          {hdr.tfBadge && (
                            <span className="text-[9.5px] font-mono font-semibold text-nv-accent">
                              [{hdr.tfBadge}]
                            </span>
                          )}
                          {activeColumns.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                handleChangeActiveColumns(
                                  activeColumns.filter((k) => k !== colKey)
                                )
                              }
                              title={`Remove ${hdr.title} column`}
                              className="opacity-0 group-hover:opacity-100 text-nv-ink-subtle hover:text-nv-negative cursor-pointer transition-opacity"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      </th>
                    );
                  })}

                  <th className="text-right font-medium px-2.5 py-2 whitespace-nowrap">
                    Actions
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-nv-border/60">
                {displayedRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={activeColumns.length + 3}
                      className="py-10 text-center text-xs text-nv-ink-muted"
                    >
                      {isScanningTech || isScanningGfs
                        ? 'Scanning multi-timeframe OHLCV indicators, candlesticks & chart patterns...'
                        : 'No equities match the active cross-pillar rules. Click any filter chip to relax thresholds or switch playbooks.'}
                    </td>
                  </tr>
                ) : (
                  displayedRows.map((row) => {
                    const s = row.stock;
                    const isSelected = quickViewTicker === s.ticker;
                    const isChecked = selectedTickers.has(s.ticker);
                    const isNearMissRow =
                      showNearMiss &&
                      activeRules.length >= 2 &&
                      ruleLogic === 'AND' &&
                      row.matchedRulesCount === row.totalRulesCount - 1;
                    const cong = getConglomerateProfile(s.ticker);
                    const flags = s.forensicProfile?.activeRedFlags ?? [];
                    const rangeSpan = s.high52w - s.low52w;
                    const rangePosPct =
                      rangeSpan > 0
                        ? Math.max(0, Math.min(100, ((s.cmp - s.low52w) / rangeSpan) * 100))
                        : null;

                    return (
                      <tr
                        key={s.ticker}
                        data-testid={`screener-row-${s.ticker}`}
                        onClick={() => setQuickViewTicker(s.ticker)}
                        className={`transition-colors cursor-pointer group ${
                          isSelected
                            ? 'bg-nv-accent/10'
                            : isNearMissRow
                            ? 'bg-amber-500/[0.04] hover:bg-amber-500/10'
                            : 'hover:bg-nv-surface-hover/85'
                        }`}
                      >
                        <td
                          className={`sticky left-0 z-10 px-2.5 py-1.5 shadow-[1px_0_0_0_var(--nv-border)] ${
                            isSelected ? 'bg-nv-chrome' : 'bg-nv-surface group-hover:bg-nv-chrome'
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleRowSelection(s.ticker)}
                              aria-label={`Select ${s.ticker}`}
                              className="mt-0.5 accent-nv-accent cursor-pointer shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1 whitespace-nowrap">
                                <span className="font-mono font-semibold text-nv-ink">
                                  {s.ticker}
                                </span>
                                {isNiftyFnoTicker(s.ticker) && (
                                  <span className="text-[10px] font-mono text-nv-ink-subtle">
                                    · F&amp;O
                                  </span>
                                )}
                                {cong && (
                                  <span className="text-[10px] font-mono font-semibold text-nv-accent">
                                    · {cong.shortTag}
                                  </span>
                                )}
                                {isNearMissRow && (
                                  <span className="text-[10px] font-mono font-semibold text-nv-warn">
                                    · NEAR ({row.failedRuleLabels[0]})
                                  </span>
                                )}
                              </div>
                              <div className="text-[10.5px] text-nv-ink-muted truncate max-w-[132px]">
                                {s.name}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="num text-right px-1.5 py-1.5 font-mono whitespace-nowrap">
                          <LiveTickPrice
                            ticker={s.ticker}
                            fallbackCmp={s.cmp}
                            fallbackChange1dPct={s.change1dPct}
                            showChange={false}
                          />
                          {rangePosPct !== null && (
                            <div
                              className="mt-0.5 ml-auto w-12 h-1 rounded-full bg-nv-border overflow-hidden"
                              title={`52W Range Position: ${rangePosPct.toFixed(0)}%`}
                            >
                              <div
                                className="h-full bg-nv-accent rounded-full"
                                style={{ width: `${rangePosPct}%` }}
                              />
                            </div>
                          )}
                        </td>

                        {activeColumns.map((colKey) => {
                          const { colId } = parseScreenerColKey(colKey);
                          const col = COLUMN_DEF_BY_ID[colId];
                          if (!col) return null;

                          if (colId === 'vgmScoreGrade') {
                            return (
                              <td
                                key={colKey}
                                className="num text-right px-1.5 py-1.5 font-mono whitespace-nowrap"
                              >
                                <span className="inline-flex items-center gap-1">
                                  <span className={toneScore(row.vScore)}>
                                    {row.vScore?.toFixed(0) ?? '—'}
                                  </span>
                                  <span className="text-nv-ink-subtle">/</span>
                                  <span className={toneScore(row.gScore)}>
                                    {row.gScore?.toFixed(0) ?? '—'}
                                  </span>
                                  <span className="text-nv-ink-subtle">/</span>
                                  <span className={toneScore(row.mScore)}>
                                    {row.mScore?.toFixed(0) ?? '—'}
                                  </span>
                                  <GradeBadge grade={s.vgmGrade} />
                                </span>
                              </td>
                            );
                          }

                          const cell = getScreenerCellDisplay(colKey, row, techByTimeframe);

                          if (colId === 'forensicFlags') {
                            return (
                              <td
                                key={colKey}
                                className="num text-right px-1.5 py-1.5 font-mono text-[11px] whitespace-nowrap"
                              >
                                <span
                                  className={`inline-flex items-center gap-1 ${cell.toneClass ?? ''}`}
                                >
                                  {flags.length > 0 ? (
                                    <AlertTriangle className="w-3 h-3" />
                                  ) : (
                                    <ShieldCheck className="w-3 h-3" />
                                  )}
                                  {cell.primary}
                                </span>
                              </td>
                            );
                          }

                          return (
                            <td
                              key={colKey}
                              className={`px-1.5 py-1.5 font-mono whitespace-nowrap ${
                                col.align === 'right' ? 'num text-right' : 'text-left'
                              }`}
                            >
                              <div className={cell.toneClass ?? 'text-nv-ink-2'}>
                                {cell.primary}
                              </div>
                              {cell.secondary && (
                                <div className="text-[10px] text-nv-ink-subtle truncate max-w-[125px]">
                                  {cell.secondary}
                                </div>
                              )}
                            </td>
                          );
                        })}

                        <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              data-testid={`screener-quickview-btn-${s.ticker}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setQuickViewTicker(
                                  quickViewTicker === s.ticker ? null : s.ticker
                                );
                              }}
                              className={`inline-flex items-center gap-1 h-6.5 px-2 rounded border text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                                isSelected
                                  ? 'bg-nv-primary text-nv-on-primary border-nv-primary'
                                  : 'bg-nv-canvas hover:bg-nv-surface-hover border-nv-border text-nv-info'
                              }`}
                              title="Open context-aware Vela chart & intelligence split panel"
                            >
                              <CandlestickChart className="w-3 h-3" />
                              <span>Quick View</span>
                            </button>

                            {onToggleWatchlist && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleWatchlist(s.ticker);
                                }}
                                aria-label={`Watchlist ${s.ticker}`}
                                className={`p-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover cursor-pointer ${
                                  watchlistSet?.has(s.ticker)
                                    ? 'text-nv-positive'
                                    : 'text-nv-ink-muted'
                                }`}
                              >
                                {watchlistSet?.has(s.ticker) ? (
                                  <BookmarkCheck className="w-3.5 h-3.5" />
                                ) : (
                                  <Bookmark className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}

                            {onOpenPositionSizer && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenPositionSizer(
                                    s.ticker,
                                    row.topCandle?.stopPrice ?? row.stage?.setup.stopLoss
                                  );
                                }}
                                title="Position Sizer"
                                className="p-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-accent cursor-pointer"
                              >
                                <Calculator className="w-3.5 h-3.5" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const sl =
                                  row.topCandle?.stopPrice ??
                                  row.stage?.setup.stopLoss ??
                                  Number((s.cmp * 0.975).toFixed(2));
                                const sizing = computePositionSize({
                                  entryPrice: s.cmp,
                                  stopLossPrice: sl,
                                });
                                addLiveTrackedTrade({
                                  ticker: s.ticker,
                                  companyName: s.name,
                                  side: s.cmp >= sl ? 'LONG' : 'SHORT',
                                  qty: sizing?.equityQty ?? 10,
                                  entryPrice: s.cmp,
                                  stopLoss: sl,
                                  target1: Number((s.cmp * 1.045).toFixed(2)),
                                  setupTag: `Screener VGM ${s.vgmScore ?? 0}`,
                                });
                                setNlStatusMsg(
                                  `Tracked ${s.ticker} (${sizing?.equityQty ?? 10} sh @ ₹${s.cmp.toFixed(2)}, SL ₹${sl.toFixed(2)}) in Live Journal`
                                );
                              }}
                              title="1-Click Track Trade in Live Journal"
                              className="p-1 rounded border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>

                            {onLaunchOptionStrategy && isNiftyFnoTicker(s.ticker) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const st = row.stage?.stage;
                                  const strat =
                                    st === 'STAGE_4'
                                      ? 'BEAR_PUT_SPREAD'
                                      : st === 'STAGE_2'
                                      ? 'BULL_CALL_SPREAD'
                                      : 'IRON_CONDOR';
                                  onLaunchOptionStrategy(s.ticker, strat);
                                }}
                                title="Build matching Option Strategy in Opstra Desk"
                                className="px-1.5 py-0.5 rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 text-[10px] font-semibold cursor-pointer"
                              >
                                Opt→
                              </button>
                            )}

                            {getEventRiskBadges({ ticker: s.ticker }).length > 0 && (
                              <span
                                title={getEventRiskBadges({ ticker: s.ticker })[0].detail}
                                className="px-1 py-0.5 rounded bg-rose-500/20 text-rose-400 text-[9px] font-bold"
                              >
                                {getEventRiskBadges({ ticker: s.ticker })[0].label}
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectStock(s.ticker);
                              }}
                              title="Inspect Dossier"
                              className="p-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenReport(s.ticker);
                              }}
                              title="Research Report"
                              className="p-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          {combinedRows.length > 50 && (
            <div className="px-2.5 py-1.5 bg-nv-chrome border-t border-nv-border flex flex-wrap items-center justify-between gap-2 text-[11px] text-nv-ink-muted">
              <div className="flex items-center gap-1.5">
                <span>Rows:</span>
                {[50, 100, 250, 0].map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => {
                      setPageSize(size);
                      setPage(1);
                    }}
                    className={`px-2 py-0.5 rounded font-mono border cursor-pointer ${
                      pageSize === size
                        ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                        : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                    }`}
                  >
                    {size === 0 ? `All (${combinedRows.length})` : size}
                  </button>
                ))}
              </div>
              {pageSize > 0 && totalPages > 1 && (
                <div className="flex items-center gap-2 num font-mono">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <span>
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Side Split-Panel: Context-Aware Vela Chart & 3-Pillar Intelligence */}
        {quickViewRow && (
          <div className="w-full lg:w-[46%] xl:w-[45%] shrink-0">
            <ScreenerQuickViewSplitPane
              row={quickViewRow}
              presetName={activePreset.shortName}
              viewContextKey={`${activePresetId}__${columnSet}`}
              columnSet={columnSet}
              activeTableColumns={activeColumns}
              techByTimeframe={techByTimeframe}
              velaIntent={velaIntent}
              activeHorizon={activeHorizon}
              allowedTimeframes={allowedTimeframes}
              rowIndex={quickViewIndex}
              totalRows={combinedRows.length}
              isWatchlisted={watchlistSet?.has(quickViewRow.stock.ticker)}
              onPrevRow={
                quickViewIndex > 0
                  ? () => setQuickViewTicker(combinedRows[quickViewIndex - 1].stock.ticker)
                  : undefined
              }
              onNextRow={
                quickViewIndex < combinedRows.length - 1
                  ? () => setQuickViewTicker(combinedRows[quickViewIndex + 1].stock.ticker)
                  : undefined
              }
              onClose={() => setQuickViewTicker(null)}
              onToggleWatchlist={onToggleWatchlist}
              onInspectStock={onInspectStock}
              onOpenReport={onOpenReport}
              onOpenPositionSizer={onOpenPositionSizer}
              onOpenChart={onOpenChart}
            />
          </div>
        )}
      </div>
        </>
      )}

      {/* Playbook Library Modal */}
      <TopDownPlaybookDrawer
        open={showPlaybookDrawer}
        activeHorizon={activeHorizon}
        activePresetId={activePresetId}
        savedScreens={savedScreens}
        onClose={() => setShowPlaybookDrawer(false)}
        onSelectPreset={(preset: UnifiedScreenPreset) => applyPreset(preset.id)}
        onSelectSaved={(scr) => handleApplySaved(scr)}
        onDeleteSaved={onDeleteCustomScreen}
      />

      {/* 2-Pane Filter Explorer Modal */}
      <FilterExplorerModal
        open={showFilterExplorer}
        activeHorizon={activeHorizon}
        defaultTimeframe={globalTechTf}
        onClose={() => setShowFilterExplorer(false)}
        onAddRule={(rule) => {
          setActiveRules((prev) => [...prev, rule]);
          setPage(1);
        }}
      />
    </div>
  );
};
