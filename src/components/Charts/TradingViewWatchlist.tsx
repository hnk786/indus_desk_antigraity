import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Bell,
  BellRing,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Columns3,
  Copy,
  Download,
  Eye,
  EyeOff,
  Filter,
  Flag,
  FolderPlus,
  GripVertical,
  Info,
  Layers,
  List,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import type {
  CalendarEvent,
  ChartPriceAlert,
  ChartWatchlist,
  ChartWatchlistItem,
  ChartWorkspaceState,
  InstitutionalDeal,
  PortfolioModel,
  Reg30Disclosure,
  RrgQuadrant,
  SavedChartDrawing,
  StockMfOwnership,
  StockRecord,
  TapeInstrument,
  VgmBasketRecord,
  WatchlistColumnKey,
  WatchlistDailySnapshot,
  WatchlistFlagColor,
} from '../../types/market';
import {
  computeSectorRankings,
  formatInr,
  formatInrCr,
  formatSignedPct,
} from '../../utils/analytics';
import { DRAWING_TOOLS } from './drawingTools';
import {
  formatPiotroskiScore,
  getDisplaySector,
  getStockPiotroskiScore,
} from '../../utils/stockDisplay';
import {
  computeScenarioDcf,
  deriveBaseDcfFundamentals,
} from '../../../server/engines/valuationEngine';
import {
  buildNseSectorsWatchlistItems,
  buildSectorGroupedWatchlistItems,
  isNifty50Ticker,
  isNiftyFnoTicker,
  SECTOR_INDEX_RRG_KEYWORDS,
} from '../../data/nseUniverses';
import {
  getStockIntradayRvol,
  getStockSwingRvol,
} from '../../../server/engines/vgmEngine';
import {
  buildPlaybookContext,
  evaluateStrategyPlaybook,
  PLAYBOOK_BY_ID,
  PLAYBOOK_HORIZON_TAG,
  STRATEGY_PLAYBOOKS,
} from '../../utils/strategyPlaybooks';
import {
  computeListStreaks,
  computeWatchlistDiffs,
} from '../../utils/watchlistDiffEngine';
import { ALL_STRATEGIES } from '../../../server/engines/strategy';
import type { Signal } from '../../types/strategy';
import { useLiveTicksSnapshot } from '../../lib/liveTickStore';
import { normalizeBrokerTickSymbol } from '../../utils/liveTickBarUpdater';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { GradeBadge, SectorBadge } from '../ui/Badges';
import { ChartScreenerPanel } from './ChartScreenerPanel';
import { FloatingPopover } from './FloatingPopover';
import { ALTRON_WATCHLIST_SCANNER_ID } from './AltronHudOverlay';
import { GFS_WATCHLIST_SCANNER_ID } from './GfsHudOverlay';
import type { ChartIntelSnapshot } from './chartIntelEngine';

export type RightRailTab = 'WATCHLIST' | 'SCREENER' | 'INTEL' | 'ALERTS' | 'OBJECTS';
type SortField = 'MANUAL' | 'SYMBOL' | 'LAST' | 'CHG_PCT' | 'VGM' | 'DELIVERY' | 'RVOL' | 'RS1M' | 'DCF';

interface TradingViewWatchlistProps {
  workspace: ChartWorkspaceState;
  activeSymbol: string;
  stocks: StockRecord[];
  tape: TapeInstrument[];
  portfolio: PortfolioModel;
  deals: InstitutionalDeal[];
  disclosures: Reg30Disclosure[];
  calendars: CalendarEvent[];
  stockMfOwnership: Record<string, StockMfOwnership>;
  watchlistSnapshots?: WatchlistDailySnapshot[];
  activeChartIntel: ChartIntelSnapshot | null;
  requestedRightTab?: { tab: RightRailTab; seq: number } | null;
  smartFnoOnly: boolean;
  onToggleSmartFnoOnly: () => void;
  activeMainIndicators: string[];
  activeSubIndicators: string[];
  activeDrawings: SavedChartDrawing[];
  onSelectSymbol: (symbol: string) => void;
  onUpdateWorkspace: (updater: (prev: ChartWorkspaceState) => ChartWorkspaceState) => void;
  onInspectStock: (ticker: string) => void;
  onCompareSymbol: (symbol: string) => void;
  onDeleteDrawing: (id: string) => void;
  onToggleDrawingVisibility: (id: string) => void;
  onToggleDrawingLock: (id: string) => void;
  onRemoveIndicator: (name: string) => void;
  onActiveRightTabChange?: (tab: RightRailTab) => void;
  onScreenerMatchedSymbolsChange?: (symbols: string[]) => void;
  activeStrategyId?: string | null;
  onSelectStrategyId?: (strategyId: string | null) => void;
  watchlistStrategyMatches?: Map<string, Signal>;
  strategyMatchFilterOnly?: boolean;
  onToggleStrategyMatchFilterOnly?: () => void;
  isStrategyScanning?: boolean;
  brokerConfig?: BrokerConfig;
  onStocksUpdated?: (nextStocks: StockRecord[]) => void;
  onActiveWatchlistSymbolsChange?: (symbols: string[]) => void;
}

const FLAG_COLORS: Array<{ id: WatchlistFlagColor; label: string; hex: string }> = [
  { id: 'red', label: 'Red', hex: '#EF4444' },
  { id: 'orange', label: 'Orange', hex: '#F97316' },
  { id: 'yellow', label: 'Yellow', hex: '#EAB308' },
  { id: 'green', label: 'Green', hex: '#10B981' },
  { id: 'cyan', label: 'Cyan', hex: '#06B6D4' },
  { id: 'blue', label: 'Blue', hex: '#3B82F6' },
  { id: 'purple', label: 'Purple', hex: '#A855F7' },
];

const FLAG_HEX: Record<WatchlistFlagColor, string> = {
  red: '#EF4444',
  orange: '#F97316',
  yellow: '#EAB308',
  green: '#10B981',
  cyan: '#06B6D4',
  blue: '#3B82F6',
  purple: '#A855F7',
};

const ALL_COLUMNS: Array<{ id: WatchlistColumnKey; label: string }> = [
  { id: 'last', label: 'Last' },
  { id: 'chg', label: 'Chg' },
  { id: 'chgPct', label: 'Chg%' },
  { id: 'vgm', label: 'VGM' },
  { id: 'delivery', label: 'Del%' },
  { id: 'rvol', label: 'RVol' },
  { id: 'rs1m', label: 'RS 1M' },
  { id: 'dcfUpside', label: 'DCF%' },
  { id: 'pe', label: 'P/E' },
  { id: 'dma200', label: '200D' },
];

function loadSavedBasketsFromLocal(): VgmBasketRecord[] {
  try {
    const raw = localStorage.getItem('nv_vgm_baskets_v1');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const TradingViewWatchlist: React.FC<TradingViewWatchlistProps> = ({
  workspace,
  activeSymbol,
  stocks,
  tape,
  portfolio,
  deals,
  disclosures,
  calendars,
  stockMfOwnership,
  watchlistSnapshots = [],
  activeChartIntel,
  requestedRightTab,
  smartFnoOnly,
  onToggleSmartFnoOnly,
  activeMainIndicators,
  activeSubIndicators,
  activeDrawings,
  onSelectSymbol,
  onUpdateWorkspace,
  onInspectStock,
  onCompareSymbol,
  onDeleteDrawing,
  onToggleDrawingVisibility,
  onToggleDrawingLock,
  onRemoveIndicator,
  onActiveRightTabChange,
  onScreenerMatchedSymbolsChange,
  activeStrategyId = null,
  onSelectStrategyId,
  watchlistStrategyMatches,
  strategyMatchFilterOnly = false,
  onToggleStrategyMatchFilterOnly,
  isStrategyScanning = false,
  brokerConfig,
  onStocksUpdated,
  onActiveWatchlistSymbolsChange,
}) => {
  const liveTickSnapshot = useLiveTicksSnapshot();
  const [railTab, setRailTab] = useState<RightRailTab>('WATCHLIST');
  const [screenerWide, setScreenerWide] = useState(false);
  const [flagFilter, setFlagFilter] = useState<WatchlistFlagColor | 'ALL'>('ALL');
  const [sortField, setSortField] = useState<SortField>('MANUAL');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [showColMenu, setShowColMenu] = useState(false);
  const [showAddSymbol, setShowAddSymbol] = useState(false);
  const [addSearch, setAddSearch] = useState('');
  const [showListMenu, setShowListMenu] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newSectionName, setNewSectionName] = useState('');
  const [showSectionInput, setShowSectionInput] = useState(false);
  const [flagPickerSymbol, setFlagPickerSymbol] = useState<string | null>(null);
  const [flagAnchorEl, setFlagAnchorEl] = useState<HTMLElement | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [quickAlertAddedId, setQuickAlertAddedId] = useState<string | null>(null);
  const [collapsedVirtualSections, setCollapsedVirtualSections] = useState<Record<string, boolean>>({});
  const [changesStripOpen, setChangesStripOpen] = useState(false);
  const [isSyncingIntraday, setIsSyncingIntraday] = useState(false);
  const [intradaySyncNotice, setIntradaySyncNotice] = useState<string | null>(null);
  const [isSyncingDwmRsi, setIsSyncingDwmRsi] = useState(false);
  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [smartHorizonFilter, setSmartHorizonFilter] = useState<
    'ALL' | 'intraday' | 'swing' | 'position'
  >('ALL');
  const autoSyncedIntradayRef = useRef(false);
  const autoSyncedDwmRsiRef = useRef(false);
  const [liveIndexQuotes, setLiveIndexQuotes] = useState<
    Record<string, { name: string; last: number; chgAbs: number; chgPct: number; change1mPct: number | null }>
  >({});
  const listMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const filterMenuBtnRef = useRef<HTMLButtonElement | null>(null);
  const colMenuBtnRef = useRef<HTMLButtonElement | null>(null);

  // Price alert creation form
  const [alertCondition, setAlertCondition] = useState<'CROSSING_UP' | 'CROSSING_DOWN'>('CROSSING_UP');
  const [alertPrice, setAlertPrice] = useState('');
  const [alertNote, setAlertNote] = useState('');

  useEffect(() => {
    if (requestedRightTab?.tab) {
      setRailTab(requestedRightTab.tab);
    }
  }, [requestedRightTab?.seq, requestedRightTab?.tab]);

  useEffect(() => {
    onActiveRightTabChange?.(railTab);
  }, [railTab, onActiveRightTabChange]);

  // Fetch live NSE Broad & Sectoral Index quotes once for the NSE Sectors Watchlist
  useEffect(() => {
    let active = true;
    fetch('/api/charts/index-quotes')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data || !Array.isArray(data.quotes)) return;
        const map: Record<
          string,
          { name: string; last: number; chgAbs: number; chgPct: number; change1mPct: number | null }
        > = {};
        for (const q of data.quotes) {
          if (q && typeof q.symbol === 'string') {
            map[q.symbol.toUpperCase()] = {
              name: q.name,
              last: Number(q.last) || 0,
              chgAbs: Number(q.chgAbs) || 0,
              chgPct: Number(q.chgPct) || 0,
              change1mPct: typeof q.change1mPct === 'number' ? q.change1mPct : null,
            };
          }
        }
        setLiveIndexQuotes(map);
      })
      .catch(() => {
        // Fallback smoothly to tape quotes
      });
    return () => {
      active = false;
    };
  }, []);

  const stockMap = useMemo(
    () => new Map(stocks.map((s) => [s.ticker.toUpperCase(), s])),
    [stocks]
  );

  const tapeMap = useMemo(
    () => new Map(tape.map((t) => [t.symbol.toUpperCase(), t])),
    [tape]
  );

  const savedVgmBaskets = useMemo(() => loadSavedBasketsFromLocal(), [showListMenu]);

  // Live RRG Sector Quadrant map (used by RRG Catch-Up playbook & NSE Sectors index badges)
  const sectorQuadrantMap = useMemo(() => {
    const rankings = computeSectorRankings(stocks);
    return new Map<string, RrgQuadrant>(rankings.map((r) => [r.sector, r.quadrant]));
  }, [stocks]);

  const sectorIndexRrgBadge = useMemo(() => {
    const map = new Map<string, RrgQuadrant>();
    const entries = Array.from(sectorQuadrantMap.entries());
    for (const [idxSym, keywords] of Object.entries(SECTOR_INDEX_RRG_KEYWORDS)) {
      const matched = entries.find(([secName]) => {
        const lower = secName.toLowerCase();
        return keywords.some((kw) => lower.includes(kw));
      });
      if (matched) map.set(idxSym.toUpperCase(), matched[1]);
    }
    return map;
  }, [sectorQuadrantMap]);

  const playbookCtx = useMemo(
    () =>
      buildPlaybookContext({
        stockMfOwnership,
        sectorQuadrantMap,
        deals,
        disclosures,
      }),
    [stockMfOwnership, sectorQuadrantMap, deals, disclosures]
  );

  // 1. Market Universe Watchlists (NSE Sectors, Nifty 50, Nifty F&O — sector-grouped)
  const universeLists = useMemo<ChartWatchlist[]>(() => {
    const nowIso = new Date().toISOString();
    const nifty50Stocks = stocks.filter((s) => isNifty50Ticker(s.ticker));
    const niftyFnoStocks = stocks.filter((s) => isNiftyFnoTicker(s.ticker));

    return [
      {
        id: '__univ_nse_sectors',
        name: 'NSE Sectors & Broad Indices',
        items: buildNseSectorsWatchlistItems(),
        updatedAtIso: nowIso,
      },
      {
        id: '__univ_nifty50',
        name: 'Nifty 50 (Sector-Grouped)',
        items: buildSectorGroupedWatchlistItems(nifty50Stocks, 'n50'),
        updatedAtIso: nowIso,
      },
      {
        id: '__univ_nifty_fno',
        name: 'Nifty F&O Universe (Sector-Grouped)',
        items: buildSectorGroupedWatchlistItems(niftyFnoStocks, 'fno'),
        updatedAtIso: nowIso,
      },
    ];
  }, [stocks]);

  // 2. Dynamic Smart Strategy Playbooks + Portfolio Watchlist
  const smartLists = useMemo<ChartWatchlist[]>(() => {
    const nowIso = new Date().toISOString();
    const playbookLists: ChartWatchlist[] = STRATEGY_PLAYBOOKS.map((pb) => {
      const matched = evaluateStrategyPlaybook(pb, stocks, playbookCtx, {
        fnoOnly: smartFnoOnly,
        limit: 40,
      });
      return {
        id: pb.id,
        name: `Smart: ${pb.name}`,
        items: matched.map<ChartWatchlistItem>((s) => ({
          id: `${pb.id}_${s.ticker}`,
          kind: 'SYMBOL',
          symbol: s.ticker,
        })),
        updatedAtIso: nowIso,
      };
    });

    const portfolioItems: ChartWatchlistItem[] = [
      { id: 'sec_held', kind: 'SECTION', sectionTitle: 'HELD POSITIONS' },
      ...portfolio.holdings.map<ChartWatchlistItem>((h) => ({
        id: `port_h_${h.ticker}`,
        kind: 'SYMBOL',
        symbol: h.ticker,
      })),
      ...(portfolio.watchlist.length > 0
        ? [
            { id: 'sec_desk_wl', kind: 'SECTION' as const, sectionTitle: 'DESK WATCHLIST' },
            ...portfolio.watchlist.map<ChartWatchlistItem>((t) => ({
              id: `port_w_${t}`,
              kind: 'SYMBOL',
              symbol: t,
            })),
          ]
        : []),
    ];

    const gfsSmartList: ChartWatchlist = {
      id: '__smart_gfs_rsi',
      name: 'Smart: GFS RSI (Long + Short)',
      items: [
        { id: 'sec_gfs_all', kind: 'SECTION', sectionTitle: 'TOP LIQUID F&O & NIFTY 500' },
        ...stocks
          .filter((s) => s.marketCapCr >= 3000)
          .slice(0, 35)
          .map((s, idx) => ({
            id: `sym_gfs_${idx}_${s.ticker}`,
            kind: 'SYMBOL' as const,
            symbol: s.ticker,
          })),
      ],
      updatedAtIso: nowIso,
    };

    return [
      ...playbookLists,
      gfsSmartList,
      {
        id: '__smart_portfolio',
        name: 'Smart: My Portfolio & Desk Watchlist',
        items: portfolioItems,
        updatedAtIso: nowIso,
      },
    ];
  }, [stocks, portfolio, playbookCtx, smartFnoOnly]);

  const allWatchlists = useMemo(
    () => [...universeLists, ...smartLists, ...workspace.watchlists],
    [universeLists, smartLists, workspace.watchlists]
  );

  const activeList = useMemo(
    () =>
      allWatchlists.find((w) => w.id === workspace.activeWatchlistId) ??
      workspace.watchlists[0] ??
      allWatchlists[0] ?? {
        id: 'default',
        name: 'Nifty 50 Core',
        items: [],
        updatedAtIso: new Date().toISOString(),
      },
    [allWatchlists, workspace.watchlists, workspace.activeWatchlistId]
  );

  const isUniverseList = activeList.id.startsWith('__univ_');
  const isSmartList = activeList.id.startsWith('__smart_') || isUniverseList;
  const activePlaybook = PLAYBOOK_BY_ID.get(activeList.id) ?? null;

  useEffect(() => {
    if (!onActiveWatchlistSymbolsChange) return;
    const syms = activeList.items
      .filter((i) => i.kind === 'SYMBOL' && Boolean(i.symbol))
      .map((i) => i.symbol!.trim().toUpperCase());
    onActiveWatchlistSymbolsChange(syms);
  }, [activeList.items, onActiveWatchlistSymbolsChange]);

  const handleSyncIntradayInWatchlist = async () => {
    if (isSyncingIntraday || !onStocksUpdated) return;
    setIsSyncingIntraday(true);
    setIntradaySyncNotice(null);
    try {
      const targetTickers = [...stocks]
        .sort((a, b) => b.marketCapCr - a.marketCapCr)
        .slice(0, 200)
        .map((s) => s.ticker);
      const res = await fetch('/api/momentum/sync-intraday', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brokerConfig, tickers: targetTickers }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          stocks?: StockRecord[];
          stats?: {
            totalChecked?: number;
            yahooRealtimeCount?: number;
            brokerFallbackCount?: number;
            unavailableCount?: number;
          };
          fyersError?: string;
        };
        if (data.ok && Array.isArray(data.stocks)) {
          onStocksUpdated(data.stocks);
          const liveCount =
            (data.stats?.yahooRealtimeCount ?? 0) + (data.stats?.brokerFallbackCount ?? 0);
          if (liveCount === 0) {
            setIntradaySyncNotice(
              `${data.fyersError ? `${data.fyersError} · ` : ''}0 live session quotes verified (exchange closed, Yahoo delayed, or Fyers disconnected).`
            );
          } else {
            setIntradaySyncNotice(`Synced ${liveCount} live intraday session quotes.`);
          }
        }
      } else {
        setIntradaySyncNotice('Intraday sync returned an error. Check Fyers connection or try again.');
      }
    } catch {
      setIntradaySyncNotice('Intraday feed sync unavailable (network error).');
    } finally {
      setIsSyncingIntraday(false);
    }
  };

  const handleSyncDwmRsiInWatchlist = async (forceRefresh = false) => {
    if (isSyncingDwmRsi || !onStocksUpdated) return;
    setIsSyncingDwmRsi(true);
    try {
      const res = await fetch('/api/momentum/sync-dwm-rsi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceRefresh }),
      });
      if (res.ok) {
        const data = (await res.json()) as { ok?: boolean; stocks?: StockRecord[] };
        if (data.ok && Array.isArray(data.stocks)) {
          onStocksUpdated(data.stocks);
        }
      }
    } catch {
      // keep existing zero-hallucination state on network error
    } finally {
      setIsSyncingDwmRsi(false);
    }
  };

  useEffect(() => {
    if (activePlaybook?.momentumHorizon === 'intraday' && !autoSyncedIntradayRef.current && onStocksUpdated) {
      const readyCount = stocks.filter(
        (s) =>
          s.vgmBreakdown?.momentumHorizons?.intraday?.score !== null &&
          s.vgmBreakdown?.momentumHorizons?.intraday?.score !== undefined
      ).length;
      if (readyCount < 5) {
        autoSyncedIntradayRef.current = true;
        void handleSyncIntradayInWatchlist();
      }
    }
  }, [activePlaybook?.momentumHorizon]);

  useEffect(() => {
    if (activePlaybook?.requiresDwmRsiSync && !autoSyncedDwmRsiRef.current && onStocksUpdated) {
      const readyCount = stocks.filter(
        (s) => typeof s.weeklyRsi14 === 'number' && typeof s.monthlyRsi14 === 'number'
      ).length;
      if (readyCount < 10) {
        autoSyncedDwmRsiRef.current = true;
        void handleSyncDwmRsiInWatchlist(false);
      }
    }
  }, [activePlaybook?.requiresDwmRsiSync]);

  const isAltronScanner = activeStrategyId === ALTRON_WATCHLIST_SCANNER_ID;
  const isGfsScanner = activeStrategyId === GFS_WATCHLIST_SCANNER_ID;
  const activeStrategy = useMemo(
    () => (activeStrategyId ? ALL_STRATEGIES.find((s) => s.id === activeStrategyId) ?? null : null),
    [activeStrategyId]
  );
  const hasActiveScanner = Boolean(activeStrategy || isAltronScanner || isGfsScanner);

  const equityStrategies = useMemo(
    () => ALL_STRATEGIES.filter((s) => s.segment === 'EQUITY'),
    []
  );
  const fnoStrategies = useMemo(
    () => ALL_STRATEGIES.filter((s) => s.segment === 'FNO'),
    []
  );

  const uniqueWatchlistSymbolCount = useMemo(() => {
    const seen = new Set<string>();
    for (const item of activeList.items) {
      if (item.kind === 'SYMBOL' && item.symbol) seen.add(item.symbol.toUpperCase());
    }
    return seen.size;
  }, [activeList.items]);

  // Lazy DCF upside map for active watchlist rows (only computed when DCF% column or DCF sort is active)
  const needsDcfColumn =
    workspace.visibleColumns.includes('dcfUpside') || sortField === 'DCF';
  const activeListDcfUpsideMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!needsDcfColumn) return map;
    for (const item of activeList.items) {
      if (item.kind !== 'SYMBOL' || !item.symbol) continue;
      const u = item.symbol.toUpperCase();
      if (map.has(u)) continue;
      const s = stockMap.get(u);
      if (!s || s.cmp <= 0) continue;
      try {
        const fundamentals =
          s.forwardIntelligence?.fundamentals ??
          deriveBaseDcfFundamentals({
            ticker: s.ticker,
            sector: s.sector,
            cmp: s.cmp,
            marketCapCr: s.marketCapCr,
            trailingPe: s.trailingPe,
            fwdPe: s.fwdPe,
            evEbitda: s.evEbitda,
            opmPct: s.opmPct,
            revenueCagr3yPct: s.revenueCagr3yPct,
            revenueCagr5yPct: s.revenueCagr5yPct,
            patCagr3yPct: s.patCagr3yPct,
            roePct: s.roePct,
            vgmScore: s.vgmScore,
          });
        const { baseDetail } = computeScenarioDcf(
          fundamentals,
          s.cmp,
          fundamentals.defaultAssumptions
        );
        if (Number.isFinite(baseDetail.blendedFairValue) && baseDetail.blendedFairValue > 0) {
          map.set(u, ((baseDetail.blendedFairValue - s.cmp) / s.cmp) * 100);
        }
      } catch {
        const fallback = s.forwardIntelligence?.consensus?.impliedUpsidePct;
        if (typeof fallback === 'number' && Number.isFinite(fallback)) {
          map.set(u, fallback);
        }
      }
    }
    return map;
  }, [activeList.items, stockMap, needsDcfColumn]);

  // Watchlist Breadth & Alpha Summary across unique stock constituents in active list
  const watchlistBreadth = useMemo(() => {
    const seen = new Set<string>();
    let count = 0;
    let advancers = 0;
    let decliners = 0;
    let sum1d = 0;
    let above200 = 0;
    let sumVgm = 0;
    let gradeACount = 0;

    for (const item of activeList.items) {
      if (item.kind !== 'SYMBOL' || !item.symbol) continue;
      const u = item.symbol.toUpperCase();
      if (seen.has(u)) continue;
      seen.add(u);
      const s = stockMap.get(u);
      if (!s) continue;
      count++;
      if (s.change1dPct > 0) advancers++;
      else if (s.change1dPct < 0) decliners++;
      sum1d += s.change1dPct;
      if (s.above200Dma) above200++;
      sumVgm += s.vgmScore;
      if (s.vgmGrade === 'A') gradeACount++;
    }

    return {
      count,
      advancers,
      decliners,
      avg1dPct: count > 0 ? sum1d / count : 0,
      pctAbove200Dma: count > 0 ? Math.round((above200 / count) * 100) : 0,
      avgVgm: count > 0 ? Math.round(sumVgm / count) : 0,
      gradeACount,
    };
  }, [activeList.items, stockMap]);

  const effectiveTrackedListId = useMemo(() => {
    if (!activePlaybook) return activeList.id;
    return smartFnoOnly ? `${activePlaybook.id}__fno` : activePlaybook.id;
  }, [activeList.id, activePlaybook, smartFnoOnly]);

  const activeListStreaks = useMemo(() => {
    if (!activePlaybook || watchlistSnapshots.length === 0) return new Map();
    return computeListStreaks(watchlistSnapshots, effectiveTrackedListId, stocks);
  }, [activePlaybook, watchlistSnapshots, effectiveTrackedListId, stocks]);

  const activeListDiffs = useMemo(() => {
    if (!activePlaybook || watchlistSnapshots.length < 2) {
      return { entries: [], graduated: [], dropped: [], dateLabel: '' };
    }
    const sorted = [...watchlistSnapshots].sort((a, b) => a.date.localeCompare(b.date));
    const fromDate = sorted[sorted.length - 2].date;
    const toDate = sorted[sorted.length - 1].date;
    const diffs = computeWatchlistDiffs({
      snapshots: sorted,
      currentStocks: stocks,
      fromDate,
      toDate,
    }).filter((d) => d.listId === effectiveTrackedListId);
    return {
      entries: diffs.filter((d) => d.eventType === 'NEW_IN' || d.eventType === 'PROMOTED'),
      graduated: diffs.filter((d) => d.eventType === 'GRADUATED'),
      dropped: diffs.filter((d) => d.eventType === 'DROPPED'),
      dateLabel: toDate,
    };
  }, [activePlaybook, watchlistSnapshots, stocks, effectiveTrackedListId]);

  const getQuoteForSymbol = (sym: string) => {
    const u = sym.toUpperCase();
    const normSym = normalizeBrokerTickSymbol(u);
    const liveTick =
      liveTickSnapshot.ticksBySymbol.get(normSym) ??
      liveTickSnapshot.ticksBySymbol.get(u);
    const s = stockMap.get(u);
    if (s) {
      const dcfUpsidePct = activeListDcfUpsideMap.has(u)
        ? activeListDcfUpsideMap.get(u)!
        : typeof s.forwardIntelligence?.consensus?.impliedUpsidePct === 'number'
        ? s.forwardIntelligence.consensus.impliedUpsidePct
        : null;
      const isIntradayView = activePlaybook?.momentumHorizon === 'intraday';
      const rvol = isIntradayView
        ? getStockIntradayRvol(s)
        : getStockSwingRvol(s) ?? getStockIntradayRvol(s);

      const hasLive = Boolean(liveTick && liveTick.ltp > 0);
      const last = hasLive ? liveTick!.ltp : s.cmp;
      let chgPct = s.change1dPct;
      if (hasLive) {
        if (typeof liveTick!.changePct === 'number' && Number.isFinite(liveTick!.changePct)) {
          chgPct = liveTick!.changePct;
        } else if (typeof liveTick!.prevClose === 'number' && liveTick!.prevClose > 0) {
          chgPct = ((last - liveTick!.prevClose) / liveTick!.prevClose) * 100;
        } else if (s.cmp > 0) {
          const inferredPrevClose = s.cmp / (1 + s.change1dPct / 100);
          if (inferredPrevClose > 0) {
            chgPct = ((last - inferredPrevClose) / inferredPrevClose) * 100;
          }
        }
      }
      const chgAbs =
        hasLive && typeof liveTick!.changeAbs === 'number' && liveTick!.changeAbs !== 0
          ? liveTick!.changeAbs
          : (last * chgPct) / (100 + chgPct);

      return {
        symbol: s.ticker,
        name: s.name,
        last,
        chgPct,
        chgAbs,
        vgmGrade: s.vgmGrade,
        vgmScore: s.vgmScore,
        deliveryPct: s.deliveryPct,
        rvol,
        rs1mPct: s.change1mPct,
        dcfUpsidePct,
        pe: s.fwdPe,
        above200Dma: s.above200Dma,
        stock: s,
      };
    }
    const liveIdx = liveIndexQuotes[u];
    if (liveIdx) {
      const hasLive = Boolean(liveTick && liveTick.ltp > 0);
      const last = hasLive ? liveTick!.ltp : liveIdx.last;
      const chgPct =
        hasLive && typeof liveTick!.changePct === 'number'
          ? liveTick!.changePct
          : liveIdx.chgPct;
      const chgAbs =
        hasLive && typeof liveTick!.changeAbs === 'number'
          ? liveTick!.changeAbs
          : liveIdx.chgAbs;
      return {
        symbol: u,
        name: liveIdx.name,
        last,
        chgPct,
        chgAbs,
        vgmGrade: null,
        vgmScore: 0,
        deliveryPct: 0,
        rvol: null as number | null,
        rs1mPct: liveIdx.change1mPct,
        dcfUpsidePct: null as number | null,
        pe: 0,
        above200Dma: null,
        stock: null,
      };
    }
    const t = tapeMap.get(u);
    if (t) {
      const hasLive = Boolean(liveTick && liveTick.ltp > 0);
      const last = hasLive ? liveTick!.ltp : t.lastValue;
      const chgPct =
        hasLive && typeof liveTick!.changePct === 'number'
          ? liveTick!.changePct
          : t.change1dPct;
      const chgAbs =
        hasLive && typeof liveTick!.changeAbs === 'number'
          ? liveTick!.changeAbs
          : (last * chgPct) / (100 + chgPct);
      return {
        symbol: t.symbol,
        name: t.label,
        last,
        chgPct,
        chgAbs,
        vgmGrade: null,
        vgmScore: 0,
        deliveryPct: 0,
        rvol: null as number | null,
        rs1mPct: typeof t.change1mPct === 'number' ? t.change1mPct : (null as number | null),
        dcfUpsidePct: null as number | null,
        pe: 0,
        above200Dma: null,
        stock: null,
      };
    }
    if (liveTick && liveTick.ltp > 0) {
      const chgPct = typeof liveTick.changePct === 'number' ? liveTick.changePct : 0;
      const chgAbs =
        typeof liveTick.changeAbs === 'number'
          ? liveTick.changeAbs
          : (liveTick.ltp * chgPct) / (100 + chgPct);
      return {
        symbol: u,
        name: u,
        last: liveTick.ltp,
        chgPct,
        chgAbs,
        vgmGrade: null,
        vgmScore: 0,
        deliveryPct: 0,
        rvol: null as number | null,
        rs1mPct: null as number | null,
        dcfUpsidePct: null as number | null,
        pe: 0,
        above200Dma: null,
        stock: null,
      };
    }
    return {
      symbol: u,
      name: u,
      last: 0,
      chgPct: 0,
      chgAbs: 0,
      vgmGrade: null,
      vgmScore: 0,
      deliveryPct: 0,
      rvol: null as number | null,
      rs1mPct: null as number | null,
      dcfUpsidePct: null as number | null,
      pe: 0,
      above200Dma: null,
      stock: null,
    };
  };

  // Build rendered rows respecting section collapse, color flag filter, strategy match filter, and sorting
  const renderedItems = useMemo(() => {
    const rawItems = activeList.items;
    const filterByStrategy = Boolean(strategyMatchFilterOnly && hasActiveScanner && watchlistStrategyMatches);
    const passesStrategy = (sym?: string) => {
      if (!filterByStrategy) return true;
      if (!sym) return false;
      return watchlistStrategyMatches!.has(sym.toUpperCase());
    };

    // If flag filter is active, show all flagged symbols matching that color across the list (or entire workspace)
    if (flagFilter !== 'ALL') {
      const flaggedTickers = Object.entries(workspace.flags)
        .filter(([sym, color]) => color === flagFilter && passesStrategy(sym))
        .map(([sym]) => sym);
      return flaggedTickers.map<ChartWatchlistItem>((sym) => ({
        id: `flag_${sym}`,
        kind: 'SYMBOL',
        symbol: sym,
      }));
    }

    if (sortField !== 'MANUAL') {
      const syms = rawItems.filter((i) => i.kind === 'SYMBOL' && i.symbol && passesStrategy(i.symbol));
      const sorted = [...syms].sort((a, b) => {
        const qa = getQuoteForSymbol(a.symbol!);
        const qb = getQuoteForSymbol(b.symbol!);
        let delta = 0;
        if (sortField === 'SYMBOL') delta = qa.symbol.localeCompare(qb.symbol);
        else if (sortField === 'LAST') delta = qa.last - qb.last;
        else if (sortField === 'CHG_PCT') delta = qa.chgPct - qb.chgPct;
        else if (sortField === 'VGM') delta = qa.vgmScore - qb.vgmScore;
        else if (sortField === 'DELIVERY') delta = qa.deliveryPct - qb.deliveryPct;
        else if (sortField === 'RVOL') delta = (qa.rvol ?? -999) - (qb.rvol ?? -999);
        else if (sortField === 'RS1M') delta = (qa.rs1mPct ?? -999) - (qb.rs1mPct ?? -999);
        else if (sortField === 'DCF') delta = (qa.dcfUpsidePct ?? -999) - (qb.dcfUpsidePct ?? -999);
        return sortDir === 'asc' ? delta : -delta;
      });
      return sorted;
    }

    if (filterByStrategy) {
      // Group only sections that contain at least one matched symbol
      const out: Array<{ item: ChartWatchlistItem; originalIndex: number }> = [];
      let pendingSection: { item: ChartWatchlistItem; originalIndex: number } | null = null;
      let currentCollapsed = false;
      rawItems.forEach((item, idx) => {
        if (item.kind === 'SECTION') {
          const collapsed = isSmartList
            ? Boolean(collapsedVirtualSections[item.id])
            : Boolean(item.collapsed);
          currentCollapsed = collapsed;
          pendingSection = { item: { ...item, collapsed }, originalIndex: idx };
        } else if (passesStrategy(item.symbol)) {
          if (pendingSection) {
            out.push(pendingSection);
            pendingSection = null;
          }
          if (!currentCollapsed) {
            out.push({ item, originalIndex: idx });
          }
        }
      });
      return out;
    }

    // Manual order with collapsible sections (supports both persisted custom lists & virtual universe sections)
    const out: Array<{ item: ChartWatchlistItem; originalIndex: number }> = [];
    let currentCollapsed = false;
    rawItems.forEach((item, idx) => {
      if (item.kind === 'SECTION') {
        const collapsed = isSmartList
          ? Boolean(collapsedVirtualSections[item.id])
          : Boolean(item.collapsed);
        currentCollapsed = collapsed;
        out.push({ item: { ...item, collapsed }, originalIndex: idx });
      } else if (!currentCollapsed) {
        out.push({ item, originalIndex: idx });
      }
    });
    return out;
  }, [
    activeList.items,
    flagFilter,
    workspace.flags,
    sortField,
    sortDir,
    stockMap,
    tapeMap,
    liveIndexQuotes,
    activeListDcfUpsideMap,
    isSmartList,
    collapsedVirtualSections,
    strategyMatchFilterOnly,
    activeStrategy,
    watchlistStrategyMatches,
    sortField === 'LAST' || sortField === 'CHG_PCT' ? liveTickSnapshot.version : 0,
  ]);

  const mutateActiveListItems = (updater: (items: ChartWatchlistItem[]) => ChartWatchlistItem[]) => {
    if (isSmartList) return;
    onUpdateWorkspace((prev) => ({
      ...prev,
      watchlists: prev.watchlists.map((w) =>
        w.id === activeList.id
          ? { ...w, items: updater(w.items), updatedAtIso: new Date().toISOString() }
          : w
      ),
      updatedAtIso: new Date().toISOString(),
    }));
  };

  const handleCreateWatchlist = () => {
    const name = newListName.trim();
    if (!name) return;
    const id = `wl_${Date.now().toString(36)}`;
    onUpdateWorkspace((prev) => ({
      ...prev,
      activeWatchlistId: id,
      watchlists: [
        ...prev.watchlists,
        {
          id,
          name: name.slice(0, 80),
          items: [
            { id: `s_${Date.now()}`, kind: 'SECTION', sectionTitle: 'PRIMARY WATCH' },
            { id: `sym_${Date.now()}`, kind: 'SYMBOL', symbol: activeSymbol },
          ],
          updatedAtIso: new Date().toISOString(),
        },
      ],
      updatedAtIso: new Date().toISOString(),
    }));
    setNewListName('');
    setShowListMenu(false);
  };

  const handleImportVgmBasket = (basket: VgmBasketRecord) => {
    const id = `wl_b_${Date.now().toString(36)}`;
    const items: ChartWatchlistItem[] = [
      { id: `sec_${id}`, kind: 'SECTION', sectionTitle: `BASKET · GRADE ${basket.gradeRule}` },
      ...basket.constituents.map<ChartWatchlistItem>((c, i) => ({
        id: `sym_${id}_${i}`,
        kind: 'SYMBOL',
        symbol: c.ticker,
      })),
    ];
    onUpdateWorkspace((prev) => ({
      ...prev,
      activeWatchlistId: id,
      watchlists: [
        ...prev.watchlists,
        {
          id,
          name: `Basket: ${basket.name}`.slice(0, 80),
          items,
          updatedAtIso: new Date().toISOString(),
        },
      ],
      updatedAtIso: new Date().toISOString(),
    }));
    setShowListMenu(false);
  };

  const handleDuplicateWatchlist = () => {
    const id = `wl_${Date.now().toString(36)}`;
    onUpdateWorkspace((prev) => ({
      ...prev,
      activeWatchlistId: id,
      watchlists: [
        ...prev.watchlists,
        {
          id,
          name: `${activeList.name} (Copy)`.slice(0, 80),
          items: activeList.items.map((it, idx) => ({ ...it, id: `${id}_${idx}` })),
          updatedAtIso: new Date().toISOString(),
        },
      ],
      updatedAtIso: new Date().toISOString(),
    }));
    setShowListMenu(false);
  };

  const handleDeleteWatchlist = () => {
    if (isSmartList || workspace.watchlists.length <= 1) return;
    onUpdateWorkspace((prev) => {
      const remaining = prev.watchlists.filter((w) => w.id !== activeList.id);
      return {
        ...prev,
        activeWatchlistId: remaining[0]?.id ?? '__smart_grade_a',
        watchlists: remaining,
        updatedAtIso: new Date().toISOString(),
      };
    });
    setShowListMenu(false);
  };

  const handleAddSymbolToList = (sym: string) => {
    const upper = sym.trim().toUpperCase();
    if (!upper) return;
    if (isSmartList) {
      // Auto-switch to first custom list if user adds while viewing a smart list
      const target = workspace.watchlists[0];
      if (!target) return;
      onUpdateWorkspace((prev) => ({
        ...prev,
        activeWatchlistId: target.id,
        watchlists: prev.watchlists.map((w) =>
          w.id === target.id && !w.items.some((i) => i.symbol === upper)
            ? {
                ...w,
                items: [...w.items, { id: `sym_${Date.now()}`, kind: 'SYMBOL', symbol: upper }],
                updatedAtIso: new Date().toISOString(),
              }
            : w
        ),
        updatedAtIso: new Date().toISOString(),
      }));
    } else {
      mutateActiveListItems((items) => {
        if (items.some((i) => i.kind === 'SYMBOL' && i.symbol === upper)) return items;
        return [...items, { id: `sym_${Date.now()}`, kind: 'SYMBOL', symbol: upper }];
      });
    }
    onSelectSymbol(upper);
    setAddSearch('');
    setShowAddSymbol(false);
  };

  const handleAddSection = () => {
    const title = newSectionName.trim().toUpperCase();
    if (!title || isSmartList) return;
    mutateActiveListItems((items) => [
      ...items,
      { id: `sec_${Date.now()}`, kind: 'SECTION', sectionTitle: title, collapsed: false },
    ]);
    setNewSectionName('');
    setShowSectionInput(false);
  };

  const handleSetFlag = (sym: string, color: WatchlistFlagColor | null) => {
    const upper = sym.toUpperCase();
    onUpdateWorkspace((prev) => {
      const nextFlags = { ...prev.flags };
      if (color === null) delete nextFlags[upper];
      else nextFlags[upper] = color;
      return { ...prev, flags: nextFlags, updatedAtIso: new Date().toISOString() };
    });
    setFlagPickerSymbol(null);
  };

  const handleDropRow = (targetIdx: number) => {
    if (dragIndex === null || dragIndex === targetIdx || isSmartList || sortField !== 'MANUAL') {
      setDragIndex(null);
      return;
    }
    mutateActiveListItems((items) => {
      const copy = [...items];
      const [moved] = copy.splice(dragIndex, 1);
      copy.splice(targetIdx, 0, moved);
      return copy;
    });
    setDragIndex(null);
  };

  const handleCreateAlert = (e: React.FormEvent) => {
    e.preventDefault();
    const target = parseFloat(alertPrice);
    if (!Number.isFinite(target) || target <= 0) return;
    const newAlert: ChartPriceAlert = {
      id: `al_${Date.now().toString(36)}`,
      symbol: activeSymbol.toUpperCase(),
      condition: alertCondition,
      targetPrice: Number(target.toFixed(2)),
      note: alertNote.trim() || `${activeSymbol} ${alertCondition === 'CROSSING_UP' ? 'above' : 'below'} ₹${target}`,
      active: true,
      createdAtIso: new Date().toISOString(),
    };
    onUpdateWorkspace((prev) => ({
      ...prev,
      alerts: [newAlert, ...prev.alerts],
      updatedAtIso: new Date().toISOString(),
    }));
    setAlertPrice('');
    setAlertNote('');
  };

  const handleQuickAlertAtLevel = (
    price: number,
    label: string,
    id: string
  ) => {
    if (!Number.isFinite(price) || price <= 0) return;
    const refCmp = activeChartIntel?.cmp ?? activeQuote.last;
    const condition: 'CROSSING_UP' | 'CROSSING_DOWN' =
      refCmp > 0 && price < refCmp ? 'CROSSING_DOWN' : 'CROSSING_UP';
    const newAlert: ChartPriceAlert = {
      id: `al_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      symbol: activeSymbol.toUpperCase(),
      condition,
      targetPrice: Number(price.toFixed(2)),
      note: `${label} (${activeSymbol.toUpperCase()})`,
      active: true,
      createdAtIso: new Date().toISOString(),
    };
    onUpdateWorkspace((prev) => ({
      ...prev,
      alerts: [newAlert, ...prev.alerts],
      updatedAtIso: new Date().toISOString(),
    }));
    setQuickAlertAddedId(id);
    window.setTimeout(() => {
      setQuickAlertAddedId((cur) => (cur === id ? null : cur));
    }, 1800);
  };

  const addableResults = useMemo(() => {
    const q = addSearch.trim().toLowerCase();
    const indexItems = tape
      .filter((t) => !q || t.symbol.toLowerCase().includes(q) || t.label.toLowerCase().includes(q))
      .slice(0, 6)
      .map((t) => ({ symbol: t.symbol, label: t.label, meta: 'INDEX / MACRO', vgm: null as string | null }));
    const stockItems = stocks
      .filter(
        (s) =>
          !q ||
          s.ticker.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          getDisplaySector(s).toLowerCase().includes(q)
      )
      .slice(0, 24)
      .map((s) => ({
        symbol: s.ticker,
        label: s.name,
        meta: getDisplaySector(s),
        vgm: s.vgmGrade,
      }));
    return [...indexItems, ...stockItems];
  }, [addSearch, stocks, tape]);

  // Active symbol deep intelligence for the bottom inspector
  const activeQuote = getQuoteForSymbol(activeSymbol);
  const activeStock = activeQuote.stock;
  const activePiotroski = activeStock ? getStockPiotroskiScore(activeStock) : null;
  const activeDcfBase = useMemo(() => {
    if (!activeStock || activeStock.cmp <= 0) return null;
    try {
      const fundamentals =
        activeStock.forwardIntelligence?.fundamentals ??
        deriveBaseDcfFundamentals({
          ticker: activeStock.ticker,
          sector: activeStock.sector,
          cmp: activeStock.cmp,
          marketCapCr: activeStock.marketCapCr,
          trailingPe: activeStock.trailingPe,
          fwdPe: activeStock.fwdPe,
          evEbitda: activeStock.evEbitda,
          opmPct: activeStock.opmPct,
          revenueCagr3yPct: activeStock.revenueCagr3yPct,
          revenueCagr5yPct: activeStock.revenueCagr5yPct,
          patCagr3yPct: activeStock.patCagr3yPct,
          roePct: activeStock.roePct,
          vgmScore: activeStock.vgmScore,
        });
      const { baseDetail } = computeScenarioDcf(
        fundamentals,
        activeStock.cmp,
        fundamentals.defaultAssumptions
      );
      return baseDetail.blendedFairValue;
    } catch {
      return activeStock.forwardIntelligence?.consensus?.consensusTargetPrice ?? null;
    }
  }, [activeStock]);
  const activeDeals = useMemo(
    () => deals.filter((d) => d.ticker.toUpperCase() === activeSymbol.toUpperCase()).slice(0, 3),
    [deals, activeSymbol]
  );
  const activeReg30 = useMemo(
    () => disclosures.filter((r) => r.ticker.toUpperCase() === activeSymbol.toUpperCase()).slice(0, 3),
    [disclosures, activeSymbol]
  );
  const activeEvents = useMemo(
    () => calendars.filter((c) => (c.ticker ?? '').toUpperCase() === activeSymbol.toUpperCase()).slice(0, 2),
    [calendars, activeSymbol]
  );

  const triggeredAlertCount = useMemo(() => {
    return workspace.alerts.filter((a) => {
      if (!a.active) return false;
      const q = getQuoteForSymbol(a.symbol);
      if (q.last <= 0) return false;
      return a.condition === 'CROSSING_UP' ? q.last >= a.targetPrice : q.last <= a.targetPrice;
    }).length;
  }, [workspace.alerts, stockMap, tapeMap]);

  const toggleColumn = (col: WatchlistColumnKey) => {
    onUpdateWorkspace((prev) => {
      const has = prev.visibleColumns.includes(col);
      const next = has
        ? prev.visibleColumns.filter((c) => c !== col)
        : [...prev.visibleColumns, col];
      return {
        ...prev,
        visibleColumns: next.length > 0 ? next : ['last', 'chgPct'],
        updatedAtIso: new Date().toISOString(),
      };
    });
  };

  const handleSortClick = (field: SortField) => {
    if (sortField === field) {
      if (sortDir === 'desc') setSortDir('asc');
      else setSortField('MANUAL');
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const visibleCols = workspace.visibleColumns;
  const showRvolCol =
    visibleCols.includes('rvol') ||
    activePlaybook?.momentumHorizon === 'swing' ||
    activePlaybook?.momentumHorizon === 'intraday' ||
    sortField === 'RVOL';

  // 52W Range percent position
  const pos52wPct =
    activeStock && activeStock.high52w > activeStock.low52w
      ? Math.max(
          0,
          Math.min(
            100,
            ((activeStock.cmp - activeStock.low52w) / (activeStock.high52w - activeStock.low52w)) * 100
          )
        )
      : 50;

  const handleSaveScreenerWatchlist = (name: string, tickers: string[]) => {
    const cleanTickers = Array.from(new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean)));
    if (cleanTickers.length === 0) return;
    const nowIso = new Date().toISOString();
    const newId = `wl_scr_${Date.now()}`;
    const newWl: ChartWatchlist = {
      id: newId,
      name: name.trim() || `Screener (${cleanTickers.length})`,
      updatedAtIso: nowIso,
      items: cleanTickers.map((sym, idx) => ({
        id: `sym_${sym.toLowerCase()}_${idx}`,
        kind: 'SYMBOL',
        symbol: sym,
      })),
    };
    onUpdateWorkspace((prev) => ({
      ...prev,
      activeWatchlistId: newId,
      watchlists: [newWl, ...prev.watchlists],
      updatedAtIso: nowIso,
    }));
  };

  return (
    <div
      className={`flex flex-col h-full w-full ${
        railTab === 'SCREENER' && screenerWide
          ? 'lg:w-[500px] xl:w-[540px]'
          : 'lg:w-[328px] xl:w-[356px]'
      } bg-nv-surface border-l border-nv-border select-none transition-[width] duration-150`}
    >
      {/* Compact Horizontal Segmented Top Tab Bar (Replaces wasted 48px vertical icon column) */}
      <div className="h-9 border-b border-nv-border bg-nv-chrome px-1.5 flex items-center gap-1 shrink-0">
        {(
          [
            { id: 'WATCHLIST' as const, label: 'List', icon: List },
            { id: 'SCREENER' as const, label: 'Scan', icon: Filter },
            { id: 'INTEL' as const, label: 'Intel', icon: Sparkles },
            {
              id: 'ALERTS' as const,
              label: 'Alerts',
              icon: triggeredAlertCount > 0 ? BellRing : Bell,
            },
            { id: 'OBJECTS' as const, label: 'Tree', icon: Layers },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = railTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setRailTab(tab.id)}
              aria-label={tab.label}
              className={`relative flex-1 h-7 rounded-md flex items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-nv-accent/15 text-nv-accent font-semibold border border-nv-accent/30'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
              }`}
            >
              <Icon
                className={`w-3.5 h-3.5 shrink-0 ${
                  tab.id === 'ALERTS' && triggeredAlertCount > 0 ? 'text-nv-warn' : ''
                }`}
              />
              <span className="truncate">{tab.label}</span>
              {tab.id === 'INTEL' && activeChartIntel && (
                <span className="text-[9px] font-bold bg-nv-canvas border border-nv-border text-nv-ink rounded px-1 leading-tight num">
                  {activeChartIntel.confluence.total}
                </span>
              )}
              {tab.id === 'ALERTS' && triggeredAlertCount > 0 && (
                <span className="text-[9px] font-bold bg-amber-500 text-slate-950 rounded-full px-1 leading-tight num">
                  {triggeredAlertCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Main Content Pane (Watchlist+Inspector OR Screener OR Desk Intel OR Alerts OR Object Tree) */}
      <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden">
        {railTab === 'SCREENER' && (
          <ChartScreenerPanel
            activeSymbol={activeSymbol}
            stocks={stocks}
            stockMfOwnership={stockMfOwnership}
            deals={deals}
            disclosures={disclosures}
            isWide={screenerWide}
            onToggleWide={() => setScreenerWide((v) => !v)}
            onSelectSymbol={onSelectSymbol}
            onSaveAsWatchlist={handleSaveScreenerWatchlist}
            onMatchedSymbolsChange={onScreenerMatchedSymbolsChange}
          />
        )}
        {railTab === 'WATCHLIST' && (
          <>
            {/* Watchlist Header (Compact 2-Row Layout) */}
            <div className="px-2.5 py-1.5 border-b border-nv-border space-y-1.5 shrink-0">
              <div className="flex items-center justify-between gap-1">
                <div className="flex-1 min-w-0">
                  <button
                    ref={listMenuBtnRef}
                    type="button"
                    onClick={() => {
                      setShowListMenu((v) => !v);
                      setShowColMenu(false);
                      setShowFilterMenu(false);
                    }}
                    className="w-full flex items-center justify-between gap-1 px-2 py-1 rounded bg-nv-canvas border border-nv-border text-xs font-semibold text-nv-ink hover:border-nv-border-strong cursor-pointer"
                  >
                    <span className="truncate">{activeList.name}</span>
                    <ChevronDown className="w-3.5 h-3.5 text-nv-ink-subtle shrink-0" />
                  </button>

                  <FloatingPopover
                    open={showListMenu}
                    anchorEl={listMenuBtnRef.current}
                    onClose={() => setShowListMenu(false)}
                    placement="bottom-start"
                    className="w-80 p-2 space-y-2 text-xs"
                  >
                    <div className="max-h-80 overflow-y-auto space-y-2 pr-0.5">
                      {/* Group 1: Market Universes */}
                      <div className="space-y-0.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-subtle px-1.5">
                          Market Universes
                        </div>
                        {universeLists.map((wl) => (
                          <button
                            key={wl.id}
                            type="button"
                            onClick={() => {
                              setFlagFilter('ALL');
                              onUpdateWorkspace((prev) => ({
                                ...prev,
                                activeWatchlistId: wl.id,
                                updatedAtIso: new Date().toISOString(),
                              }));
                              setShowListMenu(false);
                            }}
                            className={`w-full text-left px-2 py-1.5 rounded flex items-center justify-between gap-2 cursor-pointer ${
                              wl.id === activeList.id
                                ? 'bg-nv-accent/15 text-nv-accent font-medium'
                                : 'text-nv-ink hover:bg-nv-surface-hover'
                            }`}
                          >
                            <span className="truncate">{wl.name}</span>
                            <span className="num text-[10px] text-nv-ink-subtle shrink-0">
                              {wl.items.filter((i) => i.kind === 'SYMBOL').length}
                            </span>
                          </button>
                        ))}
                      </div>

                      {/* Group 2: Smart Strategy Playbooks (Bullish & Bearish / Short) */}
                      <div className="pt-1.5 border-t border-nv-border/70 space-y-1">
                        <div className="flex items-center justify-between px-1.5 gap-1">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-2">
                            Smart Playbooks
                          </span>
                          <div className="flex items-center gap-1">
                            {smartHorizonFilter === 'intraday' && onStocksUpdated && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleSyncIntradayInWatchlist();
                                }}
                                disabled={isSyncingIntraday}
                                title="Sync live Yahoo RT / Fyers session quotes"
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-semibold border border-amber-500/40 bg-amber-500/10 text-nv-warn hover:bg-amber-500/20 cursor-pointer disabled:opacity-50"
                              >
                                <RefreshCw className={`w-2.5 h-2.5 ${isSyncingIntraday ? 'animate-spin' : ''}`} />
                                <span>{isSyncingIntraday ? 'Sync' : 'Live'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleSmartFnoOnly();
                              }}
                              className={`px-1.5 py-0.5 rounded text-[11px] font-semibold border cursor-pointer transition-colors ${
                                smartFnoOnly
                                  ? 'bg-nv-accent/20 text-nv-accent border-nv-accent/50'
                                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                              }`}
                              title="Restrict all Smart Strategy Playbooks to NSE F&O stocks only"
                            >
                              F&amp;O Only: {smartFnoOnly ? 'ON' : 'OFF'}
                            </button>
                          </div>
                        </div>

                        {/* Horizon Quick-Filter inside Watchlist Menu */}
                        <div className="px-1.5 grid grid-cols-4 gap-0.5 bg-nv-canvas border border-nv-border rounded p-0.5 text-[11px]">
                          {(
                            [
                              { id: 'ALL', label: 'All' },
                              {
                                id: 'intraday',
                                label: `Intraday (${STRATEGY_PLAYBOOKS.filter((p) => p.momentumHorizon === 'intraday').length})`,
                              },
                              { id: 'swing', label: 'Swing' },
                              { id: 'position', label: 'MT / LT' },
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSmartHorizonFilter(tab.id);
                              }}
                              className={`py-0.5 rounded font-medium text-center cursor-pointer transition-colors whitespace-nowrap ${
                                smartHorizonFilter === tab.id
                                  ? tab.id === 'intraday'
                                    ? 'bg-amber-500/15 text-nv-warn'
                                    : tab.id === 'swing'
                                    ? 'bg-sky-500/15 text-nv-info'
                                    : 'bg-nv-accent/15 text-nv-accent'
                                  : 'text-nv-ink-muted hover:text-nv-ink'
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>

                        <div className="px-1.5 pt-0.5">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-positive">
                            {smartHorizonFilter === 'intraday'
                              ? 'Bullish Intraday Watchlists'
                              : 'Bullish Smart Playbooks'}
                          </span>
                        </div>
                        {smartLists
                          .filter((wl) => {
                            const pb = PLAYBOOK_BY_ID.get(wl.id);
                            if (pb?.direction !== 'BULLISH') return false;
                            if (smartHorizonFilter === 'ALL') return true;
                            if (smartHorizonFilter === 'position') {
                              return (
                                pb.momentumHorizon === 'longTerm' ||
                                pb.momentumHorizon === 'mediumTerm' ||
                                pb.momentumHorizon === 'canonical'
                              );
                            }
                            return pb.momentumHorizon === smartHorizonFilter;
                          })
                          .map((wl) => {
                            const pb = PLAYBOOK_BY_ID.get(wl.id);
                            const symCount = wl.items.filter((i) => i.kind === 'SYMBOL').length;
                            const hTag = pb ? PLAYBOOK_HORIZON_TAG[pb.momentumHorizon].short : null;
                            return (
                              <button
                                key={wl.id}
                                type="button"
                                title={pb?.rationale ?? wl.name}
                                onClick={() => {
                                  setFlagFilter('ALL');
                                  if (pb?.defaultSortBy === 'swingRvol' || pb?.defaultSortBy === 'intradayRvol') {
                                    setSortField('RVOL');
                                    setSortDir('desc');
                                  } else if (sortField === 'RVOL') {
                                    setSortField('MANUAL');
                                  }
                                  onUpdateWorkspace((prev) => ({
                                    ...prev,
                                    activeWatchlistId: wl.id,
                                    updatedAtIso: new Date().toISOString(),
                                  }));
                                  setShowListMenu(false);
                                }}
                                className={`w-full text-left px-2 py-1.5 rounded flex items-center justify-between gap-2 cursor-pointer ${
                                  wl.id === activeList.id
                                    ? 'bg-nv-accent/15 text-nv-accent font-medium'
                                    : 'text-nv-ink hover:bg-nv-surface-hover'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="truncate text-[11px] flex items-center gap-1.5">
                                    {hTag && (
                                      <span
                                        className={`shrink-0 text-[11px] font-mono px-1 py-0 rounded border leading-tight ${
                                          pb?.momentumHorizon === 'intraday'
                                            ? 'bg-amber-500/10 text-nv-warn border-amber-500/35'
                                            : pb?.momentumHorizon === 'swing'
                                            ? 'bg-sky-500/10 text-nv-info border-sky-500/35'
                                            : 'bg-nv-canvas text-nv-ink-subtle border-nv-border'
                                        }`}
                                      >
                                        {hTag}
                                      </span>
                                    )}
                                    <span className="truncate">
                                      {pb ? pb.name : wl.name.replace(/^Smart:\s*/, '')}
                                    </span>
                                  </div>
                                  {pb && (
                                    <div className="text-[11px] font-mono truncate text-nv-ink-subtle">
                                      {pb.formulaBadge}
                                    </div>
                                  )}
                                </div>
                                <span
                                  className={`num text-[10px] shrink-0 ${
                                    symCount === 0
                                      ? 'text-nv-ink-subtle/60'
                                      : 'text-nv-ink-muted font-medium'
                                  }`}
                                >
                                  {symCount}
                                </span>
                              </button>
                            );
                          })}

                        {/* Bearish / Short-Side Smart Strategy Playbooks */}
                        <div className="pt-1.5 mt-1 border-t border-nv-negative/25 space-y-0.5">
                          <div className="flex items-center justify-between px-1.5">
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-negative">
                              {smartHorizonFilter === 'intraday'
                                ? 'Bearish Intraday Short Watchlists'
                                : 'Bearish / Short Playbooks'}
                            </span>
                            <span className="text-[11px] font-mono text-nv-negative/80">
                              ↓ SHORT RADAR
                            </span>
                          </div>
                          {smartLists
                            .filter((wl) => {
                              const pb = PLAYBOOK_BY_ID.get(wl.id);
                              if (pb?.direction !== 'BEARISH') return false;
                              if (smartHorizonFilter === 'ALL') return true;
                              if (smartHorizonFilter === 'position') {
                                return (
                                  pb.momentumHorizon === 'longTerm' ||
                                  pb.momentumHorizon === 'mediumTerm' ||
                                  pb.momentumHorizon === 'canonical'
                                );
                              }
                              return pb.momentumHorizon === smartHorizonFilter;
                            })
                            .map((wl) => {
                              const pb = PLAYBOOK_BY_ID.get(wl.id);
                              const symCount = wl.items.filter((i) => i.kind === 'SYMBOL').length;
                              const hTag = pb ? PLAYBOOK_HORIZON_TAG[pb.momentumHorizon].short : null;
                              return (
                                <button
                                  key={wl.id}
                                  type="button"
                                  title={pb?.rationale ?? wl.name}
                                  onClick={() => {
                                    setFlagFilter('ALL');
                                    if (pb?.defaultSortBy === 'swingRvol' || pb?.defaultSortBy === 'intradayRvol') {
                                      setSortField('RVOL');
                                      setSortDir('desc');
                                    } else if (sortField === 'RVOL') {
                                      setSortField('MANUAL');
                                    }
                                    onUpdateWorkspace((prev) => ({
                                      ...prev,
                                      activeWatchlistId: wl.id,
                                      updatedAtIso: new Date().toISOString(),
                                    }));
                                    setShowListMenu(false);
                                  }}
                                  className={`w-full text-left px-2 py-1.5 rounded flex items-center justify-between gap-2 cursor-pointer ${
                                    wl.id === activeList.id
                                      ? 'bg-nv-negative/15 text-nv-negative font-medium'
                                      : 'text-nv-ink hover:bg-nv-negative/8'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="truncate text-[11px] flex items-center gap-1.5">
                                      {hTag && (
                                        <span className="shrink-0 text-[11px] font-mono px-1 py-0 rounded border leading-tight bg-nv-negative/10 text-nv-negative border-nv-negative/35">
                                          ↓{hTag}
                                        </span>
                                      )}
                                      <span className="truncate">
                                        {pb ? pb.name : wl.name.replace(/^Smart:\s*/, '')}
                                      </span>
                                    </div>
                                    {pb && (
                                      <div className="text-[11px] font-mono truncate text-nv-negative/85">
                                        {pb.formulaBadge}
                                      </div>
                                    )}
                                  </div>
                                  <span
                                    className={`num text-[10px] shrink-0 ${
                                      symCount === 0
                                        ? 'text-nv-ink-subtle/60'
                                        : 'text-nv-negative font-semibold'
                                    }`}
                                  >
                                    {symCount}
                                  </span>
                                </button>
                              );
                            })}
                        </div>

                        {/* Portfolio Smart Watchlist */}
                        {smartLists
                          .filter((wl) => !PLAYBOOK_BY_ID.has(wl.id))
                          .map((wl) => {
                            const symCount = wl.items.filter((i) => i.kind === 'SYMBOL').length;
                            return (
                              <button
                                key={wl.id}
                                type="button"
                                title={wl.name}
                                onClick={() => {
                                  setFlagFilter('ALL');
                                  if (sortField === 'RVOL') {
                                    setSortField('MANUAL');
                                  }
                                  onUpdateWorkspace((prev) => ({
                                    ...prev,
                                    activeWatchlistId: wl.id,
                                    updatedAtIso: new Date().toISOString(),
                                  }));
                                  setShowListMenu(false);
                                }}
                                className={`w-full text-left px-2 py-1.5 rounded flex items-center justify-between gap-2 cursor-pointer border-t border-nv-border/50 mt-1 pt-1.5 ${
                                  wl.id === activeList.id
                                    ? 'bg-nv-accent/15 text-nv-accent font-medium'
                                    : 'text-nv-ink hover:bg-nv-surface-hover'
                                }`}
                              >
                                <span className="truncate text-[11px]">
                                  {wl.name.replace(/^Smart:\s*/, '')}
                                </span>
                                <span
                                  className={`num text-[10px] shrink-0 ${
                                    symCount === 0
                                      ? 'text-nv-ink-subtle/60'
                                      : 'text-nv-ink-muted font-medium'
                                  }`}
                                >
                                  {symCount}
                                </span>
                              </button>
                            );
                          })}
                      </div>

                      {/* Group 3: My Custom Watchlists */}
                      <div className="pt-1.5 border-t border-nv-border/70 space-y-0.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-subtle px-1.5">
                          My Custom Watchlists
                        </div>
                        {workspace.watchlists.map((wl) => (
                          <button
                            key={wl.id}
                            type="button"
                            onClick={() => {
                              setFlagFilter('ALL');
                              onUpdateWorkspace((prev) => ({
                                ...prev,
                                activeWatchlistId: wl.id,
                                updatedAtIso: new Date().toISOString(),
                              }));
                              setShowListMenu(false);
                            }}
                            className={`w-full text-left px-2 py-1.5 rounded flex items-center justify-between gap-2 cursor-pointer ${
                              wl.id === activeList.id
                                ? 'bg-nv-accent/15 text-nv-accent font-medium'
                                : 'text-nv-ink hover:bg-nv-surface-hover'
                            }`}
                          >
                            <span className="truncate">{wl.name}</span>
                            <span className="num text-[10px] text-nv-ink-subtle shrink-0">
                              {wl.items.filter((i) => i.kind === 'SYMBOL').length}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {savedVgmBaskets.length > 0 && (
                      <div className="pt-1.5 border-t border-nv-border space-y-1">
                        <div className="text-[10px] text-nv-ink-subtle px-1">
                          Import from Saved VGM Baskets
                        </div>
                        {savedVgmBaskets.slice(0, 4).map((b) => (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => handleImportVgmBasket(b)}
                            className="w-full text-left px-2 py-1 rounded text-[11px] text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover flex items-center gap-1.5 cursor-pointer"
                          >
                            <Download className="w-3 h-3 text-nv-accent shrink-0" />
                            <span className="truncate">{b.name}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="pt-1.5 border-t border-nv-border space-y-1.5">
                      <div className="flex gap-1">
                        <input
                          type="text"
                          value={newListName}
                          onChange={(e) => setNewListName(e.target.value)}
                          placeholder="New watchlist name..."
                          className="flex-1 h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink"
                        />
                        <button
                          type="button"
                          onClick={handleCreateWatchlist}
                          className="px-2 h-7 bg-nv-accent text-white rounded text-[11px] font-medium cursor-pointer"
                        >
                          Create
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={handleDuplicateWatchlist}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                          Duplicate
                        </button>
                        {!isSmartList && workspace.watchlists.length > 1 && (
                          <button
                            type="button"
                            onClick={handleDeleteWatchlist}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-nv-negative hover:underline cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </FloatingPopover>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowAddSymbol((v) => !v);
                    setShowSectionInput(false);
                  }}
                  title="Add Symbol to Watchlist"
                  className="p-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                {!isSmartList && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowSectionInput((v) => !v);
                      setShowAddSymbol(false);
                    }}
                    title="Add Section Divider"
                    className="p-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer shrink-0"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                )}

                {/* Combined Filter, Flag & Strategy Scanner Popover */}
                <div className="shrink-0">
                  <button
                    ref={filterMenuBtnRef}
                    type="button"
                    onClick={() => {
                      setShowFilterMenu((v) => !v);
                      setShowListMenu(false);
                      setShowColMenu(false);
                    }}
                    title="Filter by Flag, Playbook F&O, or Apply Strategy / Altron Scanner"
                    aria-label="Filter and Strategy Scanner"
                    className={`relative p-1.5 rounded border cursor-pointer transition-colors ${
                      flagFilter !== 'ALL' || hasActiveScanner || smartFnoOnly
                        ? 'bg-nv-accent/15 border-nv-accent/45 text-nv-accent'
                        : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    <Filter className="w-3.5 h-3.5" />
                    {(flagFilter !== 'ALL' || hasActiveScanner || smartFnoOnly) && (
                      <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-nv-accent" />
                    )}
                  </button>
                  <FloatingPopover
                    open={showFilterMenu}
                    anchorEl={filterMenuBtnRef.current}
                    onClose={() => setShowFilterMenu(false)}
                    placement="bottom-end"
                    className="w-76 p-2.5 space-y-2.5 text-xs"
                  >
                    {/* 1. 7-Color Flag Filter */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle">
                          Flag Filter
                        </span>
                        {flagFilter !== 'ALL' && (
                          <button
                            type="button"
                            onClick={() => setFlagFilter('ALL')}
                            className="text-[10px] text-nv-accent hover:underline cursor-pointer"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setFlagFilter('ALL')}
                          className={`px-1.5 py-0.5 text-[10px] rounded cursor-pointer ${
                            flagFilter === 'ALL'
                              ? 'bg-nv-accent/15 text-nv-accent font-medium'
                              : 'text-nv-ink-subtle hover:text-nv-ink'
                          }`}
                        >
                          All
                        </button>
                        {FLAG_COLORS.map((f) => {
                          const count = Object.values(workspace.flags).filter((c) => c === f.id).length;
                          const active = flagFilter === f.id;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setFlagFilter(active ? 'ALL' : f.id)}
                              title={`${f.label} Flagged (${count})`}
                              className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded border text-[11px] cursor-pointer ${
                                active
                                  ? 'border-nv-ink bg-nv-surface-2'
                                  : 'border-transparent hover:bg-nv-surface-hover'
                              }`}
                            >
                              <Flag className="w-2.5 h-2.5" style={{ color: f.hex, fill: f.hex }} />
                              {count > 0 && <span className="num text-nv-ink-muted">{count}</span>}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 2. Strategy / Altron Scanner */}
                    {onSelectStrategyId && (
                      <div className="pt-2 border-t border-nv-border space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle">
                            Strategy / Altron Scanner
                          </span>
                          {hasActiveScanner && (
                            <button
                              type="button"
                              onClick={() => onSelectStrategyId(null)}
                              className="text-[10px] text-nv-negative hover:underline cursor-pointer"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                        <div className="relative">
                          <Zap
                            className={`w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none ${
                              hasActiveScanner ? 'text-nv-accent' : 'text-nv-ink-subtle'
                            }`}
                          />
                          <select
                            value={activeStrategyId ?? ''}
                            onChange={(e) => onSelectStrategyId(e.target.value ? e.target.value : null)}
                            aria-label="Apply strategy on watchlist and chart"
                            className={`w-full h-7 pl-6 pr-2 rounded border text-[10.5px] focus:outline-none cursor-pointer truncate ${
                              hasActiveScanner
                                ? 'bg-nv-accent/10 border-nv-accent/40 text-nv-ink font-medium'
                                : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                            }`}
                          >
                            <option value="">None (Standard Quotes)</option>
                            <optgroup label="Custom Pine Presets">
                              <option value={ALTRON_WATCHLIST_SCANNER_ID}>
                                ★ Altron 7-Star ORB (15m Live · 2nd Close)
                              </option>
                              <option value={GFS_WATCHLIST_SCANNER_ID}>
                                ★ GFS RSI (Long + Short · M/W/D Daily)
                              </option>
                            </optgroup>
                            <optgroup label={`Equity Strategies (${equityStrategies.length})`}>
                              {equityStrategies.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.regime === 'BULLISH' ? '▲' : s.regime === 'BEARISH' ? '▼' : '◆'} {s.shortName} ({s.instrumentType})
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label={`F&O Strategies (${fnoStrategies.length})`}>
                              {fnoStrategies.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.regime === 'BULLISH' ? '▲' : s.regime === 'BEARISH' ? '▼' : '◆'} {s.shortName} ({s.instrumentType})
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </div>

                        {hasActiveScanner && (
                          <div className="flex items-center justify-between gap-1.5 text-[10px] num">
                            <span className="inline-flex items-center gap-1 text-nv-ink-muted truncate">
                              {isStrategyScanning ? (
                                <>
                                  <Loader2 className="w-2.5 h-2.5 animate-spin text-nv-accent shrink-0" />
                                  <span>
                                    {isAltronScanner
                                      ? 'Scanning 15m ORB...'
                                      : isGfsScanner
                                      ? 'Scanning M/W/D GFS RSI...'
                                      : 'Scanning technicals...'}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <strong
                                    className={
                                      (watchlistStrategyMatches?.size ?? 0) > 0
                                        ? 'text-nv-positive'
                                        : 'text-nv-ink-subtle'
                                    }
                                  >
                                    {watchlistStrategyMatches?.size ?? 0}
                                  </strong>
                                  <span>
                                    / {Math.min(uniqueWatchlistSymbolCount, isAltronScanner ? 45 : uniqueWatchlistSymbolCount)}{' '}
                                    {isAltronScanner ? 'live signals' : 'matched'}
                                  </span>
                                </>
                              )}
                            </span>
                            {onToggleStrategyMatchFilterOnly && (
                              <label className="inline-flex items-center gap-1 text-nv-ink cursor-pointer shrink-0">
                                <input
                                  type="checkbox"
                                  checked={strategyMatchFilterOnly}
                                  onChange={onToggleStrategyMatchFilterOnly}
                                  className="accent-nv-accent"
                                />
                                Matches Only
                              </label>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* 3. Active Smart Playbook Controls */}
                    {activePlaybook && (
                      <div className="pt-2 border-t border-nv-border space-y-1.5">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle">
                            Playbook Controls
                          </span>
                          <span className="text-[11px] font-mono text-nv-ink-2">
                            {PLAYBOOK_HORIZON_TAG[activePlaybook.momentumHorizon].short}
                          </span>
                        </div>
                        <div
                          className={`text-[10px] font-mono truncate ${
                            activePlaybook.direction === 'BEARISH'
                              ? 'text-nv-negative'
                              : 'text-nv-accent'
                          }`}
                          title={activePlaybook.rationale}
                        >
                          {activePlaybook.formulaBadge}
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {activePlaybook.momentumHorizon === 'intraday' && onStocksUpdated && (
                            <button
                              type="button"
                              onClick={() => void handleSyncIntradayInWatchlist()}
                              disabled={isSyncingIntraday}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-nv-accent/40 bg-nv-accent/10 text-nv-accent hover:bg-nv-accent/20 text-[10px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                            >
                              <RefreshCw className={`w-2.5 h-2.5 ${isSyncingIntraday ? 'animate-spin' : ''}`} />
                              <span>{isSyncingIntraday ? 'Syncing...' : 'Sync Intraday'}</span>
                            </button>
                          )}
                          {activePlaybook.requiresDwmRsiSync && onStocksUpdated && (
                            <button
                              type="button"
                              onClick={() => void handleSyncDwmRsiInWatchlist(true)}
                              disabled={isSyncingDwmRsi}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-nv-negative/40 bg-nv-negative/10 text-nv-negative hover:bg-nv-negative/20 text-[10px] font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                            >
                              <RefreshCw className={`w-2.5 h-2.5 ${isSyncingDwmRsi ? 'animate-spin' : ''}`} />
                              <span>{isSyncingDwmRsi ? 'Syncing DWM...' : 'Sync DWM RSI'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={onToggleSmartFnoOnly}
                            className={`px-2 py-1 rounded border text-[10px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                              smartFnoOnly
                                ? 'bg-nv-accent/20 text-nv-accent border-nv-accent/50'
                                : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                            }`}
                          >
                            F&amp;O Only {smartFnoOnly ? '✓' : ''}
                          </button>
                        </div>
                      </div>
                    )}
                  </FloatingPopover>
                </div>

                <div>
                  <button
                    ref={colMenuBtnRef}
                    type="button"
                    onClick={() => {
                      setShowColMenu((v) => !v);
                      setShowListMenu(false);
                      setShowFilterMenu(false);
                    }}
                    title="Customize Columns"
                    className="p-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  >
                    <Columns3 className="w-3.5 h-3.5" />
                  </button>
                  <FloatingPopover
                    open={showColMenu}
                    anchorEl={colMenuBtnRef.current}
                    onClose={() => setShowColMenu(false)}
                    placement="bottom-end"
                    className="w-40 p-2 space-y-1"
                  >
                    <div className="text-[10px] text-nv-ink-subtle px-1 pb-1 border-b border-nv-border">
                      Visible Columns
                    </div>
                    {ALL_COLUMNS.map((c) => (
                      <label
                        key={c.id}
                        className="flex items-center gap-2 px-1 py-0.5 text-[11px] text-nv-ink cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={visibleCols.includes(c.id)}
                          onChange={() => toggleColumn(c.id)}
                          className="accent-nv-accent"
                        />
                        {c.label}
                      </label>
                    ))}
                  </FloatingPopover>
                </div>
              </div>

              {/* Conditional Slim Active Filter / Scanner Status Strip */}
              {(flagFilter !== 'ALL' || hasActiveScanner) && (
                <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-nv-canvas border border-nv-border/80 text-[10px] num">
                  <span className="truncate text-nv-ink-muted">
                    {hasActiveScanner ? (
                      <>
                        Scanner:{' '}
                        <strong className="text-nv-ink">
                          {isAltronScanner ? 'Altron ORB' : activeStrategy?.shortName}
                        </strong>{' '}
                        ({isStrategyScanning ? 'scanning...' : `${watchlistStrategyMatches?.size ?? 0} hits`})
                      </>
                    ) : (
                      <>
                        Flag:{' '}
                        <strong className="text-nv-ink uppercase">{flagFilter}</strong>
                      </>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (hasActiveScanner && onSelectStrategyId) onSelectStrategyId(null);
                      if (flagFilter !== 'ALL') setFlagFilter('ALL');
                    }}
                    className="text-nv-accent hover:underline shrink-0 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              )}

              {/* Inline Add Symbol Search */}
              {showAddSymbol && (
                <div className="pt-1 space-y-1">
                  <div className="relative">
                    <Search className="w-3 h-3 text-nv-ink-subtle absolute left-2 top-2" />
                    <input
                      type="text"
                      value={addSearch}
                      onChange={(e) => setAddSearch(e.target.value)}
                      autoFocus
                      placeholder="Search NSE ticker, sector, index..."
                      className="w-full h-7 pl-7 pr-6 bg-nv-canvas border border-nv-accent/50 rounded text-[11px] text-nv-ink focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAddSymbol(false)}
                      className="absolute right-1.5 top-1.5 text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="max-h-36 overflow-y-auto bg-nv-canvas border border-nv-border rounded divide-y divide-nv-border/50">
                    {addableResults.map((r) => (
                      <button
                        key={r.symbol}
                        type="button"
                        onClick={() => handleAddSymbolToList(r.symbol)}
                        className="w-full px-2 py-1 text-left hover:bg-nv-surface-hover flex items-center justify-between gap-2 text-[11px] cursor-pointer"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-nv-ink num">{r.symbol}</span>
                          <span className="text-[10px] text-nv-ink-subtle ml-1.5 truncate">
                            {r.meta}
                          </span>
                        </div>
                        {r.vgm && <span className="num text-[10px] text-nv-accent">VGM {r.vgm}</span>}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Inline Add Section Input */}
              {showSectionInput && !isSmartList && (
                <div className="flex gap-1 pt-1">
                  <input
                    type="text"
                    value={newSectionName}
                    onChange={(e) => setNewSectionName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddSection();
                    }}
                    placeholder="Section name (e.g., BREAKOUTS)..."
                    className="flex-1 h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink"
                  />
                  <button
                    type="button"
                    onClick={handleAddSection}
                    className="px-2 h-7 bg-nv-accent text-white rounded text-[11px] font-medium cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              )}
            </div>

            {/* Watchlist Breadth & Alpha Summary Strip */}
            {watchlistBreadth.count > 0 && (
              <div className="px-2.5 py-1 border-b border-nv-border bg-nv-canvas/80 flex items-center justify-between gap-1.5 text-[10px] num shrink-0">
                <span className="flex items-center gap-1 whitespace-nowrap">
                  <span className="text-nv-positive font-semibold">
                    {watchlistBreadth.advancers}▲
                  </span>
                  <span className="text-nv-ink-subtle">/</span>
                  <span className="text-nv-negative font-semibold">
                    {watchlistBreadth.decliners}▼
                  </span>
                </span>
                <span
                  className={`font-semibold whitespace-nowrap ${
                    watchlistBreadth.avg1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                  }`}
                  title="Average 1-day return across equities in this watchlist"
                >
                  {formatSignedPct(watchlistBreadth.avg1dPct, 2)}
                </span>
                <span
                  className="text-nv-ink-muted whitespace-nowrap"
                  title="Percent of watchlist equities trading above 200-DMA"
                >
                  &gt;200D <strong className="text-nv-ink">{watchlistBreadth.pctAbove200Dma}%</strong>
                </span>
                <span
                  className="text-nv-ink-muted whitespace-nowrap"
                  title={`Average VGM Score (${watchlistBreadth.gradeACount} Grade A leaders)`}
                >
                  VGM <strong className="text-nv-ink">{watchlistBreadth.avgVgm}</strong>
                  <span className="text-nv-accent ml-1">A:{watchlistBreadth.gradeACount}</span>
                </span>
              </div>
            )}

            {/* Dynamic Playbook Diff Strip (+In / ★Graduated / -Dropped vs Previous Day) */}
            {activePlaybook &&
              (activeListDiffs.entries.length > 0 ||
                activeListDiffs.graduated.length > 0 ||
                activeListDiffs.dropped.length > 0) && (
                <div className="border-b border-nv-border bg-nv-chrome/60 shrink-0">
                  <button
                    type="button"
                    onClick={() => setChangesStripOpen((v) => !v)}
                    className="w-full px-2.5 py-1 flex items-center justify-between gap-1 text-[10px] hover:bg-nv-surface-hover cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5 font-medium text-nv-ink-2">
                      {changesStripOpen ? (
                        <ChevronDown className="w-3 h-3 text-nv-ink-subtle" />
                      ) : (
                        <ChevronRight className="w-3 h-3 text-nv-ink-subtle" />
                      )}
                      <span>Changes ({activeListDiffs.dateLabel.slice(5)})</span>
                    </span>
                    <span className="num flex items-center gap-1.5 font-mono text-[11px]">
                      {activeListDiffs.entries.length > 0 && (
                        <span className="text-nv-positive font-semibold">
                          +{activeListDiffs.entries.length} In
                        </span>
                      )}
                      {activeListDiffs.graduated.length > 0 && (
                        <span className="text-nv-warn font-semibold">
                          ★{activeListDiffs.graduated.length} Grad
                        </span>
                      )}
                      {activeListDiffs.dropped.length > 0 && (
                        <span className="text-nv-negative font-semibold">
                          -{activeListDiffs.dropped.length} Out
                        </span>
                      )}
                    </span>
                  </button>
                  {changesStripOpen && (
                    <div className="px-2.5 pb-2 pt-0.5 space-y-1 max-h-36 overflow-y-auto text-[10px]">
                      {activeListDiffs.entries.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => onSelectSymbol(ev.ticker)}
                          className="w-full flex items-center justify-between gap-1.5 px-1.5 py-0.5 rounded bg-nv-positive/10 hover:bg-nv-positive/15 text-left cursor-pointer"
                          title={ev.reason}
                        >
                          <span className="font-mono font-semibold text-nv-positive truncate">
                            + {ev.ticker} {ev.isReentry ? '(Re)' : '(New)'}
                          </span>
                          <span className="text-[11px] text-nv-ink-muted truncate">{ev.reason}</span>
                        </button>
                      ))}
                      {activeListDiffs.graduated.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => onSelectSymbol(ev.ticker)}
                          className="w-full flex items-center justify-between gap-1.5 px-1.5 py-0.5 rounded bg-amber-500/10 hover:bg-amber-500/15 text-left cursor-pointer"
                          title={ev.reason}
                        >
                          <span className="font-mono font-semibold text-nv-warn truncate">
                            ★ {ev.ticker}
                          </span>
                          <span className="text-[11px] text-nv-ink-muted truncate">{ev.reason}</span>
                        </button>
                      ))}
                      {activeListDiffs.dropped.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => onSelectSymbol(ev.ticker)}
                          className="w-full flex items-center justify-between gap-1.5 px-1.5 py-0.5 rounded bg-nv-negative/10 hover:bg-nv-negative/15 text-left cursor-pointer"
                          title={ev.reason}
                        >
                          <span className="font-mono font-semibold text-nv-negative truncate">
                            - {ev.ticker}
                          </span>
                          <span className="text-[11px] text-nv-ink-muted truncate">{ev.reason}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

            {/* Watchlist Table Header + Scrollable Rows (Top ~54% height) */}
            <div className="flex-1 min-h-[180px] overflow-auto">
              <div className={visibleCols.length > 4 || showRvolCol ? 'min-w-full w-max' : 'w-full'}>
                {/* Watchlist Table Header */}
                <div className="sticky top-0 z-10 px-2 py-1 border-b border-nv-border bg-nv-chrome flex items-center text-[10.5px] text-nv-ink-subtle">
                  <button
                    type="button"
                    onClick={() => handleSortClick('SYMBOL')}
                    className="flex-1 min-w-[125px] pr-1.5 text-left font-medium hover:text-nv-ink flex items-center gap-0.5 cursor-pointer"
                  >
                    Symbol
                    {sortField === 'SYMBOL' && (sortDir === 'asc' ? <ArrowUp className="w-2.5 h-2.5" /> : <ArrowDown className="w-2.5 h-2.5" />)}
                  </button>
                  {visibleCols.includes('last') && (
                    <button
                      type="button"
                      onClick={() => handleSortClick('LAST')}
                      className="w-14 shrink-0 text-right font-medium hover:text-nv-ink cursor-pointer"
                    >
                      Last
                    </button>
                  )}
                  {visibleCols.includes('chg') && (
                    <span className="w-11 shrink-0 text-right font-medium">Chg</span>
                  )}
                  {visibleCols.includes('chgPct') && (
                    <button
                      type="button"
                      onClick={() => handleSortClick('CHG_PCT')}
                      className="w-[52px] shrink-0 text-right font-medium hover:text-nv-ink cursor-pointer"
                    >
                      Chg%
                    </button>
                  )}
                  {visibleCols.includes('vgm') && (
                    <button
                      type="button"
                      onClick={() => handleSortClick('VGM')}
                      className="w-8 shrink-0 text-center font-medium hover:text-nv-ink cursor-pointer"
                    >
                      VGM
                    </button>
                  )}
                  {visibleCols.includes('delivery') && (
                    <button
                      type="button"
                      onClick={() => handleSortClick('DELIVERY')}
                      className="w-9 shrink-0 text-right font-medium hover:text-nv-ink cursor-pointer hidden sm:inline-block"
                    >
                      Del%
                    </button>
                  )}
                  {showRvolCol && (
                    <button
                      type="button"
                      onClick={() => handleSortClick('RVOL')}
                      title="Relative Volume (Swing vs 20D Avg, or Live Session vs 10D Avg)"
                      className="w-9 shrink-0 text-right font-medium hover:text-nv-ink cursor-pointer hidden sm:inline-block"
                    >
                      RVol
                    </button>
                  )}
                  {visibleCols.includes('rs1m') && (
                    <button
                      type="button"
                      onClick={() => handleSortClick('RS1M')}
                      className="w-11 shrink-0 text-right font-medium hover:text-nv-ink cursor-pointer hidden sm:inline-block"
                    >
                      RS1M
                    </button>
                  )}
                  {visibleCols.includes('dcfUpside') && (
                    <button
                      type="button"
                      onClick={() => handleSortClick('DCF')}
                      className="w-11 shrink-0 text-right font-medium hover:text-nv-ink cursor-pointer hidden sm:inline-block"
                    >
                      DCF%
                    </button>
                  )}
                  {visibleCols.includes('pe') && (
                    <span className="w-9 shrink-0 text-right font-medium hidden sm:inline-block">P/E</span>
                  )}
                  {visibleCols.includes('dma200') && (
                    <span className="w-8 shrink-0 text-center font-medium hidden sm:inline-block">200D</span>
                  )}
                </div>

                <div className="divide-y divide-nv-border/40">
              {renderedItems.length === 0 ? (
                <div className="p-4 text-center text-[11px] text-nv-ink-subtle space-y-2">
                  <div>
                    {strategyMatchFilterOnly && activeStrategy
                      ? `No stocks in "${activeList.name}" currently trigger ${activeStrategy.shortName}. Click "Matches Only" to view all stocks, or open any stock to view historical chart signals.`
                      : activePlaybook?.requiresDwmRsiSync
                      ? isSyncingDwmRsi
                        ? 'Computing live Daily, Weekly & Monthly Wilder RSI(14) across NSE F&O stocks...'
                        : 'No NSE F&O stocks currently sit inside the exact GFS Bearish DWM band (Daily RSI 36–42, Weekly RSI ≤ 40, Monthly RSI ≤ 40).'
                      : activePlaybook?.momentumHorizon === 'intraday'
                      ? 'No equities currently hold verified live Yahoo RT / Fyers intraday session quotes with RVol ≥ 1.5x (zero-hallucination guard).'
                      : flagFilter !== 'ALL'
                      ? `No tickers flagged ${flagFilter}. Click the flag icon next to any ticker to tag it.`
                      : 'Watchlist is empty. Click + to add NSE stocks or indices.'}
                  </div>
                  {activePlaybook?.requiresDwmRsiSync && onStocksUpdated && (
                    <button
                      type="button"
                      onClick={() => void handleSyncDwmRsiInWatchlist(true)}
                      disabled={isSyncingDwmRsi}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-nv-negative/15 text-nv-negative border border-nv-negative/40 text-[10.5px] font-medium cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${isSyncingDwmRsi ? 'animate-spin' : ''}`} />
                      <span>{isSyncingDwmRsi ? 'Syncing DWM RSI...' : 'Sync DWM RSI (F&O)'}</span>
                    </button>
                  )}
                  {activePlaybook?.momentumHorizon === 'intraday' && onStocksUpdated && (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => void handleSyncIntradayInWatchlist()}
                        disabled={isSyncingIntraday}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/40 text-[10.5px] font-medium cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${isSyncingIntraday ? 'animate-spin' : ''}`} />
                        <span>{isSyncingIntraday ? 'Syncing Live Session...' : 'Sync Intraday Feed'}</span>
                      </button>
                      {intradaySyncNotice && (
                        <div className="text-[10px] text-nv-ink-muted leading-snug">
                          {intradaySyncNotice}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                renderedItems.map((entry, idx) => {
                  const item = 'item' in entry ? entry.item : entry;
                  const origIdx = 'originalIndex' in entry ? entry.originalIndex : idx;

                  if (item.kind === 'SECTION') {
                    return (
                      <div
                        key={item.id}
                        draggable={!isSmartList && sortField === 'MANUAL'}
                        onDragStart={() => setDragIndex(origIdx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => handleDropRow(origIdx)}
                        className="px-2 py-1 bg-nv-canvas/80 flex items-center justify-between text-[10px] font-semibold tracking-wider text-nv-ink-muted"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (isSmartList) {
                              setCollapsedVirtualSections((prev) => ({
                                ...prev,
                                [item.id]: !prev[item.id],
                              }));
                            } else {
                              mutateActiveListItems((list) =>
                                list.map((x) =>
                                  x.id === item.id ? { ...x, collapsed: !x.collapsed } : x
                                )
                              );
                            }
                          }}
                          className="flex items-center gap-1 cursor-pointer"
                        >
                          {item.collapsed ? (
                            <ChevronRight className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                          <span>{item.sectionTitle}</span>
                        </button>
                        {!isSmartList && (
                          <button
                            type="button"
                            onClick={() =>
                              mutateActiveListItems((list) => list.filter((x) => x.id !== item.id))
                            }
                            className="text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  }

                  const sym = item.symbol ?? '';
                  const q = getQuoteForSymbol(sym);
                  const flagColor = workspace.flags[sym.toUpperCase()];
                  const isSelected = activeSymbol.toUpperCase() === sym.toUpperCase();
                  const showFnoTag = Boolean(q.stock && isNiftyFnoTicker(sym));
                  const idxQuad =
                    activeList.id === '__univ_nse_sectors'
                      ? sectorIndexRrgBadge.get(sym.toUpperCase())
                      : undefined;
                  const stratSig =
                    hasActiveScanner && watchlistStrategyMatches
                      ? watchlistStrategyMatches.get(sym.toUpperCase())
                      : undefined;

                  return (
                    <div
                      key={item.id}
                      draggable={!isSmartList && sortField === 'MANUAL'}
                      onDragStart={() => setDragIndex(origIdx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => handleDropRow(origIdx)}
                      onClick={() => onSelectSymbol(sym)}
                      className={`group relative px-2 py-1.5 flex items-center text-[11px] cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-nv-accent/14 text-nv-ink'
                          : 'hover:bg-nv-surface-hover/70 text-nv-ink'
                      }`}
                    >
                      {/* Drag handle + Flag button + Symbol/Company */}
                      <div className="flex items-center gap-1 flex-1 min-w-[125px] pr-1.5 overflow-hidden">
                        {!isSmartList && sortField === 'MANUAL' && (
                          <GripVertical className="w-2.5 h-2.5 text-nv-ink-subtle opacity-0 group-hover:opacity-70 shrink-0" />
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (flagPickerSymbol === sym) {
                              setFlagPickerSymbol(null);
                              setFlagAnchorEl(null);
                            } else {
                              setFlagPickerSymbol(sym);
                              setFlagAnchorEl(e.currentTarget);
                            }
                          }}
                          title="Flag ticker"
                          className="p-0.5 shrink-0 cursor-pointer"
                        >
                          <Flag
                            className="w-3 h-3"
                            style={{
                              color: flagColor ? FLAG_HEX[flagColor] : '#475569',
                              fill: flagColor ? FLAG_HEX[flagColor] : 'transparent',
                            }}
                          />
                        </button>
                        <div className="flex flex-col min-w-0 flex-1">
                          <div className="flex items-center gap-1 min-w-0">
                            <span className="font-semibold num truncate text-[11px]" title={sym}>
                              {sym}
                            </span>
                            {stratSig && (() => {
                              const isAltronSig = stratSig.strategyId === ALTRON_WATCHLIST_SCANNER_ID;
                              const isGfsSig = stratSig.strategyId === GFS_WATCHLIST_SCANNER_ID;
                              const altronTag = stratSig.matchedReasons?.[0] ?? '';
                              const altronStars = stratSig.matchedReasons?.[1] ?? '';
                              const gfsStage = stratSig.matchedReasons?.[0] ?? '';
                              const gfsLabelMap: Record<string, string> = {
                                ACTIVE_LONG: 'L·BUY',
                                ACTIVE_SHORT: 'S·SELL',
                                SIG_LONG: 'L·SIG▲',
                                SIG_SHORT: 'S·SIG▼',
                                PENDING_LONG: 'L·PND',
                                PENDING_SHORT: 'S·PND',
                                ZONE_WATCH_LONG: 'L·ZON',
                                ZONE_WATCH_SHORT: 'S·ZON',
                                TREND_LONG: 'BULL M+W',
                                TREND_SHORT: 'BEAR M+W',
                              };
                              const badgeLabel = isAltronSig
                                ? altronTag === 'BUY'
                                  ? `BUY ${altronStars}`
                                  : altronTag === 'SELL'
                                  ? `SELL ${altronStars}`
                                  : altronTag === 'ARMED_LONG'
                                  ? `ARM ▲ ${altronStars}`
                                  : `ARM ▼ ${altronStars}`
                                : isGfsSig
                                ? gfsLabelMap[gfsStage] ?? stratSig.direction
                                : `${stratSig.direction === 'NEUTRAL' ? 'OPT' : stratSig.direction} ${stratSig.confidenceScore}%`;
                              const isArmed =
                                (isAltronSig && (altronTag === 'ARMED_LONG' || altronTag === 'ARMED_SHORT')) ||
                                (isGfsSig && (gfsStage === 'PENDING_LONG' || gfsStage === 'PENDING_SHORT'));
                              const badgeCls = isArmed
                                ? 'bg-amber-500/15 text-nv-warn border-amber-500/35'
                                : stratSig.direction === 'LONG'
                                ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/35'
                                : stratSig.direction === 'SHORT'
                                ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/35'
                                : 'bg-sky-500/15 text-nv-info border-sky-500/35';
                              const titleText = isAltronSig
                                ? `Altron 7-Star ORB · ${stratSig.matchedReasons.join(' · ')} · Entry ₹${stratSig.entryPrice.toFixed(1)} · SL ₹${stratSig.suggestedStopLoss.toFixed(1)} · T1 ₹${stratSig.suggestedTarget.toFixed(1)}`
                                : isGfsSig
                                ? `GFS RSI (Long + Short) · ${stratSig.matchedReasons.join(' · ')}`
                                : `${activeStrategy?.shortName} · Entry ₹${stratSig.entryPrice.toFixed(1)} · SL ₹${stratSig.suggestedStopLoss.toFixed(1)} · Target ₹${stratSig.suggestedTarget.toFixed(1)}`;
                              return (
                                <span
                                  title={titleText}
                                  className={`shrink-0 text-[11px] font-mono font-semibold px-1 py-0 rounded border leading-tight num ${badgeCls}`}
                                >
                                  {badgeLabel}
                                </span>
                              );
                            })()}
                            {(() => {
                              const stInfo = activeListStreaks.get(sym.toUpperCase());
                              if (!stInfo) return null;
                              if (stInfo.isReentry) {
                                return (
                                  <span
                                    title={`Re-entered today (${formatSignedPct(stInfo.returnSinceEntryPct, 1)} since re-entry)`}
                                    className="shrink-0 text-[11px] font-mono font-semibold px-1 py-0 rounded bg-sky-500/15 text-nv-info border border-sky-500/35 leading-tight"
                                  >
                                    RE
                                  </span>
                                );
                              }
                              if (stInfo.isNewToday) {
                                return (
                                  <span
                                    title={`New entry on ${stInfo.entryDate}`}
                                    className="shrink-0 text-[11px] font-mono font-semibold px-1 py-0 rounded bg-nv-positive/15 text-nv-positive border border-nv-positive/35 leading-tight"
                                  >
                                    NEW
                                  </span>
                                );
                              }
                              if (stInfo.streakDays >= 2) {
                                return (
                                  <span
                                    title={`${stInfo.streakDays}-day streak (${formatSignedPct(stInfo.returnSinceEntryPct, 1)} since ${stInfo.entryDate})`}
                                    className="shrink-0 text-[11px] font-mono px-1 py-0 rounded bg-nv-canvas border border-nv-border text-nv-ink-subtle leading-tight"
                                  >
                                    {stInfo.streakDays}d
                                  </span>
                                );
                              }
                              return null;
                            })()}
                          </div>
                          {(q.stock?.name || showFnoTag || idxQuad || (activePlaybook?.requiresDwmRsiSync && q.stock && typeof q.stock.swingRsi14 === 'number')) && (
                            <div className="flex items-center gap-1 min-w-0">
                              {q.stock?.name && (
                                <span className="text-[11px] text-nv-ink-subtle truncate" title={q.stock.name}>
                                  {q.stock.name}
                                </span>
                              )}
                              {activePlaybook?.requiresDwmRsiSync &&
                                q.stock &&
                                typeof q.stock.swingRsi14 === 'number' &&
                                typeof q.stock.weeklyRsi14 === 'number' &&
                                typeof q.stock.monthlyRsi14 === 'number' && (
                                  <span
                                    title={`GFS DWM RSI(14) · Daily ${q.stock.swingRsi14.toFixed(1)} · Weekly ${q.stock.weeklyRsi14.toFixed(1)} · Monthly ${q.stock.monthlyRsi14.toFixed(1)}`}
                                    className="shrink-0 text-[11px] font-mono px-1 py-0 rounded bg-nv-negative/12 border border-nv-negative/35 text-nv-negative leading-tight num"
                                  >
                                    D{Math.round(q.stock.swingRsi14)}·W{Math.round(q.stock.weeklyRsi14)}·M{Math.round(q.stock.monthlyRsi14)}
                                  </span>
                                )}
                              {showFnoTag && activeList.id !== '__univ_nifty_fno' && (
                                <span
                                  title="NSE F&O Derivatives Eligible"
                                  className="shrink-0 text-[11px] font-mono text-nv-ink-subtle leading-tight"
                                >
                                  F&amp;O
                                </span>
                              )}
                              {idxQuad && (
                                <span
                                  title={`RRG Sector Quadrant: ${idxQuad}`}
                                  className={`shrink-0 text-[11px] font-mono font-semibold px-1 py-0 rounded leading-tight ${
                                    idxQuad === 'LEADING'
                                      ? 'bg-nv-positive/15 text-nv-positive'
                                      : idxQuad === 'IMPROVING'
                                      ? 'bg-sky-500/15 text-nv-info'
                                      : idxQuad === 'WEAKENING'
                                      ? 'bg-amber-500/15 text-nv-warn'
                                      : 'bg-nv-negative/15 text-nv-negative'
                                  }`}
                                >
                                  {idxQuad === 'LEADING'
                                    ? 'LEAD'
                                    : idxQuad === 'IMPROVING'
                                    ? 'IMP'
                                    : idxQuad === 'WEAKENING'
                                    ? 'WEAK'
                                    : 'LAG'}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {visibleCols.includes('last') && (
                        <span className="w-14 shrink-0 text-right num text-[11px]">
                          {q.last > 0 ? q.last.toFixed(1) : '—'}
                        </span>
                      )}
                      {visibleCols.includes('chg') && (
                        <span
                          className={`w-11 shrink-0 text-right num text-[10.5px] ${
                            q.chgAbs >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {q.chgAbs >= 0 ? '+' : ''}
                          {q.chgAbs.toFixed(1)}
                        </span>
                      )}
                      {visibleCols.includes('chgPct') && (
                        <span
                          className={`w-[52px] shrink-0 text-right num text-[10.5px] font-medium ${
                            q.chgPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(q.chgPct, 2)}
                        </span>
                      )}
                      {visibleCols.includes('vgm') && (
                        <span className="w-8 shrink-0 flex justify-center">
                          {q.vgmGrade ? <GradeBadge grade={q.vgmGrade} /> : <span className="text-nv-ink-subtle">—</span>}
                        </span>
                      )}
                      {visibleCols.includes('delivery') && (
                        <span className="w-9 shrink-0 text-right num text-[10px] text-nv-ink-muted hidden sm:inline-block">
                          {q.deliveryPct > 0 ? `${q.deliveryPct.toFixed(0)}%` : '—'}
                        </span>
                      )}
                      {showRvolCol && (
                        <span
                          className={`w-9 shrink-0 text-right num text-[10px] font-medium hidden sm:inline-block ${
                            q.rvol === null
                              ? 'text-nv-ink-subtle'
                              : q.rvol >= 1.5
                              ? 'text-nv-positive'
                              : 'text-nv-ink-muted'
                          }`}
                        >
                          {q.rvol !== null ? `${q.rvol.toFixed(1)}x` : '—'}
                        </span>
                      )}
                      {visibleCols.includes('rs1m') && (
                        <span
                          className={`w-11 shrink-0 text-right num text-[10px] font-medium hidden sm:inline-block ${
                            q.rs1mPct === null
                              ? 'text-nv-ink-subtle'
                              : q.rs1mPct >= 0
                              ? 'text-nv-positive'
                              : 'text-nv-negative'
                          }`}
                        >
                          {q.rs1mPct !== null ? formatSignedPct(q.rs1mPct, 1) : '—'}
                        </span>
                      )}
                      {visibleCols.includes('dcfUpside') && (
                        <span
                          className={`w-11 shrink-0 text-right num text-[10px] font-medium hidden sm:inline-block ${
                            q.dcfUpsidePct === null
                              ? 'text-nv-ink-subtle'
                              : q.dcfUpsidePct >= 0
                              ? 'text-nv-positive'
                              : 'text-nv-negative'
                          }`}
                        >
                          {q.dcfUpsidePct !== null ? formatSignedPct(q.dcfUpsidePct, 0) : '—'}
                        </span>
                      )}
                      {visibleCols.includes('pe') && (
                        <span className="w-9 shrink-0 text-right num text-[10px] text-nv-ink-muted hidden sm:inline-block">
                          {q.pe > 0 ? `${q.pe.toFixed(0)}x` : '—'}
                        </span>
                      )}
                      {visibleCols.includes('dma200') && (
                        <span
                          className={`w-8 shrink-0 text-center text-[10px] font-medium hidden sm:inline-block ${
                            q.above200Dma === true
                              ? 'text-nv-positive'
                              : q.above200Dma === false
                              ? 'text-nv-negative'
                              : 'text-nv-ink-subtle'
                          }`}
                        >
                          {q.above200Dma === true ? '▲' : q.above200Dma === false ? '▼' : '—'}
                        </span>
                      )}

                      {!isSmartList && flagFilter === 'ALL' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            mutateActiveListItems((list) => list.filter((x) => x.id !== item.id));
                          }}
                          title={`Remove ${sym}`}
                          className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 rounded bg-nv-surface/95 border border-nv-border/60 opacity-0 group-hover:opacity-100 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}

                      {/* Flag Picker Portal Popover (escapes scrollable watchlist overflow) */}
                      <FloatingPopover
                        open={flagPickerSymbol === sym}
                        anchorEl={flagAnchorEl}
                        onClose={() => {
                          setFlagPickerSymbol(null);
                          setFlagAnchorEl(null);
                        }}
                        placement="bottom-start"
                        className="px-2 py-1.5 flex items-center gap-1.5"
                      >
                        {FLAG_COLORS.map((fc) => (
                          <button
                            key={fc.id}
                            type="button"
                            onClick={() => {
                              handleSetFlag(sym, fc.id);
                              setFlagAnchorEl(null);
                            }}
                            title={fc.label}
                            className="w-4 h-4 rounded-full cursor-pointer hover:scale-110 transition-transform"
                            style={{ backgroundColor: fc.hex }}
                          />
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            handleSetFlag(sym, null);
                            setFlagAnchorEl(null);
                          }}
                          title="Clear Flag"
                          className="text-[10px] text-nv-ink-subtle hover:text-nv-ink ml-1 cursor-pointer"
                        >
                          Clear
                        </button>
                      </FloatingPopover>
                    </div>
                  );
                })
              )}
                </div>
              </div>
            </div>

            {/* Collapsible Bottom Split: Institutional Desk Symbol Details & Notes */}
            <div
              className={
                detailsOpen
                  ? 'h-[40%] min-h-[220px] border-t border-nv-border bg-nv-canvas/60 flex flex-col shrink-0'
                  : 'border-t border-nv-border bg-nv-canvas/70 shrink-0'
              }
            >
              <button
                type="button"
                onClick={() => setDetailsOpen((v) => !v)}
                aria-expanded={detailsOpen}
                className="w-full h-9 px-2.5 flex items-center justify-between gap-2 text-left hover:bg-nv-surface-hover transition-colors cursor-pointer shrink-0"
              >
                <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
                  <span className="font-bold text-nv-ink num shrink-0">{activeQuote.symbol}</span>
                  {activeStock && <GradeBadge grade={activeStock.vgmGrade} />}
                  {activeStock && (
                    <span className="num text-[10px] text-nv-ink-subtle truncate">
                      V:{activeStock.vGrade} G:{activeStock.gGrade} M:{activeStock.mGrade} · 52W{' '}
                      {Math.round(activeStock.low52w)}–{Math.round(activeStock.high52w)} · F{' '}
                      {formatPiotroskiScore(activePiotroski)}
                    </span>
                  )}
                </div>
                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-nv-accent shrink-0 whitespace-nowrap">
                  <span>Details &amp; Notes</span>
                  {detailsOpen ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronUp className="w-3.5 h-3.5" />
                  )}
                </span>
              </button>

              {detailsOpen && (
                <div className="flex-1 overflow-y-auto px-3 pb-3 pt-1.5 space-y-2.5 border-t border-nv-border/50">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10.5px] text-nv-ink-muted truncate">{activeQuote.name}</div>
                      {activeStock && (
                        <div className="mt-1">
                          <SectorBadge sector={getDisplaySector(activeStock)} />
                        </div>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="num text-sm font-bold text-nv-ink">
                        {activeQuote.last > 0 ? formatInr(activeQuote.last, 1) : '—'}
                      </div>
                      <div
                        className={`num text-[11px] font-semibold ${
                          activeQuote.chgPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {formatSignedPct(activeQuote.chgPct, 2)}
                      </div>
                    </div>
                  </div>

                  {activeStock && (
                    <>
                      {/* 52-Week Range Bar */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-nv-ink-subtle num">
                          <span>52W Low ₹{Math.round(activeStock.low52w)}</span>
                          <span>52W High ₹{Math.round(activeStock.high52w)}</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-nv-surface-2 overflow-hidden relative">
                          <div
                            className="absolute top-0 bottom-0 w-2 rounded-full bg-nv-accent"
                            style={{ left: `calc(${pos52wPct}% - 4px)` }}
                          />
                        </div>
                      </div>

                      {/* Desk Intelligence Grid: VGM + Valuation + Forensics */}
                      <div className="grid grid-cols-3 gap-1.5 text-[10.5px] pt-1 border-t border-nv-border/60">
                        <div>
                          <div className="text-nv-ink-subtle">V / G / M</div>
                          <div className="num font-semibold text-nv-ink">
                            {activeStock.vGrade} · {activeStock.gGrade} · {activeStock.mGrade}
                          </div>
                        </div>
                        <div>
                          <div className="text-nv-ink-subtle">Mkt Cap</div>
                          <div className="num font-semibold text-nv-ink">
                            {formatInrCr(activeStock.marketCapCr)}
                          </div>
                        </div>
                        <div>
                          <div className="text-nv-ink-subtle">Fwd P/E</div>
                          <div className="num font-semibold text-nv-ink">
                            {activeStock.fwdPe > 0 ? `${activeStock.fwdPe.toFixed(1)}x` : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-nv-ink-subtle">ROE / ROCE</div>
                          <div className="num font-semibold text-nv-ink">
                            {activeStock.roePct.toFixed(0)}% / {activeStock.rocePct.toFixed(0)}%
                          </div>
                        </div>
                        <div>
                          <div className="text-nv-ink-subtle">Delivery %</div>
                          <div className="num font-semibold text-nv-ink">
                            {activeStock.deliveryPct.toFixed(0)}%
                          </div>
                        </div>
                        <div>
                          <div className="text-nv-ink-subtle">Piotroski</div>
                          <div className="num font-semibold text-nv-ink">
                            {formatPiotroskiScore(activePiotroski)}
                          </div>
                        </div>
                      </div>

                      {/* DCF Valuation & Forensics Strip */}
                      <div className="pt-1.5 border-t border-nv-border/60 space-y-1 text-[10.5px]">
                        {activeDcfBase !== null && activeDcfBase > 0 && (
                          <div className="flex items-center justify-between num">
                            <span className="text-nv-ink-subtle">DCF Base Target:</span>
                            <span className="font-semibold text-nv-ink">
                              ₹{Math.round(activeDcfBase)}{' '}
                              <span
                                className={
                                  activeDcfBase >= activeStock.cmp
                                    ? 'text-nv-positive'
                                    : 'text-nv-negative'
                                }
                              >
                                (
                                {formatSignedPct(
                                  ((activeDcfBase - activeStock.cmp) / activeStock.cmp) * 100,
                                  1
                                )}
                                )
                              </span>
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between">
                          <span className="text-nv-ink-subtle">Forensics / 200-DMA:</span>
                          <span className="num text-nv-ink">
                            {activeStock.forensicProfile?.beneish?.zone ?? 'CLEAN'} ·{' '}
                            <span
                              className={
                                activeStock.above200Dma ? 'text-nv-positive' : 'text-nv-negative'
                              }
                            >
                              {activeStock.above200Dma ? 'Above 200D' : 'Below 200D'}
                            </span>
                          </span>
                        </div>
                      </div>

                      {/* Recent Desk Catalysts (Bulk Deals / Reg-30 / Earnings) */}
                      {(activeDeals.length > 0 || activeReg30.length > 0 || activeEvents.length > 0) && (
                        <div className="pt-1.5 border-t border-nv-border/60 space-y-1">
                          <div className="text-[10px] font-semibold text-nv-ink-muted">
                            Desk Catalysts &amp; Institutional Flow
                          </div>
                          {activeDeals.map((d) => (
                            <div key={d.id} className="text-[10px] text-nv-ink-muted truncate">
                              <span
                                className={
                                  d.side === 'BUY' ? 'text-nv-positive font-semibold' : 'text-nv-negative font-semibold'
                                }
                              >
                                {d.dealType} {d.side}
                              </span>{' '}
                              ₹{d.dealSizeCr.toFixed(0)}Cr · {d.entity}
                            </div>
                          ))}
                          {activeReg30.map((r) => (
                            <div key={r.id} className="text-[10px] text-nv-ink-muted truncate">
                              <span className="text-nv-accent font-semibold">Reg.30</span> · {r.headline}
                            </div>
                          ))}
                          {activeEvents.map((ev) => (
                            <div key={ev.id} className="text-[10px] text-nv-warn truncate">
                              {ev.date} · {ev.title}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Quick Desk Actions */}
                      <div className="flex items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => onInspectStock(activeStock.ticker)}
                          className="flex-1 inline-flex items-center justify-center gap-1 py-1 text-[10.5px] font-medium bg-nv-surface hover:bg-nv-surface-hover border border-nv-border rounded text-nv-ink cursor-pointer"
                        >
                          <Info className="w-3 h-3 text-nv-accent" />
                          Full Research
                        </button>
                        <button
                          type="button"
                          onClick={() => onCompareSymbol(activeStock.ticker)}
                          className="flex-1 py-1 text-[10.5px] font-medium bg-nv-surface hover:bg-nv-surface-hover border border-nv-border rounded text-nv-ink cursor-pointer"
                        >
                          Overlay Compare
                        </button>
                      </div>
                    </>
                  )}

                  {/* Personal Trade Notes (Synced to Firestore) */}
                  <div className="pt-1.5 border-t border-nv-border/60 space-y-1">
                    <label className="block text-[10px] font-medium text-nv-ink-subtle">
                      Personal Trade Notes ({activeSymbol})
                    </label>
                    <textarea
                      rows={2}
                      value={workspace.tickerNotes[activeSymbol.toUpperCase()] ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        onUpdateWorkspace((prev) => ({
                          ...prev,
                          tickerNotes: {
                            ...prev.tickerNotes,
                            [activeSymbol.toUpperCase()]: val,
                          },
                          updatedAtIso: new Date().toISOString(),
                        }));
                      }}
                      placeholder="Key breakout level, earnings catalyst, SL/target thesis..."
                      className="w-full p-2 bg-nv-surface border border-nv-border rounded text-[11px] text-nv-ink resize-none focus:outline-none focus:border-nv-accent"
                    />
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* TAB 2: DESK INTELLIGENCE & QUANT SCANNER */}
        {railTab === 'INTEL' && (() => {
          const mf = stockMfOwnership[activeSymbol.toUpperCase()];
          const intel = activeChartIntel;
          const regimeTone =
            intel?.trendRegime === 'STAGE 2 UPTREND' || intel?.trendRegime === 'BREAKOUT WATCH'
              ? 'text-nv-positive bg-nv-positive/10 border-nv-positive/30'
              : intel?.trendRegime === 'DISTRIBUTION / DOWNTREND'
              ? 'text-nv-negative bg-nv-negative/10 border-nv-negative/30'
              : 'text-nv-warn bg-amber-500/10 border-amber-500/30';
          const verdictTone =
            intel?.confluence.verdict === 'HIGH-CONVICTION LONG' ||
            intel?.confluence.verdict === 'ACCUMULATE ON PULLBACK'
              ? 'text-nv-positive'
              : intel?.confluence.verdict === 'AVOID / DISTRIBUTION'
              ? 'text-nv-negative'
              : 'text-nv-warn';

          return (
            <div className="flex flex-col h-full">
              {/* Header */}
              <div className="p-3 border-b border-nv-border space-y-1.5 shrink-0">
                <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
                  <span className="inline-flex items-center gap-1 text-nv-accent">
                    <Sparkles className="w-3 h-3" />
                    Deep Intel · Quant Scanner
                  </span>
                  {activeStock && (
                    <button
                      type="button"
                      onClick={() => onInspectStock(activeStock.ticker)}
                      className="text-[10px] normal-case tracking-normal font-medium text-nv-accent hover:underline cursor-pointer"
                    >
                      Full Research →
                    </button>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-bold text-nv-ink num truncate">
                      {activeSymbol}
                    </span>
                    {activeStock && <GradeBadge grade={activeStock.vgmGrade} />}
                  </div>
                  {intel && (
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold tracking-wide whitespace-nowrap ${regimeTone}`}
                    >
                      {intel.trendRegime}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 text-[10.5px] text-nv-ink-muted">
                  <span className="truncate">{activeQuote.name}</span>
                  {intel?.sectorRank && (
                    <span className="num text-[10px] text-nv-ink shrink-0">
                      #{intel.sectorRank.rank}/{intel.sectorRank.total}{' '}
                      <span className="text-nv-ink-subtle">{intel.sectorRank.sector}</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Scrollable Intelligence Stack */}
              <div className="flex-1 overflow-y-auto p-3 space-y-3 text-[11px]">
                {!intel ? (
                  <div className="p-4 text-center text-[11px] text-nv-ink-subtle bg-nv-canvas rounded border border-nv-border">
                    Loading live OHLCV bars to compute quantitative confluence, volume profile, and risk metrics...
                  </div>
                ) : (
                  <>
                    {/* 1. 4-Pillar Institutional Confluence Scorecard */}
                    <div className="p-2.5 rounded bg-nv-canvas border border-nv-border space-y-2">
                      <div className="flex items-baseline justify-between gap-2">
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
                            Desk Confluence Score
                          </div>
                          <div className={`text-[11px] font-semibold ${verdictTone}`}>
                            {intel.confluence.verdict}
                          </div>
                        </div>
                        <div className="text-right num">
                          <span className="text-lg font-bold text-nv-ink">
                            {intel.confluence.total}
                          </span>
                          <span className="text-[10px] text-nv-ink-subtle">/100</span>
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        {[
                          { label: 'Fundamental VGM', val: intel.confluence.fundamental },
                          { label: 'DCF Valuation', val: intel.confluence.valuation },
                          { label: 'Tech Structure & RS', val: intel.confluence.technical },
                          { label: 'Forensics & Inst Flow', val: intel.confluence.institutional },
                        ].map((p) => (
                          <div key={p.label} className="space-y-0.5">
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="text-nv-ink-muted">{p.label}</span>
                              <span className="num font-semibold text-nv-ink">{p.val}/25</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-nv-surface-2 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  p.val >= 18
                                    ? 'bg-nv-positive'
                                    : p.val >= 11
                                    ? 'bg-nv-accent'
                                    : 'bg-nv-negative'
                                }`}
                                style={{ width: `${Math.min(100, (p.val / 25) * 100)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* 2. ATR Trade Framing & 1% Risk Sizer */}
                    {intel.tradeFrame && (
                      <div className="p-2.5 rounded bg-nv-canvas border border-nv-border space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="text-[10px] uppercase tracking-wider text-nv-ink-subtle font-semibold flex items-center gap-1">
                            <Target className="w-3 h-3 text-nv-accent" />
                            ATR Trade Frame
                          </div>
                          <span className="num text-[11px] font-bold text-nv-accent">
                            R:R {intel.tradeFrame.rrRatio.toFixed(2)}x
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 text-[10.5px] num">
                          <div className="p-1.5 rounded bg-nv-surface border border-nv-border/60">
                            <div className="text-[11px] text-nv-ink-subtle">Entry (CMP)</div>
                            <div className="font-semibold text-nv-ink">
                              ₹{intel.tradeFrame.entry.toFixed(1)}
                            </div>
                          </div>
                          <div className="p-1.5 rounded bg-nv-surface border border-nv-border/60">
                            <div className="text-[11px] text-nv-negative truncate">
                              {intel.tradeFrame.stopLabel}
                            </div>
                            <div className="font-semibold text-nv-negative">
                              ₹{intel.tradeFrame.stopLoss.toFixed(1)}
                            </div>
                            <div className="text-[11px] text-nv-ink-subtle">
                              -{intel.tradeFrame.riskPct.toFixed(1)}%
                            </div>
                          </div>
                          <div className="p-1.5 rounded bg-nv-surface border border-nv-border/60">
                            <div className="text-[11px] text-nv-positive truncate">
                              {intel.tradeFrame.targetLabel}
                            </div>
                            <div className="font-semibold text-nv-positive">
                              ₹{intel.tradeFrame.target.toFixed(1)}
                            </div>
                            <div className="text-[11px] text-nv-ink-subtle">
                              +{intel.tradeFrame.rewardPct.toFixed(1)}%
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[10px] pt-1 border-t border-nv-border/50">
                          <span className="text-nv-ink-subtle">1% Risk Size (per ₹1L):</span>
                          <span className="num font-semibold text-nv-ink">
                            {intel.tradeFrame.qtyPer1LAt1PctRisk} shares
                          </span>
                        </div>
                      </div>
                    )}

                    {/* 3. Live Detected Technical & Volume Patterns */}
                    <div className="p-2.5 rounded bg-nv-canvas border border-nv-border space-y-1.5">
                      <div className="text-[10px] uppercase tracking-wider text-nv-ink-subtle font-semibold flex items-center gap-1">
                        <Activity className="w-3 h-3 text-nv-accent" />
                        Live Pattern Scanner ({intel.patterns.length})
                      </div>
                      {intel.patterns.length === 0 ? (
                        <div className="text-[10.5px] text-nv-ink-subtle py-1">
                          No acute breakout, squeeze, or engulfing signal on the latest visible bar.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {intel.patterns.map((pat) => (
                            <div
                              key={pat.id}
                              className="p-1.5 rounded bg-nv-surface border border-nv-border/60 space-y-0.5"
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span
                                  className={`text-[10.5px] font-semibold ${
                                    pat.polarity === 'BULLISH'
                                      ? 'text-nv-positive'
                                      : pat.polarity === 'BEARISH'
                                      ? 'text-nv-negative'
                                      : 'text-nv-warn'
                                  }`}
                                >
                                  {pat.label}
                                </span>
                                <span className="text-[11px] uppercase text-nv-ink-subtle">
                                  {pat.polarity}
                                </span>
                              </div>
                              <div className="text-[10px] text-nv-ink-muted leading-snug">
                                {pat.detail}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 4. Key Price Levels Ladder with 1-Click Alerts */}
                    {intel.keyLevels.length > 0 && (
                      <div className="p-2.5 rounded bg-nv-canvas border border-nv-border space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
                            Key Price Ladder
                          </span>
                          <span className="text-[11px] text-nv-ink-subtle">
                            Click bell to set alert
                          </span>
                        </div>
                        <div className="divide-y divide-nv-border/40">
                          {intel.keyLevels.map((lvl) => {
                            const isCmp = lvl.kind === 'CMP';
                            const isAdded = quickAlertAddedId === lvl.id;
                            const labelColor =
                              lvl.kind === 'CMP'
                                ? 'text-nv-accent font-bold'
                                : lvl.kind === 'RESISTANCE'
                                ? 'text-nv-negative'
                                : lvl.kind === 'SUPPORT'
                                ? 'text-nv-positive'
                                : lvl.kind === 'VOLUME'
                                ? 'text-nv-warn'
                                : lvl.kind === 'VALUATION'
                                ? 'text-cyan-400'
                                : 'text-nv-ink-muted';
                            return (
                              <div
                                key={lvl.id}
                                className={`py-1 flex items-center justify-between gap-1.5 text-[10.5px] ${
                                  isCmp ? 'bg-nv-accent/10 px-1.5 rounded -mx-1.5' : ''
                                }`}
                              >
                                <span className={`truncate ${labelColor}`}>{lvl.label}</span>
                                <div className="flex items-center gap-2 shrink-0 num">
                                  <span className="font-semibold text-nv-ink">
                                    ₹{lvl.price.toFixed(1)}
                                  </span>
                                  <span
                                    className={`w-12 text-right text-[10px] ${
                                      isCmp
                                        ? 'text-nv-accent'
                                        : lvl.pctFromCmp >= 0
                                        ? 'text-nv-positive'
                                        : 'text-nv-negative'
                                    }`}
                                  >
                                    {isCmp ? 'NOW' : formatSignedPct(lvl.pctFromCmp, 1)}
                                  </span>
                                  {!isCmp ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleQuickAlertAtLevel(lvl.price, lvl.label, lvl.id)
                                      }
                                      title={`Set price alert at ${lvl.label} (₹${lvl.price.toFixed(1)})`}
                                      className={`p-0.5 rounded cursor-pointer transition-colors ${
                                        isAdded
                                          ? 'text-nv-positive'
                                          : 'text-nv-ink-subtle hover:text-nv-accent'
                                      }`}
                                    >
                                      {isAdded ? (
                                        <Check className="w-3 h-3" />
                                      ) : (
                                        <Bell className="w-3 h-3" />
                                      )}
                                    </button>
                                  ) : (
                                    <span className="w-4" />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* 5. Rolling Risk & Benchmark Alpha vs Nifty 50 */}
                    <div className="p-2.5 rounded bg-nv-canvas border border-nv-border space-y-1.5">
                      <div className="text-[10px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
                        Risk &amp; Benchmark vs Nifty 50 ({intel.barCount} bars)
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 text-[10.5px] num">
                        <div>
                          <div className="text-[11px] text-nv-ink-subtle">Period α</div>
                          <div
                            className={`font-semibold ${
                              (intel.risk.periodAlphaPct ?? 0) >= 0
                                ? 'text-nv-positive'
                                : 'text-nv-negative'
                            }`}
                          >
                            {intel.risk.periodAlphaPct !== null
                              ? formatSignedPct(intel.risk.periodAlphaPct, 1)
                              : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-nv-ink-subtle">Beta / Corr</div>
                          <div className="font-semibold text-nv-ink">
                            {intel.risk.betaVsNifty !== null
                              ? `${intel.risk.betaVsNifty.toFixed(2)}`
                              : '—'}
                            <span className="text-nv-ink-subtle font-normal">
                              {intel.risk.corrVsNifty !== null
                                ? ` / ${intel.risk.corrVsNifty.toFixed(2)}`
                                : ''}
                            </span>
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-nv-ink-subtle">Max DD</div>
                          <div className="font-semibold text-nv-negative">
                            -{intel.risk.maxDrawdownPct.toFixed(1)}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-nv-ink-subtle">Ann. Vol</div>
                          <div className="font-semibold text-nv-ink">
                            {intel.risk.annualizedVolPct.toFixed(1)}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-nv-ink-subtle">RSI(14)</div>
                          <div
                            className={`font-semibold ${
                              (intel.rsi14 ?? 50) >= 70
                                ? 'text-nv-negative'
                                : (intel.rsi14 ?? 50) <= 30
                                ? 'text-nv-positive'
                                : 'text-nv-ink'
                            }`}
                          >
                            {intel.rsi14 !== null ? intel.rsi14.toFixed(1) : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-nv-ink-subtle">Vol / 20D</div>
                          <div
                            className={`font-semibold ${
                              (intel.volRatio20d ?? 1) >= 1.5 ? 'text-nv-warn' : 'text-nv-ink'
                            }`}
                          >
                            {intel.volRatio20d !== null ? `${intel.volRatio20d.toFixed(2)}x` : '—'}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* 6. Institutional Ownership (AMFI MF Flows) & Forensics */}
                    {(activeStock || mf) && (
                      <div className="p-2.5 rounded bg-nv-canvas border border-nv-border space-y-2">
                        <div className="text-[10px] uppercase tracking-wider text-nv-ink-subtle font-semibold flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3 text-nv-accent" />
                          AMFI Mutual Fund Flow &amp; Forensics
                        </div>
                        {mf ? (
                          <div className="grid grid-cols-3 gap-1.5 text-[10.5px] num">
                            <div>
                              <div className="text-[11px] text-nv-ink-subtle">MF Held</div>
                              <div className="font-semibold text-nv-ink">
                                {mf.totalMfHoldingPct.toFixed(2)}%
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-nv-ink-subtle">MoM Δ</div>
                              <div
                                className={`font-semibold ${
                                  mf.momChangeBps >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                }`}
                              >
                                {mf.momChangeBps >= 0 ? '+' : ''}
                                {mf.momChangeBps.toFixed(0)} bps
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-nv-ink-subtle">AMCs / Sch</div>
                              <div className="font-semibold text-nv-ink">
                                {mf.amcCount} / {mf.schemeCount}
                              </div>
                            </div>
                            <div className="col-span-3 flex items-center justify-between text-[10px] pt-1 border-t border-nv-border/50">
                              <span className="text-nv-positive">
                                +{mf.newEntriesCount} New · {mf.increasedCount} Add
                              </span>
                              <span className="text-nv-negative">
                                {mf.reducedCount} Trim · -{mf.exitsCount} Exit
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="text-[10px] text-nv-ink-subtle">
                            No AMFI mutual fund scheme disclosure matched for {activeSymbol}.
                          </div>
                        )}

                        {activeStock && (
                          <div className="grid grid-cols-3 gap-1.5 text-[10.5px] num pt-1.5 border-t border-nv-border/50">
                            <div>
                              <div className="text-[11px] text-nv-ink-subtle">Beneish</div>
                              <div className="font-semibold text-nv-ink">
                                {activeStock.forensicProfile?.beneish?.zone ?? 'CLEAN'}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-nv-ink-subtle">Altman Z</div>
                              <div className="font-semibold text-nv-ink">
                                {activeStock.forensicProfile?.altman?.zone ?? 'SAFE'}
                              </div>
                            </div>
                            <div>
                              <div className="text-[11px] text-nv-ink-subtle">Piotroski</div>
                              <div className="font-semibold text-nv-ink">
                                {formatPiotroskiScore(activePiotroski)}
                              </div>
                            </div>
                          </div>
                        )}

                        {activeStock && (
                          <button
                            type="button"
                            onClick={() => onInspectStock(activeStock.ticker)}
                            className="w-full mt-1 inline-flex items-center justify-center gap-1.5 py-1.5 text-[10.5px] font-medium bg-nv-surface hover:bg-nv-surface-hover border border-nv-border rounded text-nv-ink cursor-pointer"
                          >
                            <Info className="w-3 h-3 text-nv-accent" />
                            Open Full Institutional Research Drawer
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })()}

        {/* TAB 3: PRICE ALERTS MANAGER */}
        {railTab === 'ALERTS' && (
          <div className="flex flex-col h-full">
            <div className="p-3 border-b border-nv-border space-y-2">
              <div className="text-xs font-semibold text-nv-ink flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-nv-accent" />
                Price Alerts ({workspace.alerts.length})
              </div>
              <form onSubmit={handleCreateAlert} className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className="font-semibold text-nv-ink num">{activeSymbol}</span>
                  <select
                    value={alertCondition}
                    onChange={(e) =>
                      setAlertCondition(e.target.value as 'CROSSING_UP' | 'CROSSING_DOWN')
                    }
                    className="flex-1 h-7 px-1.5 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink"
                  >
                    <option value="CROSSING_UP">Crossing Up ≥</option>
                    <option value="CROSSING_DOWN">Crossing Down ≤</option>
                  </select>
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    step="0.5"
                    value={alertPrice}
                    onChange={(e) => setAlertPrice(e.target.value)}
                    placeholder={`Price (CMP ${activeQuote.last > 0 ? activeQuote.last.toFixed(1) : ''})`}
                    className="flex-1 h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink num"
                  />
                  <button
                    type="submit"
                    className="px-2.5 h-7 bg-nv-accent text-white rounded text-[11px] font-medium cursor-pointer"
                  >
                    Add Alert
                  </button>
                </div>
                <input
                  type="text"
                  value={alertNote}
                  onChange={(e) => setAlertNote(e.target.value)}
                  placeholder="Optional alert note..."
                  className="w-full h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink"
                />
              </form>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-nv-border/50">
              {workspace.alerts.length === 0 ? (
                <div className="p-4 text-center text-[11px] text-nv-ink-subtle">
                  No price alerts set yet. Add breakout or stop-loss alerts above.
                </div>
              ) : (
                workspace.alerts.map((al) => {
                  const q = getQuoteForSymbol(al.symbol);
                  const triggered =
                    al.active &&
                    q.last > 0 &&
                    (al.condition === 'CROSSING_UP'
                      ? q.last >= al.targetPrice
                      : q.last <= al.targetPrice);
                  return (
                    <div
                      key={al.id}
                      onClick={() => onSelectSymbol(al.symbol)}
                      className="p-2.5 hover:bg-nv-surface-hover/60 cursor-pointer flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs">
                          <span className="font-semibold text-nv-ink num">{al.symbol}</span>
                          <span className="text-[10.5px] text-nv-ink-muted num">
                            {al.condition === 'CROSSING_UP' ? '≥' : '≤'} ₹{al.targetPrice}
                          </span>
                          {triggered && (
                            <span className="text-[10px] font-semibold text-nv-warn">
                              TRIGGERED
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] text-nv-ink-subtle truncate mt-0.5">
                          {al.note}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateWorkspace((prev) => ({
                            ...prev,
                            alerts: prev.alerts.filter((x) => x.id !== al.id),
                            updatedAtIso: new Date().toISOString(),
                          }));
                        }}
                        className="p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 3: OBJECT TREE (Indicators & Drawings Inspector) */}
        {railTab === 'OBJECTS' && (
          <div className="flex flex-col h-full">
            <div className="p-3 border-b border-nv-border">
              <div className="text-xs font-semibold text-nv-ink flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-nv-accent" />
                Object Tree ({activeSymbol})
              </div>
              <p className="text-[10.5px] text-nv-ink-subtle mt-0.5">
                Manage active studies and drawings on the selected pane
              </p>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-3 text-xs">
              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
                  Active Studies ({activeMainIndicators.length + activeSubIndicators.length})
                </div>
                {[...activeMainIndicators, ...activeSubIndicators].map((name) => (
                  <div
                    key={name}
                    className="px-2 py-1.5 rounded bg-nv-canvas border border-nv-border flex items-center justify-between"
                  >
                    <span className="font-medium text-nv-ink num">{name}</span>
                    <button
                      type="button"
                      onClick={() => onRemoveIndicator(name)}
                      className="text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                      title={`Remove ${name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="space-y-1">
                <div className="text-[10px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
                  Saved Drawings ({activeDrawings.length})
                </div>
                {activeDrawings.length === 0 ? (
                  <div className="text-[11px] text-nv-ink-subtle py-2">
                    No drawings on {activeSymbol} yet. Select a tool from the left rail to draw.
                  </div>
                ) : (
                  activeDrawings.map((drw, idx) => (
                    <div
                      key={drw.id}
                      className="px-2 py-1.5 rounded bg-nv-canvas border border-nv-border flex items-center justify-between gap-2"
                    >
                      <span className="truncate text-nv-ink text-[11px]">
                        {idx + 1}. {DRAWING_TOOLS.find((t) => t.id === drw.name)?.label ?? drw.name}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleDrawingVisibility(drw.id)}
                          className="p-0.5 text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                          title="Toggle visibility"
                        >
                          {drw.visible === false ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleDrawingLock(drw.id)}
                          className="p-0.5 text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                          title="Lock / Unlock"
                        >
                          {drw.lock ? (
                            <Lock className="w-3.5 h-3.5 text-nv-warn" />
                          ) : (
                            <Unlock className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteDrawing(drw.id)}
                          className="p-0.5 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                          title="Delete drawing"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Sticky Bottom Active Symbol Quick-Card (Anchors bottom space purposefully) */}
      <div className="shrink-0 border-t border-nv-border bg-nv-chrome/95 px-2.5 py-2 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-bold font-mono text-nv-ink truncate">
              {activeSymbol}
            </span>
            {activeQuote.vgmGrade && <GradeBadge grade={activeQuote.vgmGrade} />}
            {activeStock && (
              <span className="text-[10px] font-mono text-nv-ink-subtle">
                V:{activeStock.vGrade} G:{activeStock.gGrade} M:{activeStock.mGrade}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0 num">
            <span className="text-xs font-bold font-mono text-nv-ink">
              {activeQuote.last > 0 ? `₹${activeQuote.last.toFixed(2)}` : '—'}
            </span>
            <span
              className={`text-[10.5px] font-mono font-semibold ${
                activeQuote.chgPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
              }`}
            >
              {activeQuote.chgPct >= 0 ? '+' : ''}
              {activeQuote.chgPct.toFixed(2)}%
            </span>
          </div>
        </div>

        {activeStock && pos52wPct !== null && (
          <div className="space-y-0.5">
            <div className="flex items-center justify-between text-[9.5px] text-nv-ink-subtle font-mono num">
              <span>52W ₹{Math.round(activeStock.low52w)}</span>
              <span>{Math.round(pos52wPct)}%</span>
              <span>₹{Math.round(activeStock.high52w)}</span>
            </div>
            <div className="h-1 w-full rounded-full bg-nv-canvas border border-nv-border/60 relative overflow-hidden">
              <div
                className="h-full bg-nv-accent rounded-full"
                style={{ width: `${Math.max(4, Math.min(100, pos52wPct))}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-1.5 pt-0.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setRailTab('INTEL')}
              className="px-2 py-0.5 rounded bg-nv-surface hover:bg-nv-surface-hover border border-nv-border text-[10px] font-medium text-nv-ink-2 cursor-pointer"
            >
              Deep Intel
            </button>
            <button
              type="button"
              onClick={() => setRailTab('ALERTS')}
              className="px-2 py-0.5 rounded bg-nv-surface hover:bg-nv-surface-hover border border-nv-border text-[10px] font-medium text-nv-ink-2 cursor-pointer"
            >
              Set Alert
            </button>
          </div>
          {onInspectStock && activeStock && (
            <button
              type="button"
              onClick={() => onInspectStock(activeSymbol)}
              className="px-2 py-0.5 rounded bg-nv-accent/15 hover:bg-nv-accent/25 border border-nv-accent/35 text-[10px] font-semibold text-nv-accent cursor-pointer"
            >
              Full Research →
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
