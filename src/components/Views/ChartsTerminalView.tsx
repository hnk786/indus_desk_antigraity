import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BellRing,
  Camera,
  Check,
  ChevronDown,
  Code2,
  Columns2,
  Columns3,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  GitCompare,
  Grid2x2,
  Grid3x3,
  HelpCircle,
  Layers,
  LayoutGrid,
  Lock,
  Magnet,
  Maximize2,
  Minimize2,
  PanelLeft,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Rows2,
  Ruler,
  Save,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  TrendingUp,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import type {
  CalendarEvent,
  ChartIndicatorTemplate,
  ChartInterval,
  ChartLayoutMode,
  ChartPriceAlert,
  ChartScaleType,
  ChartStyleType,
  ChartWorkspaceState,
  IndicatorInstanceConfig,
  InstitutionalDeal,
  PortfolioModel,
  Reg30Disclosure,
  RrgQuadrant,
  SavedChartDrawing,
  SavedPineScript,
  StockMfOwnership,
  StockRecord,
  TapeInstrument,
  TechnicalScanRecord,
  WatchlistDailySnapshot,
  WatchlistFlagColor,
} from '../../types/market';
import { loadUserChartWorkspace, saveUserChartWorkspace } from '../../lib/firestoreRepo';
import { computeSectorRankings, formatInr, formatSignedPct } from '../../utils/analytics';
import { getDisplaySector } from '../../utils/stockDisplay';
import {
  buildNseSectorsWatchlistItems,
  buildSectorGroupedWatchlistItems,
  isNifty50Ticker,
  isNiftyFnoTicker,
} from '../../data/nseUniverses';
import {
  buildPlaybookContext,
  evaluateStrategyPlaybook,
  PLAYBOOK_BY_ID,
} from '../../utils/strategyPlaybooks';
import { GradeBadge } from '../ui/Badges';
import {
  BrokerChartPane,
  type BrokerChartPaneHandle,
  type DeskOverlayToggles,
} from '../Charts/BrokerChartPane';
import type { OiProfileDisplayMode } from '../Charts/chartOiOverlayUtils';
import { IndicatorSettingsModal } from '../Charts/IndicatorSettingsModal';
import {
  createIndicatorInstance,
  createVelaIndicatorInstance,
  formatIndicatorParamSummary,
  hydrateIndicatorConfigsFromTemplate,
  INDICATOR_BY_NAME,
  INDICATOR_CATALOG,
  MULTICHART_PRESETS,
  STARTER_INDICATOR_TEMPLATES,
  type IndicatorCatalogItem,
  type MultichartWorkspacePreset,
} from '../Charts/indicatorRegistry';
import { PineScriptModal } from '../Charts/PineScriptModal';
import {
  createLuxAlgoIndicatorInstance,
  LUXALGO_CATALOG_ITEMS,
} from '../Charts/luxalgoCatalog';
import { FnoContractPickerModal } from '../Charts/FnoContractPickerModal';
import { FnoQuickSwitchBar } from '../Charts/FnoQuickSwitchBar';
import {
  extractUnderlyingFromAnySymbol,
  formatCompactFnoSymbolLabel,
  isFnoContractSymbol,
  parseVirtualFnoSymbol,
} from '../../utils/liveTickBarUpdater';
import {
  ChartOrderTicketModal,
  type ChartOrderTicketSeed,
} from '../Charts/ChartOrderTicketModal';
import {
  DRAWING_TOOLS,
  type ChartMagnetMode,
  type DrawingToolDef,
} from '../Charts/drawingTools';
import { FloatingPopover } from '../Charts/FloatingPopover';
import type { ChartIntelSnapshot } from '../Charts/chartIntelEngine';
import { ALL_STRATEGIES } from '../../../server/engines/strategy';
import type { Signal, StrategyConfig } from '../../types/strategy';
import {
  buildStrategyChartStudies,
  evaluateStrategyOnWatchlistSymbols,
} from '../Charts/chartStrategyOverlay';
import { TradingViewLibraryHost } from '../Charts/TradingViewLibraryHost';
import { TradingViewWatchlist, type RightRailTab } from '../Charts/TradingViewWatchlist';
import { ALTRON_WATCHLIST_SCANNER_ID } from '../Charts/AltronHudOverlay';
import { GFS_WATCHLIST_SCANNER_ID } from '../Charts/GfsHudOverlay';
import {
  isAlertTriggered,
  pushSymbolDrawingSnapshot,
  redoSymbolDrawingHistory,
  undoSymbolDrawingHistory,
  type SymbolDrawingHistory,
} from '../Charts/chartPhase1Helpers';
import type { AltronWatchlistScanItem } from '../../../server/services/altronService';
import type { GfsWatchlistScanItem } from '../../../server/services/gfsService';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { liveTickStore } from '../../lib/liveTickStore';

interface ChartsTerminalViewProps {
  initialSymbol: string;
  initialStrategyId?: string | null;
  onConsumedInitialStrategy?: () => void;
  initialPatternRequest?: {
    seq: number;
    ticker: string;
    patternId?: string;
  } | null;
  onConsumedPatternRequest?: () => void;
  stocks: StockRecord[];
  tape: TapeInstrument[];
  portfolio: PortfolioModel;
  deals: InstitutionalDeal[];
  disclosures: Reg30Disclosure[];
  calendars: CalendarEvent[];
  stockMfOwnership: Record<string, StockMfOwnership>;
  watchlistSnapshots?: WatchlistDailySnapshot[];
  brokerConfig?: BrokerConfig;
  onStocksUpdated?: (nextStocks: StockRecord[]) => void;
  isDark: boolean;
  userEmail: string | null;
  onInspectStock: (ticker: string) => void;
  pendingWatchlistPush?: { id: string; name: string; tickers: string[] } | null;
  onConsumedWatchlistPush?: () => void;
  onDeployStrategyForward?: (strategyId: string, symbol: string) => void;
}

interface PaneConfig {
  id: string;
  symbol: string;
  interval: ChartInterval;
  range: string;
  mainConfigs: IndicatorInstanceConfig[];
  subConfigs: IndicatorInstanceConfig[];
}

interface PersistedMultichartState {
  layoutMode: ChartLayoutMode;
  activePaneIdx: number;
  syncSymbol: boolean;
  syncInterval: boolean;
  syncCrosshair: boolean;
  syncScroll: boolean;
  syncIndicators: boolean;
  syncDrawings?: boolean;
  panes: PaneConfig[];
}

const WORKSPACE_STORAGE_KEY = 'nv_chart_workspace_v1';
const MULTICHART_STORAGE_KEY = 'nv_chart_multichart_v2';
const DELETED_TEMPLATES_STORAGE_KEY = 'nv_chart_deleted_templates_v1';
const STARTER_TEMPLATE_IDS = new Set(STARTER_INDICATOR_TEMPLATES.map((t) => t.id));

interface DeletedTemplateEntry extends ChartIndicatorTemplate {
  deletedAtIso: string;
}

function loadDeletedTemplates(): DeletedTemplateEntry[] {
  try {
    const raw = localStorage.getItem(DELETED_TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (t): t is DeletedTemplateEntry =>
        Boolean(t) && typeof t === 'object' && typeof t.id === 'string' && typeof t.name === 'string'
    );
  } catch {
    return [];
  }
}

function persistDeletedTemplates(entries: DeletedTemplateEntry[]): void {
  try {
    localStorage.setItem(DELETED_TEMPLATES_STORAGE_KEY, JSON.stringify(entries.slice(0, 10)));
  } catch {
    // ignore storage quota errors
  }
}

const INDEX_SEARCH_ITEMS: Array<{ symbol: string; name: string; exchange: string }> = [
  { symbol: 'NIFTY 50', name: 'NSE Nifty 50 Benchmark Index', exchange: 'NSE' },
  { symbol: 'NIFTY 100', name: 'NSE Nifty 100 Index', exchange: 'NSE' },
  { symbol: 'NIFTY 200', name: 'NSE Nifty 200 Index', exchange: 'NSE' },
  { symbol: 'NIFTY 500', name: 'NSE Nifty 500 Broad Market Index', exchange: 'NSE' },
  { symbol: 'NIFTY MIDCAP 100', name: 'NSE Nifty Midcap 100 Index', exchange: 'NSE' },
  { symbol: 'NIFTY MIDCAP 50', name: 'NSE Nifty Midcap 50 Index', exchange: 'NSE' },
  { symbol: 'INDIA VIX', name: 'India Volatility Index', exchange: 'NSE' },
  { symbol: 'BANK NIFTY', name: 'NSE Nifty Bank Index', exchange: 'NSE' },
  { symbol: 'NIFTY FIN SERVICE', name: 'NSE Nifty Financial Services Index', exchange: 'NSE' },
  { symbol: 'NIFTY PSU BANK', name: 'NSE Nifty PSU Bank Index', exchange: 'NSE' },
  { symbol: 'NIFTY IT', name: 'NSE Nifty IT Index', exchange: 'NSE' },
  { symbol: 'NIFTY PHARMA', name: 'NSE Nifty Pharma Index', exchange: 'NSE' },
  { symbol: 'NIFTY AUTO', name: 'NSE Nifty Auto Index', exchange: 'NSE' },
  { symbol: 'NIFTY FMCG', name: 'NSE Nifty FMCG Index', exchange: 'NSE' },
  { symbol: 'NIFTY METAL', name: 'NSE Nifty Metal Index', exchange: 'NSE' },
  { symbol: 'NIFTY ENERGY', name: 'NSE Nifty Energy Index', exchange: 'NSE' },
  { symbol: 'NIFTY INFRA', name: 'NSE Nifty Infrastructure Index', exchange: 'NSE' },
  { symbol: 'NIFTY REALTY', name: 'NSE Nifty Realty Index', exchange: 'NSE' },
  { symbol: 'NIFTY PSE', name: 'NSE Nifty PSE Index', exchange: 'NSE' },
  { symbol: 'NIFTY CONSUMPTION', name: 'NSE Nifty India Consumption Index', exchange: 'NSE' },
  { symbol: 'NIFTY MNC', name: 'NSE Nifty MNC Index', exchange: 'NSE' },
  { symbol: 'SENSEX', name: 'BSE Sensex 30 Index', exchange: 'BSE' },
  { symbol: 'USD/INR', name: 'US Dollar / Indian Rupee Spot', exchange: 'FX' },
  { symbol: 'BRENT', name: 'ICE Brent Crude Oil Futures', exchange: 'ICE' },
  { symbol: 'GOLD', name: 'COMEX Gold Futures Reference', exchange: 'COMEX' },
];

const PINNED_INTERVALS = new Set<ChartInterval>(['5m', '15m', '1h', '1d', '1w']);

const INTERVAL_BUTTONS: Array<{ id: ChartInterval; label: string; defaultRange: string }> = [
  { id: '1m', label: '1m', defaultRange: '5d' },
  { id: '3m', label: '3m', defaultRange: '5d' },
  { id: '5m', label: '5m', defaultRange: '1mo' },
  { id: '15m', label: '15m', defaultRange: '1mo' },
  { id: '30m', label: '30m', defaultRange: '3mo' },
  { id: '75m', label: '75m', defaultRange: '1mo' },
  { id: '1h', label: '1H', defaultRange: '3mo' },
  { id: '2h', label: '2H', defaultRange: '3mo' },
  { id: '4h', label: '4H', defaultRange: '6mo' },
  { id: '1d', label: '1D', defaultRange: '1y' },
  { id: '1w', label: '1W', defaultRange: '5y' },
  { id: '1M', label: '1M', defaultRange: 'max' },
];

const RANGE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: '5d', label: '5D' },
  { id: '1mo', label: '1M' },
  { id: '3mo', label: '3M' },
  { id: '6mo', label: '6M' },
  { id: '1y', label: '1Y' },
  { id: '2y', label: '2Y' },
  { id: '5y', label: '5Y' },
  { id: 'max', label: 'ALL' },
];

const CHART_STYLE_OPTIONS: Array<{ id: ChartStyleType; label: string }> = [
  { id: 'candle_solid', label: 'Candles' },
  { id: 'candle_stroke', label: 'Hollow Candles' },
  { id: 'heikin_ashi', label: 'Heikin-Ashi' },
  { id: 'ohlc', label: 'OHLC Bars' },
  { id: 'area', label: 'Area' },
  { id: 'line', label: 'Line' },
];

const FLAG_CYCLE: Array<WatchlistFlagColor | null> = [
  'red',
  'orange',
  'yellow',
  'green',
  'cyan',
  'blue',
  'purple',
  null,
];

function buildDefaultPane(
  id: string,
  symbol: string,
  interval: ChartInterval = '1d',
  range = '1y',
  mainNames: string[] = ['EMA'],
  subNames: string[] = ['VOL', 'RSI', 'RS_NIFTY']
): PaneConfig {
  return {
    id,
    symbol,
    interval,
    range,
    mainConfigs: mainNames.map((n) => createIndicatorInstance(n)),
    subConfigs: subNames.map((n) => createIndicatorInstance(n)),
  };
}

interface ChartLayoutOptionDef {
  id: ChartLayoutMode;
  label: string;
  title: string;
  panes: number;
  group: '1–2' | '3' | '4' | '6–8';
  rects: Array<[number, number, number, number]>; // [x, y, w, h] in 24x16 viewBox
}

const CHART_LAYOUT_OPTIONS: ChartLayoutOptionDef[] = [
  { id: '1x1', label: '1x1', title: 'Single Chart', panes: 1, group: '1–2', rects: [[1, 1, 22, 14]] },
  { id: '1x2', label: '1x2', title: '2 Columns (Side by Side)', panes: 2, group: '1–2', rects: [[1, 1, 10, 14], [13, 1, 10, 14]] },
  { id: '2x1', label: '2x1', title: '2 Rows (Stacked)', panes: 2, group: '1–2', rects: [[1, 1, 22, 6], [1, 9, 22, 6]] },

  { id: '1x3', label: '1x3', title: '3 Columns', panes: 3, group: '3', rects: [[1, 1, 6, 14], [9, 1, 6, 14], [17, 1, 6, 14]] },
  { id: '3x1', label: '3x1', title: '3 Rows', panes: 3, group: '3', rects: [[1, 1, 22, 3.6], [1, 6.2, 22, 3.6], [1, 11.4, 22, 3.6]] },
  { id: '1+2', label: '1+2', title: '1 Left Hero + 2 Right', panes: 3, group: '3', rects: [[1, 1, 10.5, 14], [13, 1, 10, 6.2], [13, 8.8, 10, 6.2]] },
  { id: '2+1', label: '2+1', title: '2 Left + 1 Right Hero', panes: 3, group: '3', rects: [[1, 1, 10, 6.2], [1, 8.8, 10, 6.2], [12.5, 1, 10.5, 14]] },
  { id: '1+2h', label: '1+2H', title: '1 Top Wide + 2 Bottom', panes: 3, group: '3', rects: [[1, 1, 22, 6.2], [1, 8.8, 10.2, 6.2], [12.8, 8.8, 10.2, 6.2]] },
  { id: '2h+1', label: '2H+1', title: '2 Top + 1 Bottom Wide', panes: 3, group: '3', rects: [[1, 1, 10.2, 6.2], [12.8, 1, 10.2, 6.2], [1, 8.8, 22, 6.2]] },

  { id: '2x2', label: '2x2', title: '4-Chart Quad Grid', panes: 4, group: '4', rects: [[1, 1, 10.2, 6.2], [12.8, 1, 10.2, 6.2], [1, 8.8, 10.2, 6.2], [12.8, 8.8, 10.2, 6.2]] },
  { id: '1x4', label: '1x4', title: '4 Equal Columns', panes: 4, group: '4', rects: [[1, 1, 4.4, 14], [6.8, 1, 4.4, 14], [12.6, 1, 4.4, 14], [18.4, 1, 4.6, 14]] },
  { id: '1+3', label: '1+3', title: '1 Left Hero + 3 Right Stack', panes: 4, group: '4', rects: [[1, 1, 10.5, 14], [13, 1, 10, 3.6], [13, 6.2, 10, 3.6], [13, 11.4, 10, 3.6]] },
  { id: '1+3h', label: '1+3H', title: '1 Top Wide + 3 Bottom', panes: 4, group: '4', rects: [[1, 1, 22, 6.2], [1, 8.8, 6.2, 6.2], [8.9, 8.8, 6.2, 6.2], [16.8, 8.8, 6.2, 6.2]] },

  { id: '2x3', label: '2x3', title: '6-Chart Matrix (3×2)', panes: 6, group: '6–8', rects: [[1, 1, 6.2, 6.2], [8.9, 1, 6.2, 6.2], [16.8, 1, 6.2, 6.2], [1, 8.8, 6.2, 6.2], [8.9, 8.8, 6.2, 6.2], [16.8, 8.8, 6.2, 6.2]] },
  { id: '3x2', label: '3x2', title: '6-Chart Matrix (2×3)', panes: 6, group: '6–8', rects: [[1, 1, 10.2, 3.6], [12.8, 1, 10.2, 3.6], [1, 6.2, 10.2, 3.6], [12.8, 6.2, 10.2, 3.6], [1, 11.4, 10.2, 3.6], [12.8, 11.4, 10.2, 3.6]] },
  { id: '2x4', label: '2x4', title: '8-Chart Matrix (4×2)', panes: 8, group: '6–8', rects: [[1, 1, 4.4, 6.2], [6.8, 1, 4.4, 6.2], [12.6, 1, 4.4, 6.2], [18.4, 1, 4.6, 6.2], [1, 8.8, 4.4, 6.2], [6.8, 8.8, 4.4, 6.2], [12.6, 8.8, 4.4, 6.2], [18.4, 8.8, 4.6, 6.2]] },
  { id: '4x2', label: '4x2', title: '8-Chart Matrix (2×4)', panes: 8, group: '6–8', rects: [[1, 1, 10.2, 2.3], [12.8, 1, 10.2, 2.3], [1, 4.7, 10.2, 2.3], [12.8, 4.7, 10.2, 2.3], [1, 8.4, 10.2, 2.3], [12.8, 8.4, 10.2, 2.3], [1, 12.1, 10.2, 2.3], [12.8, 12.1, 10.2, 2.3]] },
];

const CHART_LAYOUT_BY_ID = new Map(CHART_LAYOUT_OPTIONS.map((o) => [o.id, o]));

function buildDefaultMultichartState(initialSymbol: string): PersistedMultichartState {
  return {
    layoutMode: '1x1',
    activePaneIdx: 0,
    syncSymbol: false,
    syncInterval: true,
    syncCrosshair: true,
    syncScroll: false,
    syncIndicators: false, // Independent per-pane by default
    syncDrawings: true,
    panes: [
      buildDefaultPane('pane_0', initialSymbol || 'RELIANCE', '1d', '1y', [], ['VOL']),
      buildDefaultPane('pane_1', 'NIFTY 50', '1d', '1y', [], ['VOL']),
      buildDefaultPane('pane_2', 'HDFCBANK', '1d', '1y', [], ['VOL']),
      buildDefaultPane('pane_3', 'TCS', '1d', '1y', [], ['VOL']),
      buildDefaultPane('pane_4', 'ICICIBANK', '1d', '1y', [], ['VOL']),
      buildDefaultPane('pane_5', 'INFY', '1d', '1y', [], ['VOL']),
      buildDefaultPane('pane_6', 'SBIN', '1d', '1y', [], ['VOL']),
      buildDefaultPane('pane_7', 'BHARTIARTL', '1d', '1y', [], ['VOL']),
    ],
  };
}

function loadMultichartState(initialSymbol: string): PersistedMultichartState {
  const fallback = buildDefaultMultichartState(initialSymbol);
  try {
    const raw = localStorage.getItem(MULTICHART_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedMultichartState>;
    const validLayouts = CHART_LAYOUT_OPTIONS.map((o) => o.id);
    const layoutMode = validLayouts.includes(parsed.layoutMode as ChartLayoutMode)
      ? (parsed.layoutMode as ChartLayoutMode)
      : '1x1';
    const panes = Array.isArray(parsed.panes) && parsed.panes.length >= 1
      ? fallback.panes.map((def, idx) => {
          const saved = parsed.panes?.[idx];
          if (!saved) return def;
          return {
            id: def.id,
            symbol: typeof saved.symbol === 'string' && saved.symbol ? saved.symbol : def.symbol,
            interval: saved.interval ?? def.interval,
            range: saved.range ?? def.range,
            mainConfigs: Array.isArray(saved.mainConfigs) ? saved.mainConfigs : def.mainConfigs,
            subConfigs: Array.isArray(saved.subConfigs) ? saved.subConfigs : def.subConfigs,
          };
        })
      : fallback.panes;
    if (initialSymbol) {
      panes[0] = { ...panes[0], symbol: initialSymbol.toUpperCase() };
    }
    return {
      layoutMode,
      activePaneIdx: typeof parsed.activePaneIdx === 'number' ? parsed.activePaneIdx : 0,
      syncSymbol: Boolean(parsed.syncSymbol),
      syncInterval: parsed.syncInterval !== undefined ? Boolean(parsed.syncInterval) : true,
      syncCrosshair: parsed.syncCrosshair !== undefined ? Boolean(parsed.syncCrosshair) : true,
      syncScroll: Boolean(parsed.syncScroll),
      syncIndicators: Boolean(parsed.syncIndicators), // Independent per pane by default
      syncDrawings: parsed.syncDrawings !== undefined ? Boolean(parsed.syncDrawings) : true,
      panes,
    };
  } catch {
    return fallback;
  }
}

function mergeTemplatesWithStarters(saved: ChartIndicatorTemplate[] | undefined): ChartIndicatorTemplate[] {
  const list = Array.isArray(saved) ? saved : [];
  const customOnly: ChartIndicatorTemplate[] = [];
  const savedById = new Map<string, ChartIndicatorTemplate>();
  for (const tpl of list) {
    if (!tpl || typeof tpl.id !== 'string') continue;
    savedById.set(tpl.id, tpl);
    if (!STARTER_TEMPLATE_IDS.has(tpl.id)) {
      customOnly.push(tpl);
    }
  }
  const startersRestored = STARTER_INDICATOR_TEMPLATES.map((starter) => {
    const existing = savedById.get(starter.id);
    if (existing && Array.isArray(existing.mainConfigs) && existing.mainConfigs.length > 0) {
      return existing;
    }
    return starter;
  });
  return [...customOnly.slice(0, 12), ...startersRestored].slice(0, 20);
}

function buildDefaultWorkspace(stocks: StockRecord[]): ChartWorkspaceState {
  const nowIso = new Date().toISOString();
  const topVgm = [...stocks]
    .filter((s) => s.vgmGrade === 'A')
    .sort((a, b) => b.vgmScore - a.vgmScore)
    .slice(0, 8)
    .map((s) => s.ticker);

  const fallbackHeavy = ['RELIANCE', 'HDFCBANK', 'ICICIBANK', 'TCS', 'INFY', 'BHARTIARTL', 'LT', 'SBIN'];
  const heavySet = new Set(fallbackHeavy);
  const vgmExtras = topVgm.filter((t) => !heavySet.has(t));

  return {
    activeWatchlistId: 'wl_nifty_core',
    watchlists: [
      {
        id: 'wl_nifty_core',
        name: 'Nifty 50 Core',
        updatedAtIso: nowIso,
        items: [
          { id: 'sec_indices', kind: 'SECTION', sectionTitle: 'INDICES & MACRO', collapsed: false },
          { id: 'sym_nifty50', kind: 'SYMBOL', symbol: 'NIFTY 50' },
          { id: 'sym_banknifty', kind: 'SYMBOL', symbol: 'BANK NIFTY' },
          { id: 'sym_indiavix', kind: 'SYMBOL', symbol: 'INDIA VIX' },
          { id: 'sec_heavy', kind: 'SECTION', sectionTitle: 'NIFTY HEAVYWEIGHTS', collapsed: false },
          ...fallbackHeavy.map((sym) => ({
            id: `sym_${sym.toLowerCase()}`,
            kind: 'SYMBOL' as const,
            symbol: sym,
          })),
          ...(vgmExtras.length > 0
            ? [
                { id: 'sec_vgm_a', kind: 'SECTION' as const, sectionTitle: 'VGM GRADE A LEADERS', collapsed: false },
                ...vgmExtras.map((sym) => ({
                  id: `sym_vgm_${sym.toLowerCase()}`,
                  kind: 'SYMBOL' as const,
                  symbol: sym,
                })),
              ]
            : []),
        ],
      },
    ],
    flags: {
      RELIANCE: 'blue',
      HDFCBANK: 'green',
      TCS: 'cyan',
    },
    tickerNotes: {},
    alerts: [],
    templates: STARTER_INDICATOR_TEMPLATES,
    drawingsBySymbol: {},
    visibleColumns: ['last', 'chgPct', 'vgm'],
    updatedAtIso: nowIso,
  };
}

function loadLocalWorkspace(stocks: StockRecord[]): ChartWorkspaceState {
  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ChartWorkspaceState;
      if (parsed && Array.isArray(parsed.watchlists) && parsed.watchlists.length > 0) {
        return {
          ...buildDefaultWorkspace(stocks),
          ...parsed,
          templates: mergeTemplatesWithStarters(parsed.templates),
          visibleColumns:
            Array.isArray(parsed.visibleColumns) && parsed.visibleColumns.length > 0
              ? parsed.visibleColumns
              : ['last', 'chgPct', 'vgm'],
        };
      }
    }
  } catch {
    // ignore corrupted localStorage
  }
  return buildDefaultWorkspace(stocks);
}

export const ChartsTerminalView: React.FC<ChartsTerminalViewProps> = ({
  initialSymbol,
  initialStrategyId = null,
  onConsumedInitialStrategy,
  initialPatternRequest = null,
  onConsumedPatternRequest,
  stocks,
  tape,
  portfolio,
  deals,
  disclosures,
  calendars,
  stockMfOwnership,
  watchlistSnapshots = [],
  brokerConfig,
  onStocksUpdated,
  isDark,
  userEmail,
  onInspectStock,
  pendingWatchlistPush,
  onConsumedWatchlistPush,
  onDeployStrategyForward,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const paneRefs = useRef<Record<string, BrokerChartPaneHandle | null>>({});
  const styleBtnRef = useRef<HTMLButtonElement | null>(null);
  const tfBtnRef = useRef<HTMLButtonElement | null>(null);
  const overlayBtnRef = useRef<HTMLButtonElement | null>(null);
  const layoutBtnRef = useRef<HTMLButtonElement | null>(null);
  const toolsBtnRef = useRef<HTMLButtonElement | null>(null);
  const shortcutsBtnRef = useRef<HTMLButtonElement | null>(null);
  const toolGroupBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Workspace state (watchlists, flags, alerts, templates, drawings, notes)
  const [workspace, setWorkspace] = useState<ChartWorkspaceState>(() => loadLocalWorkspace(stocks));
  const workspaceHydratedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);

  // Engine switcher: Vela Pro Canvas vs Official TradingView Library Host
  const [chartEngine, setChartEngine] = useState<'VELA_PRO' | 'TRADINGVIEW_UDF'>('VELA_PRO');

  // Multi-chart layout, sync controls & independent per-pane studies
  const [initialMc] = useState<PersistedMultichartState>(() => loadMultichartState(initialSymbol));
  const [layoutMode, setLayoutMode] = useState<ChartLayoutMode>(initialMc.layoutMode);
  const [activePaneIdx, setActivePaneIdx] = useState<number>(initialMc.activePaneIdx);
  const [maximizedPaneId, setMaximizedPaneId] = useState<string | null>(null);
  const [syncSymbol, setSyncSymbol] = useState<boolean>(initialMc.syncSymbol);
  const [syncInterval, setSyncInterval] = useState<boolean>(initialMc.syncInterval);
  const [syncCrosshair, setSyncCrosshair] = useState<boolean>(initialMc.syncCrosshair);
  const [syncScroll, setSyncScroll] = useState<boolean>(initialMc.syncScroll);
  const [syncIndicators, setSyncIndicators] = useState<boolean>(initialMc.syncIndicators);
  const [syncDrawings, setSyncDrawings] = useState<boolean>(initialMc.syncDrawings ?? true);
  const [panes, setPanes] = useState<PaneConfig[]>(initialMc.panes);

  // Phase 1: Drawing Undo/Redo History & Live Alert Toast Banner
  const drawingHistoryRef = useRef<Record<string, SymbolDrawingHistory>>({});
  const [historyRevision, setHistoryRevision] = useState(0);
  const notifiedAlertIdsRef = useRef<Set<string>>(new Set());
  const [chartToast, setChartToast] = useState<{
    id: string;
    title: string;
    detail?: string;
    tone: 'positive' | 'warn' | 'info';
  } | null>(null);
  const showChartToast = useCallback(
    (title: string, detail?: string, tone: 'positive' | 'warn' | 'info' = 'info') => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setChartToast({ id, title, detail, tone });
    },
    []
  );

  useEffect(() => {
    if (!chartToast) return;
    const t = window.setTimeout(() => {
      setChartToast((cur) => (cur?.id === chartToast.id ? null : cur));
    }, 5200);
    return () => window.clearTimeout(t);
  }, [chartToast]);

  // Chart display & study state
  const [chartStyle, setChartStyle] = useState<ChartStyleType>('candle_solid');
  const [scaleType, setScaleType] = useState<ChartScaleType>('normal');
  const [compareSymbol, setCompareSymbol] = useState<string | null>(null);
  const [editingIndicatorId, setEditingIndicatorId] = useState<string | null>(null);
  const [deskOverlays, setDeskOverlays] = useState<DeskOverlayToggles>({
    showDcfTargets: false,
    show52wAndDma: false,
    showEventMarkers: false,
    showAutoSR: false,
    showPatterns: false,
    showVolumeProfile: false,
    showSessionBreaks: false,
    showOiSrLevels: false,
    showOiProfile: false,
    oiProfileMode: 'TOTAL_OI',
    showOiWriterRange: true,
  });
  const [focusedPatternIdByPane, setFocusedPatternIdByPane] = useState<Record<string, string | null>>({});
  const lastConsumedPatternSeqRef = useRef<number | null>(null);
  const [activeChartIntel, setActiveChartIntel] = useState<ChartIntelSnapshot | null>(null);
  const [requestedRightTab, setRequestedRightTab] = useState<{
    tab: RightRailTab;
    seq: number;
  } | null>(null);
  const [activeRightTab, setActiveRightTab] = useState<RightRailTab>('WATCHLIST');
  const [screenerMatchedSymbols, setScreenerMatchedSymbols] = useState<string[]>([]);
  const [smartFnoOnly, setSmartFnoOnly] = useState(false);
  const [feedSyncInterval, setFeedSyncInterval] = useState<'OFF' | '15s' | '30s' | '1m' | '15m'>('15s');
  const stocksRef = useRef(stocks);
  stocksRef.current = stocks;
  const brokerConfigRef = useRef(brokerConfig);
  brokerConfigRef.current = brokerConfig;

  // Background feed poller respecting Fyers Standard Plan limits without restarting on stock updates
  useEffect(() => {
    if (feedSyncInterval === 'OFF') return;
    const ms =
      feedSyncInterval === '15s'
        ? 15000
        : feedSyncInterval === '30s'
        ? 30000
        : feedSyncInterval === '1m'
        ? 60000
        : 15 * 60 * 1000;
    const timer = setInterval(() => {
      const cfg = brokerConfigRef.current;
      const hasBroker = Boolean(cfg?.accessToken);
      // When Fyers WebSocket is actively delivering live ticks, skip aggressive 15s/30s REST polling
      if (hasBroker && ms < 60_000 && liveTickStore.hasRecentTicks(30_000)) {
        return;
      }

      const currentStocks = stocksRef.current;
      const endpoint = hasBroker ? '/api/momentum/sync-intraday' : '/api/market-snapshot';
      const body = hasBroker
        ? JSON.stringify({
            brokerConfig: cfg,
            tickers: currentStocks.slice(0, 100).map((s) => s.ticker),
          })
        : undefined;

      fetch(endpoint, {
        method: hasBroker ? 'POST' : 'GET',
        headers: hasBroker ? { 'Content-Type': 'application/json' } : undefined,
        body,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && data.stocks && typeof onStocksUpdated === 'function') {
            onStocksUpdated(data.stocks);
          }
        })
        .catch(() => {});
    }, ms);
    return () => clearInterval(timer);
  }, [feedSyncInterval, onStocksUpdated, brokerConfig?.accessToken]);

  // Persist multichart layout + per-pane configurations cleanly
  useEffect(() => {
    try {
      const stateToSave: PersistedMultichartState = {
        layoutMode,
        activePaneIdx,
        syncSymbol,
        syncInterval,
        syncCrosshair,
        syncScroll,
        syncIndicators,
        syncDrawings,
        panes,
      };
      localStorage.setItem(MULTICHART_STORAGE_KEY, JSON.stringify(stateToSave));
    } catch {
      // ignore quota error
    }
  }, [layoutMode, activePaneIdx, syncSymbol, syncInterval, syncCrosshair, syncScroll, syncIndicators, syncDrawings, panes]);

  // Drawing rail state
  const [activeDrawingTool, setActiveDrawingTool] = useState<string | null>(null);
  const [lastToolByGroup, setLastToolByGroup] = useState<Record<DrawingToolDef['group'], string>>({
    LINES: 'segment',
    CHANNELS_FIB: 'fibonacciLine',
    MEASURE_RR: 'longPosition',
    SHAPES: 'rectBox',
  });
  const [openToolGroup, setOpenToolGroup] = useState<DrawingToolDef['group'] | null>(null);
  const [magnetMode, setMagnetMode] = useState<ChartMagnetMode>('normal');
  const [stayInDrawingMode, setStayInDrawingMode] = useState(false);
  const [drawingsLocked, setDrawingsLocked] = useState(false);
  const [drawingsVisible, setDrawingsVisible] = useState(true);

  // Replay & UI panels
  const [replayEnabled, setReplayEnabled] = useState(false);
  const [watchlistOpen, setWatchlistOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('nv_chart_rail_open_v1') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('nv_chart_rail_open_v1', watchlistOpen ? '1' : '0');
    } catch {}
  }, [watchlistOpen]);
  const [zenMode, setZenMode] = useState(false);
  const [fnoBarOpen, setFnoBarOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const nativeFullscreenActiveRef = useRef(false);

  // Modals / Popovers
  const [symbolModalOpen, setSymbolModalOpen] = useState(false);
  const [symbolQuery, setSymbolQuery] = useState('');
  const [indicatorModalOpen, setIndicatorModalOpen] = useState(false);
  const [pineModalOpen, setPineModalOpen] = useState(false);
  const [fnoModalOpen, setFnoModalOpen] = useState(false);
  const [orderTicketSeed, setOrderTicketSeed] = useState<ChartOrderTicketSeed | null>(null);
  const [velaCatalog, setVelaCatalog] = useState<IndicatorCatalogItem[]>([]);
  const [savedPineScripts, setSavedPineScripts] = useState<SavedPineScript[]>(() => {
    try {
      const raw = localStorage.getItem('nv_pine_scripts_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });
  useEffect(() => {
    try {
      localStorage.setItem('nv_pine_scripts_v1', JSON.stringify(savedPineScripts));
    } catch {}
  }, [savedPineScripts]);
  const combinedCatalogLookup = useMemo(() => {
    const map = new Map<string, IndicatorCatalogItem>(INDICATOR_BY_NAME);
    for (const item of LUXALGO_CATALOG_ITEMS) {
      map.set(item.name, item);
    }
    for (const item of velaCatalog) {
      map.set(item.name, item);
    }
    return map;
  }, [velaCatalog]);
  const [indicatorQuery, setIndicatorQuery] = useState('');
  const [newTemplateName, setNewTemplateName] = useState('');
  const [deletedTemplates, setDeletedTemplates] = useState<DeletedTemplateEntry[]>(() => loadDeletedTemplates());
  const [lastDeletedTemplate, setLastDeletedTemplate] = useState<DeletedTemplateEntry | null>(null);
  const [showDeletedTemplates, setShowDeletedTemplates] = useState(false);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [compareQuery, setCompareQuery] = useState('');
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [tfMenuOpen, setTfMenuOpen] = useState(false);
  const [overlayMenuOpen, setOverlayMenuOpen] = useState(false);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // 20-Strategy & Altron Live Watchlist / Chart Overlay state
  const [activeStrategyId, setActiveStrategyId] = useState<string | null>(null);
  const [strategyMatchFilterOnly, setStrategyMatchFilterOnly] = useState(false);
  const [techRecords, setTechRecords] = useState<Record<string, TechnicalScanRecord>>({});
  const [isStrategyScanning, setIsStrategyScanning] = useState(false);
  const [altronScanItems, setAltronScanItems] = useState<Record<string, AltronWatchlistScanItem>>({});
  const [isAltronScanning, setIsAltronScanning] = useState(false);
  const [gfsScanItems, setGfsScanItems] = useState<Record<string, GfsWatchlistScanItem>>({});
  const [isGfsScanning, setIsGfsScanning] = useState(false);
  const scannedTickersRef = useRef<Set<string>>(new Set());
  const preStrategyPanesRef = useRef<
    Array<{
      id: string;
      interval: ChartInterval;
      range: string;
      mainConfigs: IndicatorInstanceConfig[];
      subConfigs: IndicatorInstanceConfig[];
    }> | null
  >(null);

  const stockMap = useMemo(() => new Map(stocks.map((s) => [s.ticker.toUpperCase(), s])), [stocks]);

  const visiblePaneCount = CHART_LAYOUT_BY_ID.get(layoutMode)?.panes ?? 1;
  const safeActiveIdx = Math.min(activePaneIdx, visiblePaneCount - 1);
  const activePane = panes[safeActiveIdx] ?? panes[0];
  const activeSymbol = activePane.symbol;
  const activeUnderlying = useMemo(
    () => extractUnderlyingFromAnySymbol(activeSymbol),
    [activeSymbol]
  );
  const activeStock =
    stockMap.get(activeSymbol.toUpperCase()) ?? stockMap.get(activeUnderlying) ?? null;
  const editingIndicatorInstance = useMemo(() => {
    if (!editingIndicatorId) return null;
    return (
      activePane.mainConfigs.find((c) => c.id === editingIndicatorId || c.name === editingIndicatorId) ??
      activePane.subConfigs.find((c) => c.id === editingIndicatorId || c.name === editingIndicatorId) ??
      null
    );
  }, [activePane.mainConfigs, activePane.subConfigs, editingIndicatorId]);

  // Hydrate VGM Grade A leaders into default watchlist if stocks arrived after first mount
  useEffect(() => {
    if (stocks.length === 0) return;
    setWorkspace((prev) => {
      const hasVgmSection = prev.watchlists.some(
        (w) => w.id === 'wl_nifty_core' && w.items.some((i) => i.id === 'sec_vgm_a')
      );
      if (hasVgmSection) return prev;
      const coreWl = prev.watchlists.find((w) => w.id === 'wl_nifty_core');
      if (!coreWl || coreWl.items.length > 15) return prev;
      const existingSyms = new Set(coreWl.items.map((i) => i.symbol?.toUpperCase()));
      const topVgm = [...stocks]
        .filter((s) => s.vgmGrade === 'A' && !existingSyms.has(s.ticker.toUpperCase()))
        .sort((a, b) => b.vgmScore - a.vgmScore)
        .slice(0, 6);
      if (topVgm.length === 0) return prev;
      return {
        ...prev,
        watchlists: prev.watchlists.map((w) =>
          w.id === 'wl_nifty_core'
            ? {
                ...w,
                items: [
                  ...w.items,
                  { id: 'sec_vgm_a', kind: 'SECTION', sectionTitle: 'VGM GRADE A LEADERS', collapsed: false },
                  ...topVgm.map((s) => ({
                    id: `sym_vgm_${s.ticker.toLowerCase()}`,
                    kind: 'SYMBOL' as const,
                    symbol: s.ticker,
                  })),
                ],
              }
            : w
        ),
      };
    });
  }, [stocks]);

  // Sync incoming initialSymbol prop (e.g. from "Open in Charts" across the app)
  const prevInitialRef = useRef(initialSymbol);
  useEffect(() => {
    if (!initialSymbol) return;
    if (initialSymbol !== prevInitialRef.current) {
      prevInitialRef.current = initialSymbol;
      setPanes((prev) =>
        prev.map((p, idx) =>
          syncSymbol || idx === safeActiveIdx ? { ...p, symbol: initialSymbol.toUpperCase() } : p
        )
      );
    }
  }, [initialSymbol, safeActiveIdx, syncSymbol]);

  // Consume incoming Pattern Screener launch request: switch pane to 1D / 1Y, enable Pattern Overlay, and focus patternId
  useEffect(() => {
    if (!initialPatternRequest) return;
    if (lastConsumedPatternSeqRef.current === initialPatternRequest.seq) return;
    lastConsumedPatternSeqRef.current = initialPatternRequest.seq;

    const targetSym = initialPatternRequest.ticker.trim().toUpperCase();
    prevInitialRef.current = targetSym;
    setPanes((prev) =>
      prev.map((p, idx) =>
        syncSymbol || idx === safeActiveIdx
          ? {
              ...p,
              symbol: targetSym,
              interval: '1d' as ChartInterval,
              range: '1y',
            }
          : p
      )
    );
    setDeskOverlays((prev) => ({ ...prev, showPatterns: true }));
    const targetPaneId = panes[safeActiveIdx]?.id ?? panes[0]?.id;
    if (targetPaneId) {
      setFocusedPatternIdByPane((prev) => ({
        ...prev,
        [targetPaneId]: initialPatternRequest.patternId ?? null,
      }));
    }
    showChartToast(
      `${targetSym} Pattern Overlay`,
      'Showing all auto-detected 1D / 1Y structural patterns on chart',
      'info'
    );
    onConsumedPatternRequest?.();
  }, [
    initialPatternRequest,
    onConsumedPatternRequest,
    panes,
    safeActiveIdx,
    showChartToast,
    syncSymbol,
  ]);

  const handleSelectStrategyId = useCallback(
    (nextStrategyId: string | null) => {
      if (!nextStrategyId) {
        setActiveStrategyId(null);
        const saved = preStrategyPanesRef.current;
        if (saved) {
          preStrategyPanesRef.current = null;
          setPanes((prev) =>
            prev.map((p) => {
              const old = saved.find((s) => s.id === p.id);
              return old
                ? {
                    ...p,
                    interval: old.interval,
                    range: old.range,
                    mainConfigs: old.mainConfigs,
                    subConfigs: old.subConfigs,
                  }
                : p;
            })
          );
        }
        return;
      }

      const cloneConfig = (c: IndicatorInstanceConfig): IndicatorInstanceConfig => ({
        ...c,
        params: { ...c.params },
        levels: c.levels ? { ...c.levels } : undefined,
        colors: c.colors ? [...c.colors] : undefined,
      });

      if (nextStrategyId === ALTRON_WATCHLIST_SCANNER_ID) {
        setActiveStrategyId(ALTRON_WATCHLIST_SCANNER_ID);
        const altronTpl =
          STARTER_INDICATOR_TEMPLATES.find((t) => t.id === 'tpl_altron_overlay') ?? null;
        const hydrated = altronTpl
          ? hydrateIndicatorConfigsFromTemplate(altronTpl)
          : {
              mainConfigs: [createIndicatorInstance('ALTRON')],
              subConfigs: [createIndicatorInstance('VOL')],
            };
        setPanes((prev) => {
          if (!preStrategyPanesRef.current) {
            preStrategyPanesRef.current = prev.map((p) => ({
              id: p.id,
              interval: p.interval,
              range: p.range,
              mainConfigs: p.mainConfigs.map(cloneConfig),
              subConfigs: p.subConfigs.map(cloneConfig),
            }));
          }
          return prev.map((p, idx) =>
            idx < visiblePaneCount || syncIndicators
              ? {
                  ...p,
                  interval: '15m' as ChartInterval,
                  range: '1mo',
                  mainConfigs: hydrated.mainConfigs.map((c) => ({
                    ...cloneConfig(c),
                    id: `${c.id}_altron_p${idx}`,
                  })),
                  subConfigs: hydrated.subConfigs.map((c) => ({
                    ...cloneConfig(c),
                    id: `${c.id}_altron_p${idx}`,
                  })),
                }
              : p
          );
        });
        return;
      }

      if (nextStrategyId === GFS_WATCHLIST_SCANNER_ID) {
        setActiveStrategyId(GFS_WATCHLIST_SCANNER_ID);
        const gfsTpl =
          STARTER_INDICATOR_TEMPLATES.find((t) => t.id === 'tpl_gfs_rsi_overlay') ?? null;
        const hydrated = gfsTpl
          ? hydrateIndicatorConfigsFromTemplate(gfsTpl)
          : {
              mainConfigs: [createIndicatorInstance('GFS')],
              subConfigs: [createIndicatorInstance('RSI'), createIndicatorInstance('VOL')],
            };
        setPanes((prev) => {
          if (!preStrategyPanesRef.current) {
            preStrategyPanesRef.current = prev.map((p) => ({
              id: p.id,
              interval: p.interval,
              range: p.range,
              mainConfigs: p.mainConfigs.map(cloneConfig),
              subConfigs: p.subConfigs.map(cloneConfig),
            }));
          }
          return prev.map((p, idx) =>
            idx < visiblePaneCount || syncIndicators
              ? {
                  ...p,
                  interval: '1d' as ChartInterval,
                  range: '1y',
                  mainConfigs: hydrated.mainConfigs.map((c) => ({
                    ...cloneConfig(c),
                    id: `${c.id}_gfs_p${idx}`,
                  })),
                  subConfigs: hydrated.subConfigs.map((c) => ({
                    ...cloneConfig(c),
                    id: `${c.id}_gfs_p${idx}`,
                  })),
                }
              : p
          );
        });
        return;
      }

      if (nextStrategyId === 'HILEGA_MILEGA') {
        setActiveStrategyId(null);
        const hmTpl =
          STARTER_INDICATOR_TEMPLATES.find((t) => t.id === 'tpl_hilega_milega_early') ?? null;
        const hydrated = hmTpl
          ? hydrateIndicatorConfigsFromTemplate(hmTpl)
          : {
              mainConfigs: [createIndicatorInstance('HILEGA_MILEGA_OVERLAY')],
              subConfigs: [createIndicatorInstance('HILEGA_MILEGA'), createIndicatorInstance('VOL')],
            };
        setPanes((prev) => {
          if (!preStrategyPanesRef.current) {
            preStrategyPanesRef.current = prev.map((p) => ({
              id: p.id,
              interval: p.interval,
              range: p.range,
              mainConfigs: p.mainConfigs.map(cloneConfig),
              subConfigs: p.subConfigs.map(cloneConfig),
            }));
          }
          return prev.map((p, idx) =>
            idx < visiblePaneCount || syncIndicators
              ? {
                  ...p,
                  mainConfigs: hydrated.mainConfigs.map((c) => ({
                    ...cloneConfig(c),
                    id: `${c.id}_hm_p${idx}`,
                  })),
                  subConfigs: hydrated.subConfigs.map((c) => ({
                    ...cloneConfig(c),
                    id: `${c.id}_hm_p${idx}`,
                  })),
                }
              : p
          );
        });
        return;
      }

      const strat = ALL_STRATEGIES.find((s) => s.id === nextStrategyId);
      setActiveStrategyId(nextStrategyId);
      if (!strat) return;

      const { mainConfigs, subConfigs } = buildStrategyChartStudies(strat);
      setPanes((prev) => {
        if (!preStrategyPanesRef.current) {
          preStrategyPanesRef.current = prev.map((p) => ({
            id: p.id,
            interval: p.interval,
            range: p.range,
            mainConfigs: p.mainConfigs.map(cloneConfig),
            subConfigs: p.subConfigs.map(cloneConfig),
          }));
        }
        return prev.map((p, idx) =>
          idx < visiblePaneCount || syncIndicators
            ? {
                ...p,
                mainConfigs: mainConfigs.map((c) => ({
                  ...cloneConfig(c),
                  id: `${c.id}_p${idx}`,
                })),
                subConfigs: subConfigs.map((c) => ({
                  ...cloneConfig(c),
                  id: `${c.id}_p${idx}`,
                })),
              }
            : p
        );
      });
    },
    [syncIndicators, visiblePaneCount]
  );

  // Sync incoming initialStrategyId (from 20-Strategy Lab -> Open Chart / Send to Watchlist)
  useEffect(() => {
    if (!initialStrategyId) return;
    handleSelectStrategyId(initialStrategyId);
    onConsumedInitialStrategy?.();
  }, [initialStrategyId, handleSelectStrategyId, onConsumedInitialStrategy]);

  // Hydrate workspace from Firestore when user signs in (and heal any missing built-in presets)
  useEffect(() => {
    if (!userEmail) return;
    let active = true;
    loadUserChartWorkspace()
      .then((cloud) => {
        if (!active || !cloud) return;
        workspaceHydratedRef.current = true;
        let healedWorkspaceToSync: ChartWorkspaceState | null = null;
        setWorkspace((prev) => {
          const cloudTime = Date.parse(cloud.updatedAtIso || '') || 0;
          const localTime = Date.parse(prev.updatedAtIso || '') || 0;
          if (cloudTime >= localTime && Array.isArray(cloud.watchlists) && cloud.watchlists.length > 0) {
            const mergedTemplates = mergeTemplatesWithStarters(cloud.templates);
            const nextState: ChartWorkspaceState = {
              ...prev,
              ...cloud,
              templates: mergedTemplates,
              visibleColumns: cloud.visibleColumns?.length ? cloud.visibleColumns : prev.visibleColumns,
            };
            const hadMissingStarters =
              mergedTemplates.length > (Array.isArray(cloud.templates) ? cloud.templates.length : 0);
            if (hadMissingStarters) {
              healedWorkspaceToSync = {
                ...nextState,
                updatedAtIso: new Date().toISOString(),
              };
              try {
                localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(healedWorkspaceToSync));
              } catch {
                // ignore quota error
              }
            }
            return nextState;
          }
          return prev;
        });
        if (healedWorkspaceToSync) {
          void saveUserChartWorkspace(healedWorkspaceToSync).catch(() => {
            // non-fatal background heal
          });
        }
      })
      .catch(() => {
        // fallback to localStorage silently
      });
    return () => {
      active = false;
    };
  }, [userEmail]);

  // Persist workspace to localStorage + debounced Firestore sync
  const updateWorkspace = useCallback(
    (updater: (prev: ChartWorkspaceState) => ChartWorkspaceState) => {
      setWorkspace((prev) => {
        const next: ChartWorkspaceState = {
          ...updater(prev),
          updatedAtIso: new Date().toISOString(),
        };
        try {
          localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore quota error
        }
        if (userEmail) {
          if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = window.setTimeout(() => {
            void saveUserChartWorkspace(next).catch(() => {
              // non-fatal cloud sync retry on next change
            });
          }, 1200);
        }
        return next;
      });
    },
    [userEmail]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  // Consume 1-click "Send to Charts Watchlist" payload pushed from the main VGM Screener
  const consumedPushIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!pendingWatchlistPush || pendingWatchlistPush.tickers.length === 0) return;
    if (consumedPushIdRef.current === pendingWatchlistPush.id) return;
    consumedPushIdRef.current = pendingWatchlistPush.id;

    const cleanTickers = Array.from(
      new Set(pendingWatchlistPush.tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))
    );
    if (cleanTickers.length === 0) return;

    const nowIso = new Date().toISOString();
    const newId = `wl_push_${pendingWatchlistPush.id}`;
    updateWorkspace((prev) => ({
      ...prev,
      activeWatchlistId: newId,
      watchlists: [
        {
          id: newId,
          name: pendingWatchlistPush.name,
          updatedAtIso: nowIso,
          items: cleanTickers.map((sym, idx) => ({
            id: `sym_${sym.toLowerCase()}_${idx}`,
            kind: 'SYMBOL' as const,
            symbol: sym,
          })),
        },
        ...prev.watchlists.filter((w) => w.id !== newId),
      ],
    }));
    setPanes((prev) =>
      prev.map((p, idx) =>
        syncSymbol || idx === safeActiveIdx ? { ...p, symbol: cleanTickers[0] } : p
      )
    );
    setWatchlistOpen(true);
    setRequestedRightTab({ tab: 'WATCHLIST', seq: Date.now() });
    onConsumedWatchlistPush?.();
  }, [pendingWatchlistPush, onConsumedWatchlistPush, safeActiveIdx, syncSymbol, updateWorkspace]);

  // Pane update helpers
  const selectSymbolForActivePane = useCallback(
    (nextSymbol: string) => {
      const clean = nextSymbol.trim().toUpperCase();
      if (!clean) return;
      setPanes((prev) =>
        prev.map((p, idx) => (syncSymbol || idx === safeActiveIdx ? { ...p, symbol: clean } : p))
      );
    },
    [safeActiveIdx, syncSymbol]
  );

  const handleEnableSpotSync = useCallback(
    (leftSymbol: string, rightSymbol: string) => {
      setLayoutMode('1x2');
      setMaximizedPaneId(null);
      setSyncSymbol(false);
      setSyncInterval(true);
      setSyncCrosshair(true);
      setActivePaneIdx(1);
      setPanes((prev) =>
        prev.map((p, idx) => {
          if (idx === 0) {
            const hasOi = p.subConfigs.some((c) => c.name === 'OI');
            return {
              ...p,
              symbol: leftSymbol.toUpperCase(),
              subConfigs: hasOi ? p.subConfigs : [...p.subConfigs, createIndicatorInstance('OI')],
            };
          }
          if (idx === 1) {
            const hasOi = p.subConfigs.some((c) => c.name === 'OI');
            return {
              ...p,
              symbol: rightSymbol.toUpperCase(),
              subConfigs: hasOi ? p.subConfigs : [...p.subConfigs, createIndicatorInstance('OI')],
            };
          }
          return p;
        })
      );
      showChartToast(
        `Spot Sync 1x2 Enabled`,
        `${formatCompactFnoSymbolLabel(leftSymbol)} ↔ ${formatCompactFnoSymbolLabel(rightSymbol)}`,
        'info'
      );
    },
    [showChartToast]
  );

  const selectIntervalForPane = useCallback(
    (targetIdx: number, nextInterval: ChartInterval) => {
      const def = INTERVAL_BUTTONS.find((b) => b.id === nextInterval);
      const nextRange = def?.defaultRange ?? '1y';
      setPanes((prev) =>
        prev.map((p, idx) =>
          syncInterval || idx === targetIdx
            ? { ...p, interval: nextInterval, range: nextRange }
            : p
        )
      );
    },
    [syncInterval]
  );

  const selectIntervalForActivePane = useCallback(
    (nextInterval: ChartInterval) => {
      selectIntervalForPane(safeActiveIdx, nextInterval);
    },
    [safeActiveIdx, selectIntervalForPane]
  );

  const selectRangeForActivePane = useCallback(
    (nextRange: string) => {
      setPanes((prev) =>
        prev.map((p, idx) =>
          syncInterval || idx === safeActiveIdx ? { ...p, range: nextRange } : p
        )
      );
    },
    [safeActiveIdx, syncInterval]
  );

  // Multichart Crosshair & Scroll Sync dispatchers
  const handlePaneCrosshairSync = useCallback(
    (sourcePaneKey: string, timestamp: number | null) => {
      if (!syncCrosshair || visiblePaneCount <= 1 || maximizedPaneId) return;
      for (let i = 0; i < visiblePaneCount; i++) {
        const targetPane = panes[i];
        if (!targetPane || targetPane.id === sourcePaneKey) continue;
        paneRefs.current[targetPane.id]?.syncCrosshairTimestamp(timestamp);
      }
    },
    [maximizedPaneId, panes, syncCrosshair, visiblePaneCount]
  );

  const handlePaneScrollSync = useCallback(
    (sourcePaneKey: string, rightEdgeTimestamp: number) => {
      if (!syncScroll || visiblePaneCount <= 1 || maximizedPaneId) return;
      for (let i = 0; i < visiblePaneCount; i++) {
        const targetPane = panes[i];
        if (!targetPane || targetPane.id === sourcePaneKey) continue;
        paneRefs.current[targetPane.id]?.syncScrollTimestamp(rightEdgeTimestamp);
      }
    },
    [maximizedPaneId, panes, syncScroll, visiblePaneCount]
  );

  // Active watchlist ordered symbols for Space / ArrowUp / ArrowDown chart flipping
  const activeWatchlistSymbols = useMemo(() => {
    const id = workspace.activeWatchlistId;
    if (id === '__univ_nse_sectors') {
      return buildNseSectorsWatchlistItems()
        .filter((i) => i.kind === 'SYMBOL' && i.symbol)
        .map((i) => i.symbol!.toUpperCase());
    }
    if (id === '__univ_nifty50') {
      return buildSectorGroupedWatchlistItems(
        stocks.filter((s) => isNifty50Ticker(s.ticker)),
        'n50'
      )
        .filter((i) => i.kind === 'SYMBOL' && i.symbol)
        .map((i) => i.symbol!.toUpperCase());
    }
    if (id === '__univ_nifty_fno') {
      return buildSectorGroupedWatchlistItems(
        stocks.filter((s) => isNiftyFnoTicker(s.ticker)),
        'fno'
      )
        .filter((i) => i.kind === 'SYMBOL' && i.symbol)
        .map((i) => i.symbol!.toUpperCase());
    }
    const playbook = PLAYBOOK_BY_ID.get(id);
    if (playbook) {
      const sectorQuadrantMap = new Map(
        computeSectorRankings(stocks).map((r) => [r.sector, r.quadrant])
      );
      const ctx = buildPlaybookContext({
        stockMfOwnership,
        sectorQuadrantMap,
        deals,
        disclosures,
      });
      return evaluateStrategyPlaybook(playbook, stocks, ctx, {
        fnoOnly: smartFnoOnly,
        limit: 40,
      }).map((s) => s.ticker.toUpperCase());
    }
    if (id === '__smart_portfolio' || id === '__SMART_PORTFOLIO__') {
      return Array.from(
        new Set([
          ...portfolio.holdings.map((h) => h.ticker.toUpperCase()),
          ...(portfolio.watchlist ?? []).map((t) => t.toUpperCase()),
        ])
      );
    }
    const wl =
      workspace.watchlists.find((w) => w.id === id) ??
      workspace.watchlists[0];
    if (!wl) return [];
    return wl.items
      .filter((i) => i.kind === 'SYMBOL' && i.symbol)
      .map((i) => i.symbol!.toUpperCase());
  }, [
    workspace.activeWatchlistId,
    workspace.watchlists,
    stocks,
    portfolio,
    stockMfOwnership,
    deals,
    disclosures,
    smartFnoOnly,
  ]);

  // Sync currently open chart pane symbols + active watchlist symbols to backend Fyers DataSocket (max 200)
  const visiblePaneSymbolsSig = panes
    .slice(0, visiblePaneCount)
    .map((p) => p.symbol)
    .join(',');
  useEffect(() => {
    if (brokerConfig?.brokerId !== 'FYERS' || !brokerConfig?.accessToken) return;
    const priority = panes.slice(0, visiblePaneCount).map((p) => p.symbol);
    if (compareSymbol) priority.push(compareSymbol);
    liveTickStore.syncWsSymbolUniverse(priority, activeWatchlistSymbols);
  }, [
    brokerConfig?.brokerId,
    brokerConfig?.accessToken,
    visiblePaneSymbolsSig,
    compareSymbol,
    activeWatchlistSymbols,
  ]);

  const isAltronScannerActive = activeStrategyId === ALTRON_WATCHLIST_SCANNER_ID;
  const isGfsScannerActive = activeStrategyId === GFS_WATCHLIST_SCANNER_ID;
  const effectiveIsStrategyScanning = isStrategyScanning || isAltronScanning || isGfsScanning;

  const activeStrategy = useMemo<StrategyConfig | null>(
    () => (activeStrategyId ? ALL_STRATEGIES.find((s) => s.id === activeStrategyId) ?? null : null),
    [activeStrategyId]
  );

  const activeAltronPaneParams = useMemo(() => {
    const cfg = activePane.mainConfigs.find((c) => c.name === 'ALTRON' && c.visible);
    return cfg?.params ?? null;
  }, [activePane.mainConfigs]);

  const altronParamsSig = useMemo(
    () => (activeAltronPaneParams ? JSON.stringify(activeAltronPaneParams) : ''),
    [activeAltronPaneParams]
  );

  const altronWatchlistKey = useMemo(
    () => activeWatchlistSymbols.slice(0, 45).join(','),
    [activeWatchlistSymbols]
  );

  const activeGfsPaneParams = useMemo(() => {
    const cfg = activePane.mainConfigs.find((c) => c.name === 'GFS' && c.visible);
    return cfg?.params ?? null;
  }, [activePane.mainConfigs]);

  const gfsParamsSig = useMemo(
    () => (activeGfsPaneParams ? JSON.stringify(activeGfsPaneParams) : ''),
    [activeGfsPaneParams]
  );

  const gfsWatchlistKey = useMemo(
    () => activeWatchlistSymbols.slice(0, 80).join(','),
    [activeWatchlistSymbols]
  );

  // Live Altron 15m Watchlist Scanner (fires whenever Altron scanner is selected or watchlist/params change)
  useEffect(() => {
    if (!isAltronScannerActive) {
      setIsAltronScanning(false);
      return;
    }
    const targets = activeWatchlistSymbols
      .map((s) => s.toUpperCase())
      .filter((s) => !s.startsWith('NIFTY ') && !s.startsWith('INDIA '))
      .slice(0, 45);
    if (targets.length === 0) {
      setAltronScanItems({});
      setIsAltronScanning(false);
      return;
    }

    const ctrl = new AbortController();
    setIsAltronScanning(true);

    let brokerHeaders: Record<string, string> = {};
    try {
      const raw = localStorage.getItem('nv_broker_config_v1');
      if (raw) {
        const cfg = JSON.parse(raw);
        if (cfg?.brokerId && cfg?.apiKey) {
          brokerHeaders = {
            'x-broker-id': cfg.brokerId,
            'x-broker-key': cfg.apiKey,
            'x-broker-token': cfg.accessToken || cfg.apiSecret || '',
          };
        }
      }
    } catch {}

    fetch('/api/charts/altron-scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...brokerHeaders,
      },
      body: JSON.stringify({
        tickers: targets,
        params: activeAltronPaneParams ?? undefined,
      }),
      signal: ctrl.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
        .then((data: { items?: AltronWatchlistScanItem[] } | null) => {
          if (data && Array.isArray(data.items)) {
            const nextMap: Record<string, AltronWatchlistScanItem> = {};
            for (const item of data.items) {
              nextMap[item.symbol.toUpperCase()] = item;
            }
            setAltronScanItems(nextMap);
          }
        })
      .catch(() => {
        // Ignore aborted scan
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setIsAltronScanning(false);
      });

    return () => ctrl.abort();
  }, [isAltronScannerActive, altronWatchlistKey, altronParamsSig]);

  // Live GFS RSI (Long + Short) Watchlist Scanner
  useEffect(() => {
    if (!isGfsScannerActive) {
      setIsGfsScanning(false);
      return;
    }
    const targets = activeWatchlistSymbols
      .map((s) => s.toUpperCase())
      .filter((s) => !s.startsWith('INDIA '))
      .slice(0, 80);
    if (targets.length === 0) {
      setGfsScanItems({});
      setIsGfsScanning(false);
      return;
    }

    const ctrl = new AbortController();
    setIsGfsScanning(true);

    let brokerHeaders: Record<string, string> = {};
    try {
      const raw = localStorage.getItem('nv_broker_config_v1');
      if (raw) {
        const cfg = JSON.parse(raw);
        if (cfg?.brokerId && cfg?.apiKey) {
          brokerHeaders = {
            'x-broker-id': cfg.brokerId,
            'x-broker-key': cfg.apiKey,
            'x-broker-token': cfg.accessToken || cfg.apiSecret || '',
          };
        }
      }
    } catch {}

    fetch('/api/charts/gfs-scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...brokerHeaders,
      },
      body: JSON.stringify({
        tickers: targets,
        params: activeGfsPaneParams ?? undefined,
      }),
      signal: ctrl.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { items?: GfsWatchlistScanItem[] } | null) => {
        if (data && Array.isArray(data.items)) {
          const nextMap: Record<string, GfsWatchlistScanItem> = {};
          for (const item of data.items) {
            nextMap[item.symbol.toUpperCase()] = item;
          }
          setGfsScanItems(nextMap);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!ctrl.signal.aborted) setIsGfsScanning(false);
      });

    return () => ctrl.abort();
  }, [isGfsScannerActive, gfsWatchlistKey, gfsParamsSig]);

  const indiaVix = useMemo(
    () =>
      tape.find(
        (t) =>
          t.symbol.toUpperCase().includes('INDIA VIX') ||
          t.label.toUpperCase().includes('INDIA VIX')
      )?.lastValue ?? null,
    [tape]
  );

  const sectorQuadrantMap = useMemo(
    () => new Map<string, RrgQuadrant>(computeSectorRankings(stocks).map((r) => [r.sector, r.quadrant])),
    [stocks]
  );

  // Hydrate technical scans for visible panes + active watchlist whenever a 20-Strategy overlay is applied
  useEffect(() => {
    if (!activeStrategy) return;
    const paneSyms = panes.slice(0, visiblePaneCount).map((p) => p.symbol.toUpperCase());
    const candidates = Array.from(new Set([...paneSyms, ...activeWatchlistSymbols])).filter(
      (sym) => stockMap.has(sym) && !scannedTickersRef.current.has(sym)
    );
    if (candidates.length === 0) return;

    const ctrl = new AbortController();
    candidates.forEach((sym) => scannedTickersRef.current.add(sym));
    setIsStrategyScanning(true);

    (async () => {
      try {
        const chunkSize = 80;
        for (let i = 0; i < candidates.length; i += chunkSize) {
          if (ctrl.signal.aborted) break;
          const chunk = candidates.slice(i, i + chunkSize);
          const resp = await fetch('/api/charts/technical-scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tickers: chunk, forceRefresh: false }),
            signal: ctrl.signal,
          });
          if (!resp.ok) break;
          const payload = (await resp.json()) as {
            records?: Record<string, TechnicalScanRecord>;
          };
          if (payload.records) {
            setTechRecords((prev) => ({ ...prev, ...payload.records }));
          }
        }
      } catch {
        // Silently ignore aborted hydration
      } finally {
        if (!ctrl.signal.aborted) setIsStrategyScanning(false);
      }
    })();

    return () => {
      ctrl.abort();
    };
  }, [activeStrategy, panes, visiblePaneCount, activeWatchlistSymbols, stockMap]);

  const watchlistStrategyEval = useMemo(() => {
    if (isAltronScannerActive) {
      const signalBySymbol = new Map<string, Signal>();
      const matchedSignals: Signal[] = [];
      for (const rawSym of activeWatchlistSymbols) {
        const sym = rawSym.toUpperCase();
        const item = altronScanItems[sym];
        if (!item || item.status === 'FLAT') continue;
        const isLong = item.status === 'BUY' || item.status === 'ARMED_LONG';
        const sig: Signal = {
          signalId: `altron_${sym}`,
          strategyId: ALTRON_WATCHLIST_SCANNER_ID,
          strategyName: 'Altron 7-Star ORB (15m)',
          segment: 'EQUITY',
          regime: isLong ? 'BULLISH' : 'BEARISH',
          instrumentType: 'CASH',
          symbol: sym,
          timestampIso: item.asOfIso,
          confidenceScore: Math.max(15, Math.min(100, Math.round((item.stars / 7) * 100))),
          direction: isLong ? 'LONG' : 'SHORT',
          entryPrice: item.entry ?? item.cmp,
          suggestedStopLoss: item.sl ?? item.cmp,
          suggestedTarget: item.tp1 ?? item.cmp,
          legs: [],
          matchedReasons: [
            item.status,
            `${item.stars}/7★`,
            ...(item.sectorSymbol ? [item.sectorSymbol] : []),
            item.positionText,
            ...(item.orH && item.orL
              ? [`ORB ₹${item.orL.toFixed(1)}–₹${item.orH.toFixed(1)}`]
              : []),
          ],
          snapshotHighlights: {
            rsi14: item.rsi,
          },
        };
        signalBySymbol.set(sym, sig);
        matchedSignals.push(sig);
      }
      return { signalBySymbol, matchedSignals };
    }

    if (isGfsScannerActive) {
      const signalBySymbol = new Map<string, Signal>();
      const matchedSignals: Signal[] = [];
      const stageScore: Record<string, number> = {
        ACTIVE_LONG: 96,
        ACTIVE_SHORT: 96,
        SIG_LONG: 92,
        SIG_SHORT: 92,
        PENDING_LONG: 88,
        PENDING_SHORT: 88,
        ZONE_WATCH_LONG: 78,
        ZONE_WATCH_SHORT: 78,
        TREND_LONG: 62,
        TREND_SHORT: 62,
      };
      for (const rawSym of activeWatchlistSymbols) {
        const sym = rawSym.toUpperCase();
        const item = gfsScanItems[sym];
        if (!item || item.setupStage === 'NEUTRAL') continue;
        const isLong = item.side === 'LONG';
        const sig: Signal = {
          signalId: `gfs_${sym}`,
          strategyId: GFS_WATCHLIST_SCANNER_ID,
          strategyName: 'GFS RSI (Long + Short)',
          segment: 'EQUITY',
          regime: isLong ? 'BULLISH' : 'BEARISH',
          instrumentType: 'CASH',
          symbol: sym,
          timestampIso: item.asOfIso,
          confidenceScore: stageScore[item.setupStage] ?? 60,
          direction: isLong ? 'LONG' : 'SHORT',
          entryPrice: item.entryLevel ?? item.cmp,
          suggestedStopLoss: item.stopLevel ?? item.cmp,
          suggestedTarget: item.t1Level ?? item.cmp,
          legs: [],
          matchedReasons: [item.setupStage, ...item.reasons],
          snapshotHighlights: {
            rsi14: item.rsiD,
          },
        };
        signalBySymbol.set(sym, sig);
        matchedSignals.push(sig);
      }
      return { signalBySymbol, matchedSignals };
    }

    if (!activeStrategy) {
      return {
        signalBySymbol: new Map<string, Signal>(),
        matchedSignals: [] as Signal[],
      };
    }
    return evaluateStrategyOnWatchlistSymbols({
      strategy: activeStrategy,
      symbols: activeWatchlistSymbols,
      stockMap,
      techRecords,
      deals,
      disclosures,
      calendars,
      sectorQuadrantMap,
      ownershipMap: stockMfOwnership,
      indiaVix,
    });
  }, [
    isAltronScannerActive,
    altronScanItems,
    isGfsScannerActive,
    gfsScanItems,
    activeStrategy,
    activeWatchlistSymbols,
    stockMap,
    techRecords,
    deals,
    disclosures,
    calendars,
    sectorQuadrantMap,
    stockMfOwnership,
    indiaVix,
  ]);


  const flipSymbols = useMemo(() => {
    if (activeRightTab === 'SCREENER' && screenerMatchedSymbols.length > 0) {
      return screenerMatchedSymbols;
    }
    if (
      (activeStrategy || isAltronScannerActive || isGfsScannerActive) &&
      strategyMatchFilterOnly &&
      watchlistStrategyEval.matchedSignals.length > 0
    ) {
      return watchlistStrategyEval.matchedSignals.map((s) => s.symbol.toUpperCase());
    }
    return activeWatchlistSymbols;
  }, [
    activeRightTab,
    screenerMatchedSymbols,
    activeStrategy,
    isAltronScannerActive,
    isGfsScannerActive,
    strategyMatchFilterOnly,
    watchlistStrategyEval.matchedSignals,
    activeWatchlistSymbols,
  ]);

  const handleUndoDrawingRef = useRef<(() => void) | null>(null);
  const handleRedoDrawingRef = useRef<(() => void) | null>(null);

  // TradingView-style keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        if (e.key === 'Escape') {
          setSymbolModalOpen(false);
          setIndicatorModalOpen(false);
          setCompareModalOpen(false);
        }
        return;
      }

      if (e.key === 'Escape') {
        const hadSubLayerOpen = Boolean(
          activeDrawingTool ||
            openToolGroup ||
            symbolModalOpen ||
            indicatorModalOpen ||
            editingIndicatorId ||
            compareModalOpen ||
            styleMenuOpen ||
            tfMenuOpen ||
            overlayMenuOpen ||
            layoutMenuOpen ||
            toolsMenuOpen ||
            shortcutsOpen ||
            maximizedPaneId
        );
        setActiveDrawingTool(null);
        setOpenToolGroup(null);
        setSymbolModalOpen(false);
        setIndicatorModalOpen(false);
        setEditingIndicatorId(null);
        setCompareModalOpen(false);
        setStyleMenuOpen(false);
        setTfMenuOpen(false);
        setOverlayMenuOpen(false);
        setLayoutMenuOpen(false);
        setToolsMenuOpen(false);
        setShortcutsOpen(false);
        setMaximizedPaneId(null);
        if (!hadSubLayerOpen && isFullscreen) {
          setIsFullscreen(false);
          if (document.fullscreenElement) {
            nativeFullscreenActiveRef.current = false;
            void document.exitFullscreen?.().catch(() => {});
          }
        }
        return;
      }

      if (symbolModalOpen || indicatorModalOpen || compareModalOpen || editingIndicatorId) return;

      // Undo / Redo drawings (Ctrl+Z / Cmd+Z / Ctrl+Y / Ctrl+Shift+Z)
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndoDrawingRef.current?.();
          return;
        }
        if ((k === 'z' && e.shiftKey) || k === 'y') {
          e.preventDefault();
          handleRedoDrawingRef.current?.();
          return;
        }
      }

      // Shift+F -> Toggle Fullscreen Chart Terminal
      if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleToggleFullscreen();
        return;
      }

      // Shift+Z -> Toggle Zen Focus Mode
      if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setZenMode((v) => !v);
        return;
      }

      // Space / ArrowDown -> Next symbol in active Watchlist or Screener
      if (e.code === 'Space' || e.key === 'ArrowDown') {
        if (flipSymbols.length > 1) {
          e.preventDefault();
          const curIdx = flipSymbols.indexOf(activeSymbol.toUpperCase());
          const nextIdx = (curIdx + 1) % flipSymbols.length;
          selectSymbolForActivePane(flipSymbols[nextIdx]);
        }
        return;
      }

      // ArrowUp -> Previous symbol in active Watchlist or Screener
      if (e.key === 'ArrowUp') {
        if (flipSymbols.length > 1) {
          e.preventDefault();
          const curIdx = flipSymbols.indexOf(activeSymbol.toUpperCase());
          const prevIdx =
            curIdx <= 0 ? flipSymbols.length - 1 : curIdx - 1;
          selectSymbolForActivePane(flipSymbols[prevIdx]);
        }
        return;
      }

      // Alt shortcuts
      if (e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 't') {
          e.preventDefault();
          setActiveDrawingTool('segment');
        } else if (k === 'h') {
          e.preventDefault();
          setActiveDrawingTool('horizontalStraightLine');
        } else if (k === 'v') {
          e.preventDefault();
          setActiveDrawingTool('verticalStraightLine');
        } else if (k === 'w') {
          e.preventDefault();
          setActiveDrawingTool('anchoredVwap');
        } else if (k === 'p') {
          e.preventDefault();
          setActiveDrawingTool('fixedRangeVolumeProfile');
        } else if (k === 'm') {
          e.preventDefault();
          setMaximizedPaneId((prev) => (prev === activePane.id ? null : activePane.id));
        } else if (k === 'l') {
          e.preventDefault();
          const cycle: ChartLayoutMode[] = ['1x1', '1x2', '1+2', '2x2'];
          const curIdx = cycle.indexOf(layoutMode);
          const nextLayout = cycle[(curIdx + 1) % cycle.length];
          setLayoutMode(nextLayout);
          setActivePaneIdx(0);
          setMaximizedPaneId(null);
        } else if (/^[1-8]$/.test(k)) {
          const targetIdx = Number(k) - 1;
          const maxPanes = CHART_LAYOUT_BY_ID.get(layoutMode)?.panes ?? 1;
          if (targetIdx < maxPanes) {
            e.preventDefault();
            setActivePaneIdx(targetIdx);
          }
        } else if (k === 'f') {
          e.preventDefault();
          updateWorkspace((prev) => {
            const key = activeSymbol.toUpperCase();
            const cur = prev.flags[key] ?? null;
            const nextColor = FLAG_CYCLE[(FLAG_CYCLE.indexOf(cur) + 1) % FLAG_CYCLE.length];
            const nextFlags = { ...prev.flags };
            if (nextColor) nextFlags[key] = nextColor;
            else delete nextFlags[key];
            return { ...prev, flags: nextFlags };
          });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeDrawingTool,
    activeSymbol,
    compareModalOpen,
    editingIndicatorId,
    flipSymbols,
    indicatorModalOpen,
    isFullscreen,
    layoutMenuOpen,
    maximizedPaneId,
    openToolGroup,
    overlayMenuOpen,
    selectSymbolForActivePane,
    styleMenuOpen,
    symbolModalOpen,
    updateWorkspace,
  ]);

  // Per-pane (or globally synced) Indicator Management
  const updateTargetPaneStudies = useCallback(
    (
      paneIdx: number,
      updater: (p: PaneConfig) => {
        mainConfigs: IndicatorInstanceConfig[];
        subConfigs: IndicatorInstanceConfig[];
      }
    ) => {
      setPanes((prev) =>
        prev.map((p, idx) => {
          if (syncIndicators || idx === paneIdx) {
            const next = updater(p);
            return {
              ...p,
              mainConfigs: next.mainConfigs.map((c) => ({ ...c, params: { ...c.params } })),
              subConfigs: next.subConfigs.map((c) => ({ ...c, params: { ...c.params } })),
            };
          }
          return p;
        })
      );
    },
    [syncIndicators]
  );

  const handleAddOrToggleIndicator = useCallback(
    (name: string, forceAdd = false) => {
      const def = combinedCatalogLookup.get(name);
      if (!def) return;
      updateTargetPaneStudies(safeActiveIdx, (pane) => {
        const isMain = def.category === 'OVERLAY';
        const list = isMain ? pane.mainConfigs : pane.subConfigs;
        const exists = list.some((c) => c.name === name);
        let nextList: IndicatorInstanceConfig[];
        if (exists && (!def.allowMultiple || !forceAdd)) {
          nextList = list.filter((c) => c.name !== name);
        } else {
          const created = def.isVelaBuiltin
            ? createVelaIndicatorInstance(def)
            : createLuxAlgoIndicatorInstance(name) ?? createIndicatorInstance(name);
          nextList = [...list, created];
        }
        return isMain
          ? { mainConfigs: nextList, subConfigs: pane.subConfigs }
          : { mainConfigs: pane.mainConfigs, subConfigs: nextList };
      });
    },
    [safeActiveIdx, updateTargetPaneStudies, combinedCatalogLookup]
  );

  const handleRunAndAddPineScript = useCallback(
    async (source: string) => {
      const paneRef = paneRefs.current[activePane.id];
      if (!paneRef) {
        return { ok: false, error: 'Active Vela chart pane is not ready.' };
      }
      const res = await paneRef.runPineScript(source);
      if (!res.ok) return res;
      const title = res.title || 'Pine Script';
      const isMain = Boolean(res.overlay);
      const id = `pine_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const instance: IndicatorInstanceConfig = {
        id,
        name: `PINE_${title.replace(/[^a-zA-Z0-9_]/g, '_')}`,
        category: isMain ? 'OVERLAY' : 'OSCILLATOR',
        visible: true,
        params: res.inputs ?? {},
        pineSource: source,
        pineTitle: title,
      };
      updateTargetPaneStudies(safeActiveIdx, (pane) =>
        isMain
          ? { mainConfigs: [...pane.mainConfigs, instance], subConfigs: pane.subConfigs }
          : { mainConfigs: pane.mainConfigs, subConfigs: [...pane.subConfigs, instance] }
      );
      setSavedPineScripts((prev) => {
        const filtered = prev.filter((s) => s.title !== title);
        return [
          {
            id,
            title,
            source,
            overlay: isMain,
            updatedAtIso: new Date().toISOString(),
          },
          ...filtered,
        ].slice(0, 30);
      });
      return { ok: true, title };
    },
    [activePane.id, safeActiveIdx, updateTargetPaneStudies]
  );

  const handleUpdateIndicatorConfig = useCallback(
    (updated: IndicatorInstanceConfig) => {
      updateTargetPaneStudies(safeActiveIdx, (pane) => ({
        mainConfigs: pane.mainConfigs.map((c) => (c.id === updated.id ? updated : c)),
        subConfigs: pane.subConfigs.map((c) => (c.id === updated.id ? updated : c)),
      }));
    },
    [safeActiveIdx, updateTargetPaneStudies]
  );

  const handleApplyIndicatorToAllPanes = useCallback((updated: IndicatorInstanceConfig) => {
    setPanes((prev) =>
      prev.map((p) => {
        const isMain = updated.category === 'OVERLAY';
        const targetList = isMain ? p.mainConfigs : p.subConfigs;
        const hasSameId = targetList.some((c) => c.id === updated.id);
        const hasSameName = targetList.some((c) => c.name === updated.name);
        let nextList: IndicatorInstanceConfig[];
        if (hasSameId) {
          nextList = targetList.map((c) => (c.id === updated.id ? { ...updated } : c));
        } else if (hasSameName) {
          let replaced = false;
          nextList = targetList.map((c) => {
            if (!replaced && c.name === updated.name) {
              replaced = true;
              return { ...updated, id: c.id };
            }
            return c;
          });
        } else {
          nextList = [...targetList, createIndicatorInstance(updated.name, { ...updated, id: undefined })];
        }
        return isMain
          ? { ...p, mainConfigs: nextList }
          : { ...p, subConfigs: nextList };
      })
    );
  }, []);

  const handleToggleIndicatorVisibility = useCallback(
    (indicatorId: string) => {
      updateTargetPaneStudies(safeActiveIdx, (pane) => ({
        mainConfigs: pane.mainConfigs.map((c) =>
          c.id === indicatorId ? { ...c, visible: !c.visible } : c
        ),
        subConfigs: pane.subConfigs.map((c) =>
          c.id === indicatorId ? { ...c, visible: !c.visible } : c
        ),
      }));
    },
    [safeActiveIdx, updateTargetPaneStudies]
  );

  const handleRemoveIndicator = useCallback(
    (idOrName: string, targetPaneIdx = safeActiveIdx) => {
      updateTargetPaneStudies(targetPaneIdx, (pane) => ({
        mainConfigs: pane.mainConfigs.filter(
          (c) => c.id !== idOrName && c.name !== idOrName
        ),
        subConfigs: pane.subConfigs.filter(
          (c) => c.id !== idOrName && c.name !== idOrName
        ),
      }));
      if (idOrName === 'COMPARE_SYM' || idOrName === 'compare_sym_auto') {
        setCompareSymbol(null);
      }
    },
    [safeActiveIdx, updateTargetPaneStudies]
  );

  const handleClearAllIndicators = useCallback(
    (targetPaneIdx = safeActiveIdx) => {
      updateTargetPaneStudies(targetPaneIdx, () => ({
        mainConfigs: [],
        subConfigs: [],
      }));
      setCompareSymbol(null);
    },
    [safeActiveIdx, updateTargetPaneStudies]
  );

  const handleCopyStudiesToAllPanes = useCallback(() => {
    const src = panes[safeActiveIdx] ?? panes[0];
    setPanes((prev) =>
      prev.map((p, idx) =>
        idx === safeActiveIdx
          ? p
          : {
              ...p,
              mainConfigs: src.mainConfigs.map((c) =>
                createIndicatorInstance(c.name, { ...c, id: undefined })
              ),
              subConfigs: src.subConfigs.map((c) =>
                createIndicatorInstance(c.name, { ...c, id: undefined })
              ),
            }
      )
    );
  }, [panes, safeActiveIdx]);

  const handleApplyCompareSymbol = useCallback(
    (sym: string | null) => {
      setCompareSymbol(sym);
      updateTargetPaneStudies(safeActiveIdx, (pane) => {
        if (sym) {
          const exists = pane.subConfigs.some((c) => c.name === 'COMPARE_SYM');
          return {
            mainConfigs: pane.mainConfigs,
            subConfigs: exists
              ? pane.subConfigs
              : [...pane.subConfigs, createIndicatorInstance('COMPARE_SYM')],
          };
        }
        return {
          mainConfigs: pane.mainConfigs,
          subConfigs: pane.subConfigs.filter((c) => c.name !== 'COMPARE_SYM'),
        };
      });
      setCompareModalOpen(false);
      setCompareQuery('');
    },
    [safeActiveIdx, updateTargetPaneStudies]
  );

  const handleSaveTemplate = useCallback(() => {
    const trimmed = newTemplateName.trim();
    if (!trimmed) return;
    const tpl: ChartIndicatorTemplate = {
      id: `tpl_${Date.now()}`,
      name: trimmed.slice(0, 60),
      description: 'Custom indicator setup with saved inputs & OB/OS levels',
      mainIndicators: activePane.mainConfigs.map((c) => c.name),
      subIndicators: activePane.subConfigs.map((c) => c.name),
      mainConfigs: activePane.mainConfigs,
      subConfigs: activePane.subConfigs,
      createdAtIso: new Date().toISOString(),
    };
    updateWorkspace((prev) => ({
      ...prev,
      templates: [tpl, ...prev.templates.filter((t) => t.name !== tpl.name)].slice(0, 20),
    }));
    setNewTemplateName('');
  }, [activePane.mainConfigs, activePane.subConfigs, newTemplateName, updateWorkspace]);

  const handleLoadTemplate = useCallback(
    (tpl: ChartIndicatorTemplate) => {
      const { mainConfigs, subConfigs } = hydrateIndicatorConfigsFromTemplate(tpl);
      updateTargetPaneStudies(safeActiveIdx, () => ({ mainConfigs, subConfigs }));
      if (tpl.defaultInterval) {
        const nextInterval = tpl.defaultInterval;
        const nextRange =
          tpl.defaultRange ??
          INTERVAL_BUTTONS.find((b) => b.id === nextInterval)?.defaultRange ??
          '1mo';
        setPanes((prev) =>
          prev.map((p, idx) =>
            idx === safeActiveIdx || syncInterval
              ? { ...p, interval: nextInterval, range: nextRange }
              : p
          )
        );
      }
    },
    [safeActiveIdx, syncInterval, updateTargetPaneStudies]
  );

  const isAltronOnActivePane = useMemo(
    () => activePane.mainConfigs.some((c) => c.name === 'ALTRON' && c.visible),
    [activePane.mainConfigs]
  );

  const isGfsOnActivePane = useMemo(
    () => activePane.mainConfigs.some((c) => c.name === 'GFS' && c.visible),
    [activePane.mainConfigs]
  );

  const handleToggleGfsPreset = useCallback(() => {
    if (isGfsOnActivePane) {
      if (isGfsScannerActive) {
        handleSelectStrategyId(null);
      } else {
        updateTargetPaneStudies(safeActiveIdx, (pane) => ({
          mainConfigs: pane.mainConfigs.filter((c) => c.name !== 'GFS'),
          subConfigs: pane.subConfigs,
        }));
      }
      return;
    }
    const gfsTpl =
      workspace.templates.find((t) => t.id === 'tpl_gfs_rsi_overlay') ??
      STARTER_INDICATOR_TEMPLATES.find((t) => t.id === 'tpl_gfs_rsi_overlay');
    if (gfsTpl) {
      handleLoadTemplate(gfsTpl);
    }
  }, [
    isGfsOnActivePane,
    isGfsScannerActive,
    handleSelectStrategyId,
    safeActiveIdx,
    updateTargetPaneStudies,
    workspace.templates,
    handleLoadTemplate,
  ]);

  const handleToggleAltronPreset = useCallback(() => {
    if (isAltronOnActivePane) {
      if (isAltronScannerActive) {
        handleSelectStrategyId(null);
      } else {
        updateTargetPaneStudies(safeActiveIdx, (pane) => ({
          mainConfigs: pane.mainConfigs.filter((c) => c.name !== 'ALTRON'),
          subConfigs: pane.subConfigs,
        }));
      }
      return;
    }
    const altronTpl =
      workspace.templates.find((t) => t.id === 'tpl_altron_overlay') ??
      STARTER_INDICATOR_TEMPLATES.find((t) => t.id === 'tpl_altron_overlay');
    if (altronTpl) {
      handleLoadTemplate(altronTpl);
    }
  }, [
    isAltronOnActivePane,
    isAltronScannerActive,
    handleSelectStrategyId,
    safeActiveIdx,
    updateTargetPaneStudies,
    workspace.templates,
    handleLoadTemplate,
  ]);

  const handleApplyMultichartPreset = useCallback(
    (preset: MultichartWorkspacePreset) => {
      if (preset.mode === 'FNO_ATM_TRIAD') {
        const parsedActive = parseVirtualFnoSymbol(activeSymbol);
        const keepNearFut = parsedActive?.kind === 'FUT';
        const candidateUnderlying = activeUnderlying.trim().toUpperCase();
        const isEligible =
          Boolean(parsedActive) ||
          isNiftyFnoTicker(candidateUnderlying) ||
          candidateUnderlying === 'NIFTY 50' ||
          candidateUnderlying === 'BANK NIFTY' ||
          candidateUnderlying === 'FIN NIFTY' ||
          candidateUnderlying === 'NIFTY MID SELECT' ||
          candidateUnderlying === 'SENSEX' ||
          candidateUnderlying === 'BSE SENSEX';
        const targetUnderlying = isEligible ? candidateUnderlying : 'NIFTY 50';
        const spotHint =
          activeStock && activeUnderlying.toUpperCase() === targetUnderlying && activeStock.cmp > 0
            ? activeStock.cmp
            : undefined;

        setLayoutMode(preset.layoutMode);
        setMaximizedPaneId(null);
        setActivePaneIdx(0);
        setSyncSymbol(preset.syncSymbol);
        setSyncInterval(preset.syncInterval);
        setSyncCrosshair(preset.syncCrosshair);
        setSyncScroll(preset.syncScroll);
        setSyncIndicators(preset.syncIndicators);
        setLayoutMenuOpen(false);

        // Apply layout & studies right away; hydrate exact ATM CE / PE & Near Fut symbols once resolved
        setPanes((prev) =>
          prev.map((p, idx) => {
            const spec = preset.paneSpecs[idx];
            if (!spec) return p;
            return {
              ...p,
              symbol: idx === 0 ? targetUnderlying : p.symbol,
              interval: spec.interval,
              range: spec.range,
              mainConfigs: spec.mainNames.map((n) => createIndicatorInstance(n)),
              subConfigs: spec.subNames.map((n) => createIndicatorInstance(n)),
            };
          })
        );

        const params = new URLSearchParams({ symbol: targetUnderlying });
        if (typeof spotHint === 'number' && Number.isFinite(spotHint) && spotHint > 0) {
          params.set('spot', String(spotHint));
        }

        void fetch(`/api/fno/contracts?${params.toString()}`)
          .then(async (r) =>
            r.ok
              ? ((await r.json()) as {
                  isFno?: boolean;
                  nearFuturesSymbol?: string;
                  atmStrike?: number;
                  quickStrikes?: Array<{
                    strike: number;
                    isAtm: boolean;
                    ceSymbol: string;
                    peSymbol: string;
                  }>;
                })
              : null
          )
          .then((data) => {
            const atmEntry =
              data?.quickStrikes?.find((q) => q.isAtm) ?? data?.quickStrikes?.[0] ?? null;
            if (!data?.isFno || !atmEntry) {
              showChartToast(
                'F&O Contracts Unavailable',
                `Could not resolve ATM CE/PE for ${targetUnderlying}.`,
                'warn'
              );
              return;
            }
            const leftSym =
              keepNearFut && data.nearFuturesSymbol ? data.nearFuturesSymbol : targetUnderlying;
            setPanes((prev) =>
              prev.map((p, idx) => {
                if (idx === 0) return { ...p, symbol: leftSym.toUpperCase() };
                if (idx === 1) return { ...p, symbol: atmEntry.ceSymbol.toUpperCase() };
                if (idx === 2) return { ...p, symbol: atmEntry.peSymbol.toUpperCase() };
                return p;
              })
            );
            showChartToast(
              `F&O 1+2 Loaded (${isEligible ? targetUnderlying : `${targetUnderlying} default`})`,
              `${formatCompactFnoSymbolLabel(leftSym)} | ${atmEntry.strike} CE & PE`,
              'info'
            );
          })
          .catch(() => {
            showChartToast(
              'F&O Lookup Failed',
              `Unable to load ATM CE/PE contracts for ${targetUnderlying}.`,
              'warn'
            );
          });
        return;
      }

      let peerSymbols: string[] = [];
      if (preset.mode === 'SECTOR_PEERS') {
        const curSector = activeStock?.sector ?? activeStock?.macroSector ?? '';
        const sameSector = stocks
          .filter(
            (s) =>
              s.ticker.toUpperCase() !== activeSymbol.toUpperCase() &&
              (s.sector === curSector || s.macroSector === curSector)
          )
          .sort((a, b) => b.vgmScore - a.vgmScore)
          .slice(0, 3)
          .map((s) => s.ticker);
        peerSymbols = [activeSymbol, ...sameSector];
      } else if (preset.mode === 'WATCHLIST_GRID') {
        const targetCount = Math.max(1, preset.paneSpecs.length);
        const pool =
          flipSymbols.length >= targetCount ? flipSymbols : stocks.slice(0, 12).map((s) => s.ticker);
        peerSymbols = [
          activeSymbol,
          ...pool.filter((t) => t.toUpperCase() !== activeSymbol.toUpperCase()),
        ].slice(0, targetCount);
      }

      setLayoutMode(preset.layoutMode);
      setMaximizedPaneId(null);
      setActivePaneIdx(0);
      setSyncSymbol(preset.syncSymbol);
      setSyncInterval(preset.syncInterval);
      setSyncCrosshair(preset.syncCrosshair);
      setSyncScroll(preset.syncScroll);
      setSyncIndicators(preset.syncIndicators);

      setPanes((prev) =>
        prev.map((p, idx) => {
          const spec = preset.paneSpecs[idx];
          if (!spec) return p;
          const nextSym =
            preset.mode === 'MTF_ACTIVE'
              ? activeSymbol
              : preset.mode === 'INDEX_PULSE'
              ? spec.symbol ?? p.symbol
              : peerSymbols[idx] ?? p.symbol;
          return {
            ...p,
            symbol: nextSym.toUpperCase(),
            interval: spec.interval,
            range: spec.range,
            mainConfigs: spec.mainNames.map((n) => createIndicatorInstance(n)),
            subConfigs: spec.subNames.map((n) => createIndicatorInstance(n)),
          };
        })
      );
      setLayoutMenuOpen(false);
    },
    [activeStock, activeSymbol, activeUnderlying, flipSymbols, showChartToast, stocks]
  );

  const handleDeleteTemplate = useCallback(
    (id: string) => {
      if (STARTER_TEMPLATE_IDS.has(id)) return;
      const target = workspace.templates.find((t) => t.id === id);
      if (target) {
        const entry: DeletedTemplateEntry = {
          ...target,
          deletedAtIso: new Date().toISOString(),
        };
        setLastDeletedTemplate(entry);
        setDeletedTemplates((prev) => {
          const next = [entry, ...prev.filter((d) => d.id !== entry.id)].slice(0, 10);
          persistDeletedTemplates(next);
          return next;
        });
      }
      updateWorkspace((prev) => ({
        ...prev,
        templates: prev.templates.filter((t) => t.id !== id),
      }));
    },
    [updateWorkspace, workspace.templates]
  );

  const handleRestoreDeletedTemplate = useCallback(
    (entry: DeletedTemplateEntry) => {
      const { deletedAtIso: _deletedAt, ...restored } = entry;
      updateWorkspace((prev) => ({
        ...prev,
        templates: [restored, ...prev.templates.filter((t) => t.id !== restored.id)].slice(0, 20),
      }));
      setDeletedTemplates((prev) => {
        const next = prev.filter((d) => d.id !== entry.id);
        persistDeletedTemplates(next);
        return next;
      });
      setLastDeletedTemplate((cur) => (cur?.id === entry.id ? null : cur));
    },
    [updateWorkspace]
  );

  const handleRestoreAllStarters = useCallback(() => {
    updateWorkspace((prev) => ({
      ...prev,
      templates: mergeTemplatesWithStarters(prev.templates),
    }));
  }, [updateWorkspace]);

  const getPaneDrawingKey = useCallback(
    (paneId: string, sym: string) => {
      const upper = sym.toUpperCase();
      if (syncDrawings || paneId === 'pane_0') return upper;
      return `${upper}__${paneId}`;
    },
    [syncDrawings]
  );

  const activeDrawingKey = getPaneDrawingKey(activePane.id, activeSymbol);

  const handleDrawingsChange = useCallback(
    (storageKey: string, nextDrawings: SavedChartDrawing[]) => {
      const key = storageKey.toUpperCase();
      updateWorkspace((prev) => {
        const prevList = prev.drawingsBySymbol[key] ?? [];
        const nextHist = pushSymbolDrawingSnapshot(
          drawingHistoryRef.current[key],
          prevList,
          nextDrawings
        );
        if (nextHist !== drawingHistoryRef.current[key]) {
          drawingHistoryRef.current[key] = nextHist;
          setHistoryRevision((r) => r + 1);
        }
        return {
          ...prev,
          drawingsBySymbol: {
            ...prev.drawingsBySymbol,
            [key]: nextDrawings.slice(0, 80),
          },
        };
      });
    },
    [updateWorkspace]
  );

  const handleUndoDrawing = useCallback(() => {
    const key = activeDrawingKey;
    const current = workspace.drawingsBySymbol[key] ?? [];
    const { nextHistory, restoredDrawings } = undoSymbolDrawingHistory(
      drawingHistoryRef.current[key],
      current
    );
    if (!restoredDrawings) return;
    drawingHistoryRef.current[key] = nextHistory;
    setHistoryRevision((r) => r + 1);
    updateWorkspace((prev) => ({
      ...prev,
      drawingsBySymbol: {
        ...prev.drawingsBySymbol,
        [key]: restoredDrawings,
      },
    }));
    showChartToast(`Undid drawing change on ${activeSymbol}`);
  }, [activeDrawingKey, activeSymbol, showChartToast, updateWorkspace, workspace.drawingsBySymbol]);

  const handleRedoDrawing = useCallback(() => {
    const key = activeDrawingKey;
    const current = workspace.drawingsBySymbol[key] ?? [];
    const { nextHistory, restoredDrawings } = redoSymbolDrawingHistory(
      drawingHistoryRef.current[key],
      current
    );
    if (!restoredDrawings) return;
    drawingHistoryRef.current[key] = nextHistory;
    setHistoryRevision((r) => r + 1);
    updateWorkspace((prev) => ({
      ...prev,
      drawingsBySymbol: {
        ...prev.drawingsBySymbol,
        [key]: restoredDrawings,
      },
    }));
    showChartToast(`Redid drawing change on ${activeSymbol}`);
  }, [activeDrawingKey, activeSymbol, showChartToast, updateWorkspace, workspace.drawingsBySymbol]);

  handleUndoDrawingRef.current = handleUndoDrawing;
  handleRedoDrawingRef.current = handleRedoDrawing;

  const handleAddAlertAtPrice = useCallback(
    (sym: string, price: number, condition: 'CROSSING_UP' | 'CROSSING_DOWN') => {
      const upper = sym.toUpperCase();
      const rounded = price >= 100 ? Number(price.toFixed(1)) : Number(price.toFixed(2));
      const newAlert: ChartPriceAlert = {
        id: `al_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        symbol: upper,
        condition,
        targetPrice: rounded,
        note: 'Quick Chart Alert',
        active: true,
        createdAtIso: new Date().toISOString(),
      };
      updateWorkspace((prev) => ({
        ...prev,
        alerts: [newAlert, ...prev.alerts],
      }));
      showChartToast(
        `Alert set on ${upper}`,
        `${condition === 'CROSSING_UP' ? 'Crossing Up ≥' : 'Crossing Down ≤'} ₹${rounded}`,
        'warn'
      );
    },
    [showChartToast, updateWorkspace]
  );

  const handleUpdateAlertPrice = useCallback(
    (alertId: string, nextPrice: number) => {
      updateWorkspace((prev) => ({
        ...prev,
        alerts: prev.alerts.map((al) =>
          al.id === alertId ? { ...al, targetPrice: nextPrice } : al
        ),
      }));
      notifiedAlertIdsRef.current.delete(alertId);
      showChartToast(`Moved alert to ₹${nextPrice}`);
    },
    [showChartToast, updateWorkspace]
  );

  // Monitor active alerts against live CMP / tape prices and notify once per trigger
  useEffect(() => {
    if (workspace.alerts.length === 0) return;
    const tapeBySym = new Map(tape.map((t) => [t.symbol.toUpperCase(), t.lastValue]));
    for (const al of workspace.alerts) {
      if (!al.active || notifiedAlertIdsRef.current.has(al.id)) continue;
      const sym = al.symbol.toUpperCase();
      const cmp = stockMap.get(sym)?.cmp ?? tapeBySym.get(sym) ?? 0;
      if (isAlertTriggered(al, cmp)) {
        notifiedAlertIdsRef.current.add(al.id);
        showChartToast(
          `Alert Triggered: ${sym}`,
          `${al.condition === 'CROSSING_UP' ? '≥' : '≤'} ₹${al.targetPrice} (CMP ₹${cmp.toFixed(1)})`,
          al.condition === 'CROSSING_UP' ? 'positive' : 'warn'
        );
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = al.condition === 'CROSSING_UP' ? 880 : 660;
            gain.gain.value = 0.04;
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start();
            osc.stop(ctx.currentTime + 0.14);
          }
        } catch {
          // ignore autoplay restriction
        }
      }
    }
  }, [workspace.alerts, stockMap, tape, showChartToast]);

  // Active pane imperative actions
  const activePaneHandle = () => paneRefs.current[activePane.id] ?? null;

  const handleExportPng = () => {
    const url = activePaneHandle()?.exportPng();
    if (!url) return;
    const link = document.createElement('a');
    link.download = `${activeSymbol}_${activePane.interval}_${new Date().toISOString().slice(0, 10)}.png`;
    link.href = url;
    link.click();
    showChartToast(`Saved ${activeSymbol}_${activePane.interval}.png`);
  };

  const handleResetCleanChart = () => {
    const volInst = createIndicatorInstance('VOL');
    setPanes((prev) =>
      prev.map((p, idx) =>
        idx === safeActiveIdx
          ? { ...p, mainConfigs: [], subConfigs: [volInst] }
          : p
      )
    );
    setDeskOverlays({
      showAutoSR: false,
      showPatterns: false,
      showOiSrLevels: false,
      showOiProfile: false,
      showVolumeProfile: false,
      showSessionBreaks: false,
      showDcfTargets: false,
      show52wAndDma: false,
      showEventMarkers: false,
      showOiWriterRange: false,
    });
    if (compareSymbol) {
      handleApplyCompareSymbol(null);
    }
    showChartToast('Reset to clean chart (Price + Vol)');
  };

  // Live IST Bar-Close Countdown for NSE intraday intervals (09:15 - 15:30 IST)
  const [barCountdown, setBarCountdown] = useState<string | null>(null);
  useEffect(() => {
    const intervalMinutes: Partial<Record<ChartInterval, number>> = {
      '1m': 1,
      '3m': 3,
      '5m': 5,
      '15m': 15,
      '30m': 30,
      '75m': 75,
      '1h': 60,
    };
    const stepMin = intervalMinutes[activePane.interval];
    if (!stepMin) {
      setBarCountdown(null);
      return;
    }
    const compute = () => {
      const now = new Date();
      // Convert to IST (UTC+5:30 = +330 mins)
      const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
      const ist = new Date(utcMs + 330 * 60000);
      const day = ist.getDay();
      if (day === 0 || day === 6) {
        setBarCountdown(null);
        return;
      }
      const secOfDay = ist.getHours() * 3600 + ist.getMinutes() * 60 + ist.getSeconds();
      const openSec = 9 * 3600 + 15 * 60; // 09:15 IST
      const closeSec = 15 * 3600 + 30 * 60; // 15:30 IST
      if (secOfDay < openSec || secOfDay >= closeSec) {
        setBarCountdown(null);
        return;
      }
      const stepSec = stepMin * 60;
      const elapsed = secOfDay - openSec;
      const rem = stepSec - (elapsed % stepSec);
      const mm = Math.floor(rem / 60);
      const ss = rem % 60;
      setBarCountdown(`${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`);
    };
    compute();
    const timer = window.setInterval(compute, 1000);
    return () => window.clearInterval(timer);
  }, [activePane.interval]);

  const handleToggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      const el = rootRef.current;
      if (next) {
        if (el?.requestFullscreen && document.fullscreenEnabled !== false) {
          void el
            .requestFullscreen()
            .then(() => {
              nativeFullscreenActiveRef.current = true;
            })
            .catch(() => {
              // Viewport fixed fullscreen still active inside sandboxed iframes
              nativeFullscreenActiveRef.current = false;
            });
        }
      } else if (document.fullscreenElement) {
        nativeFullscreenActiveRef.current = false;
        void document.exitFullscreen?.().catch(() => {});
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      if (document.fullscreenElement) {
        nativeFullscreenActiveRef.current = true;
        setIsFullscreen(true);
      } else if (nativeFullscreenActiveRef.current) {
        nativeFullscreenActiveRef.current = false;
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const raf1 = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
    const timer = window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 120);
    return () => {
      window.cancelAnimationFrame(raf1);
      window.clearTimeout(timer);
    };
  }, [isFullscreen]);

  const cycleMagnet = () => {
    setMagnetMode((prev) =>
      prev === 'normal' ? 'weak_magnet' : prev === 'weak_magnet' ? 'strong_magnet' : 'normal'
    );
  };

  // Filtered search results for Symbol Search & Compare modals
  const filterSymbols = useCallback(
    (q: string) => {
      const needle = q.trim().toLowerCase();
      const idxMatches = INDEX_SEARCH_ITEMS.filter(
        (i) =>
          !needle ||
          i.symbol.toLowerCase().includes(needle) ||
          i.name.toLowerCase().includes(needle)
      ).map((i) => {
        const tapeItem = tape.find((t) => t.symbol.toUpperCase() === i.symbol.toUpperCase());
        return {
          symbol: i.symbol,
          name: i.name,
          exchange: i.exchange,
          sector: 'Index / Macro',
          cmp: tapeItem?.lastValue ?? null,
          chgPct: tapeItem?.change1dPct ?? null,
          vgmGrade: null as StockRecord['vgmGrade'] | null,
        };
      });

      const stockMatches = stocks
        .filter(
          (s) =>
            !needle ||
            s.ticker.toLowerCase().includes(needle) ||
            s.name.toLowerCase().includes(needle) ||
            getDisplaySector(s).toLowerCase().includes(needle)
        )
        .slice(0, 40)
        .map((s) => ({
          symbol: s.ticker,
          name: s.name,
          exchange: 'NSE',
          sector: getDisplaySector(s),
          cmp: s.cmp,
          chgPct: s.change1dPct,
          vgmGrade: s.vgmGrade,
        }));

      return [...idxMatches, ...stockMatches].slice(0, 50);
    },
    [stocks, tape]
  );

  const symbolSearchResults = useMemo(
    () => (symbolModalOpen ? filterSymbols(symbolQuery) : []),
    [filterSymbols, symbolModalOpen, symbolQuery]
  );

  const compareSearchResults = useMemo(
    () => (compareModalOpen ? filterSymbols(compareQuery) : []),
    [compareModalOpen, compareQuery, filterSymbols]
  );

  const activeDrawings = workspace.drawingsBySymbol[activeDrawingKey] ?? [];
  const activeDrawingHist = useMemo(() => {
    void historyRevision;
    const h = drawingHistoryRef.current[activeDrawingKey];
    return {
      canUndo: Boolean(h && h.past.length > 0),
      canRedo: Boolean(h && h.future.length > 0),
    };
  }, [activeDrawingKey, historyRevision]);

  const gridClass = maximizedPaneId
    ? 'grid-cols-1 grid-rows-1'
    : layoutMode === '1x1'
    ? 'grid-cols-1 grid-rows-1'
    : layoutMode === '1x2'
    ? 'grid-cols-1 lg:grid-cols-2 grid-rows-1'
    : layoutMode === '2x1'
    ? 'grid-cols-1 grid-rows-2'
    : layoutMode === '1x3'
    ? 'grid-cols-1 lg:grid-cols-3 grid-rows-1'
    : layoutMode === '3x1'
    ? 'grid-cols-1 grid-rows-3'
    : layoutMode === '1+2' || layoutMode === '2+1' || layoutMode === '1+2h' || layoutMode === '2h+1' || layoutMode === '2x2'
    ? 'grid-cols-1 lg:grid-cols-2 grid-rows-2'
    : layoutMode === '1x4'
    ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4 grid-rows-1'
    : layoutMode === '1+3'
    ? 'grid-cols-1 lg:grid-cols-2 grid-rows-3'
    : layoutMode === '1+3h'
    ? 'grid-cols-1 lg:grid-cols-3 grid-rows-2'
    : layoutMode === '2x3'
    ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3 grid-rows-2'
    : layoutMode === '3x2'
    ? 'grid-cols-1 lg:grid-cols-2 grid-rows-3'
    : layoutMode === '2x4'
    ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4 grid-rows-2'
    : 'grid-cols-1 lg:grid-cols-2 grid-rows-4';

  const toolGroups: Array<{
    id: DrawingToolDef['group'];
    label: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'LINES', label: 'Trend & S/R Lines', icon: TrendingUp },
    { id: 'CHANNELS_FIB', label: 'Channels & Fibonacci', icon: SlidersHorizontal },
    { id: 'MEASURE_RR', label: 'Measure & Risk:Reward', icon: Ruler },
    { id: 'SHAPES', label: 'Zones, Brush & Notes', icon: Square },
  ];

  return (
    <div
      ref={rootRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-[90] w-screen h-screen flex flex-col bg-nv-canvas text-nv-ink border-0 rounded-none overflow-hidden select-none'
          : 'flex flex-col h-[calc(100vh-58px)] min-h-[640px] bg-nv-canvas text-nv-ink border border-nv-border rounded-xl overflow-hidden select-none'
      }
    >
      {/* ===================================================================== */}
      {/* TOP BROKER TOOLBAR                                                    */}
      {/* ===================================================================== */}
      <div className="h-9 bg-nv-chrome border-b border-nv-border px-2 flex items-center gap-1.5 overflow-x-auto shrink-0">
        {/* Symbol Search Trigger */}
        <button
          type="button"
          onClick={() => {
            setSymbolQuery('');
            setSymbolModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 h-7 px-2 rounded-md bg-nv-surface hover:bg-nv-surface-hover border border-nv-border-strong text-xs font-bold text-nv-ink cursor-pointer whitespace-nowrap shrink-0"
          title="Search NSE Nifty 500 stocks & indices"
        >
          <Search className="w-3.5 h-3.5 text-nv-accent" />
          <span className="font-mono tracking-tight">
            {formatCompactFnoSymbolLabel(activeSymbol)}
          </span>
          {activeStock && <GradeBadge grade={activeStock.vgmGrade} />}
        </button>

        <div className="w-px h-4 bg-nv-border shrink-0" />

        {/* Compact Timeframe Favorites + All Timeframes Popover */}
        <div className="inline-flex items-center bg-nv-canvas border border-nv-border rounded-md p-0.5 shrink-0">
          {INTERVAL_BUTTONS.filter((iv) => PINNED_INTERVALS.has(iv.id)).map((iv) => {
            const isSel = activePane.interval === iv.id;
            return (
              <button
                key={iv.id}
                type="button"
                onClick={() => selectIntervalForActivePane(iv.id)}
                className={`px-1.5 py-0.5 text-[11px] font-mono rounded transition-colors cursor-pointer whitespace-nowrap ${
                  isSel
                    ? 'bg-nv-primary text-nv-on-primary font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                }`}
              >
                {iv.label}
              </button>
            );
          })}
          <button
            ref={tfBtnRef}
            type="button"
            onClick={() => {
              setTfMenuOpen((v) => !v);
              setStyleMenuOpen(false);
              setOverlayMenuOpen(false);
              setLayoutMenuOpen(false);
              setToolsMenuOpen(false);
            }}
            title="All Timeframes (1m – 1M)"
            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] font-mono rounded transition-colors cursor-pointer whitespace-nowrap ${
              !PINNED_INTERVALS.has(activePane.interval)
                ? 'bg-nv-primary text-nv-on-primary font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
            }`}
          >
            {!PINNED_INTERVALS.has(activePane.interval) && (
              <span>{INTERVAL_BUTTONS.find((b) => b.id === activePane.interval)?.label ?? activePane.interval}</span>
            )}
            <ChevronDown className="w-3 h-3" />
          </button>
          <FloatingPopover
            open={tfMenuOpen}
            anchorEl={tfBtnRef.current}
            onClose={() => setTfMenuOpen(false)}
            placement="bottom-start"
            className="w-44 p-1.5 grid grid-cols-3 gap-1"
          >
            {INTERVAL_BUTTONS.map((iv) => {
              const isSel = activePane.interval === iv.id;
              return (
                <button
                  key={iv.id}
                  type="button"
                  onClick={() => {
                    selectIntervalForActivePane(iv.id);
                    setTfMenuOpen(false);
                  }}
                  className={`py-1 text-[11px] font-mono rounded text-center cursor-pointer ${
                    isSel
                      ? 'bg-nv-primary text-nv-on-primary font-semibold'
                      : 'text-nv-ink-2 hover:bg-nv-surface-hover'
                  }`}
                >
                  {iv.label}
                </button>
              );
            })}
          </FloatingPopover>
        </div>

        {/* Range Selector */}
        <select
          aria-label="Chart history range"
          value={activePane.range}
          onChange={(e) => selectRangeForActivePane(e.target.value)}
          className="h-7 px-1.5 text-[11px] font-mono bg-nv-surface border border-nv-border rounded-md text-nv-ink cursor-pointer shrink-0"
        >
          {RANGE_OPTIONS.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>

        <div className="w-px h-4 bg-nv-border shrink-0" />

        {/* Chart Style Selector */}
        <div className="shrink-0">
          <button
            ref={styleBtnRef}
            type="button"
            onClick={() => {
              setStyleMenuOpen((v) => !v);
              setOverlayMenuOpen(false);
              setLayoutMenuOpen(false);
              setToolsMenuOpen(false);
            }}
            className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium text-nv-ink-2 bg-nv-surface hover:bg-nv-surface-hover border border-nv-border cursor-pointer whitespace-nowrap"
          >
            <Activity className="w-3.5 h-3.5 text-nv-ink-muted" />
            <span>{CHART_STYLE_OPTIONS.find((s) => s.id === chartStyle)?.label ?? 'Candles'}</span>
            <ChevronDown className="w-3 h-3 text-nv-ink-subtle" />
          </button>
          <FloatingPopover
            open={styleMenuOpen}
            anchorEl={styleBtnRef.current}
            onClose={() => setStyleMenuOpen(false)}
            placement="bottom-start"
            className="w-40 py-1"
          >
            {CHART_STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setChartStyle(opt.id);
                  setStyleMenuOpen(false);
                }}
                className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between hover:bg-nv-surface-hover cursor-pointer ${
                  chartStyle === opt.id ? 'text-nv-accent font-semibold' : 'text-nv-ink-2'
                }`}
              >
                <span>{opt.label}</span>
                {chartStyle === opt.id && <Check className="w-3.5 h-3.5" />}
              </button>
            ))}
          </FloatingPopover>
        </div>

        {/* Indicators & Templates Modal Trigger */}
        <button
          type="button"
          onClick={() => {
            setIndicatorQuery('');
            setIndicatorModalOpen(true);
          }}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium text-nv-ink-2 bg-nv-surface hover:bg-nv-surface-hover border border-nv-border cursor-pointer whitespace-nowrap shrink-0"
        >
          <Layers className="w-3.5 h-3.5 text-nv-accent" />
          <span>Indicators</span>
          <span className="num text-[10px] px-1 rounded bg-nv-canvas text-nv-ink-muted border border-nv-border">
            {activePane.mainConfigs.length + activePane.subConfigs.length}
          </span>
        </button>

        {/* F&O Contract Chart Picker + Collapsible F&O Bar Toggle */}
        <div className="inline-flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setFnoModalOpen(true)}
            className="inline-flex items-center gap-1 h-7 px-2 rounded-l-md text-[11px] font-medium text-amber-400 bg-nv-surface hover:bg-nv-surface-hover border border-nv-border cursor-pointer whitespace-nowrap"
            title="Open Futures & Options (FUT / CE / PE) Contract Chart"
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">F&amp;O</span>
          </button>
          {(isNiftyFnoTicker(activeUnderlying) ||
            isFnoContractSymbol(activeSymbol) ||
            ['NIFTY 50', 'BANK NIFTY', 'NIFTY FIN SERVICE', 'NIFTY MIDCAP 100', 'SENSEX'].includes(
              activeUnderlying
            )) && (
            <button
              type="button"
              onClick={() => setFnoBarOpen((v) => !v)}
              title="Toggle F&O Quick-Switch Sub-Bar"
              className={`h-7 px-1 rounded-r-md border-y border-r border-nv-border text-[10px] font-mono cursor-pointer transition-colors ${
                fnoBarOpen || isFnoContractSymbol(activeSymbol)
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'bg-nv-surface text-nv-ink-subtle hover:text-nv-ink'
              }`}
            >
              <ChevronDown
                className={`w-3 h-3 transition-transform ${
                  fnoBarOpen || isFnoContractSymbol(activeSymbol) ? 'rotate-180' : ''
                }`}
              />
            </button>
          )}
        </div>

        {/* Active Compare Badge (only shown when actively comparing) */}
        {compareSymbol && (
          <button
            type="button"
            onClick={() => {
              setCompareQuery('');
              setCompareModalOpen(true);
            }}
            className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border bg-sky-500/15 text-nv-info border-sky-500/40 cursor-pointer whitespace-nowrap shrink-0"
            title="Compare relative performance (%) against Nifty 50 or peer stock"
          >
            <GitCompare className="w-3.5 h-3.5" />
            <span>vs {compareSymbol}</span>
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                handleApplyCompareSymbol(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.stopPropagation();
                  handleApplyCompareSymbol(null);
                }
              }}
              className="ml-0.5 hover:text-nv-ink"
              aria-label="Clear compare symbol"
            >
              <X className="w-3 h-3" />
            </span>
          </button>
        )}

        {/* Unified Overlays Popover (Altron 15m ORB + Desk Intel Overlays) */}
        {(() => {
          const deskOverlayCount =
            (deskOverlays.showAutoSR ? 1 : 0) +
            (deskOverlays.showPatterns ? 1 : 0) +
            (deskOverlays.showOiSrLevels ? 1 : 0) +
            (deskOverlays.showOiProfile ? 1 : 0) +
            (deskOverlays.showVolumeProfile ? 1 : 0) +
            (deskOverlays.showSessionBreaks ? 1 : 0) +
            (deskOverlays.showDcfTargets ? 1 : 0) +
            (deskOverlays.show52wAndDma ? 1 : 0) +
            (deskOverlays.showEventMarkers ? 1 : 0);
          const totalActiveOverlays =
            deskOverlayCount + (isAltronOnActivePane ? 1 : 0) + (isGfsOnActivePane ? 1 : 0);
          return (
            <div className="shrink-0">
              <button
                ref={overlayBtnRef}
                type="button"
                onClick={() => {
                  setOverlayMenuOpen((v) => !v);
                  setStyleMenuOpen(false);
                  setLayoutMenuOpen(false);
                  setToolsMenuOpen(false);
                }}
                className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border cursor-pointer whitespace-nowrap ${
                  isAltronOnActivePane || isGfsOnActivePane
                    ? 'bg-emerald-500/15 text-nv-positive border-emerald-500/40'
                    : deskOverlayCount > 0
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                    : 'text-nv-ink-2 bg-nv-surface hover:bg-nv-surface-hover border-nv-border'
                }`}
                title="Altron 15m ORB, GFS RSI (L/S) & Institutional Chart Overlays"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Overlays</span>
                {totalActiveOverlays > 0 && (
                  <span className="num text-[10px] px-1 rounded bg-nv-canvas text-nv-ink-muted border border-nv-border">
                    {totalActiveOverlays}
                  </span>
                )}
                <ChevronDown className="w-3 h-3" />
              </button>
              <FloatingPopover
                open={overlayMenuOpen}
                anchorEl={overlayBtnRef.current}
                onClose={() => setOverlayMenuOpen(false)}
                placement="bottom-start"
                className="w-72 p-2 space-y-1.5"
              >
                <div className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle px-1">
                  Execution Presets
                </div>
                <button
                  type="button"
                  onClick={handleToggleAltronPreset}
                  className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border text-left cursor-pointer transition-colors ${
                    isAltronOnActivePane
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-nv-ink'
                      : 'bg-nv-canvas border-nv-border hover:bg-nv-surface-hover text-nv-ink'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-nv-positive shrink-0" />
                      <span>Altron 15m ORB</span>
                    </div>
                    <div className="text-[10px] text-nv-ink-subtle truncate">
                      MTF 15m/1H/4H/1D filter, Sniper &amp; R1–R3 targets
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                      isAltronOnActivePane
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-nv-surface text-nv-ink-muted border border-nv-border'
                    }`}
                  >
                    {isAltronOnActivePane ? 'ON' : 'OFF'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleGfsPreset}
                  data-testid="toggle-gfs-overlay-btn"
                  className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border text-left cursor-pointer transition-colors ${
                    isGfsOnActivePane
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-nv-ink'
                      : 'bg-nv-canvas border-nv-border hover:bg-nv-surface-hover text-nv-ink'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-nv-accent shrink-0" />
                      <span>GFS RSI (Long + Short)</span>
                    </div>
                    <div className="text-[10px] text-nv-ink-subtle truncate">
                      Monthly · Weekly · Daily RSI pullback/rally &amp; R stats
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                      isGfsOnActivePane
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-nv-surface text-nv-ink-muted border border-nv-border'
                    }`}
                  >
                    {isGfsOnActivePane ? 'ON' : 'OFF'}
                  </span>
                </button>

                <div className="border-t border-nv-border pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle px-1">
                  Institutional Chart Overlays
                </div>
                <label className="flex items-center justify-between px-2 py-1 rounded hover:bg-nv-surface-hover cursor-pointer text-xs text-nv-ink">
                  <span>Strike OI Profile (Call / Put)</span>
                  <input
                    type="checkbox"
                    data-testid="toggle-strike-oi-profile-checkbox"
                    checked={Boolean(deskOverlays.showOiProfile)}
                    onChange={(e) =>
                      setDeskOverlays((prev) => ({ ...prev, showOiProfile: e.target.checked }))
                    }
                    className="accent-nv-accent"
                  />
                </label>
                <div className="px-2 pb-1">
                  <div className="grid grid-cols-4 gap-1 bg-nv-canvas border border-nv-border rounded p-0.5">
                    {(
                      [
                        { id: 'TOTAL_OI', label: 'Total OI' },
                        { id: 'CHG_OI', label: 'ΔOI' },
                        { id: 'COMBINED', label: 'OI+ΔOI' },
                        { id: 'NET_PUT_CALL', label: 'Net P−C' },
                      ] as const
                    ).map((m) => {
                      const active = (deskOverlays.oiProfileMode ?? 'TOTAL_OI') === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            setDeskOverlays((prev) => ({
                              ...prev,
                              showOiProfile: true,
                              oiProfileMode: m.id,
                            }))
                          }
                          className={`px-1 py-0.5 rounded text-[10px] font-mono cursor-pointer transition-colors ${
                            active && deskOverlays.showOiProfile
                              ? 'bg-nv-accent text-white font-semibold'
                              : active
                              ? 'bg-nv-surface text-nv-accent border border-nv-accent/40'
                              : 'text-nv-ink-muted hover:text-nv-ink'
                          }`}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <label className="flex items-center justify-between px-2 py-1 rounded hover:bg-nv-surface-hover cursor-pointer text-xs text-nv-ink">
                  <span>Writer Range Band (Put S1 – Call R1)</span>
                  <input
                    type="checkbox"
                    checked={deskOverlays.showOiWriterRange !== false}
                    onChange={(e) =>
                      setDeskOverlays((prev) => ({ ...prev, showOiWriterRange: e.target.checked }))
                    }
                    className="accent-nv-accent"
                  />
                </label>
                <label className="flex items-center justify-between px-2 py-1 rounded hover:bg-nv-surface-hover cursor-pointer text-xs text-nv-ink">
                  <span>OI Flow &amp; PCR Sub-Pane</span>
                  <input
                    type="checkbox"
                    checked={activePane.subConfigs.some((c) => c.name === 'OI_PCR')}
                    onChange={() => handleAddOrToggleIndicator('OI_PCR')}
                    className="accent-nv-accent"
                  />
                </label>
                <label className="flex items-center justify-between px-2 py-1 rounded hover:bg-nv-surface-hover cursor-pointer text-xs text-nv-ink">
                  <span>Broker OI Support &amp; Resistance</span>
                  <input
                    type="checkbox"
                    checked={Boolean(deskOverlays.showOiSrLevels)}
                    onChange={(e) =>
                      setDeskOverlays((prev) => ({ ...prev, showOiSrLevels: e.target.checked }))
                    }
                    className="accent-nv-accent"
                  />
                </label>
                <label className="flex items-center justify-between px-2 py-1 rounded hover:bg-nv-surface-hover cursor-pointer text-xs text-nv-ink">
                  <span>Auto Pivot Support &amp; Resistance</span>
                  <input
                    type="checkbox"
                    checked={deskOverlays.showAutoSR}
                    onChange={(e) =>
                      setDeskOverlays((prev) => ({ ...prev, showAutoSR: e.target.checked }))
                    }
                    className="accent-nv-accent"
                  />
                </label>
                <label className="flex items-center justify-between px-2 py-1 rounded hover:bg-nv-surface-hover cursor-pointer text-xs text-nv-ink">
                  <span>Chart Pattern Detector (19 Patterns)</span>
                  <input
                    type="checkbox"
                    checked={Boolean(deskOverlays.showPatterns)}
                    onChange={(e) =>
                      setDeskOverlays((prev) => ({ ...prev, showPatterns: e.target.checked }))
                    }
                    className="accent-nv-accent"
                  />
                </label>
                <label className="flex items-center justify-between px-2 py-1 rounded hover:bg-nv-surface-hover cursor-pointer text-xs text-nv-ink">
                  <span>Volume Profile Histogram (VPVR + POC)</span>
                  <input
                    type="checkbox"
                    checked={deskOverlays.showVolumeProfile}
                    onChange={(e) =>
                      setDeskOverlays((prev) => ({ ...prev, showVolumeProfile: e.target.checked }))
                    }
                    className="accent-nv-accent"
                  />
                </label>
                <label className="flex items-center justify-between px-2 py-1 rounded hover:bg-nv-surface-hover cursor-pointer text-xs text-nv-ink">
                  <span>Session Break Dividers (IST)</span>
                  <input
                    type="checkbox"
                    checked={deskOverlays.showSessionBreaks}
                    onChange={(e) =>
                      setDeskOverlays((prev) => ({ ...prev, showSessionBreaks: e.target.checked }))
                    }
                    className="accent-nv-accent"
                  />
                </label>
                <label className="flex items-center justify-between px-2 py-1 rounded hover:bg-nv-surface-hover cursor-pointer text-xs text-nv-ink">
                  <span>DCF Bull / Base / Bear Targets</span>
                  <input
                    type="checkbox"
                    checked={deskOverlays.showDcfTargets}
                    onChange={(e) =>
                      setDeskOverlays((prev) => ({ ...prev, showDcfTargets: e.target.checked }))
                    }
                    className="accent-nv-accent"
                  />
                </label>
                <label className="flex items-center justify-between px-2 py-1 rounded hover:bg-nv-surface-hover cursor-pointer text-xs text-nv-ink">
                  <span>52W High / Low &amp; 200-DMA</span>
                  <input
                    type="checkbox"
                    checked={deskOverlays.show52wAndDma}
                    onChange={(e) =>
                      setDeskOverlays((prev) => ({ ...prev, show52wAndDma: e.target.checked }))
                    }
                    className="accent-nv-accent"
                  />
                </label>
                <label className="flex items-center justify-between px-2 py-1 rounded hover:bg-nv-surface-hover cursor-pointer text-xs text-nv-ink">
                  <span>Bulk Deals, Reg-30 &amp; Earnings Pins</span>
                  <input
                    type="checkbox"
                    checked={deskOverlays.showEventMarkers}
                    onChange={(e) =>
                      setDeskOverlays((prev) => ({ ...prev, showEventMarkers: e.target.checked }))
                    }
                    className="accent-nv-accent"
                  />
                </label>
              </FloatingPopover>
            </div>
          );
        })()}

        {/* Spacer */}
        <div className="flex-1 min-w-2" />

        {/* Multi-Chart Layout, Sync & Presets Popover */}
        <div className="shrink-0">
          <button
            ref={layoutBtnRef}
            type="button"
            onClick={() => {
              setLayoutMenuOpen((v) => !v);
              setStyleMenuOpen(false);
              setOverlayMenuOpen(false);
              setToolsMenuOpen(false);
            }}
            className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border cursor-pointer whitespace-nowrap ${
              layoutMode !== '1x1'
                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                : 'text-nv-ink-2 bg-nv-surface hover:bg-nv-surface-hover border-nv-border'
            }`}
            title="Multi-chart grid layouts, sync matrix & MTF presets"
          >
            {layoutMode === '1x1' ? (
              <LayoutGrid className="w-3.5 h-3.5" />
            ) : layoutMode === '1x2' ? (
              <Columns2 className="w-3.5 h-3.5" />
            ) : layoutMode === '2x1' ? (
              <Rows2 className="w-3.5 h-3.5" />
            ) : layoutMode === '1x3' ? (
              <Columns3 className="w-3.5 h-3.5" />
            ) : layoutMode === '1+2' ? (
              <PanelLeft className="w-3.5 h-3.5" />
            ) : layoutMode === '2x2' ? (
              <Grid2x2 className="w-3.5 h-3.5" />
            ) : (
              <Grid3x3 className="w-3.5 h-3.5" />
            )}
            <span className="font-mono">{layoutMode}</span>
          </button>
          <FloatingPopover
            open={layoutMenuOpen}
            anchorEl={layoutBtnRef.current}
            onClose={() => setLayoutMenuOpen(false)}
            placement="bottom-end"
            className="w-72 p-2.5 space-y-2.5 max-h-[82vh] overflow-y-auto"
          >
            <div className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle px-0.5">
              Chart Grid Layout (17 Setups · Up to 8 Charts)
            </div>
            {(['1–2', '3', '4', '6–8'] as const).map((group) => (
              <div key={group} className="space-y-1">
                <div className="text-[9px] font-medium uppercase tracking-wider text-nv-ink-subtle/80 px-0.5">
                  {group} {group === '1–2' ? 'Panes' : 'Charts'}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {CHART_LAYOUT_OPTIONS.filter((o) => o.group === group).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      title={`${opt.title} (${opt.panes} pane${opt.panes > 1 ? 's' : ''})`}
                      onClick={() => {
                        setLayoutMode(opt.id);
                        setMaximizedPaneId(null);
                      }}
                      className={`py-1.5 px-1 flex flex-col items-center gap-1 rounded border cursor-pointer transition-colors ${
                        layoutMode === opt.id
                          ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                          : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:bg-nv-surface-hover'
                      }`}
                    >
                      <svg
                        viewBox="0 0 24 16"
                        className="w-6 h-4 shrink-0"
                        aria-hidden="true"
                      >
                        {opt.rects.map(([x, y, w, h], ri) => (
                          <rect
                            key={ri}
                            x={x}
                            y={y}
                            width={w}
                            height={h}
                            rx={1}
                            fill="currentColor"
                            opacity={layoutMode === opt.id ? 0.92 : 0.72}
                          />
                        ))}
                      </svg>
                      <span className="text-[10px] font-mono leading-none">{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}

            <div className="border-t border-nv-border pt-2 space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle px-0.5">
                Sync Across Panes
              </div>
              <label className="flex items-center justify-between px-1 py-1 text-xs text-nv-ink cursor-pointer hover:bg-nv-surface-hover rounded">
                <span>Symbol (MTF mode)</span>
                <input
                  type="checkbox"
                  checked={syncSymbol}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setSyncSymbol(next);
                    if (next) {
                      setPanes((prev) =>
                        prev.map((p) => ({ ...p, symbol: activeSymbol.toUpperCase() }))
                      );
                    }
                  }}
                  className="accent-nv-accent cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between px-1 py-1 text-xs text-nv-ink cursor-pointer hover:bg-nv-surface-hover rounded">
                <span>Timeframe (Interval)</span>
                <input
                  type="checkbox"
                  checked={syncInterval}
                  onChange={(e) => setSyncInterval(e.target.checked)}
                  className="accent-nv-accent cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between px-1 py-1 text-xs text-nv-ink cursor-pointer hover:bg-nv-surface-hover rounded">
                <span>Crosshair Timestamp</span>
                <input
                  type="checkbox"
                  checked={syncCrosshair}
                  onChange={(e) => setSyncCrosshair(e.target.checked)}
                  className="accent-nv-accent cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between px-1 py-1 text-xs text-nv-ink cursor-pointer hover:bg-nv-surface-hover rounded">
                <span>Time Scroll &amp; Date</span>
                <input
                  type="checkbox"
                  checked={syncScroll}
                  onChange={(e) => setSyncScroll(e.target.checked)}
                  className="accent-nv-accent cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between px-1 py-1 text-xs text-nv-ink cursor-pointer hover:bg-nv-surface-hover rounded">
                <span>Sync Studies (Default: Per-Pane)</span>
                <input
                  type="checkbox"
                  checked={syncIndicators}
                  onChange={(e) => setSyncIndicators(e.target.checked)}
                  className="accent-nv-accent cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between px-1 py-1 text-xs text-nv-ink cursor-pointer hover:bg-nv-surface-hover rounded">
                <span>Drawings (Same Symbol)</span>
                <input
                  type="checkbox"
                  checked={syncDrawings}
                  onChange={(e) => setSyncDrawings(e.target.checked)}
                  className="accent-nv-accent cursor-pointer"
                />
              </label>

              {visiblePaneCount > 1 && (
                <button
                  type="button"
                  onClick={handleCopyStudiesToAllPanes}
                  className="w-full mt-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2 text-[11px] font-medium rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-accent cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  Copy Pane {safeActiveIdx + 1} Studies to All
                </button>
              )}
            </div>

            <div className="border-t border-nv-border pt-2 space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle px-0.5">
                1-Click Workspace Presets
              </div>
              <div className="space-y-1">
                {MULTICHART_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleApplyMultichartPreset(preset)}
                    className="w-full px-2 py-1.5 rounded-md bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-left cursor-pointer transition-colors"
                  >
                    <div className="text-[11px] font-semibold text-nv-ink">{preset.name}</div>
                    <div className="text-[10px] text-nv-ink-muted leading-tight mt-0.5">
                      {preset.description}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </FloatingPopover>
        </div>

        {/* Tools Popover (Scale Lin/Log/%, Engine Switcher, Bar Replay, Reset View, Export PNG) */}
        <div className="shrink-0">
          <button
            ref={toolsBtnRef}
            type="button"
            onClick={() => {
              setToolsMenuOpen((v) => !v);
              setStyleMenuOpen(false);
              setOverlayMenuOpen(false);
              setLayoutMenuOpen(false);
            }}
            className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-medium border cursor-pointer whitespace-nowrap ${
              replayEnabled
                ? 'bg-amber-500/15 text-nv-warn border-amber-500/40'
                : chartEngine === 'TRADINGVIEW_UDF' || scaleType !== 'normal'
                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                : 'text-nv-ink-2 bg-nv-surface hover:bg-nv-surface-hover border-nv-border'
            }`}
            title="Scale (Lin/Log/%), Chart Engine, Bar Replay, Reset & Export PNG"
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>Tools</span>
            {replayEnabled && (
              <span className="text-[11px] font-mono uppercase text-nv-warn">Replay</span>
            )}
            <ChevronDown className="w-3 h-3 text-nv-ink-subtle" />
          </button>
          <FloatingPopover
            open={toolsMenuOpen}
            anchorEl={toolsBtnRef.current}
            onClose={() => setToolsMenuOpen(false)}
            placement="bottom-end"
            className="w-64 p-2.5 space-y-2.5"
          >
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle px-0.5">
                Price Scale
              </div>
              <div className="grid grid-cols-3 gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5">
                {(
                  [
                    { id: 'normal', label: 'Linear' },
                    { id: 'log', label: 'Log' },
                    { id: 'percentage', label: '%' },
                  ] as const
                ).map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => setScaleType(sc.id)}
                    className={`py-1 text-[11px] font-mono rounded cursor-pointer ${
                      scaleType === sc.id
                        ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {sc.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle px-0.5">
                Chart Engine
              </div>
              <div className="grid grid-cols-2 gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5">
                <button
                  type="button"
                  onClick={() => setChartEngine('VELA_PRO')}
                  className={`py-1 text-[11px] font-semibold rounded cursor-pointer ${
                    chartEngine === 'VELA_PRO'
                      ? 'bg-nv-primary text-nv-on-primary'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  Vela Pro
                </button>
                <button
                  type="button"
                  onClick={() => setChartEngine('TRADINGVIEW_UDF')}
                  className={`py-1 text-[11px] font-semibold rounded cursor-pointer ${
                    chartEngine === 'TRADINGVIEW_UDF'
                      ? 'bg-nv-primary text-nv-on-primary'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  TV Library
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle px-0.5 flex items-center justify-between">
                <span>Background Feed Sync</span>
                <span className="text-[9px] text-nv-accent">Quota Safe</span>
              </div>
              <div className="grid grid-cols-5 gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5">
                {(['OFF', '15s', '30s', '1m', '15m'] as const).map((iv) => (
                  <button
                    key={iv}
                    type="button"
                    onClick={() => setFeedSyncInterval(iv)}
                    className={`py-1 text-[11px] font-mono rounded cursor-pointer ${
                      feedSyncInterval === iv
                        ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {iv}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-nv-border pt-2 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setPineModalOpen(true);
                  setToolsMenuOpen(false);
                }}
                className="w-full px-2 py-1.5 rounded-md text-xs flex items-center gap-2 text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5 text-nv-accent" />
                Pine Script® v5/v6 Studio
              </button>
              <button
                type="button"
                onClick={() => {
                  setCompareQuery('');
                  setCompareModalOpen(true);
                  setToolsMenuOpen(false);
                }}
                className="w-full px-2 py-1.5 rounded-md text-xs flex items-center justify-between text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <GitCompare className="w-3.5 h-3.5 text-nv-info" />
                  Compare Symbol (%)
                </span>
                {compareSymbol && (
                  <span className="text-[10px] font-mono text-nv-info">{compareSymbol}</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setReplayEnabled((v) => !v);
                  setToolsMenuOpen(false);
                }}
                className={`w-full px-2 py-1.5 rounded-md text-xs flex items-center justify-between cursor-pointer ${
                  replayEnabled
                    ? 'bg-amber-500/15 text-nv-warn font-semibold'
                    : 'hover:bg-nv-surface-hover text-nv-ink'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Play className="w-3.5 h-3.5" />
                  Bar Replay Simulator
                </span>
                <span className="text-[10px] font-mono">{replayEnabled ? 'ON' : 'OFF'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  handleResetCleanChart();
                  setToolsMenuOpen(false);
                }}
                className="w-full px-2 py-1.5 rounded-md text-xs flex items-center gap-2 text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-nv-accent" />
                Clean Chart (Price + Vol)
              </button>
              <button
                type="button"
                onClick={() => {
                  activePaneHandle()?.resetView();
                  setToolsMenuOpen(false);
                }}
                className="w-full px-2 py-1.5 rounded-md text-xs flex items-center gap-2 text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-nv-ink-muted" />
                Reset Zoom &amp; Scroll
              </button>
              <button
                type="button"
                onClick={() => {
                  handleExportPng();
                  setToolsMenuOpen(false);
                }}
                className="w-full px-2 py-1.5 rounded-md text-xs flex items-center gap-2 text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5 text-nv-ink-muted" />
                Export PNG Snapshot
              </button>
            </div>
          </FloatingPopover>
        </div>

        <div className="ml-auto flex items-center gap-1 shrink-0">
          {/* Live IST Bar-Close Countdown */}
          {barCountdown && (
            <span
              className="hidden md:inline-flex items-center gap-1 h-7 px-2 rounded-md bg-nv-canvas border border-nv-border text-[10.5px] font-mono text-nv-ink-muted num"
              title="Time remaining until current NSE IST bar closes"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-nv-positive animate-pulse" />
              {barCountdown}
            </span>
          )}

          {/* 1-Click Scale Cycler (Normal | % | Log) */}
          <button
            type="button"
            onClick={() => {
              const order: ChartScaleType[] = ['normal', 'percentage', 'log'];
              const next = order[(order.indexOf(scaleType) + 1) % order.length];
              setScaleType(next);
            }}
            title="Cycle Price Scale: Linear / % / Log"
            className={`h-7 px-2 rounded-md text-[11px] font-mono border cursor-pointer transition-colors ${
              scaleType !== 'normal'
                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 font-semibold'
                : 'bg-nv-surface text-nv-ink-muted hover:text-nv-ink border-nv-border'
            }`}
          >
            {scaleType === 'normal' ? 'Lin' : scaleType === 'percentage' ? '%' : 'Log'}
          </button>

          {/* 1-Click PNG Snapshot */}
          <button
            type="button"
            onClick={handleExportPng}
            title="Save PNG Chart Snapshot"
            aria-label="Save PNG snapshot"
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover border border-nv-border bg-nv-surface cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
          </button>

          {/* 1-Click Zen Focus Mode (Shift+Z) */}
          <button
            type="button"
            onClick={() => setZenMode((v) => !v)}
            title="Toggle Zen Focus Mode (Shift+Z)"
            className={`h-7 px-2 rounded-md text-[11px] font-semibold border cursor-pointer transition-colors ${
              zenMode
                ? 'bg-nv-accent/20 text-nv-accent border-nv-accent/50'
                : 'bg-nv-surface text-nv-ink-muted hover:text-nv-ink border-nv-border'
            }`}
          >
            Zen
          </button>

          {/* Fullscreen & Right Dock Toggle */}
          <button
            type="button"
            onClick={handleToggleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen Chart View (Esc)' : 'View Charts in Full Screen (Shift+F)'}
            aria-label="Toggle fullscreen"
            className={`inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-semibold border cursor-pointer whitespace-nowrap transition-colors ${
              isFullscreen
                ? 'bg-nv-primary text-nv-on-primary border-nv-primary'
                : 'text-nv-ink-2 bg-nv-surface hover:bg-nv-surface-hover border-nv-border'
            }`}
          >
            {isFullscreen ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            <span className="hidden xl:inline">{isFullscreen ? 'Exit' : 'Full'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setZenMode(false);
              setWatchlistOpen((v) => !v);
            }}
            title={watchlistOpen ? 'Hide Right Dock Panel' : 'Show Right Dock Panel'}
            aria-label="Toggle right dock panel"
            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover border border-nv-border bg-nv-surface cursor-pointer"
          >
            {watchlistOpen && !zenMode ? (
              <PanelRightClose className="w-3.5 h-3.5" />
            ) : (
              <PanelRightOpen className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Slim F&O Derivative Switcher Sub-Bar (collapsible on spot equities, auto-visible for FUT/CE/PE contracts) */}
      {(fnoBarOpen || isFnoContractSymbol(activeSymbol)) &&
        (isNiftyFnoTicker(activeUnderlying) ||
        isFnoContractSymbol(activeSymbol) ||
        ['NIFTY 50', 'BANK NIFTY', 'NIFTY FIN SERVICE', 'NIFTY MIDCAP 100', 'SENSEX'].includes(
          activeUnderlying
        )) && (
        <div className="bg-nv-chrome/80 border-b border-nv-border px-2 py-1 flex items-center justify-between gap-2 overflow-x-auto shrink-0">
          <FnoQuickSwitchBar
            symbol={activeSymbol}
            spotPriceHint={
              activeStock?.cmp ??
              tape.find((t) => t.symbol.toUpperCase() === activeUnderlying)?.lastValue
            }
            onSelectSymbol={(nextSym) => {
              selectSymbolForActivePane(nextSym);
              showChartToast(`Switched chart to ${formatCompactFnoSymbolLabel(nextSym)}`);
            }}
            onEnableSpotSync={handleEnableSpotSync}
            spotSyncActive={
              layoutMode === '1x2' &&
              syncCrosshair &&
              isFnoContractSymbol(panes[0]?.symbol ?? '') &&
              isFnoContractSymbol(panes[1]?.symbol ?? '')
            }
            onOpenFullChain={() => setFnoModalOpen(true)}
          />
          <button
            type="button"
            data-testid="fno-bar-oi-profile-btn"
            onClick={() =>
              setDeskOverlays((prev) => ({ ...prev, showOiProfile: !prev.showOiProfile }))
            }
            className={`inline-flex items-center gap-1.5 h-6 px-2 rounded border text-[10.5px] font-mono cursor-pointer shrink-0 whitespace-nowrap transition-colors ${
              deskOverlays.showOiProfile
                ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent font-semibold'
                : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
            }`}
            title="Show horizontal Call & Put Open Interest profile for each strike on the chart"
          >
            <Layers className="w-3 h-3 shrink-0" />
            <span>OI Profile</span>
            <span
              className={`text-[9px] uppercase px-1 rounded ${
                deskOverlays.showOiProfile
                  ? 'bg-emerald-500/20 text-nv-positive'
                  : 'bg-nv-surface text-nv-ink-subtle'
              }`}
            >
              {deskOverlays.showOiProfile ? 'ON' : 'OFF'}
            </span>
          </button>
          {deskOverlays.showOiProfile && (
            <div className="inline-flex items-center bg-nv-canvas border border-nv-border rounded p-0.5 text-[10px] font-mono shrink-0">
              {(
                [
                  { id: 'TOTAL_OI', label: 'OI' },
                  { id: 'CHG_OI', label: 'ΔOI' },
                  { id: 'COMBINED', label: 'OI+ΔOI' },
                  { id: 'NET_PUT_CALL', label: 'Net' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() =>
                    setDeskOverlays((prev) => ({
                      ...prev,
                      showOiProfile: true,
                      oiProfileMode: m.id,
                    }))
                  }
                  className={`px-1.5 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                    (deskOverlays.oiProfileMode ?? 'TOTAL_OI') === m.id
                      ? 'bg-nv-accent text-white font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* MAIN BODY: LEFT DRAWING RAIL + CHART CANVAS GRID + RIGHT WATCHLIST    */}
      {/* ===================================================================== */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* LEFT BROKER DRAWING RAIL */}
        {chartEngine === 'VELA_PRO' && !zenMode && (
          <div className="w-10 bg-nv-chrome border-r border-nv-border flex flex-col items-center py-2 gap-1.5 shrink-0 z-30 relative">
            {/* Pointer / Crosshair */}
            <button
              type="button"
              onClick={() => {
                setActiveDrawingTool(null);
                setOpenToolGroup(null);
              }}
              title="Crosshair Cursor (Esc)"
              aria-label="Crosshair cursor"
              className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                !activeDrawingTool
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
              }`}
            >
              <Crosshair className="w-4 h-4" />
            </button>

            <div className="w-5 h-px bg-nv-border my-0.5" />

            {/* Drawing Tool Groups with Portal Flyout Popover */}
            {toolGroups.map((grp) => {
              const Icon = grp.icon;
              const groupTools = DRAWING_TOOLS.filter((t) => t.group === grp.id);
              const isGroupActive = groupTools.some((t) => t.id === activeDrawingTool);
              const isOpen = openToolGroup === grp.id;
              return (
                <div key={grp.id}>
                  <button
                    ref={(el) => {
                      toolGroupBtnRefs.current[grp.id] = el;
                    }}
                    type="button"
                    onClick={() => {
                      if (isOpen) {
                        setOpenToolGroup(null);
                      } else {
                        setOpenToolGroup(grp.id);
                        setActiveDrawingTool(lastToolByGroup[grp.id]);
                      }
                    }}
                    title={grp.label}
                    aria-label={grp.label}
                    className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                      isGroupActive
                        ? 'bg-nv-accent/20 text-nv-accent border border-nv-accent/40'
                        : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </button>

                  <FloatingPopover
                    open={isOpen}
                    anchorEl={toolGroupBtnRefs.current[grp.id] ?? null}
                    onClose={() => setOpenToolGroup(null)}
                    placement="right-start"
                    className="w-56 py-1.5"
                  >
                    <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle flex items-center justify-between">
                      <span>{grp.label}</span>
                      <button
                        type="button"
                        onClick={() => setOpenToolGroup(null)}
                        className="text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                    {groupTools.map((tool) => (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => {
                          setActiveDrawingTool(tool.id);
                          setLastToolByGroup((prev) => ({ ...prev, [grp.id]: tool.id }));
                          setOpenToolGroup(null);
                        }}
                        className={`w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between hover:bg-nv-surface-hover cursor-pointer ${
                          activeDrawingTool === tool.id
                            ? 'text-nv-accent font-semibold bg-nv-accent/10'
                            : 'text-nv-ink-2'
                        }`}
                      >
                        <span>{tool.label}</span>
                        {tool.shortcut && (
                          <span className="text-[10px] font-mono text-nv-ink-subtle">
                            {tool.shortcut}
                          </span>
                        )}
                      </button>
                    ))}
                  </FloatingPopover>
                </div>
              );
            })}

            <div className="w-5 h-px bg-nv-border my-0.5" />

            {/* Magnet Mode Cycle */}
            <button
              type="button"
              onClick={cycleMagnet}
              title={`OHLC Magnet: ${
                magnetMode === 'normal'
                  ? 'Off'
                  : magnetMode === 'weak_magnet'
                  ? 'Weak Snap'
                  : 'Strong Snap'
              }`}
              aria-label="Toggle OHLC magnet mode"
              className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                magnetMode === 'strong_magnet'
                  ? 'bg-nv-accent/25 text-nv-accent border border-nv-accent/50'
                  : magnetMode === 'weak_magnet'
                  ? 'bg-sky-500/20 text-nv-info border border-sky-500/40'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
              }`}
            >
              <Magnet className="w-3.5 h-3.5" />
            </button>

            {/* Stay in Drawing Mode */}
            <button
              type="button"
              onClick={() => setStayInDrawingMode((v) => !v)}
              title={`Stay in Drawing Mode: ${stayInDrawingMode ? 'ON' : 'OFF'}`}
              aria-label="Toggle stay in drawing mode"
              className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                stayInDrawingMode
                  ? 'bg-nv-accent/20 text-nv-accent border border-nv-accent/40'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
              }`}
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>

            {/* Lock All Drawings */}
            <button
              type="button"
              onClick={() => setDrawingsLocked((v) => !v)}
              title={drawingsLocked ? 'Unlock all drawings' : 'Lock all drawings'}
              aria-label="Toggle lock all drawings"
              className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                drawingsLocked
                  ? 'bg-amber-500/20 text-nv-warn border border-amber-500/40'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
              }`}
            >
              {drawingsLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
            </button>

            {/* Hide / Show Drawings */}
            <button
              type="button"
              onClick={() => setDrawingsVisible((v) => !v)}
              title={drawingsVisible ? 'Hide drawings' : 'Show drawings'}
              aria-label="Toggle drawings visibility"
              className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                !drawingsVisible
                  ? 'bg-nv-negative/15 text-nv-negative border border-nv-negative/30'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
              }`}
            >
              {drawingsVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            </button>

            {/* Bottom Utility: Keyboard Shortcuts Popover + Clear Drawings */}
            <div className="mt-auto flex flex-col items-center gap-1.5">
              <button
                ref={shortcutsBtnRef}
                type="button"
                onClick={() => setShortcutsOpen((v) => !v)}
                title="Keyboard Shortcuts & Workspace Sync"
                aria-label="Keyboard shortcuts"
                className={`w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors ${
                  shortcutsOpen
                    ? 'bg-nv-accent/20 text-nv-accent border border-nv-accent/40'
                    : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                }`}
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>
              <FloatingPopover
                open={shortcutsOpen}
                anchorEl={shortcutsBtnRef.current}
                onClose={() => setShortcutsOpen(false)}
                placement="right-end"
                className="w-64 p-2.5 space-y-2 text-xs"
              >
                <div className="text-[10px] font-semibold uppercase tracking-wider text-nv-ink-subtle">
                  Keyboard Shortcuts
                </div>
                <div className="space-y-1.5 text-[11px] text-nv-ink-2">
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      {activeRightTab === 'SCREENER' && screenerMatchedSymbols.length > 0
                        ? `Flip Screener (${screenerMatchedSymbols.length})`
                        : 'Flip Watchlist'}
                    </span>
                    <kbd className="px-1.5 py-0.5 bg-nv-canvas border border-nv-border rounded font-mono text-[10px] text-nv-ink">
                      Space / ↑↓
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Trend Line</span>
                    <kbd className="px-1.5 py-0.5 bg-nv-canvas border border-nv-border rounded font-mono text-[10px] text-nv-ink">
                      Alt+T
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Horizontal S/R</span>
                    <kbd className="px-1.5 py-0.5 bg-nv-canvas border border-nv-border rounded font-mono text-[10px] text-nv-ink">
                      Alt+H
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Vertical Line</span>
                    <kbd className="px-1.5 py-0.5 bg-nv-canvas border border-nv-border rounded font-mono text-[10px] text-nv-ink">
                      Alt+V
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Anchored VWAP</span>
                    <kbd className="px-1.5 py-0.5 bg-nv-canvas border border-nv-border rounded font-mono text-[10px] text-nv-ink">
                      Alt+W
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Fixed-Range Volume Profile</span>
                    <kbd className="px-1.5 py-0.5 bg-nv-canvas border border-nv-border rounded font-mono text-[10px] text-nv-ink">
                      Alt+P
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Cycle Symbol Flag</span>
                    <kbd className="px-1.5 py-0.5 bg-nv-canvas border border-nv-border rounded font-mono text-[10px] text-nv-ink">
                      Alt+F
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Undo / Redo Drawing</span>
                    <kbd className="px-1.5 py-0.5 bg-nv-canvas border border-nv-border rounded font-mono text-[10px] text-nv-ink">
                      Ctrl+Z / Y
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Full Screen</span>
                    <kbd className="px-1.5 py-0.5 bg-nv-canvas border border-nv-border rounded font-mono text-[10px] text-nv-ink">
                      Shift+F
                    </kbd>
                  </div>
                </div>
                <div className="border-t border-nv-border pt-1.5 text-[10px] text-nv-ink-subtle">
                  {userEmail ? 'Cloud Workspace Sync Active' : 'Local Workspace (Sign in to sync)'}
                </div>
              </FloatingPopover>

              <button
                type="button"
                onClick={handleUndoDrawing}
                disabled={!activeDrawingHist.canUndo}
                title={`Undo Drawing on ${activeSymbol} (Ctrl+Z)`}
                aria-label="Undo drawing"
                className="w-7 h-7 rounded-md flex items-center justify-center text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover disabled:opacity-35 cursor-pointer transition-colors"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleRedoDrawing}
                disabled={!activeDrawingHist.canRedo}
                title={`Redo Drawing on ${activeSymbol} (Ctrl+Y)`}
                aria-label="Redo drawing"
                className="w-7 h-7 rounded-md flex items-center justify-center text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover disabled:opacity-35 cursor-pointer transition-colors"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => activePaneHandle()?.clearUserDrawings()}
                title={`Clear drawings on ${activeSymbol}`}
                aria-label="Clear drawings"
                className="w-7 h-7 rounded-md flex items-center justify-center text-nv-ink-muted hover:text-nv-negative hover:bg-nv-negative/10 cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* CENTER CHART CANVAS WORKSPACE */}
        <div className="relative flex-1 min-w-0 min-h-0 bg-nv-canvas overflow-hidden">
          {chartToast && (
            <div
              role="status"
              aria-live="polite"
              className={`absolute bottom-3 right-3 z-[80] max-w-xs px-3 py-2 rounded-lg border shadow-xl flex items-start gap-2 text-xs bg-nv-surface/95 backdrop-blur-sm ${
                chartToast.tone === 'positive'
                  ? 'border-nv-positive/40'
                  : chartToast.tone === 'warn'
                  ? 'border-amber-500/45'
                  : 'border-nv-border-strong'
              }`}
            >
              <BellRing
                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                  chartToast.tone === 'positive'
                    ? 'text-nv-positive'
                    : chartToast.tone === 'warn'
                    ? 'text-nv-warn'
                    : 'text-nv-accent'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-nv-ink leading-snug">{chartToast.title}</div>
                {chartToast.detail && (
                  <div className="text-[11px] text-nv-ink-muted mt-0.5 num">{chartToast.detail}</div>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => setChartToast(null)}
                className="text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {chartEngine === 'TRADINGVIEW_UDF' ? (
            <TradingViewLibraryHost
              symbol={activeSymbol}
              interval={activePane.interval}
              isDark={isDark}
              onFallbackToNative={() => setChartEngine('VELA_PRO')}
            />
          ) : (
            <div className={`grid ${gridClass} gap-px bg-nv-border h-full w-full`}>
              {panes
                .slice(0, visiblePaneCount)
                .map((pane, idx) => ({ pane, idx }))
                .filter(({ pane }) => !maximizedPaneId || pane.id === maximizedPaneId)
                .map(({ pane, idx }) => {
                  const paneStock = stockMap.get(pane.symbol.toUpperCase()) ?? null;
                  const paneDrawKey = getPaneDrawingKey(pane.id, pane.symbol);
                  const paneDrawings = workspace.drawingsBySymbol[paneDrawKey] ?? [];
                  const paneAlerts = workspace.alerts.filter(
                    (al) => al.symbol.toUpperCase() === pane.symbol.toUpperCase()
                  );
                  const isActive = idx === safeActiveIdx;
                  const isMax = maximizedPaneId === pane.id;
                  const spanClass = maximizedPaneId
                    ? ''
                    : layoutMode === '1+2' && idx === 0
                    ? 'lg:row-span-2'
                    : layoutMode === '2+1'
                    ? idx === 0
                      ? 'lg:col-start-1 lg:row-start-1'
                      : idx === 1
                      ? 'lg:col-start-1 lg:row-start-2'
                      : 'lg:col-start-2 lg:row-start-1 lg:row-span-2'
                    : layoutMode === '1+2h' && idx === 0
                    ? 'lg:col-span-2'
                    : layoutMode === '2h+1' && idx === 2
                    ? 'lg:col-span-2'
                    : layoutMode === '1+3' && idx === 0
                    ? 'lg:row-span-3'
                    : layoutMode === '1+3h' && idx === 0
                    ? 'lg:col-span-3'
                    : '';
                  return (
                    <div
                      key={pane.id}
                      className={`min-w-0 min-h-0 h-full w-full bg-nv-canvas ${spanClass}`}
                    >
                      <BrokerChartPane
                        ref={(handle) => {
                          paneRefs.current[pane.id] = handle;
                        }}
                        paneKey={pane.id}
                        symbol={pane.symbol}
                        interval={pane.interval}
                        range={pane.range}
                        chartStyle={chartStyle}
                        scaleType={scaleType}
                        isDark={isDark}
                        isActivePane={isActive}
                        isMultichart={visiblePaneCount > 1}
                        isMaximized={isMax}
                        mainIndicatorConfigs={pane.mainConfigs}
                        subIndicatorConfigs={pane.subConfigs}
                        compareSymbol={compareSymbol}
                        activeDrawingTool={isActive ? activeDrawingTool : null}
                        magnetMode={magnetMode}
                        drawingsLocked={drawingsLocked}
                        drawingsVisible={drawingsVisible}
                        stayInDrawingMode={stayInDrawingMode}
                        replayEnabled={isActive && replayEnabled}
                        deskOverlays={deskOverlays}
                        activeStrategy={activeStrategy}
                        indiaVix={indiaVix}
                        activeTechScan={techRecords[pane.symbol.toUpperCase()] ?? null}
                        onClearActiveStrategy={() => handleSelectStrategyId(null)}
                        onDeployStrategyForward={onDeployStrategyForward}
                        savedDrawings={paneDrawings}
                        symbolAlerts={paneAlerts}
                        stock={paneStock}
                        allStocks={stocks}
                        mfOwnership={stockMfOwnership[pane.symbol.toUpperCase()] ?? null}
                        deals={deals}
                        disclosures={disclosures}
                        calendars={calendars}
                        onActivatePane={() => setActivePaneIdx(idx)}
                        onDrawingComplete={() => {
                          if (!stayInDrawingMode) setActiveDrawingTool(null);
                        }}
                        onDrawingsChange={(_sym, nextDrawings) =>
                          handleDrawingsChange(paneDrawKey, nextDrawings)
                        }
                        onAddAlertAtPrice={handleAddAlertAtPrice}
                        onUpdateAlertPrice={handleUpdateAlertPrice}
                        onToggleAutoSR={() =>
                          setDeskOverlays((d) => ({ ...d, showAutoSR: !d.showAutoSR }))
                        }
                        onToggleVolumeProfile={() =>
                          setDeskOverlays((d) => ({ ...d, showVolumeProfile: !d.showVolumeProfile }))
                        }
                        onToggleOiProfile={() =>
                          setDeskOverlays((d) => ({ ...d, showOiProfile: !d.showOiProfile }))
                        }
                        onChangeOiProfileMode={(oiProfileMode: OiProfileDisplayMode) =>
                          setDeskOverlays((d) => ({
                            ...d,
                            oiProfileMode,
                            showOiProfile: true,
                          }))
                        }
                        onTogglePatternsOverlay={() =>
                          setDeskOverlays((d) => ({ ...d, showPatterns: !d.showPatterns }))
                        }
                        focusedPatternId={focusedPatternIdByPane[pane.id]}
                        onFocusPatternId={(patId) =>
                          setFocusedPatternIdByPane((prev) => ({ ...prev, [pane.id]: patId }))
                        }
                        onNotifyMessage={(msg) => showChartToast(msg)}
                        onInspectStock={onInspectStock}
                        onEditIndicator={(indId) => {
                          setActivePaneIdx(idx);
                          setEditingIndicatorId(indId);
                        }}
                        onToggleIndicatorVisibility={(indId) => {
                          setActivePaneIdx(idx);
                          updateTargetPaneStudies(idx, (p) => ({
                            mainConfigs: p.mainConfigs.map((c) =>
                              c.id === indId ? { ...c, visible: !c.visible } : c
                            ),
                            subConfigs: p.subConfigs.map((c) =>
                              c.id === indId ? { ...c, visible: !c.visible } : c
                            ),
                          }));
                        }}
                        onRemoveIndicator={(idOrName) => handleRemoveIndicator(idOrName, idx)}
                        onClearAllIndicators={() => handleClearAllIndicators(idx)}
                        onIntelUpdate={setActiveChartIntel}
                        onOpenDeskIntelTab={() => {
                          setWatchlistOpen(true);
                          setRequestedRightTab({ tab: 'INTEL', seq: Date.now() });
                        }}
                        onExitReplay={() => setReplayEnabled(false)}
                        onCrosshairSync={handlePaneCrosshairSync}
                        onScrollSync={handlePaneScrollSync}
                        onPaneChangeInterval={(iv) => selectIntervalForPane(idx, iv)}
                        onPaneOpenSymbolSearch={() => {
                          setActivePaneIdx(idx);
                          setSymbolQuery('');
                          setSymbolModalOpen(true);
                        }}
                        onToggleMaximize={() =>
                          setMaximizedPaneId((cur) => (cur === pane.id ? null : pane.id))
                        }
                        onVelaCatalogReady={(items) => {
                          if (items.length > 0 && velaCatalog.length === 0) {
                            setVelaCatalog(items);
                          }
                        }}
                        onOpenOrderTicket={(seed) => setOrderTicketSeed(seed)}
                      />
                    </div>
                  );
                })}
            </div>
          )}
        </div>

        {/* RIGHT TRADINGVIEW-STYLE WATCHLIST + DESK INTEL + ALERTS + OBJECT TREE */}
        {watchlistOpen && !zenMode && (
          <div className="lg:relative lg:w-auto lg:max-w-none lg:shadow-none absolute right-0 top-0 bottom-0 z-30 w-[94vw] max-w-[400px] shadow-2xl bg-nv-chrome border-l border-nv-border h-full flex flex-col">
            <TradingViewWatchlist
            workspace={workspace}
            activeSymbol={activeSymbol}
            stocks={stocks}
            tape={tape}
            portfolio={portfolio}
            deals={deals}
            disclosures={disclosures}
            calendars={calendars}
            stockMfOwnership={stockMfOwnership}
            watchlistSnapshots={watchlistSnapshots}
            brokerConfig={brokerConfig}
            onStocksUpdated={onStocksUpdated}
            activeChartIntel={activeChartIntel}
            requestedRightTab={requestedRightTab}
            smartFnoOnly={smartFnoOnly}
            onToggleSmartFnoOnly={() => setSmartFnoOnly((v) => !v)}
            activeMainIndicators={activePane.mainConfigs.map((c) => c.name)}
            activeSubIndicators={activePane.subConfigs.map((c) => c.name)}
            activeDrawings={activeDrawings}
            onSelectSymbol={selectSymbolForActivePane}
            onUpdateWorkspace={updateWorkspace}
            onInspectStock={onInspectStock}
            onCompareSymbol={(sym) => handleApplyCompareSymbol(sym)}
            onDeleteDrawing={(id) => activePaneHandle()?.deleteDrawingById(id)}
            onToggleDrawingVisibility={(id) => activePaneHandle()?.toggleDrawingVisibility(id)}
            onToggleDrawingLock={(id) => activePaneHandle()?.toggleDrawingLock(id)}
            onRemoveIndicator={(name) => handleRemoveIndicator(name, safeActiveIdx)}
            onActiveRightTabChange={setActiveRightTab}
            onScreenerMatchedSymbolsChange={setScreenerMatchedSymbols}
            activeStrategyId={activeStrategyId}
            onSelectStrategyId={handleSelectStrategyId}
            watchlistStrategyMatches={watchlistStrategyEval.signalBySymbol}
            strategyMatchFilterOnly={strategyMatchFilterOnly}
            onToggleStrategyMatchFilterOnly={() => setStrategyMatchFilterOnly((v) => !v)}
            isStrategyScanning={effectiveIsStrategyScanning}
          />
          </div>
        )}
      </div>


      {/* ===================================================================== */}
      {/* MODAL 1: SYMBOL SEARCH (ALL 500 NSE STOCKS + 13 INDICES/COMMODITIES)  */}
      {/* ===================================================================== */}
      {symbolModalOpen && (
        <div
          className="fixed inset-0 z-[120] bg-black/65 flex items-start justify-center pt-16 px-4"
          onClick={() => setSymbolModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Symbol Search"
        >
          <div
            className="w-full max-w-xl bg-nv-surface border border-nv-border-strong rounded-xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-nv-border">
              <Search className="w-4 h-4 text-nv-accent shrink-0" />
              <input
                type="text"
                autoFocus
                value={symbolQuery}
                onChange={(e) => setSymbolQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && symbolSearchResults.length > 0) {
                    selectSymbolForActivePane(symbolSearchResults[0].symbol);
                    setSymbolModalOpen(false);
                  }
                }}
                placeholder="Search ticker, company, sector, or index (e.g. RELIANCE, NIFTY 50, BANK NIFTY)..."
                className="flex-1 bg-transparent text-sm text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSymbolModalOpen(false)}
                className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[420px] overflow-y-auto divide-y divide-nv-border/50">
              {symbolSearchResults.map((item) => (
                <button
                  key={`${item.exchange}_${item.symbol}`}
                  type="button"
                  onClick={() => {
                    selectSymbolForActivePane(item.symbol);
                    setSymbolModalOpen(false);
                  }}
                  className="w-full px-3.5 py-2 text-left hover:bg-nv-surface-hover flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-nv-ink">
                        {item.symbol}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
                        {item.exchange}
                      </span>
                      {item.vgmGrade && <GradeBadge grade={item.vgmGrade} />}
                    </div>
                    <div className="text-[11px] text-nv-ink-muted truncate mt-0.5">
                      {item.name} · {item.sector}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    {item.cmp !== null && (
                      <div className="num text-xs font-semibold text-nv-ink">
                        {formatInr(item.cmp, 1)}
                      </div>
                    )}
                    {item.chgPct !== null && (
                      <div
                        className={`num text-[11px] font-medium ${
                          item.chgPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {formatSignedPct(item.chgPct)}
                      </div>
                    )}
                  </div>
                </button>
              ))}
              {symbolSearchResults.length === 0 && (
                <div className="p-6 text-center text-xs text-nv-ink-muted">
                  No matching NSE ticker or index found.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 2: INDICATORS, CUSTOM PARAMETERS & PRESET TEMPLATES             */}
      {/* ===================================================================== */}
      {indicatorModalOpen && (
        <div
          className="fixed inset-0 z-[120] bg-black/65 flex items-start justify-center pt-10 px-4"
          onClick={() => setIndicatorModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Indicators and Templates"
        >
          <div
            className="w-full max-w-2xl bg-nv-surface border border-nv-border-strong rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-nv-border flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-nv-ink">
                  Indicators, Institutional Studies &amp; Templates
                </h3>
                <p className="text-[11px] text-nv-ink-muted">
                  {visiblePaneCount > 1 && !syncIndicators
                    ? `Editing Pane ${safeActiveIdx + 1}: ${activeSymbol} (${activePane.interval.toUpperCase()})`
                    : syncIndicators && visiblePaneCount > 1
                    ? 'Synced across all visible chart panes'
                    : `Configure studies, OB/OS thresholds & parameters for ${activeSymbol}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIndicatorModalOpen(false)}
                className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-2.5 border-b border-nv-border bg-nv-canvas flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-nv-ink-muted shrink-0" />
              <input
                type="text"
                autoFocus
                value={indicatorQuery}
                onChange={(e) => setIndicatorQuery(e.target.value)}
                placeholder="Search 30+ studies (e.g. CPR, TTM Squeeze, Keltner, Donchian, StochRSI, MFI, CMF, RSI)..."
                className="flex-1 bg-transparent text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Active Studies on Selected Pane */}
              {(activePane.mainConfigs.length > 0 || activePane.subConfigs.length > 0) && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-nv-ink-subtle">
                      Active on {visiblePaneCount > 1 ? `Pane ${safeActiveIdx + 1} (${activeSymbol})` : 'Chart'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleClearAllIndicators(safeActiveIdx)}
                      className="text-[11px] text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                    >
                      Clear all
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {[...activePane.mainConfigs, ...activePane.subConfigs].map((cfg) => {
                      const meta = INDICATOR_BY_NAME.get(cfg.name);
                      const summary = formatIndicatorParamSummary(cfg);
                      return (
                        <div
                          key={cfg.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-nv-canvas border border-nv-border"
                        >
                          <button
                            type="button"
                            onClick={() => setEditingIndicatorId(cfg.id)}
                            className="min-w-0 flex-1 text-left cursor-pointer group"
                          >
                            <div className="text-xs font-semibold text-nv-ink group-hover:text-nv-accent truncate flex items-center gap-1.5">
                              <span
                                className="w-2 h-2 rounded-sm shrink-0"
                                style={{
                                  backgroundColor:
                                    cfg.colors?.[0] ?? meta?.defaultColors?.[0] ?? '#38BDF8',
                                }}
                              />
                              <span className="truncate">{meta?.shortLabel ?? cfg.name}</span>
                              {summary && (
                                <span className="text-[10px] font-mono text-nv-ink-muted">
                                  ({summary})
                                </span>
                              )}
                            </div>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleToggleIndicatorVisibility(cfg.id)}
                              title={cfg.visible ? 'Hide' : 'Show'}
                              className="p-1 text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                            >
                              {cfg.visible ? (
                                <Eye className="w-3.5 h-3.5" />
                              ) : (
                                <EyeOff className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingIndicatorId(cfg.id)}
                              title="Customize parameters, OB/OS thresholds & colors"
                              className="p-1 text-nv-ink-subtle hover:text-nv-accent cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveIndicator(cfg.id, safeActiveIdx)}
                              title="Remove study"
                              className="p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Saved & Curated Indicator Templates */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-nv-ink-subtle">
                      Indicator Presets &amp; Saved Templates ({workspace.templates.length})
                    </span>
                    {STARTER_INDICATOR_TEMPLATES.some(
                      (s) => !workspace.templates.some((t) => t.id === s.id)
                    ) && (
                      <button
                        type="button"
                        onClick={handleRestoreAllStarters}
                        className="inline-flex items-center gap-1 h-5 px-2 rounded text-[10px] font-semibold bg-nv-accent/10 text-nv-accent border border-nv-accent/30 hover:bg-nv-accent/20 cursor-pointer"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        Restore Built-ins
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newTemplateName}
                      onChange={(e) => setNewTemplateName(e.target.value)}
                      placeholder="Save current setup as..."
                      className="h-6 px-2 text-[11px] bg-nv-canvas border border-nv-border rounded text-nv-ink w-44"
                    />
                    <button
                      type="button"
                      onClick={handleSaveTemplate}
                      disabled={!newTemplateName.trim()}
                      className="inline-flex items-center gap-1 h-6 px-2 text-[11px] font-semibold rounded bg-nv-primary text-nv-on-primary disabled:opacity-40 cursor-pointer"
                    >
                      <Save className="w-3 h-3" />
                      Save
                    </button>
                  </div>
                </div>

                {lastDeletedTemplate && (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-nv-amber-soft border border-nv-amber/40 text-xs">
                    <span className="text-nv-ink truncate">
                      Removed saved preset <span className="font-semibold">“{lastDeletedTemplate.name}”</span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRestoreDeletedTemplate(lastDeletedTemplate)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-nv-primary text-nv-on-primary text-[11px] font-semibold cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Undo Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => setLastDeletedTemplate(null)}
                        className="p-0.5 text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                        aria-label="Dismiss"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {workspace.templates.map((tpl) => {
                    const isBuiltIn = STARTER_TEMPLATE_IDS.has(tpl.id);
                    return (
                      <div
                        key={tpl.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-nv-canvas border border-nv-border hover:border-nv-border-strong"
                      >
                        <button
                          type="button"
                          onClick={() => handleLoadTemplate(tpl)}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-nv-ink truncate">{tpl.name}</span>
                            {isBuiltIn && (
                              <span className="shrink-0 text-[11px] font-mono uppercase px-1 py-0.2 rounded bg-nv-surface text-nv-ink-subtle border border-nv-border">
                                Built-in
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-nv-ink-subtle truncate">
                            {[...tpl.mainIndicators, ...tpl.subIndicators].join(' · ')}
                          </div>
                        </button>
                        {!isBuiltIn && (
                          <button
                            type="button"
                            onClick={() => handleDeleteTemplate(tpl.id)}
                            title="Delete custom template (recoverable from Recently Deleted)"
                            className="p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                {deletedTemplates.length > 0 && (
                  <div className="pt-1">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => setShowDeletedTemplates((v) => !v)}
                        className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-nv-accent hover:underline cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Recently Deleted Custom Presets ({deletedTemplates.length})
                        <ChevronDown
                          className={`w-3 h-3 transition-transform ${showDeletedTemplates ? 'rotate-180' : ''}`}
                        />
                      </button>
                      {showDeletedTemplates && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeletedTemplates([]);
                            persistDeletedTemplates([]);
                          }}
                          className="text-[10px] text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                        >
                          Clear History
                        </button>
                      )}
                    </div>
                    {showDeletedTemplates && (
                      <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {deletedTemplates.map((dt) => (
                          <div
                            key={`${dt.id}_${dt.deletedAtIso}`}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-nv-canvas/60 border border-dashed border-nv-border"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium text-nv-ink truncate">{dt.name}</div>
                              <div className="text-[10px] font-mono text-nv-ink-subtle truncate">
                                {[...dt.mainIndicators, ...dt.subIndicators].join(' · ')}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRestoreDeletedTemplate(dt)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/30 hover:bg-nv-accent/25 text-[10.5px] font-semibold cursor-pointer shrink-0"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              Restore
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Study Groups */}
              {(
                [
                  { cat: 'DESK_INTEL', title: 'Desk Intelligence Studies' },
                  { cat: 'OVERLAY', title: 'Main Chart Overlays (14)' },
                  { cat: 'OSCILLATOR', title: 'Oscillators, Flow & Volatility Panes (16)' },
                ] as const
              ).map((group) => {
                const items = INDICATOR_CATALOG.filter(
                  (c) =>
                    c.category === group.cat &&
                    (!indicatorQuery.trim() ||
                      c.label.toLowerCase().includes(indicatorQuery.toLowerCase()) ||
                      c.shortLabel.toLowerCase().includes(indicatorQuery.toLowerCase()) ||
                      c.name.toLowerCase().includes(indicatorQuery.toLowerCase()) ||
                      c.description.toLowerCase().includes(indicatorQuery.toLowerCase()))
                );
                if (items.length === 0) return null;
                return (
                  <div key={group.cat} className="space-y-1.5">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-nv-ink-subtle">
                      {group.title}
                    </div>
                    <div className="divide-y divide-nv-border/50 border border-nv-border rounded-lg overflow-hidden">
                      {items.map((ind) => {
                        const matchingInstances = [
                          ...activePane.mainConfigs,
                          ...activePane.subConfigs,
                        ].filter((c) => c.name === ind.name);
                        const activeCount = matchingInstances.length;
                        const isActive = activeCount > 0;
                        return (
                          <div
                            key={ind.name}
                            className={`px-3 py-2 flex items-center justify-between gap-3 transition-colors ${
                              isActive ? 'bg-nv-accent/8' : 'bg-nv-canvas hover:bg-nv-surface-hover'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleAddOrToggleIndicator(ind.name, Boolean(ind.allowMultiple))}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="text-xs font-semibold text-nv-ink flex items-center gap-2">
                                <span>{ind.label}</span>
                                <span className="text-[10px] font-mono text-nv-ink-subtle">
                                  {ind.shortLabel}
                                </span>
                                {activeCount > 0 && (
                                  <span className="text-[10px] font-mono text-nv-accent">
                                    · {activeCount} active
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-nv-ink-muted truncate">
                                {ind.description}
                              </div>
                            </button>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {isActive && (
                                <button
                                  type="button"
                                  onClick={() => setEditingIndicatorId(matchingInstances[0].id)}
                                  title={`Customize ${ind.label}`}
                                  className="p-1.5 rounded bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-nv-accent cursor-pointer"
                                >
                                  <SlidersHorizontal className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  handleAddOrToggleIndicator(ind.name, Boolean(ind.allowMultiple))
                                }
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer ${
                                  isActive && !ind.allowMultiple
                                    ? 'bg-nv-accent text-black'
                                    : 'bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-nv-ink'
                                }`}
                              >
                                {isActive && !ind.allowMultiple ? (
                                  <>
                                    <Check className="w-3 h-3" /> Active
                                  </>
                                ) : (
                                  <>
                                    <Plus className="w-3 h-3" /> Add
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {/* LuxAlgo Flagship Pine Script Library */}
              {(() => {
                const q = indicatorQuery.trim().toLowerCase();
                const luxItems = LUXALGO_CATALOG_ITEMS.filter(
                  (c) =>
                    !q ||
                    c.label.toLowerCase().includes(q) ||
                    c.shortLabel.toLowerCase().includes(q) ||
                    c.description.toLowerCase().includes(q)
                );
                if (luxItems.length === 0) return null;
                return (
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-nv-ink-subtle flex items-center justify-between">
                      <span>LuxAlgo Library ({luxItems.length})</span>
                      <span className="text-[10px] font-normal normal-case text-amber-400">
                        Pine Script® v6
                      </span>
                    </div>
                    <div className="divide-y divide-nv-border/50 border border-nv-border rounded-lg overflow-hidden">
                      {luxItems.map((ind) => {
                        const isActive = [
                          ...activePane.mainConfigs,
                          ...activePane.subConfigs,
                        ].some((c) => c.name === ind.name);
                        return (
                          <div
                            key={ind.name}
                            className={`px-3 py-2 flex items-center justify-between gap-3 transition-colors ${
                              isActive ? 'bg-nv-accent/8' : 'bg-nv-canvas hover:bg-nv-surface-hover'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleAddOrToggleIndicator(ind.name, false)}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="text-xs font-semibold text-nv-ink flex items-center gap-2">
                                <span>{ind.label}</span>
                                <span className="text-[10px] font-mono text-amber-400">
                                  {ind.shortLabel}
                                </span>
                              </div>
                              <div className="text-[11px] text-nv-ink-muted truncate">
                                {ind.description}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleAddOrToggleIndicator(ind.name, false)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer shrink-0 ${
                                isActive
                                  ? 'bg-nv-accent text-white'
                                  : 'bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-nv-ink'
                              }`}
                            >
                              {isActive ? (
                                <>
                                  <Check className="w-3 h-3" /> Active
                                </>
                              ) : (
                                <>
                                  <Plus className="w-3 h-3" /> Add
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* Full Vela Built-In Indicator Library (All 60+ Native Studies) */}
              {(() => {
                const q = indicatorQuery.trim().toLowerCase();
                const velaItems = velaCatalog.filter(
                  (c) =>
                    !q ||
                    c.label.toLowerCase().includes(q) ||
                    c.shortLabel.toLowerCase().includes(q) ||
                    (c.velaType ?? '').toLowerCase().includes(q) ||
                    c.description.toLowerCase().includes(q)
                );
                if (velaItems.length === 0) return null;
                return (
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-nv-ink-subtle flex items-center justify-between">
                      <span>Vela Built-In Library ({velaItems.length})</span>
                      <span className="text-[10px] font-normal normal-case text-nv-accent">
                        Native WebGL2 Studies
                      </span>
                    </div>
                    <div className="divide-y divide-nv-border/50 border border-nv-border rounded-lg overflow-hidden">
                      {velaItems.map((ind) => {
                        const matchingInstances = [
                          ...activePane.mainConfigs,
                          ...activePane.subConfigs,
                        ].filter((c) => c.name === ind.name);
                        const activeCount = matchingInstances.length;
                        const isActive = activeCount > 0;
                        return (
                          <div
                            key={ind.name}
                            className={`px-3 py-2 flex items-center justify-between gap-3 transition-colors ${
                              isActive ? 'bg-nv-accent/8' : 'bg-nv-canvas hover:bg-nv-surface-hover'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleAddOrToggleIndicator(ind.name, Boolean(ind.allowMultiple))}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="text-xs font-semibold text-nv-ink flex items-center gap-2">
                                <span>{ind.label}</span>
                                <span className="text-[10px] font-mono text-nv-ink-subtle">
                                  {ind.shortLabel}
                                </span>
                                {activeCount > 0 && (
                                  <span className="text-[10px] font-mono text-nv-accent">
                                    · {activeCount} active
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-nv-ink-muted truncate">
                                {ind.description}
                              </div>
                            </button>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleAddOrToggleIndicator(ind.name, Boolean(ind.allowMultiple))}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                                  isActive
                                    ? 'bg-nv-accent text-white'
                                    : 'bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-nv-ink'
                                }`}
                              >
                                {isActive && !ind.allowMultiple ? (
                                  <>
                                    <Check className="w-3 h-3" /> Active
                                  </>
                                ) : (
                                  <>
                                    <Plus className="w-3 h-3" /> Add
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 2B: INDICATOR PARAMETER, OB/OS LEVEL & COLOR SETTINGS           */}
      {/* ===================================================================== */}
      <IndicatorSettingsModal
        open={Boolean(editingIndicatorInstance)}
        instance={editingIndicatorInstance}
        catalogLookup={combinedCatalogLookup}
        paneLabel={
          visiblePaneCount > 1
            ? `Pane ${safeActiveIdx + 1}: ${activeSymbol} (${activePane.interval.toUpperCase()})`
            : `${activeSymbol} (${activePane.interval.toUpperCase()})`
        }
        showApplyToAll={visiblePaneCount > 1 && !syncIndicators}
        onClose={() => setEditingIndicatorId(null)}
        onChange={handleUpdateIndicatorConfig}
        onApplyToAllPanes={handleApplyIndicatorToAllPanes}
      />

      <PineScriptModal
        open={pineModalOpen}
        savedScripts={savedPineScripts}
        onClose={() => setPineModalOpen(false)}
        onRunAndAdd={handleRunAndAddPineScript}
        onDeleteSavedScript={(id) =>
          setSavedPineScripts((prev) => prev.filter((s) => s.id !== id))
        }
      />

      <FnoContractPickerModal
        open={fnoModalOpen}
        initialUnderlying={activeUnderlying}
        onClose={() => setFnoModalOpen(false)}
        onSelectContract={(contractSymbol) => {
          selectSymbolForActivePane(contractSymbol);
          showChartToast(`Loaded F&O contract ${formatCompactFnoSymbolLabel(contractSymbol)}`);
        }}
      />

      <ChartOrderTicketModal
        seed={orderTicketSeed}
        onClose={() => setOrderTicketSeed(null)}
        onOrderSuccess={(msg) => showChartToast(msg, undefined, 'positive')}
      />

      {/* ===================================================================== */}
      {/* MODAL 3: COMPARE SYMBOL OVERLAY (%)                                   */}
      {/* ===================================================================== */}
      {compareModalOpen && (
        <div
          className="fixed inset-0 z-[120] bg-black/65 flex items-start justify-center pt-16 px-4"
          onClick={() => setCompareModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Compare Symbol"
        >
          <div
            className="w-full max-w-lg bg-nv-surface border border-nv-border-strong rounded-xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3.5 py-2.5 border-b border-nv-border flex items-center justify-between">
              <span className="text-xs font-bold text-nv-ink">
                Compare {activeSymbol} Against Benchmark or Peer (%)
              </span>
              <button
                type="button"
                onClick={() => setCompareModalOpen(false)}
                className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-3.5 py-2 border-b border-nv-border flex items-center gap-2 bg-nv-canvas">
              <Search className="w-3.5 h-3.5 text-nv-accent" />
              <input
                type="text"
                autoFocus
                value={compareQuery}
                onChange={(e) => setCompareQuery(e.target.value)}
                placeholder="Search Nifty 50, Bank Nifty, or any NSE peer..."
                className="flex-1 bg-transparent text-xs text-nv-ink focus:outline-none"
              />
            </div>
            <div className="px-3.5 py-2 border-b border-nv-border flex items-center gap-1.5 flex-wrap bg-nv-chrome">
              {['NIFTY 50', 'BANK NIFTY', 'NIFTY IT', 'NIFTY MIDCAP 100'].map((quick) => (
                <button
                  key={quick}
                  type="button"
                  onClick={() => handleApplyCompareSymbol(quick)}
                  className="px-2 py-0.5 text-[10.5px] font-mono bg-nv-surface hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer text-nv-ink-2"
                >
                  + {quick}
                </button>
              ))}
              {compareSymbol && (
                <button
                  type="button"
                  onClick={() => handleApplyCompareSymbol(null)}
                  className="px-2 py-0.5 text-[10.5px] font-semibold bg-nv-negative/15 text-nv-negative border border-nv-negative/30 rounded cursor-pointer ml-auto"
                >
                  Clear Compare
                </button>
              )}
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-nv-border/50">
              {compareSearchResults.map((item) => (
                <button
                  key={`cmp_${item.exchange}_${item.symbol}`}
                  type="button"
                  onClick={() => handleApplyCompareSymbol(item.symbol)}
                  className="w-full px-3.5 py-2 text-left hover:bg-nv-surface-hover flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-semibold text-nv-ink">{item.symbol}</div>
                    <div className="text-[11px] text-nv-ink-muted truncate">{item.name}</div>
                  </div>
                  <span className="text-[10.5px] font-mono text-nv-accent shrink-0">Overlay %</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
