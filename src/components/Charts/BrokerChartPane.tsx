import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Vela,
  type DrawingStyle as VelaDrawingStyle,
  type IndicatorHandle,
  type MarketDataFeed,
  type OHLCV as VelaBar,
  type PriceStyle as VelaPriceStyle,
} from '@luxalgo/vela';
import { PineEngine, PineWorkerEngine } from '@luxalgo/vela-pinets';
import {
  AlertTriangle,
  Check,
  FastForward,
  Loader2,
  Maximize2,
  Minimize2,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import type {
  CalendarEvent,
  ChartDrawingStyle,
  ChartInterval,
  ChartOhlcvBar,
  ChartOhlcvResponse,
  ChartPriceAlert,
  ChartScaleType,
  ChartStyleType,
  IndicatorInstanceConfig,
  InstitutionalDeal,
  Reg30Disclosure,
  SavedChartDrawing,
  StockMfOwnership,
  StockRecord,
  TechnicalScanRecord,
} from '../../types/market';
import type { StrategyConfig } from '../../types/strategy';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import {
  computeChartIntelligence,
  type ChartIntelSnapshot,
} from './chartIntelEngine';
import { evaluateStrategyChartMarks } from './chartStrategyOverlay';
import {
  buildVelaBuiltinCatalog,
  createIndicatorInstance,
  type IndicatorCatalogItem,
} from './indicatorRegistry';
import {
  registerInstitutionalVelaExtensions,
  setVelaPaneExternalContext,
  updateVelaPaneLiveBars,
  clearVelaPaneExternalContext,
  updateVelaDeskVisibleRange,
  bindVelaIndicatorToPane,
  unbindVelaIndicator,
  pushVelaOiProfileLayerData,
  applyVelaRightMarginForOi,
  toHeikinAshiBars,
  mapDrawingToolToVela,
  mapVelaToolToDrawingId,
} from './velaExtensions';
import { renderStructuralPatternsOnVela } from './velaPatternRenderer';
import {
  buildPipelineItemFromPattern,
  formatPatternAgeShort,
  formatPatternDateShort,
  makePipelineKey,
  usePatternPipeline,
} from '../../utils/patternPipeline';
import type { ChartMagnetMode, ExtendedChartBar } from './drawingTools';
import {
  formatAlertOverlayLabel,
  hexToRgba,
  inferAlertConditionForCursor,
  isAlertTriggered,
  serializeDrawingsSignature,
} from './chartPhase1Helpers';
import { isIntradayChartInterval } from './chartPhase2Helpers';
import { ChartContextMenu, type ChartContextMenuState } from './ChartContextMenu';
import { type ChartOrderTicketSeed } from './ChartOrderTicketModal';
import {
  extractOiSrLevels,
  recordOiChainSnapshot,
  type OiProfileDisplayMode,
  type OiSessionSnapshot,
  type OiSrSummary,
} from './chartOiOverlayUtils';
import { DrawingStyleToolbar } from './DrawingStyleToolbar';
import {
  computeAltronOverlay,
  normalizeAltronParams,
  type AltronMtfBundle,
} from '../../../server/engines/altronEngine';
import { AltronHudOverlay } from './AltronHudOverlay';
import {
  normalizeGfsParams,
  type GfsEvaluationResult,
} from '../../../server/engines/gfsEngine';
import { GfsHudOverlay } from './GfsHudOverlay';
import { evaluateHilegaMilega } from '../../../server/engines/hilegaMilegaEngine';
import { evaluateHm7StarSetup } from '../../../server/engines/hilegaStarEngine';
import { HilegaHudOverlay } from './HilegaHudOverlay';
import { liveTickStore } from '../../lib/liveTickStore';
import {
  extractUnderlyingFromAnySymbol,
  formatCompactFnoSymbolLabel,
  isFnoContractSymbol,
  mergeLiveTickIntoBar,
  toSingleHeikinAshiBar,
} from '../../utils/liveTickBarUpdater';
import { buildBrokerRequestHeaders } from '../../utils/brokerHeaders';
import {
  computeCrosshairBadgePosition,
  formatChartCrosshairTimestamp,
} from '../../utils/chartCrosshairUtils';

export interface BrokerChartPaneHandle {
  exportPng: () => string | null;
  resetView: () => void;
  deleteDrawingById: (id: string) => void;
  toggleDrawingVisibility: (id: string) => void;
  toggleDrawingLock: (id: string) => void;
  clearUserDrawings: () => void;
  syncCrosshairTimestamp: (timestamp: number | null) => void;
  syncScrollTimestamp: (timestamp: number) => void;
  runPineScript: (source: string) => Promise<{
    ok: boolean;
    error?: string;
    title?: string;
    overlay?: boolean;
    inputs?: Record<string, number | string | boolean>;
  }>;
}

export interface DeskOverlayToggles {
  showDcfTargets: boolean;
  show52wAndDma: boolean;
  showEventMarkers: boolean;
  showAutoSR: boolean;
  showPatterns?: boolean;
  showVolumeProfile: boolean;
  showSessionBreaks: boolean;
  showOiSrLevels?: boolean;
  showOiProfile?: boolean;
  oiProfileMode?: OiProfileDisplayMode;
  showOiWriterRange?: boolean;
}

interface BrokerChartPaneProps {
  paneKey: string;
  symbol: string;
  interval: ChartInterval;
  range: string;
  chartStyle: ChartStyleType;
  scaleType: ChartScaleType;
  isDark: boolean;
  isActivePane: boolean;
  isMultichart?: boolean;
  isMaximized?: boolean;
  mainIndicatorConfigs: IndicatorInstanceConfig[];
  subIndicatorConfigs: IndicatorInstanceConfig[];
  compareSymbol: string | null;
  activeDrawingTool: string | null;
  magnetMode: ChartMagnetMode;
  drawingsLocked: boolean;
  drawingsVisible: boolean;
  stayInDrawingMode: boolean;
  replayEnabled: boolean;
  deskOverlays: DeskOverlayToggles;
  savedDrawings: SavedChartDrawing[];
  stock: StockRecord | null;
  allStocks: StockRecord[];
  mfOwnership?: StockMfOwnership | null;
  deals: InstitutionalDeal[];
  disclosures: Reg30Disclosure[];
  calendars: CalendarEvent[];
  activeStrategy?: StrategyConfig | null;
  indiaVix?: number | null;
  activeTechScan?: TechnicalScanRecord | null;
  onClearActiveStrategy?: () => void;
  onActivatePane: () => void;
  onDrawingComplete: () => void;
  onDrawingsChange: (symbol: string, drawings: SavedChartDrawing[]) => void;
  onInspectStock: (ticker: string) => void;
  onEditIndicator?: (indicatorId: string) => void;
  onToggleIndicatorVisibility?: (indicatorId: string) => void;
  onRemoveIndicator?: (indicatorIdOrName: string) => void;
  onClearAllIndicators?: () => void;
  onIntelUpdate?: (intel: ChartIntelSnapshot | null) => void;
  onOpenDeskIntelTab?: () => void;
  onExitReplay?: () => void;
  onCrosshairSync?: (paneKey: string, timestamp: number | null) => void;
  onScrollSync?: (paneKey: string, rightEdgeTimestamp: number) => void;
  onPaneChangeInterval?: (interval: ChartInterval) => void;
  onPaneOpenSymbolSearch?: () => void;
  onToggleMaximize?: () => void;
  onDeployStrategyForward?: (strategyId: string, symbol: string) => void;
  symbolAlerts?: ChartPriceAlert[];
  onAddAlertAtPrice?: (
    symbol: string,
    price: number,
    condition: 'CROSSING_UP' | 'CROSSING_DOWN'
  ) => void;
  onUpdateAlertPrice?: (alertId: string, nextPrice: number) => void;
  onToggleAutoSR?: () => void;
  onToggleVolumeProfile?: () => void;
  onToggleOiProfile?: () => void;
  onChangeOiProfileMode?: (mode: OiProfileDisplayMode) => void;
  onTogglePatternsOverlay?: () => void;
  focusedPatternId?: string | null;
  onFocusPatternId?: (patternId: string | null) => void;
  onNotifyMessage?: (message: string) => void;
  onVelaCatalogReady?: (items: IndicatorCatalogItem[]) => void;
  onOpenOrderTicket?: (seed: ChartOrderTicketSeed) => void;
}

const COMPACT_INTERVALS: Array<{ id: ChartInterval; label: string }> = [
  { id: '1m', label: '1m' },
  { id: '3m', label: '3m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '30m', label: '30m' },
  { id: '75m', label: '75m' },
  { id: '1h', label: '1H' },
  { id: '2h', label: '2H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
  { id: '1w', label: '1W' },
  { id: '1M', label: '1M' },
];

function mapPriceStyleToVela(style: ChartStyleType): VelaPriceStyle {
  switch (style) {
    case 'area':
      return 'area';
    case 'line':
      return 'line';
    case 'ohlc':
      return 'bars';
    case 'heikin_ashi':
    case 'candle_stroke':
    case 'candle_solid':
    default:
      return 'candles';
  }
}

function normalizeChartSymbolKey(sym: string): string {
  const clean = sym.trim().toUpperCase().replace(/^(NSE|BSE|NFO|BFO):/, '').replace(/-EQ$/, '');
  if (clean === 'NIFTY' || clean === '^NSEI') return 'NIFTY 50';
  if (clean === 'BANKNIFTY' || clean === '^NSEBANK') return 'BANK NIFTY';
  if (clean === 'FINNIFTY') return 'NIFTY FIN SERVICE';
  return clean;
}

function toVelaBars(bars: ExtendedChartBar[]): VelaBar[] {
  return bars.map((b) => ({
    time: b.timestamp,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume,
  }));
}

function toVelaSnapMode(mode: ChartMagnetMode): 'off' | 'weak' | 'strong' {
  if (mode === 'strong_magnet') return 'strong';
  if (mode === 'weak_magnet') return 'weak';
  return 'off';
}

function toVelaDrawingStyle(style?: ChartDrawingStyle): VelaDrawingStyle | undefined {
  if (!style) return undefined;
  const color = style.color ?? '#38BDF8';
  const fillAlpha =
    typeof style.fillOpacity === 'number'
      ? Math.max(0.05, Math.min(0.6, style.fillOpacity))
      : 0.14;
  return {
    lineColor: color,
    lineWidth: typeof style.lineWidth === 'number' && style.lineWidth > 0 ? style.lineWidth : 1.5,
    lineStyle: style.lineStyle ?? 'solid',
    fillColor: hexToRgba(color, fillAlpha),
  };
}

function findClosestBarIndex(bars: ExtendedChartBar[], targetTs: number): number {
  if (bars.length === 0) return -1;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].timestamp < targetTs) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0) {
    const prevDiff = Math.abs(bars[lo - 1].timestamp - targetTs);
    const curDiff = Math.abs(bars[lo].timestamp - targetTs);
    if (prevDiff < curDiff) return lo - 1;
  }
  return lo;
}

export const BrokerChartPane = React.forwardRef<BrokerChartPaneHandle, BrokerChartPaneProps>(
  (
    {
      paneKey,
      symbol,
      interval,
      range,
      chartStyle,
      scaleType,
      isDark,
      isActivePane,
      isMultichart = false,
      isMaximized = false,
      mainIndicatorConfigs,
      subIndicatorConfigs,
      compareSymbol,
      activeDrawingTool,
      magnetMode,
      drawingsLocked,
      drawingsVisible,
      stayInDrawingMode,
      replayEnabled,
      deskOverlays,
      savedDrawings,
      stock,
      allStocks,
      mfOwnership,
      deals,
      disclosures,
      calendars,
      activeStrategy = null,
      indiaVix = null,
      activeTechScan = null,
      onClearActiveStrategy,
      onActivatePane,
      onDrawingComplete,
      onDrawingsChange,
      onEditIndicator,
      onRemoveIndicator,
      onIntelUpdate,
      onOpenDeskIntelTab,
      onExitReplay,
      onCrosshairSync,
      onScrollSync,
      onPaneChangeInterval,
      onPaneOpenSymbolSearch,
      onToggleMaximize,
      onDeployStrategyForward,
      symbolAlerts = [],
      onAddAlertAtPrice,
      onUpdateAlertPrice,
      onToggleAutoSR,
      onToggleVolumeProfile,
      onToggleOiProfile,
      onChangeOiProfileMode,
      onTogglePatternsOverlay,
      focusedPatternId,
      onFocusPatternId,
      onNotifyMessage,
      onVelaCatalogReady,
      onOpenOrderTicket,
    },
    ref
  ) => {
    const { items: pipelineItems, toggleItem: togglePipelineItem } = usePatternPipeline();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<Vela | null>(null);
    const barsRef = useRef<ExtendedChartBar[]>([]);
    const rawBarsRef = useRef<ChartOhlcvBar[]>([]);
    const subscribeBarCallbackRef = useRef<((data: ExtendedChartBar) => void) | null>(null);
    const cumVolRef = useRef<number | undefined>(undefined);
    const isHoveringHistoricalRef = useRef<boolean>(false);
    const appliedSymbolRef = useRef<string | null>(null);
    const appliedPeriodRef = useRef<string | null>(null);
    const indicatorHandlesRef = useRef<Map<string, IndicatorHandle>>(new Map());
    const indicatorPineSourceRef = useRef<Map<string, string>>(new Map());
    const lastIndicatorSigRef = useRef<Map<string, string>>(new Map());
    const deskDrawingIdsRef = useRef<string[]>([]);
    const strategyDrawingIdsRef = useRef<string[]>([]);
    const alertDrawingIdsRef = useRef<Map<string, string>>(new Map());
    const lastPointerMarketRef = useRef<{ time: number | null; price: number | null }>({
      time: null,
      price: null,
    });
    const crosshairBadgeElRef = useRef<HTMLDivElement | null>(null);
    const crosshairBadgeLabelRef = useRef<HTMLSpanElement | null>(null);
    const crosshairBadgeTsRef = useRef<number | null>(null);
    const lastHoveredTsRef = useRef<number | null>(null);
    const hoveredBarRafRef = useRef<number | null>(null);
    const pendingHoveredBarRef = useRef<ExtendedChartBar | null>(null);
    const suppressCrosshairEmitRef = useRef<boolean>(false);
    const suppressScrollEmitRef = useRef<boolean>(false);
    const drawingStylesMapRef = useRef<Map<string, ChartDrawingStyle>>(new Map());
    const lastRenderedDrawingsSigRef = useRef<string>('');
    const visibleRangeRef = useRef<{ from: number; to: number } | null>(null);
    const prevShowOiProfileRef = useRef<boolean>(false);
    const prevReplayEnabledRef = useRef<boolean>(false);
    const prevLastBarTsRef = useRef<number | null>(null);

    const surfaceRef = useRef<HTMLDivElement | null>(null);
    const pointerCoordsRef = useRef<{ x: number; y: number } | null>(null);
    const intervalRef = useRef<ChartInterval>(interval);
    intervalRef.current = interval;

    const onRemoveIndicatorRef = useRef(onRemoveIndicator);
    onRemoveIndicatorRef.current = onRemoveIndicator;
    const onEditIndicatorRef = useRef(onEditIndicator);
    onEditIndicatorRef.current = onEditIndicator;
    const onCrosshairSyncRef = useRef(onCrosshairSync);
    onCrosshairSyncRef.current = onCrosshairSync;
    const onScrollSyncRef = useRef(onScrollSync);
    onScrollSyncRef.current = onScrollSync;
    const onUpdateAlertPriceRef = useRef(onUpdateAlertPrice);
    onUpdateAlertPriceRef.current = onUpdateAlertPrice;
    const onVelaCatalogReadyRef = useRef(onVelaCatalogReady);
    onVelaCatalogReadyRef.current = onVelaCatalogReady;

    const userGroupId = `user_drawings_${paneKey}`;
    const deskGroupId = `desk_intel_${paneKey}`;
    const strategyGroupId = `strategy_marks_${paneKey}`;
    const alertGroupId = `price_alerts_${paneKey}`;

    const [ohlcvResp, setOhlcvResp] = useState<ChartOhlcvResponse | null>(null);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);
    const [wsLiveActive, setWsLiveActive] = useState<boolean>(() => {
      const tick = liveTickStore.getTick(symbol);
      return Boolean(tick && Date.now() - tick.timestampMs <= 120_000);
    });
    const [hoveredBar, setHoveredBar] = useState<ExtendedChartBar | null>(null);
    const [focusedTradeOffset, setFocusedTradeOffset] = useState<number>(0);
    const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
    const [localFocusedPatternId, setLocalFocusedPatternId] = useState<string | null>(null);
    const [contextMenu, setContextMenu] = useState<ChartContextMenuState | null>(null);
    const [oiSummary, setOiSummary] = useState<OiSrSummary | null>(null);
    const [oiSnapshots, setOiSnapshots] = useState<OiSessionSnapshot[]>([]);
    const [localOiProfileMode, setLocalOiProfileMode] = useState<OiProfileDisplayMode>('TOTAL_OI');
    const resolvedOiProfileMode: OiProfileDisplayMode =
      deskOverlays.oiProfileMode ?? localOiProfileMode;
    const handleSelectOiProfileMode = useCallback(
      (nextMode: OiProfileDisplayMode) => {
        setLocalOiProfileMode(nextMode);
        onChangeOiProfileMode?.(nextMode);
      },
      [onChangeOiProfileMode]
    );

    // Bar Replay state
    const [replayIndex, setReplayIndex] = useState<number>(0);
    const [replayPlaying, setReplayPlaying] = useState<boolean>(false);
    const [replaySpeedMs, setReplaySpeedMs] = useState<number>(550);
    const [jumpToBarArmed, setJumpToBarArmed] = useState<boolean>(false);

    // Altron 5-Star ORB live MTF state (only fetched when ALTRON study is active on this pane)
    const activeAltronConfig = useMemo(
      () => mainIndicatorConfigs.find((c) => c.name === 'ALTRON' && c.visible) ?? null,
      [mainIndicatorConfigs]
    );
    const activeAltronParams = useMemo(
      () => (activeAltronConfig ? normalizeAltronParams(activeAltronConfig.params) : null),
      [activeAltronConfig]
    );
    const [altronMtf, setAltronMtf] = useState<AltronMtfBundle | null>(null);
    const [altronMtfLoading, setAltronMtfLoading] = useState<boolean>(false);

    useEffect(() => {
      if (!activeAltronConfig || !activeAltronParams) {
        setAltronMtf(null);
        setAltronMtfLoading(false);
        return;
      }
      const ctrl = new AbortController();
      setAltronMtfLoading(true);
      const qs = new URLSearchParams({
        symbol,
        stFactor: String(activeAltronParams.stFactor),
        stLen: String(activeAltronParams.stLen),
        autoSector: String(activeAltronParams.autoSector !== false),
      });
      if (stock?.sector) qs.set('sector', stock.sector);

      let brokerHeaders: Record<string, string> = {};
      try {
        const raw = localStorage.getItem('nv_broker_config_v1');
        if (raw) {
          const cfg = JSON.parse(raw);
          if (cfg?.brokerId && (cfg?.apiKey || cfg?.accessToken || cfg?.clientId)) {
            brokerHeaders = {
              'x-broker-id': cfg.brokerId,
              'x-broker-key': cfg.apiKey || '',
              'x-broker-token': cfg.accessToken || cfg.apiSecret || '',
              'x-broker-client-id': cfg.clientId || '',
            };
          }
        }
      } catch {}

      fetch(`/api/charts/altron-mtf?${qs.toString()}`, {
        headers: brokerHeaders,
        signal: ctrl.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: (AltronMtfBundle & { bundle?: AltronMtfBundle }) | null) => {
          const resolved = data?.bundle ?? (data && Array.isArray(data.tf15m) ? data : null);
          if (resolved) {
            setAltronMtf(resolved);
          }
        })
        .catch(() => {
          // Ignore abort / network transient
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setAltronMtfLoading(false);
        });

      return () => ctrl.abort();
    }, [
      symbol,
      stock?.sector,
      Boolean(activeAltronConfig),
      activeAltronParams?.stFactor,
      activeAltronParams?.stLen,
      activeAltronParams?.autoSector,
    ]);

    // GFS RSI (Long + Short) live MTF state (only fetched when GFS study is active on this pane)
    const activeGfsConfig = useMemo(
      () => mainIndicatorConfigs.find((c) => c.name === 'GFS' && c.visible) ?? null,
      [mainIndicatorConfigs]
    );
    const activeGfsParams = useMemo(
      () => (activeGfsConfig ? normalizeGfsParams(activeGfsConfig.params) : null),
      [activeGfsConfig]
    );
    const activeGfsParamsSig = useMemo(
      () => (activeGfsParams ? JSON.stringify(activeGfsParams) : ''),
      [activeGfsParams]
    );
    const [gfsEvaluation, setGfsEvaluation] = useState<GfsEvaluationResult | null>(null);
    const [gfsLoading, setGfsLoading] = useState<boolean>(false);

    useEffect(() => {
      if (!activeGfsConfig || !activeGfsParams) {
        setGfsEvaluation(null);
        setGfsLoading(false);
        return;
      }
      const ctrl = new AbortController();
      setGfsLoading(true);
      const qs = new URLSearchParams({ symbol });
      for (const [k, v] of Object.entries(activeGfsParams)) {
        qs.set(k, String(v));
      }

      let brokerHeaders: Record<string, string> = {};
      try {
        const raw = localStorage.getItem('nv_broker_config_v1');
        if (raw) {
          const cfg = JSON.parse(raw);
          if (cfg?.brokerId && (cfg?.apiKey || cfg?.accessToken || cfg?.clientId)) {
            brokerHeaders = {
              'x-broker-id': cfg.brokerId,
              'x-broker-key': cfg.apiKey || '',
              'x-broker-token': cfg.accessToken || cfg.apiSecret || '',
              'x-broker-client-id': cfg.clientId || '',
            };
          }
        }
      } catch {}

      fetch(`/api/charts/gfs-mtf?${qs.toString()}`, {
        headers: brokerHeaders,
        signal: ctrl.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: GfsEvaluationResult | null) => {
          if (data && Array.isArray(data.points)) {
            setGfsEvaluation(data);
          }
        })
        .catch(() => {
          // Ignore abort / network transient
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setGfsLoading(false);
        });

      return () => ctrl.abort();
    }, [symbol, Boolean(activeGfsConfig), activeGfsParamsSig]);

    // Fetch live OHLCV bars from backend
    useEffect(() => {
      const controller = new AbortController();
      setLoading(true);
      setError(null);

      const qs = new URLSearchParams({
        symbol,
        interval,
        range,
        includeNifty: '1',
      });
      if (compareSymbol && compareSymbol.toUpperCase() !== symbol.toUpperCase()) {
        qs.set('compare', compareSymbol);
      }

      const brokerHeaders = buildBrokerRequestHeaders();

      fetch(`/api/charts/ohlcv?${qs.toString()}`, {
        headers: brokerHeaders,
        signal: controller.signal,
      })
        .then(async (resp) => {
          const json = await resp.json();
          if (!resp.ok) throw new Error(json?.error || 'Unable to load OHLCV data.');
          setOhlcvResp(json as ChartOhlcvResponse);
        })
        .catch((err) => {
          if ((err as Error).name !== 'AbortError') {
            setError(err instanceof Error ? err.message : 'Chart feed error.');
          }
        })
        .finally(() => {
          setLoading(false);
        });

      return () => controller.abort();
    }, [symbol, interval, range, compareSymbol]);

    const transformedAllBars = useMemo<ExtendedChartBar[]>(() => {
      const raw = ohlcvResp?.bars ?? [];
      if (raw.length === 0) return [];
      if (chartStyle === 'heikin_ashi') return toHeikinAshiBars(raw);
      return raw.map((b) => ({
        timestamp: b.timestamp,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
        ...(typeof b.oi === 'number' ? { oi: b.oi } : {}),
        niftyClose: b.niftyClose,
        compareClose: b.compareClose,
      }));
    }, [ohlcvResp, chartStyle]);

    useEffect(() => {
      if (replayEnabled && transformedAllBars.length > 20) {
        setReplayIndex(Math.max(20, Math.floor(transformedAllBars.length * 0.72)));
        setReplayPlaying(false);
        setJumpToBarArmed(false);
      } else {
        setReplayPlaying(false);
        setJumpToBarArmed(false);
      }
    }, [replayEnabled, symbol, interval, transformedAllBars.length]);

    useEffect(() => {
      if (!replayEnabled || !replayPlaying) return;
      const timer = window.setInterval(() => {
        setReplayIndex((prev) => {
          if (prev >= transformedAllBars.length - 1) {
            setReplayPlaying(false);
            return transformedAllBars.length - 1;
          }
          return prev + 1;
        });
      }, replaySpeedMs);
      return () => window.clearInterval(timer);
    }, [replayEnabled, replayPlaying, replaySpeedMs, transformedAllBars.length]);

    const visibleBars = useMemo<ExtendedChartBar[]>(() => {
      if (!replayEnabled || transformedAllBars.length === 0) return transformedAllBars;
      return transformedAllBars.slice(
        0,
        Math.max(10, Math.min(transformedAllBars.length, replayIndex + 1))
      );
    }, [transformedAllBars, replayEnabled, replayIndex]);

    const visibleRawBars = useMemo<ChartOhlcvBar[]>(() => {
      const raw = ohlcvResp?.bars ?? [];
      if (!replayEnabled || raw.length === 0) return raw;
      return raw.slice(0, Math.max(10, Math.min(raw.length, replayIndex + 1)));
    }, [ohlcvResp, replayEnabled, replayIndex]);

    const chartIntel = useMemo<ChartIntelSnapshot | null>(
      () =>
        computeChartIntelligence({
          symbol,
          bars: visibleRawBars,
          stock,
          allStocks,
          deals,
          disclosures,
          mfOwnership,
        }),
      [symbol, visibleRawBars, stock, allStocks, deals, disclosures, mfOwnership]
    );

    const dcfTargets = chartIntel?.dcfTargets ?? null;

    const altronHudSnapshot = useMemo(() => {
      if (!activeAltronConfig || !activeAltronParams || visibleRawBars.length === 0) return null;
      return computeAltronOverlay(visibleRawBars, altronMtf, activeAltronParams).hud;
    }, [activeAltronConfig, activeAltronParams, visibleRawBars, altronMtf]);

    const activeHmVisible = useMemo(
      () =>
        mainIndicatorConfigs.some((c) => c.name === 'HILEGA_MILEGA_OVERLAY' && c.visible) ||
        subIndicatorConfigs.some((c) => c.name === 'HILEGA_MILEGA' && c.visible),
      [mainIndicatorConfigs, subIndicatorConfigs]
    );

    const hmHudData = useMemo(() => {
      if (!activeHmVisible || visibleRawBars.length < 30) return null;
      const snapshot = evaluateHilegaMilega(visibleRawBars, { mode: 'STATE_MACHINE' });
      if (!snapshot) return null;
      const hmBars = visibleRawBars.map((b) => ({
        time: Math.floor((b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000) / 1000),
        timestamp: b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      }));
      const hmStyle =
        interval === '15m' || interval === '5m' || interval === '1h'
          ? 'INTRADAY'
          : interval === '1w'
            ? 'POSITIONAL'
            : interval === '1M'
              ? 'INVESTMENT'
              : 'SWING';
      const sevenStar = evaluateHm7StarSetup({
        style: hmStyle,
        gateMode: 'STRICT_50',
        mainBars: hmBars,
        deliveryPct: stock?.deliveryPct ?? null,
        high52w: stock?.high52w ?? null,
        low52w: stock?.low52w ?? null,
        rsOutperforming: typeof stock?.change1mPct === 'number' ? stock.change1mPct >= 2 : null,
        earningsGrowthPct: stock?.epsGrowthPct ?? null,
      });
      return { snapshot, sevenStar };
    }, [activeHmVisible, visibleRawBars, interval, stock]);

    const resolvedFocusedPatternId = useMemo(() => {
      const pats = chartIntel?.structuralPatterns ?? [];
      if (pats.length === 0) return null;
      const requested = focusedPatternId !== undefined ? focusedPatternId : localFocusedPatternId;
      if (requested && pats.some((p) => p.id === requested)) return requested;
      return pats[0].id;
    }, [chartIntel?.structuralPatterns, focusedPatternId, localFocusedPatternId]);

    const focusedPatternObj = useMemo(() => {
      const pats = chartIntel?.structuralPatterns ?? [];
      if (pats.length === 0) return null;
      return pats.find((p) => p.id === resolvedFocusedPatternId) ?? pats[0];
    }, [chartIntel?.structuralPatterns, resolvedFocusedPatternId]);

    const handleSelectPattern = useCallback(
      (patId: string) => {
        setLocalFocusedPatternId(patId);
        onFocusPatternId?.(patId);
      },
      [onFocusPatternId]
    );

    useEffect(() => {
      if (isActivePane) {
        onIntelUpdate?.(chartIntel);
      }
    }, [isActivePane, chartIntel, onIntelUpdate]);

    // Sync live WebSocket badge state on symbol switch
    useEffect(() => {
      const tick = liveTickStore.getTick(symbol);
      setWsLiveActive(Boolean(tick && Date.now() - tick.timestampMs <= 120_000));
    }, [symbol]);

    // Real-time non-refreshing candle updates via liveTickStore + KLineCharts v10 subscribeBar callback
    useEffect(() => {
      if (replayEnabled) return;
      return liveTickStore.subscribeSymbolTick(symbol, (tick) => {
        setWsLiveActive((prev) => (prev ? prev : true));
        if (!chartRef.current || rawBarsRef.current.length === 0) return;
        const lastRaw = rawBarsRef.current[rawBarsRef.current.length - 1];
        const merged = mergeLiveTickIntoBar({
          lastBar: lastRaw,
          tick,
          interval,
          prevCumulativeVolume: cumVolRef.current,
        });
        if (!merged) return;

        cumVolRef.current = merged.nextCumulativeVolume;

        if (merged.isNewBar) {
          rawBarsRef.current = [...rawBarsRef.current, merged.bar];
        } else {
          rawBarsRef.current[rawBarsRef.current.length - 1] = merged.bar;
        }

        const prevHaIdx = merged.isNewBar
          ? barsRef.current.length - 1
          : barsRef.current.length - 2;
        const prevHa = prevHaIdx >= 0 ? barsRef.current[prevHaIdx] : undefined;
        const displayBar: ExtendedChartBar =
          chartStyle === 'heikin_ashi'
            ? {
                ...(toSingleHeikinAshiBar(merged.bar, prevHa) as ExtendedChartBar),
              }
            : {
                ...merged.bar,
                ...(typeof lastRaw?.niftyClose === 'number'
                  ? { niftyClose: lastRaw.niftyClose }
                  : {}),
                ...(typeof lastRaw?.compareClose === 'number'
                  ? { compareClose: lastRaw.compareClose }
                  : {}),
              };

        if (merged.isNewBar) {
          barsRef.current = [...barsRef.current, displayBar];
        } else {
          barsRef.current[barsRef.current.length - 1] = displayBar;
        }

        updateVelaPaneLiveBars(paneKey, barsRef.current, rawBarsRef.current);

        try {
          subscribeBarCallbackRef.current?.(displayBar);
        } catch {
          // ignore transient disposal race
        }

        if (!isHoveringHistoricalRef.current) {
          setHoveredBar(displayBar);
        }
      });
    }, [symbol, interval, chartStyle, replayEnabled]);

    const scheduleHoveredBar = useCallback((bar: ExtendedChartBar | null) => {
      const nextTs = bar?.timestamp ?? null;
      if (nextTs === lastHoveredTsRef.current) return;
      pendingHoveredBarRef.current = bar;
      if (hoveredBarRafRef.current !== null) return;
      hoveredBarRafRef.current = window.requestAnimationFrame(() => {
        hoveredBarRafRef.current = null;
        const b = pendingHoveredBarRef.current;
        lastHoveredTsRef.current = b?.timestamp ?? null;
        setHoveredBar(b);
      });
    }, []);

    const updateCrosshairBadgeDom = useCallback(
      (ts: number | null) => {
        crosshairBadgeTsRef.current = ts;
        const el = crosshairBadgeElRef.current;
        if (!el) return;
        const ptr = pointerCoordsRef.current;
        const rect = surfaceRef.current?.getBoundingClientRect();
        if (ts === null || !ptr || !rect || rect.width <= 0 || rect.height <= 0) {
          el.style.display = 'none';
          return;
        }
        const label = formatChartCrosshairTimestamp(ts, intervalRef.current, 'crosshair');
        if (crosshairBadgeLabelRef.current && crosshairBadgeLabelRef.current.textContent !== label) {
          crosshairBadgeLabelRef.current.textContent = label;
        }
        const estWidth = Math.max(112, label.length * 6.8 + 20);
        const pos = computeCrosshairBadgePosition({
          anchorX: ptr.x,
          anchorY: ptr.y,
          containerWidth: rect.width,
          containerHeight: rect.height,
          badgeWidth: estWidth,
          badgeHeight: 22,
        });
        el.style.display = 'inline-flex';
        el.style.transform = `translate3d(${pos.left}px, ${pos.top}px, 0)`;
      },
      []
    );

    const emitCurrentDrawings = useCallback(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const systemIds = new Set<string>([
        ...deskDrawingIdsRef.current,
        ...strategyDrawingIdsRef.current,
        ...alertDrawingIdsRef.current.keys(),
      ]);
      const allDrawings = chart.drawings.all().filter((d) => !systemIds.has(d.id));
      const serialized: SavedChartDrawing[] = allDrawings
        .filter((d) => Array.isArray(d.anchors) && d.anchors.length > 0)
        .map((d) => {
          const style = drawingStylesMapRef.current.get(d.id);
          return {
            id: d.id,
            name: mapVelaToolToDrawingId(d.type),
            paneId: 'candle_pane',
            points: d.anchors.map((a) => ({
              timestamp: a.time,
              value: a.price,
            })),
            extendData:
              typeof (d.text as { value?: unknown } | undefined)?.value === 'string'
                ? (d.text as { value: string }).value
                : undefined,
            lock: d.locked,
            visible: d.visible,
            ...(style ? { style } : {}),
          };
        });
      lastRenderedDrawingsSigRef.current = serializeDrawingsSignature(serialized);
      onDrawingsChange(symbol, serialized);
    }, [symbol, onDrawingsChange]);

    // Initialize Vela instance once
    useEffect(() => {
      registerInstitutionalVelaExtensions();
      const el = containerRef.current;
      if (!el) return;

      const feed: MarketDataFeed = {
        load: async () => toVelaBars(barsRef.current),
        subscribe: (_cfg, onBar) => {
          subscribeBarCallbackRef.current = (bar) => {
            onBar({
              time: bar.timestamp,
              open: bar.open,
              high: bar.high,
              low: bar.low,
              close: bar.close,
              volume: bar.volume,
            });
          };
          return () => {
            subscribeBarCallbackRef.current = null;
          };
        },
        symbolInfo: (cfg) => ({
          ticker: cfg.symbol ?? symbol,
          timezone: 'Asia/Kolkata',
          pricescale: 100,
          minmov: 1,
        }),
      };

      const chart = new Vela(
        el,
        {
          symbol,
          timeframe: intervalRef.current,
          live: true,
          theme: isDark ? 'dark' : 'light',
          priceStyle: mapPriceStyleToVela(chartStyle),
          logScale: scaleType === 'log',
          volume: false,
          nativeBackend: 'auto',
          animations: {
            intro: false,
            zoom: 35,
            pan: 50,
            scroll: 50,
            autoscale: 35,
            liveBar: false,
          },
          drawings: { toolbar: false },
          locale: 'en',
        },
        { dataFeed: feed }
      );
      chartRef.current = chart;
      chart.renderer.set('timezone', 'Asia/Kolkata');
      applyVelaRightMarginForOi(chart, Boolean(deskOverlays.showOiProfile), false);
      try {
        chart.registerEngine('pine', new PineWorkerEngine());
      } catch {
        chart.registerEngine('pine', new PineEngine());
      }
      void chart
        .availableNativeIndicators()
        .then((infos) => {
          onVelaCatalogReadyRef.current?.(buildVelaBuiltinCatalog(infos));
        })
        .catch(() => {});

      const offCrosshair = chart.renderer.onCrosshairMove((ev) => {
        const time = typeof ev.time === 'number' && Number.isFinite(ev.time) ? ev.time : null;
        const price = typeof ev.price === 'number' && Number.isFinite(ev.price) ? ev.price : null;
        lastPointerMarketRef.current = { time, price };

        let resolvedBar: ExtendedChartBar | undefined;
        if (time !== null && barsRef.current.length > 0) {
          const idx = findClosestBarIndex(barsRef.current, time);
          if (idx >= 0) resolvedBar = barsRef.current[idx];
        }

        if (resolvedBar) {
          const latestTs = barsRef.current[barsRef.current.length - 1]?.timestamp;
          isHoveringHistoricalRef.current =
            typeof latestTs === 'number' && resolvedBar.timestamp !== latestTs;
          scheduleHoveredBar(resolvedBar);
          updateCrosshairBadgeDom(resolvedBar.timestamp);
        } else {
          isHoveringHistoricalRef.current = false;
          updateCrosshairBadgeDom(null);
          if (barsRef.current.length > 0) {
            scheduleHoveredBar(barsRef.current[barsRef.current.length - 1]);
          }
        }

        if (!suppressCrosshairEmitRef.current) {
          onCrosshairSyncRef.current?.(paneKey, resolvedBar?.timestamp ?? null);
        }
      });

      let vpRaf: number | null = null;
      const offViewport = chart.on('viewport:changed', (vr) => {
        if (vr && typeof vr.from === 'number' && typeof vr.to === 'number') {
          visibleRangeRef.current = { from: vr.from, to: vr.to };
          if (vpRaf === null && updateVelaDeskVisibleRange(paneKey, vr.from, vr.to)) {
            vpRaf = window.requestAnimationFrame(() => {
              vpRaf = null;
              const handle = indicatorHandlesRef.current.get('__desk_canvas_layers__');
              if (handle) {
                handle.setInputs({
                  __paneKey: paneKey,
                  __configId: '__desk_canvas_layers__',
                  __sig: `vp_${vr.from}_${vr.to}`,
                });
              }
            });
          }
        }
        if (suppressScrollEmitRef.current || barsRef.current.length === 0 || !vr) return;
        onScrollSyncRef.current?.(paneKey, vr.to);
      });

      const offSelected = chart.on('drawing:selected', ({ id }) => {
        const systemIds = new Set<string>([
          ...deskDrawingIdsRef.current,
          ...strategyDrawingIdsRef.current,
          ...alertDrawingIdsRef.current.keys(),
        ]);
        if (id && !systemIds.has(id)) {
          setSelectedDrawingId(id);
        } else {
          setSelectedDrawingId(null);
        }
      });

      const offEdited = chart.on('drawing:edited', ({ id }) => {
        const alertId = alertDrawingIdsRef.current.get(id);
        if (alertId) {
          const updated = chart.drawings.all().find((d) => d.id === id);
          const nextVal = updated?.anchors?.[0]?.price;
          if (typeof nextVal === 'number' && Number.isFinite(nextVal) && nextVal > 0) {
            const rounded =
              nextVal >= 100 ? Number(nextVal.toFixed(1)) : Number(nextVal.toFixed(2));
            onUpdateAlertPriceRef.current?.(alertId, rounded);
          }
          return;
        }
        if (
          !deskDrawingIdsRef.current.includes(id) &&
          !strategyDrawingIdsRef.current.includes(id)
        ) {
          emitCurrentDrawings();
        }
      });

      const offRemoved = chart.on('drawing:removed', ({ id }) => {
        if (
          !deskDrawingIdsRef.current.includes(id) &&
          !strategyDrawingIdsRef.current.includes(id) &&
          !alertDrawingIdsRef.current.has(id)
        ) {
          setSelectedDrawingId((cur) => (cur === id ? null : cur));
          emitCurrentDrawings();
        }
      });

      const offHistory = chart.on('drawing:history', () => {
        emitCurrentDrawings();
      });

      let resizeRaf: number | null = null;
      const ro = new ResizeObserver(() => {
        if (resizeRaf !== null) return;
        resizeRaf = window.requestAnimationFrame(() => {
          resizeRaf = null;
          chart.resize();
        });
      });
      ro.observe(el);

      return () => {
        ro.disconnect();
        if (resizeRaf !== null) window.cancelAnimationFrame(resizeRaf);
        if (vpRaf !== null) {
          window.cancelAnimationFrame(vpRaf);
          vpRaf = null;
        }
        if (hoveredBarRafRef.current !== null) {
          window.cancelAnimationFrame(hoveredBarRafRef.current);
          hoveredBarRafRef.current = null;
        }
        offCrosshair();
        offViewport();
        offSelected();
        offEdited();
        offRemoved();
        offHistory();
        subscribeBarCallbackRef.current = null;
        appliedSymbolRef.current = null;
        appliedPeriodRef.current = null;
        for (const id of indicatorHandlesRef.current.keys()) {
          unbindVelaIndicator(id);
        }
        indicatorHandlesRef.current.clear();
        indicatorPineSourceRef.current.clear();
        lastIndicatorSigRef.current.clear();
        prevShowOiProfileRef.current = false;
        pushVelaOiProfileLayerData(chart, null);
        clearVelaPaneExternalContext(paneKey);
        chart.destroy();
        chartRef.current = null;
      };
    }, [paneKey, scheduleHoveredBar, updateCrosshairBadgeDom]);

    // Push updated historical bars / symbol / period ONLY when ohlcvResp matches current (symbol, interval)
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      if (
        !ohlcvResp ||
        normalizeChartSymbolKey(ohlcvResp.symbol) !== normalizeChartSymbolKey(symbol) ||
        ohlcvResp.interval !== interval
      ) {
        return;
      }

      const nextRaw = visibleRawBars.map((b) => ({ ...b }));
      const nextDisplay = visibleBars.map((b) => ({ ...b }));

      // Blend latest already-received tick before resetting chart dataset so open candle starts live
      const latestTick = !replayEnabled ? liveTickStore.getTick(symbol) : undefined;
      if (latestTick && nextRaw.length > 0) {
        const merged = mergeLiveTickIntoBar({
          lastBar: nextRaw[nextRaw.length - 1],
          tick: latestTick,
          interval,
          prevCumulativeVolume: cumVolRef.current,
        });
        if (merged) {
          cumVolRef.current = merged.nextCumulativeVolume;
          const prevDisplayIdx = merged.isNewBar
            ? nextDisplay.length - 1
            : nextDisplay.length - 2;
          const prevDisplay =
            prevDisplayIdx >= 0 ? nextDisplay[prevDisplayIdx] : undefined;
          const patchedDisplay: ExtendedChartBar =
            chartStyle === 'heikin_ashi'
              ? {
                  ...(toSingleHeikinAshiBar(
                    merged.bar,
                    prevDisplay
                  ) as ExtendedChartBar),
                }
              : {
                  ...merged.bar,
                  ...(typeof nextRaw[nextRaw.length - 1]?.niftyClose === 'number'
                    ? { niftyClose: nextRaw[nextRaw.length - 1].niftyClose }
                    : {}),
                  ...(typeof nextRaw[nextRaw.length - 1]?.compareClose === 'number'
                    ? { compareClose: nextRaw[nextRaw.length - 1].compareClose }
                    : {}),
                };
          if (merged.isNewBar) {
            nextRaw.push(merged.bar);
            nextDisplay.push(patchedDisplay);
          } else {
            nextRaw[nextRaw.length - 1] = merged.bar;
            nextDisplay[nextDisplay.length - 1] = patchedDisplay;
          }
        }
      }

      rawBarsRef.current = nextRaw;
      barsRef.current = nextDisplay;

      const configsById = new Map<string, IndicatorInstanceConfig>();
      for (const c of mainIndicatorConfigs) configsById.set(c.id, c);
      for (const c of subIndicatorConfigs) configsById.set(c.id, c);
      const intervalMode: 'intraday' | 'daily' | 'weekly' = isIntradayChartInterval(interval)
        ? 'intraday'
        : interval === '1d'
        ? 'daily'
        : 'weekly';
      setVelaPaneExternalContext(paneKey, {
        bars: nextDisplay,
        rawBars: nextRaw,
        altronMtf,
        gfsEvaluation,
        compareSymbol,
        deskCanvas: {
          showVolumeProfile: deskOverlays.showVolumeProfile,
          showOiProfile: Boolean(deskOverlays.showOiProfile),
          oiProfileMode: resolvedOiProfileMode,
          showOiWriterRange: deskOverlays.showOiWriterRange !== false,
          oiSummary,
          oiSessionSnapshots: oiSnapshots,
          visibleFrom: visibleRangeRef.current?.from ?? null,
          visibleTo: visibleRangeRef.current?.to ?? null,
          showSessionBreaks: deskOverlays.showSessionBreaks,
          intervalMode,
          isDark,
        },
        configsById,
      });

      const marketIdentityChanged =
        appliedSymbolRef.current !== symbol || appliedPeriodRef.current !== interval;
      const exitedReplay = prevReplayEnabledRef.current && !replayEnabled;
      prevReplayEnabledRef.current = replayEnabled;
      const nextLastTs = nextDisplay.length > 0 ? nextDisplay[nextDisplay.length - 1].timestamp : null;
      const hasNewerRightmostBar =
        nextLastTs !== null &&
        prevLastBarTsRef.current !== null &&
        nextLastTs > prevLastBarTsRef.current &&
        !isHoveringHistoricalRef.current;
      prevLastBarTsRef.current = nextLastTs;

      if (appliedSymbolRef.current !== symbol) {
        appliedSymbolRef.current = symbol;
        cumVolRef.current = undefined;
      }
      appliedPeriodRef.current = interval;
      void chart
        .setMarket({ symbol, timeframe: interval, force: true } as Parameters<
          typeof chart.setMarket
        >[0])
        .then(() => {
          if (
            (marketIdentityChanged || exitedReplay || hasNewerRightmostBar) &&
            chartRef.current === chart
          ) {
            chart.setVisibleRangePreset('ALL');
          }
        })
        .catch(() => {});

      if (nextDisplay.length > 0) {
        isHoveringHistoricalRef.current = false;
        updateCrosshairBadgeDom(null);
        lastHoveredTsRef.current = nextDisplay[nextDisplay.length - 1].timestamp;
        setHoveredBar(nextDisplay[nextDisplay.length - 1]);
      }
    }, [
      symbol,
      interval,
      ohlcvResp,
      visibleBars,
      visibleRawBars,
      chartStyle,
      replayEnabled,
      paneKey,
      updateCrosshairBadgeDom,
    ]);

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      chart.setTheme(isDark ? 'dark' : 'light');
      chart.renderer.set('priceStyle', mapPriceStyleToVela(chartStyle));
      chart.renderer.applyConfig({
        candle: { bodyVisible: chartStyle !== 'candle_stroke' },
      });
    }, [isDark, chartStyle]);

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      chart.renderer.set({
        logScale: scaleType === 'log',
        scaleMode: scaleType === 'percentage' ? 'percent' : 'price',
      });
    }, [scaleType]);

    // Reconcile Main-Pane & Sub-Pane Indicator Instances cleanly via Vela addNativeIndicator / IndicatorHandle
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      const configsById = new Map<string, IndicatorInstanceConfig>();
      for (const c of mainIndicatorConfigs) configsById.set(c.id, c);
      for (const c of subIndicatorConfigs) configsById.set(c.id, c);
      const intervalMode: 'intraday' | 'daily' | 'weekly' = isIntradayChartInterval(interval)
        ? 'intraday'
        : interval === '1d'
        ? 'daily'
        : 'weekly';
      setVelaPaneExternalContext(paneKey, {
        bars: barsRef.current,
        rawBars: rawBarsRef.current,
        altronMtf,
        gfsEvaluation,
        compareSymbol,
        deskCanvas: {
          showVolumeProfile: deskOverlays.showVolumeProfile,
          showOiProfile: Boolean(deskOverlays.showOiProfile),
          oiProfileMode: resolvedOiProfileMode,
          showOiWriterRange: deskOverlays.showOiWriterRange !== false,
          oiSummary,
          oiSessionSnapshots: oiSnapshots,
          visibleFrom: visibleRangeRef.current?.from ?? null,
          visibleTo: visibleRangeRef.current?.to ?? null,
          showSessionBreaks: deskOverlays.showSessionBreaks,
          intervalMode,
          isDark,
        },
        configsById,
      });

      const effectiveSubConfigs = [...subIndicatorConfigs];
      if (compareSymbol && !effectiveSubConfigs.some((s) => s.name === 'COMPARE_SYM')) {
        effectiveSubConfigs.push(
          createIndicatorInstance('COMPARE_SYM', { id: 'compare_sym_auto' })
        );
      }
      if (
        isFnoContractSymbol(symbol) &&
        visibleRawBars.some((b) => typeof b.oi === 'number') &&
        !effectiveSubConfigs.some((s) => s.name === 'OI')
      ) {
        effectiveSubConfigs.push(createIndicatorInstance('OI', { id: 'fno_auto_oi' }));
      }

      const desiredAll = [...mainIndicatorConfigs, ...effectiveSubConfigs];
      const desiredIds = new Set(desiredAll.map((c) => c.id));

      for (const [id, handle] of indicatorHandlesRef.current.entries()) {
        if (id === '__desk_canvas_layers__') continue;
        if (!desiredIds.has(id)) {
          handle.remove();
          unbindVelaIndicator(id);
          indicatorHandlesRef.current.delete(id);
          indicatorPineSourceRef.current.delete(id);
          lastIndicatorSigRef.current.delete(id);
        }
      }

      for (const cfg of desiredAll) {
        const existing = indicatorHandlesRef.current.get(cfg.id);

        if (cfg.pineSource) {
          const sig = `${cfg.pineSource}|${JSON.stringify(cfg.params)}|${cfg.visible}`;
          if (existing) {
            if (lastIndicatorSigRef.current.get(cfg.id) !== sig) {
              lastIndicatorSigRef.current.set(cfg.id, sig);
              existing.setVisible(cfg.visible);
              if (indicatorPineSourceRef.current.get(cfg.id) !== cfg.pineSource) {
                indicatorPineSourceRef.current.set(cfg.id, cfg.pineSource);
                void existing.updateCode(cfg.pineSource);
              }
              if (Object.keys(cfg.params).length > 0) {
                existing.setInputs(cfg.params);
              }
            }
          } else {
            const handle = chart.addIndicator(cfg.pineSource, {
              ...(cfg.pineTitle ? { title: cfg.pineTitle } : {}),
              ...(Object.keys(cfg.params).length > 0 ? { inputs: cfg.params } : {}),
            });
            indicatorPineSourceRef.current.set(cfg.id, cfg.pineSource);
            lastIndicatorSigRef.current.set(cfg.id, sig);
            if (!cfg.visible) handle.setVisible(false);
            indicatorHandlesRef.current.set(cfg.id, handle);
          }
          continue;
        }

        if (cfg.velaType) {
          const sig = `${cfg.velaType}|${JSON.stringify(cfg.params)}|${cfg.visible}`;
          if (existing) {
            if (lastIndicatorSigRef.current.get(cfg.id) !== sig) {
              lastIndicatorSigRef.current.set(cfg.id, sig);
              existing.setVisible(cfg.visible);
              existing.setInputs(cfg.params);
            }
          } else {
            const handle = chart.addNativeIndicator(cfg.velaType, {
              inputs: cfg.params,
            });
            lastIndicatorSigRef.current.set(cfg.id, sig);
            if (!cfg.visible) handle.setVisible(false);
            indicatorHandlesRef.current.set(cfg.id, handle);
          }
          continue;
        }

        const sigStr = JSON.stringify({
          params: cfg.params,
          colors: cfg.colors,
          levels: cfg.levels,
          lineWidth: cfg.lineWidth,
          altron: cfg.name === 'ALTRON' ? Boolean(altronMtf) : undefined,
          gfs: cfg.name === 'GFS' ? gfsEvaluation?.snapshot?.asOfTs ?? 'pending' : undefined,
        });
        const fullSig = `${sigStr}|${cfg.visible}`;
        const inputsPayload = {
          __paneKey: paneKey,
          __configId: cfg.id,
          __sig: sigStr,
        };
        if (existing) {
          if (lastIndicatorSigRef.current.get(cfg.id) !== fullSig) {
            lastIndicatorSigRef.current.set(cfg.id, fullSig);
            existing.setVisible(cfg.visible);
            existing.setInputs(inputsPayload);
          }
        } else {
          const handle = chart.addNativeIndicator(`indus.${cfg.name}`, {
            inputs: inputsPayload,
          });
          bindVelaIndicatorToPane(handle.id, paneKey);
          lastIndicatorSigRef.current.set(cfg.id, fullSig);
          if (!cfg.visible) handle.setVisible(false);
          indicatorHandlesRef.current.set(cfg.id, handle);
        }
      }
    }, [
      mainIndicatorConfigs,
      subIndicatorConfigs,
      compareSymbol,
      isMultichart,
      altronMtf,
      gfsEvaluation,
      paneKey,
      interval,
      isDark,
      deskOverlays.showVolumeProfile,
      deskOverlays.showOiProfile,
      resolvedOiProfileMode,
      deskOverlays.showOiWriterRange,
      deskOverlays.showSessionBreaks,
      oiSummary,
      oiSnapshots,
    ]);

    // Sync internal Desk Canvas Layer + Right-Edge Native OI Profile Canvas Layer
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const oiEnabled = Boolean(deskOverlays.showOiProfile);

      pushVelaOiProfileLayerData(
        chart,
        oiEnabled && oiSummary
          ? {
              enabled: true,
              summary: oiSummary,
              mode: resolvedOiProfileMode,
              showWriterRange: deskOverlays.showOiWriterRange !== false,
              isDark,
              isCompact: false,
            }
          : null
      );

      if (oiEnabled !== prevShowOiProfileRef.current) {
        prevShowOiProfileRef.current = oiEnabled;
        applyVelaRightMarginForOi(chart, oiEnabled, false);
      }

      const shouldShow =
        deskOverlays.showVolumeProfile ||
        oiEnabled ||
        deskOverlays.showSessionBreaks;
      const existing = indicatorHandlesRef.current.get('__desk_canvas_layers__');

      if (!shouldShow) {
        if (existing) {
          existing.remove();
          unbindVelaIndicator('__desk_canvas_layers__');
          indicatorHandlesRef.current.delete('__desk_canvas_layers__');
        }
        return;
      }

      const vr = chart.getVisibleRange();
      if (vr && typeof vr.from === 'number' && typeof vr.to === 'number') {
        visibleRangeRef.current = { from: vr.from, to: vr.to };
        updateVelaDeskVisibleRange(paneKey, vr.from, vr.to);
      }

      const inputsPayload = {
        __paneKey: paneKey,
        __configId: '__desk_canvas_layers__',
        __sig: `${deskOverlays.showVolumeProfile}_${Boolean(deskOverlays.showOiProfile)}_${resolvedOiProfileMode}_${deskOverlays.showOiWriterRange !== false}_${deskOverlays.showSessionBreaks}_${interval}_${isDark}_${oiSummary?.selectedExpiry ?? ''}_${oiSummary?.strikes?.length ?? 0}_${oiSummary?.pcrOi ?? ''}`,
      };
      if (existing) {
        existing.setInputs(inputsPayload);
      } else {
        const handle = chart.addNativeIndicator('indus.DESK_CANVAS_LAYERS', {
          inputs: inputsPayload,
        });
        bindVelaIndicatorToPane(handle.id, paneKey);
        indicatorHandlesRef.current.set('__desk_canvas_layers__', handle);
      }
    }, [
      deskOverlays.showVolumeProfile,
      deskOverlays.showOiProfile,
      resolvedOiProfileMode,
      deskOverlays.showOiWriterRange,
      deskOverlays.showSessionBreaks,
      interval,
      isDark,
      paneKey,
      oiSummary,
    ]);

    const needsOptionChain = Boolean(
      deskOverlays.showOiSrLevels ||
        deskOverlays.showOiProfile ||
        subIndicatorConfigs.some((s) => s.name === 'OI_PCR' && s.visible)
    );

    // Fetch Option Chain OI levels & strikes when OI overlays or OI_PCR sub-pane are enabled
    useEffect(() => {
      if (!needsOptionChain) {
        setOiSummary(null);
        return;
      }
      let cancelled = false;
      const controller = new AbortController();
      const targetUnderlying = extractUnderlyingFromAnySymbol(symbol) || symbol;

      const loadOi = () => {
        let brokerConfig: Record<string, unknown> | undefined;
        try {
          const raw = localStorage.getItem('nv_broker_config_v1');
          if (raw) brokerConfig = JSON.parse(raw);
        } catch {}

        fetch('/api/fno/option-chain', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...buildBrokerRequestHeaders(),
          },
          signal: controller.signal,
          body: JSON.stringify({
            symbol: targetUnderlying,
            ...(brokerConfig ? { brokerConfig } : {}),
          }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (cancelled || !data) return;
            const parsedSummary = extractOiSrLevels(data, 2);
            setOiSummary(parsedSummary);
            if (parsedSummary) {
              setOiSnapshots(recordOiChainSnapshot(targetUnderlying, parsedSummary));
            }
          })
          .catch(() => {
            if (!cancelled) setOiSummary(null);
          });
      };

      loadOi();
      const timer = window.setInterval(() => {
        if (document.visibilityState === 'visible') {
          loadOi();
        }
      }, 120_000);
      return () => {
        cancelled = true;
        controller.abort();
        window.clearInterval(timer);
      };
    }, [symbol, needsOptionChain]);

    // Render Institutional Desk Intelligence Overlays
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      if (deskDrawingIdsRef.current.length > 0) {
        chart.drawings.removeMany(deskDrawingIdsRef.current);
        deskDrawingIdsRef.current = [];
      }
      if (visibleBars.length === 0) return;

      const latestBar = visibleBars[visibleBars.length - 1];
      const latestTs = latestBar.timestamp;
      const addDesk = (
        type: string,
        anchors: Array<{ time: number; price: number }>,
        props?: Record<string, unknown>,
        style?: VelaDrawingStyle
      ) => {
        const created = chart.drawings.add(type, {
          anchors,
          ...(style ? { style } : {}),
          ...(props ? { props } : {}),
        });
        if (created) {
          chart.drawings.lock(created.id, true);
          deskDrawingIdsRef.current.push(created.id);
        }
      };

      if (deskOverlays.showDcfTargets && dcfTargets) {
        const targets: Array<{ value?: number; label: string; color: string }> = [
          {
            value: dcfTargets.bull,
            label: dcfTargets.bull ? `DCF Bull ₹${Math.round(dcfTargets.bull)}` : '',
            color: '#10B981',
          },
          {
            value: dcfTargets.base,
            label: dcfTargets.base ? `DCF Base ₹${Math.round(dcfTargets.base)}` : '',
            color: '#38BDF8',
          },
          {
            value: dcfTargets.bear,
            label: dcfTargets.bear ? `DCF Bear ₹${Math.round(dcfTargets.bear)}` : '',
            color: '#F59E0B',
          },
        ];
        for (const t of targets) {
          if (typeof t.value === 'number' && Number.isFinite(t.value) && t.value > 0) {
            addDesk('indus.dcfTargetLine', [{ time: latestTs, price: t.value }], {
              label: t.label,
              color: t.color,
            });
          }
        }
      }

      if (deskOverlays.show52wAndDma && stock) {
        const hi = stock.high52w;
        const lo = stock.low52w;
        const dma200 = stock.dma200;
        if (typeof hi === 'number' && hi > 0) {
          addDesk('indus.dcfTargetLine', [{ time: latestTs, price: hi }], {
            label: `52W High ₹${Math.round(hi)}`,
            color: '#64748B',
          });
        }
        if (typeof lo === 'number' && lo > 0) {
          addDesk('indus.dcfTargetLine', [{ time: latestTs, price: lo }], {
            label: `52W Low ₹${Math.round(lo)}`,
            color: '#64748B',
          });
        }
        if (typeof dma200 === 'number' && dma200 > 0) {
          addDesk('indus.dcfTargetLine', [{ time: latestTs, price: dma200 }], {
            label: `200-DMA ₹${Math.round(dma200)}`,
            color: '#A78BFA',
          });
        }
      }

      if (deskOverlays.showEventMarkers) {
        const symUpper = symbol.toUpperCase();
        const barByDate = new Map<string, ExtendedChartBar>();
        for (const b of visibleBars) {
          barByDate.set(new Date(b.timestamp).toISOString().slice(0, 10), b);
        }

        const findClosestBar = (dateStr: string): ExtendedChartBar | null => {
          const iso = dateStr.slice(0, 10);
          if (barByDate.has(iso)) return barByDate.get(iso)!;
          const targetMs = Date.parse(dateStr);
          if (!Number.isFinite(targetMs)) return null;
          let best: ExtendedChartBar | null = null;
          let bestDist = 4 * 86400 * 1000;
          for (const b of visibleBars) {
            const d = Math.abs(b.timestamp - targetMs);
            if (d < bestDist) {
              bestDist = d;
              best = b;
            }
          }
          return best;
        };

        let pinCount = 0;
        for (const deal of deals) {
          if (pinCount >= 12) break;
          if (deal.ticker.toUpperCase() !== symUpper) continue;
          const b = findClosestBar(deal.date);
          if (!b) continue;
          pinCount += 1;
          addDesk('indus.deskEventMarker', [{ time: b.timestamp, price: b.high }], {
            badge: deal.side === 'BUY' ? 'DEAL BUY' : 'DEAL SELL',
            title: `₹${deal.dealSizeCr.toFixed(0)}Cr`,
            color: deal.side === 'BUY' ? '#10B981' : '#EF4444',
          });
        }

        for (const reg of disclosures) {
          if (pinCount >= 16) break;
          if (reg.ticker.toUpperCase() !== symUpper) continue;
          const b = findClosestBar(reg.dateIso);
          if (!b) continue;
          pinCount += 1;
          addDesk('indus.deskEventMarker', [{ time: b.timestamp, price: b.high }], {
            badge: 'REG-30',
            title: reg.category.split(' ')[0],
            color:
              reg.impact === 'BEAT / POSITIVE'
                ? '#10B981'
                : reg.impact === 'MISS / CAUTIOUS'
                ? '#EF4444'
                : '#38BDF8',
          });
        }

        for (const ev of calendars) {
          if (pinCount >= 20) break;
          if ((ev.ticker ?? '').toUpperCase() !== symUpper) continue;
          const b = findClosestBar(ev.exDateIso ?? ev.date);
          if (!b) continue;
          pinCount += 1;
          addDesk('indus.deskEventMarker', [{ time: b.timestamp, price: b.high }], {
            badge: ev.category === 'EARNINGS' ? 'EARN' : 'CORP',
            title: ev.corporateActionType ?? ev.category,
            color: '#F59E0B',
          });
        }
      }

      if (deskOverlays.showAutoSR && chartIntel) {
        for (const r of chartIntel.resistances) {
          addDesk('indus.dcfTargetLine', [{ time: latestTs, price: r.price }], {
            label: `${r.label} Res ₹${r.price.toFixed(1)} (+${r.pctFromCmp.toFixed(1)}%)`,
            color: '#F43F5E',
          });
        }
        for (const s of chartIntel.supports) {
          addDesk('indus.dcfTargetLine', [{ time: latestTs, price: s.price }], {
            label: `${s.label} Sup ₹${s.price.toFixed(1)} (${s.pctFromCmp.toFixed(1)}%)`,
            color: '#10B981',
          });
        }
      }

      if (Boolean(deskOverlays.showPatterns) && chartIntel && chartIntel.structuralPatterns.length > 0) {
        renderStructuralPatternsOnVela({
          patterns: chartIntel.structuralPatterns,
          focusedPatternId: resolvedFocusedPatternId,
          latestTimestamp: latestTs,
          isDark,
          addDrawing: (type, anchors, props) => addDesk(type, anchors, props),
        });
      }

      if (deskOverlays.showOiSrLevels && oiSummary) {
        for (const cw of oiSummary.callWalls) {
          addDesk('indus.dcfTargetLine', [{ time: latestTs, price: cw.strike }], {
            label: cw.label,
            color: '#F43F5E',
          });
        }
        for (const pw of oiSummary.putWalls) {
          addDesk('indus.dcfTargetLine', [{ time: latestTs, price: pw.strike }], {
            label: pw.label,
            color: '#10B981',
          });
        }
        if (oiSummary.maxPainStrike > 0) {
          addDesk('indus.dcfTargetLine', [{ time: latestTs, price: oiSummary.maxPainStrike }], {
            label: `Max Pain ₹${oiSummary.maxPainStrike.toLocaleString('en-IN')}`,
            color: '#F59E0B',
          });
        }
        if (oiSummary.expectedUpper > 0) {
          addDesk('indus.dcfTargetLine', [{ time: latestTs, price: oiSummary.expectedUpper }], {
            label: `OI 1σ Upper ₹${Math.round(oiSummary.expectedUpper).toLocaleString('en-IN')}`,
            color: '#38BDF8',
          });
        }
        if (oiSummary.expectedLower > 0) {
          addDesk('indus.dcfTargetLine', [{ time: latestTs, price: oiSummary.expectedLower }], {
            label: `OI 1σ Lower ₹${Math.round(oiSummary.expectedLower).toLocaleString('en-IN')}`,
            color: '#38BDF8',
          });
        }
      }
    }, [deskOverlays, chartIntel, resolvedFocusedPatternId, isDark, dcfTargets, stock, visibleBars, symbol, deals, disclosures, calendars, oiSummary]);

    // Evaluate Active 20-Strategy Signal Markers & Risk Levels on Visible Bars
    const strategyOverlay = useMemo(() => {
      if (!activeStrategy || visibleBars.length < 25) return null;
      const normalizedBars = visibleBars.map((b) => ({
        timestamp: b.timestamp,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume ?? 0,
      }));
      return evaluateStrategyChartMarks({
        strategy: activeStrategy,
        symbol,
        bars: normalizedBars,
        stock,
        techScan: activeTechScan,
        mfOwnership,
        deals,
        disclosures,
        calendars,
        indiaVix,
      });
    }, [
      activeStrategy,
      visibleBars,
      symbol,
      stock,
      activeTechScan,
      mfOwnership,
      deals,
      disclosures,
      calendars,
      indiaVix,
    ]);

    // Reset focused trade offset cleanly whenever strategy or symbol changes
    useEffect(() => {
      setFocusedTradeOffset(0);
    }, [activeStrategy?.id, symbol]);

    const focusedSimulatedTrade = useMemo(() => {
      const trades = strategyOverlay?.simulatedTrades ?? [];
      if (trades.length === 0) return null;
      const idx = Math.max(0, trades.length - 1 - focusedTradeOffset);
      return trades[idx] ?? trades[trades.length - 1];
    }, [strategyOverlay, focusedTradeOffset]);

    // Render Strategy Signal Pins, Entry→Exit Connectors, and Focused Entry/SL/Target lines
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      if (strategyDrawingIdsRef.current.length > 0) {
        chart.drawings.removeMany(strategyDrawingIdsRef.current);
        strategyDrawingIdsRef.current = [];
      }
      if (!strategyOverlay || visibleBars.length === 0) return;

      const latestTs = visibleBars[visibleBars.length - 1].timestamp;
      const latestClose = visibleBars[visibleBars.length - 1].close;
      const addStrat = (
        type: string,
        anchors: Array<{ time: number; price: number }>,
        props?: Record<string, unknown>
      ) => {
        const created = chart.drawings.add(type, {
          anchors,
          ...(props ? { props } : {}),
        });
        if (created) {
          chart.drawings.lock(created.id, true);
          strategyDrawingIdsRef.current.push(created.id);
        }
      };

      // 1. Clean dashed trade connector lines from Entry -> Exit (or current bar if open)
      for (const trade of strategyOverlay.simulatedTrades) {
        const endTs = trade.exitTimestampMs ?? latestTs;
        const endPrice = trade.exitPrice ?? latestClose;
        addStrat(
          'indus.strategyTradeConnector',
          [
            { time: trade.entryTimestampMs, price: trade.entryPrice },
            { time: endTs, price: endPrice },
          ],
          { color: trade.netPnlPct >= 0 ? '#10B981' : '#EF4444' }
        );
      }

      // 2. Concise Entry & Exit price markers
      for (const mark of strategyOverlay.historicalMarks) {
        addStrat('indus.deskEventMarker', [{ time: mark.timestamp, price: mark.high }], {
          badge: mark.badge,
          title: mark.title,
          color: mark.color,
        });
      }

      // 3. Plot horizontal ENTRY / SL / TARGET lines ONLY for active live signal OR focused trade
      const sig = strategyOverlay.activeSignal;
      const refEntry = sig ? sig.entryPrice : focusedSimulatedTrade?.entryPrice;
      const refSl = sig ? sig.suggestedStopLoss : focusedSimulatedTrade?.stopLossPrice;
      const refTgt = sig ? sig.suggestedTarget : focusedSimulatedTrade?.targetPrice;
      const refRr =
        refEntry && refSl && refTgt
          ? Math.abs(refTgt - refEntry) / Math.max(0.01, Math.abs(refEntry - refSl))
          : focusedSimulatedTrade?.plannedRiskReward ?? null;

      if (typeof refEntry === 'number' && typeof refSl === 'number' && typeof refTgt === 'number') {
        addStrat('indus.dcfTargetLine', [{ time: latestTs, price: refEntry }], {
          label: `${activeStrategy?.segment === 'FNO' ? 'SPOT ' : ''}ENTRY ₹${refEntry.toFixed(1)}${refRr ? ` · 1:${refRr.toFixed(1)}R` : ''}`,
          color: '#38BDF8',
        });
        addStrat('indus.dcfTargetLine', [{ time: latestTs, price: refSl }], {
          label: `SL ₹${refSl.toFixed(1)}`,
          color: '#EF4444',
        });
        addStrat('indus.dcfTargetLine', [{ time: latestTs, price: refTgt }], {
          label: `TARGET ₹${refTgt.toFixed(1)}`,
          color: '#10B981',
        });
      }

      // Plot resolved option leg strike prices on the underlying chart for live signal
      if (sig) {
        const seenStrikes = new Set<string>();
        for (const leg of sig.legs) {
          if (typeof leg.strike !== 'number') continue;
          const key = `${leg.side}_${leg.instrument}_${leg.strike}`;
          if (seenStrikes.has(key)) continue;
          seenStrikes.add(key);
          addStrat('indus.dcfTargetLine', [{ time: latestTs, price: leg.strike }], {
            label: `${leg.side} ${leg.instrument} ${leg.strike}`,
            color: leg.side === 'BUY' ? '#22C55E' : '#F97316',
          });
        }
      }
    }, [strategyOverlay, visibleBars, focusedSimulatedTrade, activeStrategy?.segment]);

    // Render On-Canvas Price Alert Lines (`indus.alertTargetLine`) — draggable vertically
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      if (alertDrawingIdsRef.current.size > 0) {
        chart.drawings.removeMany(Array.from(alertDrawingIdsRef.current.keys()));
        alertDrawingIdsRef.current.clear();
      }
      if (visibleBars.length === 0 || symbolAlerts.length === 0) return;

      const latestBar = visibleBars[visibleBars.length - 1];
      const latestTs = latestBar.timestamp;
      const cmp = latestBar.close;

      for (const al of symbolAlerts) {
        if (!Number.isFinite(al.targetPrice) || al.targetPrice <= 0) continue;
        const triggered = isAlertTriggered(al, cmp);
        const color = triggered
          ? al.condition === 'CROSSING_UP'
            ? '#10B981'
            : '#EF4444'
          : al.condition === 'CROSSING_UP'
          ? '#F59E0B'
          : '#38BDF8';
        const created = chart.drawings.add('indus.alertTargetLine', {
          anchors: [{ time: latestTs, price: al.targetPrice }],
          props: {
            label: formatAlertOverlayLabel(al, triggered),
            color,
            triggered,
          },
        });
        if (created) {
          alertDrawingIdsRef.current.set(created.id, al.id);
        }
      }
    }, [symbolAlerts, visibleBars]);

    // Rehydrate & Sync saved user drawings when symbol OR external drawings state changes
    const hydratedSymRef = useRef<string | null>(null);
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart || visibleBars.length === 0) return;
      const incomingSig = serializeDrawingsSignature(savedDrawings);
      if (
        hydratedSymRef.current === symbol &&
        lastRenderedDrawingsSigRef.current === incomingSig
      ) {
        return;
      }
      hydratedSymRef.current = symbol;
      lastRenderedDrawingsSigRef.current = incomingSig;

      drawingStylesMapRef.current.clear();
      for (const drw of savedDrawings) {
        if (drw.style) {
          drawingStylesMapRef.current.set(drw.id, drw.style);
        }
      }

      const systemIds = new Set<string>([
        ...deskDrawingIdsRef.current,
        ...strategyDrawingIdsRef.current,
        ...alertDrawingIdsRef.current.keys(),
      ]);
      const existingUserIds = chart.drawings
        .all()
        .filter((d) => !systemIds.has(d.id))
        .map((d) => d.id);
      if (existingUserIds.length > 0) {
        chart.drawings.removeMany(existingUserIds);
      }

      for (const drw of savedDrawings) {
        const velaType = mapDrawingToolToVela(drw.name);
        const style = toVelaDrawingStyle(drw.style);
        const created = chart.drawings.add(velaType, {
          anchors: drw.points.map((p) => ({
            time: p.timestamp ?? visibleBars[visibleBars.length - 1].timestamp,
            price: p.value ?? visibleBars[visibleBars.length - 1].close,
          })),
          ...(style ? { style } : {}),
          ...(typeof drw.extendData === 'string'
            ? { text: { value: drw.extendData, size: 'normal' as const, hAlign: 'center' as const, vAlign: 'center' as const } }
            : {}),
        });
        if (created) {
          if (drw.lock || drawingsLocked) {
            chart.drawings.lock(created.id, true);
          }
          if (drw.visible === false || !drawingsVisible) {
            chart.drawings.show(created.id, false);
          }
          if (drw.style) {
            drawingStylesMapRef.current.set(created.id, drw.style);
          }
        }
      }
    }, [
      symbol,
      visibleBars.length,
      savedDrawings,
      drawingsLocked,
      drawingsVisible,
    ]);

    useEffect(() => {
      setSelectedDrawingId(null);
      setContextMenu(null);
    }, [symbol]);

    useEffect(() => {
      if (selectedDrawingId && !savedDrawings.some((d) => d.id === selectedDrawingId)) {
        setSelectedDrawingId(null);
      }
    }, [savedDrawings, selectedDrawingId]);

    // Delete / Backspace deletes the currently selected unlocked drawing on the active pane
    useEffect(() => {
      if (!isActivePane || !selectedDrawingId) return;
      const onKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        if (e.key === 'Delete' || e.key === 'Backspace') {
          const target = savedDrawings.find((d) => d.id === selectedDrawingId);
          if (!target || target.lock || drawingsLocked) return;
          e.preventDefault();
          chartRef.current?.drawings.remove(selectedDrawingId);
          drawingStylesMapRef.current.delete(selectedDrawingId);
          setSelectedDrawingId(null);
          emitCurrentDrawings();
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [isActivePane, selectedDrawingId, savedDrawings, drawingsLocked, emitCurrentDrawings]);

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const systemIds = new Set<string>([
        ...deskDrawingIdsRef.current,
        ...strategyDrawingIdsRef.current,
        ...alertDrawingIdsRef.current.keys(),
      ]);
      for (const d of chart.drawings.all()) {
        if (systemIds.has(d.id)) continue;
        chart.drawings.lock(d.id, drawingsLocked);
        chart.drawings.show(d.id, drawingsVisible);
      }
    }, [drawingsLocked, drawingsVisible]);

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      chart.drawings.setSnapMode(toVelaSnapMode(magnetMode));
      chart.drawings.setStayMode(stayInDrawingMode);
    }, [magnetMode, stayInDrawingMode]);

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      if (!isActivePane || !activeDrawingTool) {
        chart.drawings.setTool(null);
        return;
      }

      const velaTool = mapDrawingToolToVela(activeDrawingTool);
      chart.drawings.setTool(velaTool);

      const offCreated = chart.on('drawing:created', ({ id }) => {
        if (
          deskDrawingIdsRef.current.includes(id) ||
          strategyDrawingIdsRef.current.includes(id) ||
          alertDrawingIdsRef.current.has(id)
        ) {
          return;
        }
        setSelectedDrawingId(id);
        emitCurrentDrawings();
        if (!stayInDrawingMode) {
          chart.drawings.setTool(null);
          onDrawingComplete();
        }
      });

      return () => {
        offCreated();
        chart.drawings.setTool(null);
      };
    }, [activeDrawingTool, isActivePane, stayInDrawingMode, emitCurrentDrawings, onDrawingComplete]);

    // Imperative API including Crosshair & Scroll Sync
    useImperativeHandle(
      ref,
      () => ({
        exportPng: () => {
          const chart = chartRef.current;
          if (!chart) return null;
          return chart.renderer.screenshot();
        },
        resetView: () => {
          chartRef.current?.setVisibleRangePreset('ALL');
        },
        deleteDrawingById: (id: string) => {
          chartRef.current?.drawings.remove(id);
          emitCurrentDrawings();
        },
        toggleDrawingVisibility: (id: string) => {
          const chart = chartRef.current;
          if (!chart) return;
          const existing = chart.drawings.all().find((d) => d.id === id);
          if (!existing) return;
          chart.drawings.show(id, !existing.visible);
          emitCurrentDrawings();
        },
        toggleDrawingLock: (id: string) => {
          const chart = chartRef.current;
          if (!chart) return;
          const existing = chart.drawings.all().find((d) => d.id === id);
          if (!existing) return;
          chart.drawings.lock(id, !existing.locked);
          emitCurrentDrawings();
        },
        clearUserDrawings: () => {
          const chart = chartRef.current;
          if (!chart) return;
          const systemIds = new Set<string>([
            ...deskDrawingIdsRef.current,
            ...strategyDrawingIdsRef.current,
            ...alertDrawingIdsRef.current.keys(),
          ]);
          const userIds = chart.drawings
            .all()
            .filter((d) => !systemIds.has(d.id))
            .map((d) => d.id);
          if (userIds.length > 0) {
            chart.drawings.removeMany(userIds);
          }
          onDrawingsChange(symbol, []);
        },
        syncCrosshairTimestamp: (timestamp: number | null) => {
          const chart = chartRef.current;
          if (!chart) return;
          suppressCrosshairEmitRef.current = true;
          try {
            if (timestamp === null || barsRef.current.length === 0) {
              chart.renderer.setExternalCrosshair(null);
              return;
            }
            const idx = findClosestBarIndex(barsRef.current, timestamp);
            if (idx >= 0) {
              chart.renderer.setExternalCrosshair(barsRef.current[idx].timestamp);
            }
          } finally {
            window.requestAnimationFrame(() => {
              suppressCrosshairEmitRef.current = false;
            });
          }
        },
        syncScrollTimestamp: (timestamp: number) => {
          const chart = chartRef.current;
          if (!chart || barsRef.current.length === 0) return;
          suppressScrollEmitRef.current = true;
          try {
            const vr = chart.getVisibleRange();
            const span = vr ? Math.max(60_000, vr.to - vr.from) : 30 * 86_400_000;
            chart.setVisibleRange({ from: timestamp - span, to: timestamp });
          } finally {
            window.requestAnimationFrame(() => {
              suppressScrollEmitRef.current = false;
            });
          }
        },
        runPineScript: async (source: string) => {
          const chart = chartRef.current;
          if (!chart) {
            return { ok: false, error: 'Chart instance is not ready.' };
          }
          const res = await chart.runIndicator(source);
          if (!res.ok || !res.handle) {
            return {
              ok: false,
              error: res.error?.message || 'Unable to compile or run Pine Script.',
            };
          }
          const handle = res.handle;
          const title = handle.title || 'Pine Script';
          const panes = chart.panes.list();
          const pricePane = panes.find((p) => p.kind === 'price');
          const overlay = Boolean(
            pricePane?.indicators.some((i) => i.id === handle.id)
          );
          const inputs: Record<string, number | string | boolean> = {};
          for (const inp of handle.inputs ?? []) {
            if (
              typeof inp.defval === 'number' ||
              typeof inp.defval === 'string' ||
              typeof inp.defval === 'boolean'
            ) {
              inputs[inp.key] = inp.defval;
            }
          }
          handle.remove();
          return { ok: true, title, overlay, inputs };
        },
      }),
      [emitCurrentDrawings, onDrawingsChange, symbol]
    );

    const currentBarsList =
      barsRef.current.length > 0 ? barsRef.current : visibleBars;
    const activeBar =
      hoveredBar ?? currentBarsList[currentBarsList.length - 1] ?? null;
    const prevBar = useMemo(() => {
      if (!activeBar || currentBarsList.length === 0) return activeBar;
      const idx = currentBarsList.findIndex(
        (b) => b.timestamp === activeBar.timestamp
      );
      if (idx > 0) return currentBarsList[idx - 1];
      return currentBarsList.length > 1
        ? currentBarsList[currentBarsList.length - 2]
        : activeBar;
    }, [activeBar, currentBarsList]);
    const barChgPct =
      activeBar && prevBar && prevBar.close > 0
        ? ((activeBar.close - prevBar.close) / prevBar.close) * 100
        : stock?.change1dPct ?? 0;

    const sourceBadge = useMemo(() => {
      const ds = ohlcvResp?.dataSource;
      if (
        ds === 'FYERS_LIVE' ||
        ds === 'DHAN_LIVE' ||
        ds === 'UPSTOX_LIVE' ||
        ds === 'FIVEPAISA_LIVE' ||
        ds === 'KOTAKNEO_LIVE' ||
        ds === 'TRUEDATA_LIVE'
      ) {
        const brokerTag =
          ds === 'DHAN_LIVE'
            ? 'DHAN LIVE'
            : ds === 'UPSTOX_LIVE'
            ? 'UPSTOX LIVE'
            : ds === 'FIVEPAISA_LIVE'
            ? '5PAISA LIVE'
            : ds === 'KOTAKNEO_LIVE'
            ? 'KOTAK NEO'
            : ds === 'TRUEDATA_LIVE'
            ? 'TRUEDATA LIVE'
            : 'FYERS LIVE';
        return {
          label: wsLiveActive ? `${brokerTag} · WS` : brokerTag,
          live: true,
          title: wsLiveActive
            ? 'Real-time broker candles + live WebSocket ticks'
            : 'Real-time broker historical candle feed',
        };
      }
      if (wsLiveActive) {
        return {
          label: 'LIVE WS',
          live: true,
          title: 'Streaming real-time ticks via broker WebSocket',
        };
      }
      if (ds === 'YAHOO_DELAYED') {
        return {
          label: isIntradayChartInterval(interval) ? 'YAHOO · 15M DELAY' : 'YAHOO EOD',
          live: false,
          title: isIntradayChartInterval(interval)
            ? 'Yahoo Finance fallback (~15 min NSE delay). Connect Fyers for zero-delay candles & live ticks.'
            : 'Yahoo Finance daily/weekly candle feed',
        };
      }
      return null;
    }, [ohlcvResp?.dataSource, wsLiveActive, interval]);

    const derivMeta = ohlcvResp?.derivativeMeta;
    const displayPaneSymbol = useMemo(() => formatCompactFnoSymbolLabel(symbol), [symbol]);

    return (
      <div
        onMouseDown={onActivatePane}
        className={`relative flex flex-col w-full h-full min-h-[240px] bg-nv-canvas border transition-colors overflow-hidden ${
          isActivePane ? 'border-nv-accent/70' : 'border-nv-border'
        }`}
      >
        {/* Compact Single-Line Pane Header */}
        <div className="h-8 px-2.5 border-b border-nv-border/70 bg-nv-surface/85 flex items-center justify-between gap-2 text-[11px] shrink-0 overflow-hidden whitespace-nowrap">
          <div className="flex items-center gap-1.5 min-w-0">
            {isMultichart && onPaneOpenSymbolSearch ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivatePane();
                  onPaneOpenSymbolSearch();
                }}
                title={`Click to switch ticker in this pane (${symbol})`}
                className="font-bold text-nv-ink tracking-tight font-mono hover:text-nv-accent cursor-pointer whitespace-nowrap shrink-0"
              >
                {displayPaneSymbol}
              </button>
            ) : (
              <span
                className="font-bold text-nv-ink tracking-tight font-mono whitespace-nowrap shrink-0"
                title={symbol}
              >
                {displayPaneSymbol}
              </span>
            )}

            <span className="text-nv-ink-subtle shrink-0">·</span>
            <span className="text-nv-ink-muted text-[10.5px] shrink-0">
              {ohlcvResp?.exchange ?? 'NSE'}
            </span>
            <span className="text-nv-ink-subtle shrink-0">·</span>

            {isMultichart && onPaneChangeInterval ? (
              <select
                aria-label={`${symbol} pane timeframe`}
                value={interval}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  onActivatePane();
                  onPaneChangeInterval(e.target.value as ChartInterval);
                }}
                className="h-5 px-1 text-[10.5px] font-mono uppercase bg-nv-canvas border border-nv-border rounded text-nv-ink cursor-pointer shrink-0"
              >
                {COMPACT_INTERVALS.map((iv) => (
                  <option key={iv.id} value={iv.id}>
                    {iv.label}
                  </option>
                ))}
              </select>
            ) : (
              <span className="num text-nv-ink-muted uppercase shrink-0">{interval}</span>
            )}

            {sourceBadge && (
              <>
                <span className="hidden sm:inline text-nv-ink-subtle shrink-0">·</span>
                <span
                  data-testid={`pane-data-source-${paneKey}`}
                  title={sourceBadge.title}
                  className={`hidden sm:inline-flex items-center gap-1 text-[10px] font-mono tracking-tight shrink-0 ${
                    sourceBadge.live ? 'text-nv-positive' : 'text-amber-500'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      sourceBadge.live ? 'bg-nv-positive' : 'bg-amber-500'
                    }`}
                  />
                  <span>{sourceBadge.label}</span>
                </span>
              </>
            )}

            {derivMeta && derivMeta.kind !== 'SPOT' && (
              <span
                data-testid={`pane-deriv-meta-${paneKey}`}
                className="hidden xl:inline-flex items-center gap-1.5 text-[10.5px] font-mono text-nv-ink-2 shrink-0 num"
              >
                <span className="text-nv-ink-subtle">·</span>
                {derivMeta.lotSize && <span>Lot {derivMeta.lotSize}</span>}
                {derivMeta.kind === 'FUT' && derivMeta.basisAbs !== undefined && (
                  <>
                    <span className="text-nv-ink-subtle">·</span>
                    <span
                      className={
                        derivMeta.basisAbs >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }
                      title={`Spot ₹${derivMeta.spotPrice?.toFixed(2) ?? '—'}`}
                    >
                      Basis {derivMeta.basisAbs >= 0 ? '+' : ''}
                      {derivMeta.basisAbs.toFixed(1)} ({derivMeta.basisPct?.toFixed(2)}%)
                    </span>
                  </>
                )}
                {typeof derivMeta.currentOi === 'number' && derivMeta.currentOi > 0 && (
                  <>
                    <span className="text-nv-ink-subtle">·</span>
                    <span className="text-nv-accent">
                      OI {(derivMeta.currentOi / 100_000).toFixed(2)}L
                    </span>
                  </>
                )}
              </span>
            )}

            {(deskOverlays.showOiSrLevels || deskOverlays.showOiProfile || needsOptionChain) && oiSummary && (
              <span
                className="hidden lg:inline-flex items-center gap-1.5 text-[10.5px] font-mono text-nv-ink-2 shrink-0 num"
                title={`Strike OI Profile · Exp ${oiSummary.selectedExpiry} · ${
                  oiSummary.sourceMode === 'BROKER_LIVE'
                    ? 'Live Broker OI'
                    : 'BSM Estimated OI (Connect broker in Settings for live exchange OI)'
                } · ATM IV ${oiSummary.atmIvPct.toFixed(1)}%`}
              >
                <span className="text-nv-ink-subtle">·</span>
                {deskOverlays.showOiProfile && (
                  <span className="inline-flex items-center gap-1 text-[10px]">
                    <span className="text-rose-400">CE</span>
                    <span className="text-nv-ink-subtle">/</span>
                    <span className="text-emerald-400">PE</span>
                    <span
                      className={
                        oiSummary.sourceMode === 'BROKER_LIVE'
                          ? 'text-emerald-400'
                          : 'text-amber-400'
                      }
                    >
                      {oiSummary.sourceMode === 'BROKER_LIVE' ? 'OI' : 'BSM OI'}
                    </span>
                    <span className="text-nv-ink-subtle">·</span>
                  </span>
                )}
                <span className="text-nv-accent font-semibold">PCR {oiSummary.pcrOi.toFixed(2)}</span>
                {typeof oiSummary.totalCeOiChange === 'number' &&
                  typeof oiSummary.totalPeOiChange === 'number' && (
                    <>
                      <span className="text-nv-ink-subtle">·</span>
                      <span className="text-rose-400">
                        ΔC {(oiSummary.totalCeOiChange / 100_000) >= 0 ? '+' : ''}
                        {(oiSummary.totalCeOiChange / 100_000).toFixed(1)}L
                      </span>
                      <span className="text-emerald-400">
                        ΔP {(oiSummary.totalPeOiChange / 100_000) >= 0 ? '+' : ''}
                        {(oiSummary.totalPeOiChange / 100_000).toFixed(1)}L
                      </span>
                    </>
                  )}
                <span className="text-nv-ink-subtle">·</span>
                <span className="text-amber-400">MP {oiSummary.maxPainStrike}</span>
              </span>
            )}

            {onOpenOrderTicket && (
              <div className="inline-flex items-center gap-1 ml-1 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onActivatePane();
                    onOpenOrderTicket({
                      symbol,
                      side: 'BUY',
                      price: activeBar?.close ?? stock?.cmp ?? null,
                    });
                  }}
                  className="h-5 px-1.5 rounded bg-emerald-600/90 hover:bg-emerald-500 text-white font-bold text-[10px] cursor-pointer"
                  title={`Buy ${symbol} from chart`}
                >
                  B
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onActivatePane();
                    onOpenOrderTicket({
                      symbol,
                      side: 'SELL',
                      price: activeBar?.close ?? stock?.cmp ?? null,
                    });
                  }}
                  className="h-5 px-1.5 rounded bg-rose-600/90 hover:bg-rose-500 text-white font-bold text-[10px] cursor-pointer"
                  title={`Sell ${symbol} from chart`}
                >
                  S
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 num text-[10.5px] min-w-0">
            {activeBar && (
              <div className="flex items-center gap-2 shrink-0">
                <span
                  data-testid={`pane-header-timestamp-${paneKey}`}
                  className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-nv-canvas/80 border border-nv-border/70 text-nv-ink-muted font-mono text-[10px]"
                  title="Active / Crosshair candle timestamp (IST)"
                >
                  {formatChartCrosshairTimestamp(activeBar.timestamp, interval, 'crosshair')}
                </span>
                {!isMultichart && (
                  <span className="hidden md:inline-flex items-center gap-2">
                    <span className="text-nv-ink-subtle">
                      O <strong className="text-nv-ink">{activeBar.open.toFixed(1)}</strong>
                    </span>
                    <span className="text-nv-ink-subtle">
                      H <strong className="text-nv-ink">{activeBar.high.toFixed(1)}</strong>
                    </span>
                    <span className="text-nv-ink-subtle">
                      L <strong className="text-nv-ink">{activeBar.low.toFixed(1)}</strong>
                    </span>
                  </span>
                )}
                <span className="text-nv-ink-subtle">
                  C{' '}
                  <strong className={barChgPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                    {activeBar.close.toFixed(2)} ({formatSignedPct(barChgPct, 2)})
                  </strong>
                </span>
              </div>
            )}

            {onTogglePatternsOverlay && (
              <button
                type="button"
                data-testid={`pane-pattern-toggle-${paneKey}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onActivatePane();
                  onTogglePatternsOverlay();
                }}
                title={
                  deskOverlays.showPatterns
                    ? 'Hide auto-detected chart patterns'
                    : 'Show auto-detected chart patterns on this chart'
                }
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  deskOverlays.showPatterns
                    ? 'bg-sky-500/15 border-sky-400/50 text-nv-info font-semibold'
                    : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                }`}
              >
                <Sparkles className="w-2.5 h-2.5" />
                <span>Patterns</span>
                {chartIntel && (
                  <span
                    className={`num px-1 rounded text-[9.5px] font-mono ${
                      deskOverlays.showPatterns
                        ? 'bg-sky-500/20 text-nv-info'
                        : 'bg-nv-surface text-nv-ink-subtle'
                    }`}
                  >
                    {chartIntel.structuralPatterns.length}
                  </span>
                )}
              </button>
            )}

            {chartIntel && onOpenDeskIntelTab && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenDeskIntelTab();
                }}
                title="Open Deep Intel & Quant Scanner in right dock"
                className="inline-flex items-center gap-1.5 pl-2 border-l border-nv-border/80 text-[10.5px] font-medium hover:underline cursor-pointer shrink-0"
              >
                {(!isMultichart || isMaximized) && (
                  <>
                    <span
                      className={
                        chartIntel.trendRegime === 'STAGE 2 UPTREND' ||
                        chartIntel.trendRegime === 'BREAKOUT WATCH'
                          ? 'text-nv-positive'
                          : chartIntel.trendRegime === 'DISTRIBUTION / DOWNTREND'
                          ? 'text-nv-negative'
                          : 'text-nv-accent'
                      }
                    >
                      {chartIntel.trendRegime === 'STAGE 2 UPTREND'
                        ? 'Stage 2 Uptrend'
                        : chartIntel.trendRegime === 'BREAKOUT WATCH'
                        ? 'Breakout Watch'
                        : chartIntel.trendRegime === 'DISTRIBUTION / DOWNTREND'
                        ? 'Distribution'
                        : 'Range / Base'}
                    </span>
                    <span className="text-nv-ink-subtle">·</span>
                  </>
                )}
                <span className="text-nv-ink-muted">
                  Deep Intel{' '}
                  <strong
                    className={
                      chartIntel.confluence.total >= 70
                        ? 'text-nv-positive'
                        : chartIntel.confluence.total <= 45
                        ? 'text-nv-negative'
                        : 'text-nv-accent'
                    }
                  >
                    {chartIntel.confluence.total}
                  </strong>
                </span>
                <span className="text-nv-accent">→</span>
              </button>
            )}

            {isMultichart && onToggleMaximize && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMaximize();
                }}
                title={isMaximized ? 'Restore Multichart Grid' : 'Maximize This Pane'}
                aria-label={isMaximized ? 'Restore grid' : 'Maximize pane'}
                className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer shrink-0"
              >
                {isMaximized ? (
                  <Minimize2 className="w-3 h-3" />
                ) : (
                  <Maximize2 className="w-3 h-3" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Active Strategy Performance, Entry/Exit & Risk:Reward Strip */}
        {activeStrategy && strategyOverlay && (
          <div className="px-2.5 py-1 border-b border-nv-border bg-nv-canvas flex items-center gap-2.5 overflow-x-auto shrink-0 text-[10.5px]">
            <span className="inline-flex items-center gap-1 font-semibold text-nv-accent whitespace-nowrap shrink-0">
              <Zap className="w-3 h-3" />
              {activeStrategy.shortName}
            </span>

            {strategyOverlay.chartSummary && strategyOverlay.chartSummary.totalTrades > 0 && (
              <span className="tabular-nums text-nv-ink-muted whitespace-nowrap shrink-0">
                <strong className="text-nv-ink">{strategyOverlay.chartSummary.totalTrades}</strong> hits
                {' · '}
                <strong className="text-nv-positive">{strategyOverlay.chartSummary.targetHits} TGT</strong>
                {' / '}
                <strong className="text-nv-negative">{strategyOverlay.chartSummary.stopLossHits} SL</strong>
                {' · '}
                WR <strong className="text-nv-ink">{strategyOverlay.chartSummary.winRatePct.toFixed(0)}%</strong>
                {' · '}
                Sharpe <strong className="text-nv-ink">{strategyOverlay.chartSummary.sharpeRatio.toFixed(2)}</strong>
                {' · '}
                Net{' '}
                <strong
                  className={
                    strategyOverlay.chartSummary.netPnlInr >= 0
                      ? 'text-nv-positive'
                      : 'text-nv-negative'
                  }
                >
                  {strategyOverlay.chartSummary.netPnlInr >= 0 ? '+' : ''}
                  {formatInr(strategyOverlay.chartSummary.netPnlInr, 0)}
                </strong>
              </span>
            )}

            {focusedSimulatedTrade ? (
              <span className="inline-flex items-center gap-1.5 tabular-nums text-nv-ink-muted whitespace-nowrap shrink-0 border-l border-nv-border pl-2">
                {strategyOverlay.simulatedTrades.length > 1 && (
                  <span className="inline-flex items-center gap-0.5 mr-0.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFocusedTradeOffset((o) =>
                          Math.min(strategyOverlay.simulatedTrades.length - 1, o + 1)
                        );
                      }}
                      disabled={focusedTradeOffset >= strategyOverlay.simulatedTrades.length - 1}
                      className="px-1 rounded border border-nv-border text-nv-ink-subtle hover:text-nv-ink disabled:opacity-35 cursor-pointer"
                      title="Previous Trade on Chart"
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFocusedTradeOffset((o) => Math.max(0, o - 1));
                      }}
                      disabled={focusedTradeOffset <= 0}
                      className="px-1 rounded border border-nv-border text-nv-ink-subtle hover:text-nv-ink disabled:opacity-35 cursor-pointer"
                      title="Next Trade on Chart"
                    >
                      ›
                    </button>
                  </span>
                )}
                Entry <strong className="text-nv-ink">{formatInr(focusedSimulatedTrade.entryPrice, 1)}</strong>
                {' → '}
                {focusedSimulatedTrade.exitPrice ? (
                  <>
                    Exit <strong className="text-nv-ink">{formatInr(focusedSimulatedTrade.exitPrice, 1)}</strong>
                  </>
                ) : (
                  <strong className="text-nv-accent">OPEN</strong>
                )}
                {' · '}
                R:R <strong className="text-nv-ink">1:{focusedSimulatedTrade.plannedRiskReward.toFixed(1)}</strong>
                {' · '}
                <strong
                  className={
                    focusedSimulatedTrade.netPnlPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                  }
                >
                  {focusedSimulatedTrade.netPnlPct >= 0 ? '+' : ''}
                  {focusedSimulatedTrade.netPnlPct.toFixed(1)}% ({focusedSimulatedTrade.realizedRMultiple >= 0 ? '+' : ''}
                  {focusedSimulatedTrade.realizedRMultiple.toFixed(1)}R)
                </strong>
              </span>
            ) : (
              <span className="text-nv-ink-muted whitespace-nowrap shrink-0 tabular-nums">
                {strategyOverlay.diagnosticsSummary}
              </span>
            )}

            <div className="ml-auto flex items-center gap-2.5 shrink-0">
              {onDeployStrategyForward && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeployStrategyForward(activeStrategy.id, symbol);
                  }}
                  className="text-[10px] font-semibold text-nv-positive hover:underline whitespace-nowrap cursor-pointer"
                >
                  Deploy Forward →
                </button>
              )}
              {onClearActiveStrategy && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClearActiveStrategy();
                  }}
                  className="text-[10px] text-nv-ink-subtle hover:text-nv-negative whitespace-nowrap cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}

        {/* Detected Structural Patterns Interactive Overlay HUD */}
        {Boolean(deskOverlays.showPatterns) && chartIntel && (
          <div
            data-testid={`pattern-hud-strip-${paneKey}`}
            className="px-2.5 py-1 border-b border-nv-border bg-nv-canvas flex items-center gap-2 overflow-x-auto shrink-0 text-[10.5px]"
          >
            <span className="font-semibold uppercase tracking-wider text-nv-info whitespace-nowrap shrink-0">
              {chartIntel.structuralPatterns.length > 0
                ? `Patterns (${chartIntel.structuralPatterns.length})`
                : 'Patterns (0)'}
            </span>

            {chartIntel.structuralPatterns.length > 0 && focusedPatternObj ? (
              <>
                <div className="inline-flex items-center gap-1 shrink-0">
                  {chartIntel.structuralPatterns.map((pat) => {
                    const active = pat.id === focusedPatternObj.id;
                    const shortStatus =
                      pat.status === 'BREAKOUT'
                        ? 'BO'
                        : pat.status === 'NEAR_PIVOT'
                          ? 'NEAR'
                          : 'FORM';
                    return (
                      <button
                        key={pat.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSelectPattern(pat.id);
                        }}
                        title={pat.detail}
                        className={`px-2 py-0.5 rounded border text-[10.5px] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          active
                            ? pat.polarity === 'BEARISH'
                              ? 'bg-nv-negative/12 border-nv-negative/50 text-nv-ink font-semibold'
                              : pat.polarity === 'NEUTRAL'
                                ? 'bg-[#A855F7]/15 border-[#A855F7]/50 text-nv-ink font-semibold'
                                : 'bg-nv-info/12 border-nv-info/50 text-nv-ink font-semibold'
                            : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                        }`}
                      >
                        <span>{pat.label}</span>
                        <span className="text-nv-ink-subtle mx-1">·</span>
                        <span
                          className={
                            pat.status === 'BREAKOUT'
                              ? 'text-nv-positive font-mono'
                              : pat.status === 'NEAR_PIVOT'
                                ? 'text-nv-info font-mono'
                                : 'text-nv-ink-subtle font-mono'
                          }
                        >
                          {shortStatus} {pat.confidence}%
                        </span>
                      </button>
                    );
                  })}
                </div>

                <span className="tabular-nums text-nv-ink-muted whitespace-nowrap shrink-0 border-l border-nv-border pl-2">
                  Pivot{' '}
                  <strong className="text-nv-ink">
                    {formatInr(focusedPatternObj.breakoutPrice, 1)}
                  </strong>
                  {' · '}
                  Target{' '}
                  <strong className="text-nv-positive">
                    {formatInr(focusedPatternObj.targetPrice, 1)}
                  </strong>
                  {' · '}
                  Stop{' '}
                  <strong className="text-nv-negative">
                    {formatInr(focusedPatternObj.stopLoss, 1)}
                  </strong>
                  {' · '}
                  R:R{' '}
                  <strong className="text-nv-ink">
                    {focusedPatternObj.rrRatio.toFixed(1)}x
                  </strong>
                  {' · '}
                  To Pivot{' '}
                  <strong
                    className={
                      focusedPatternObj.distanceToBreakoutPct <= 0
                        ? 'text-nv-positive'
                        : 'text-nv-ink'
                    }
                  >
                    {focusedPatternObj.distanceToBreakoutPct > 0 ? '+' : ''}
                    {focusedPatternObj.distanceToBreakoutPct.toFixed(1)}%
                  </strong>
                  {focusedPatternObj.formedAtTs && (
                    <>
                      {' · '}
                      Formed{' '}
                      <strong className="text-nv-ink">
                        {formatPatternDateShort(focusedPatternObj.formedAtTs)}
                      </strong>{' '}
                      ({formatPatternAgeShort(focusedPatternObj.formedDaysAgo, focusedPatternObj.formedBarsAgo)}) ·{' '}
                      {focusedPatternObj.durationBars}b
                    </>
                  )}
                </span>
              </>
            ) : (
              <span className="text-nv-ink-muted whitespace-nowrap shrink-0">
                No structural chart patterns detected on current bars
                {isIntradayChartInterval(interval) ? ' (best on 1D / 1Y)' : ''}
              </span>
            )}

            <div className="ml-auto flex items-center gap-2 shrink-0">
              {focusedPatternObj && (() => {
                const pipeKey = makePipelineKey(symbol, focusedPatternObj.id);
                const inPipe = pipelineItems.some((it) => it.key === pipeKey);
                return (
                  <button
                    type="button"
                    data-testid={`hud-pipeline-btn-${paneKey}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      togglePipelineItem(
                        buildPipelineItemFromPattern({
                          ticker: symbol,
                          cmp: visibleBars[visibleBars.length - 1]?.close ?? stock?.cmp ?? focusedPatternObj.breakoutPrice,
                          pattern: focusedPatternObj,
                        })
                      );
                    }}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap cursor-pointer ${
                      inPipe
                        ? 'bg-nv-positive/15 border-nv-positive/40 text-nv-positive'
                        : 'bg-nv-surface border-nv-border text-nv-ink-2 hover:text-nv-ink'
                    }`}
                  >
                    {inPipe ? <Check className="w-2.5 h-2.5" /> : <Plus className="w-2.5 h-2.5" />}
                    <span>{inPipe ? 'In Pipe' : 'Pipe'}</span>
                  </button>
                );
              })()}
              {isIntradayChartInterval(interval) && onPaneChangeInterval && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPaneChangeInterval('1d');
                  }}
                  className="text-[10px] font-semibold text-nv-accent hover:underline whitespace-nowrap cursor-pointer"
                >
                  Switch to 1D
                </button>
              )}
              {onTogglePatternsOverlay && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePatternsOverlay();
                  }}
                  className="text-[10px] text-nv-ink-subtle hover:text-nv-negative whitespace-nowrap cursor-pointer"
                >
                  Hide Patterns
                </button>
              )}
            </div>
          </div>
        )}

        {/* Bar Replay Floating Control Bar */}
        {replayEnabled && transformedAllBars.length > 0 && (
          <div className="px-3 py-1.5 bg-amber-500/12 border-b border-amber-500/35 flex flex-wrap items-center justify-between gap-2 text-[11px] shrink-0">
            <div className="flex items-center gap-2 text-nv-warn font-medium">
              <span>Bar Replay Active</span>
              <span className="num text-nv-ink-muted">
                Bar {replayIndex + 1} / {transformedAllBars.length} ·{' '}
                {new Date(
                  transformedAllBars[Math.min(replayIndex, transformedAllBars.length - 1)].timestamp
                )
                  .toISOString()
                  .slice(0, 10)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setReplayIndex((i) => Math.max(10, i - 1))}
                className="p-1 rounded bg-nv-surface border border-nv-border text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
                title="Step Back 1 Bar"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setReplayPlaying((p) => !p)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-nv-accent text-white font-medium cursor-pointer"
              >
                {replayPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                {replayPlaying ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                onClick={() =>
                  setReplayIndex((i) => Math.min(transformedAllBars.length - 1, i + 1))
                }
                className="p-1 rounded bg-nv-surface border border-nv-border text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
                title="Step Forward 1 Bar"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setReplayPlaying(false);
                  setJumpToBarArmed((v) => !v);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium cursor-pointer transition-colors ${
                  jumpToBarArmed
                    ? 'bg-amber-500 text-slate-950 border-amber-400 font-semibold'
                    : 'bg-nv-surface border-nv-border text-nv-ink-2 hover:bg-nv-surface-hover'
                }`}
                title="Arm Jump-to-Bar, then click any candle on the chart"
              >
                <MousePointerClick className="w-3 h-3" />
                <span>{jumpToBarArmed ? 'Click Any Candle' : 'Jump to Bar'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setReplaySpeedMs((ms) => (ms === 550 ? 250 : ms === 250 ? 110 : 550))
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-nv-ink num cursor-pointer"
                title="Cycle Replay Speed"
              >
                <FastForward className="w-3 h-3" />
                {replaySpeedMs === 550 ? '1x' : replaySpeedMs === 250 ? '2x' : '4x'}
              </button>
              <input
                type="range"
                min={10}
                max={Math.max(11, transformedAllBars.length - 1)}
                value={replayIndex}
                onChange={(e) => setReplayIndex(Number(e.target.value))}
                className="w-28 accent-amber-400 cursor-pointer"
                aria-label="Replay bar position"
              />
              {onExitReplay && (
                <button
                  type="button"
                  onClick={onExitReplay}
                  className="p-1 text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                  title="Exit Replay"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Main KLineCharts Canvas Surface */}
        <div
          ref={surfaceRef}
          className={`relative flex-1 min-h-0 w-full ${
            replayEnabled && jumpToBarArmed ? 'cursor-crosshair' : ''
          }`}
          data-testid={`chart-canvas-surface-${paneKey}`}
          onMouseMoveCapture={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = e.clientX - rect.left;
            const relY = e.clientY - rect.top;
            pointerCoordsRef.current = { x: relX, y: relY };
            if (crosshairBadgeTsRef.current !== null) {
              updateCrosshairBadgeDom(crosshairBadgeTsRef.current);
            }
          }}
          onMouseLeave={() => {
            pointerCoordsRef.current = null;
            isHoveringHistoricalRef.current = false;
            updateCrosshairBadgeDom(null);
            if (barsRef.current.length > 0) {
              scheduleHoveredBar(barsRef.current[barsRef.current.length - 1]);
            }
            if (!suppressCrosshairEmitRef.current) {
              onCrosshairSyncRef.current?.(paneKey, null);
            }
          }}
          onClick={() => {
            if (!replayEnabled || !jumpToBarArmed) return;
            const time = lastPointerMarketRef.current.time;
            if (typeof time !== 'number' || transformedAllBars.length === 0) return;
            const idx = findClosestBarIndex(transformedAllBars, time);
            if (idx >= 0) {
              const targetIdx = Math.max(10, Math.min(transformedAllBars.length - 1, idx));
              setReplayIndex(targetIdx);
              setReplayPlaying(false);
              setJumpToBarArmed(false);
              const jumpedBar = transformedAllBars[targetIdx];
              if (jumpedBar) {
                onNotifyMessage?.(
                  `Replay jumped to Bar ${targetIdx + 1} (${new Date(jumpedBar.timestamp).toISOString().slice(0, 10)})`
                );
              }
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onActivatePane();
            const ptr = lastPointerMarketRef.current;
            const cursorPrice =
              typeof ptr.price === 'number' && Number.isFinite(ptr.price) && ptr.price > 0
                ? ptr.price >= 100
                  ? Number(ptr.price.toFixed(1))
                  : Number(ptr.price.toFixed(2))
                : null;
            const cursorTs =
              typeof ptr.time === 'number' && Number.isFinite(ptr.time) ? ptr.time : null;
            const refCmp =
              visibleBars[visibleBars.length - 1]?.close ?? stock?.cmp ?? null;
            setContextMenu({
              clientX: e.clientX,
              clientY: e.clientY,
              price: cursorPrice ?? (typeof refCmp === 'number' ? Number(refCmp.toFixed(1)) : null),
              timestamp: cursorTs ?? visibleBars[visibleBars.length - 1]?.timestamp ?? Date.now(),
              inferredCondition: inferAlertConditionForCursor(
                cursorPrice ?? refCmp ?? 0,
                refCmp
              ),
            });
          }}
        >
          <div ref={containerRef} className="w-full h-full" />

          {/* Floating Timestamp Tag on the Crosshair (DOM-updated for 0 React re-renders) */}
          <div
            ref={crosshairBadgeElRef}
            data-testid={`crosshair-timestamp-${paneKey}`}
            className={`pointer-events-none select-none absolute top-0 left-0 z-20 items-center gap-1.5 px-2 py-0.5 rounded border text-[10.5px] font-mono font-semibold tabular-nums whitespace-nowrap shadow-md ${
              isDark
                ? 'bg-slate-900/95 border-sky-400/50 text-slate-100'
                : 'bg-slate-900/92 border-sky-500/60 text-white'
            }`}
            style={{ display: 'none' }}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
            <span ref={crosshairBadgeLabelRef} />
          </div>

          {/* Floating Drawing Style Toolbar when a drawing is selected */}
          {isActivePane && !activeDrawingTool && selectedDrawingId && (() => {
            const selectedDrw = savedDrawings.find((d) => d.id === selectedDrawingId);
            if (!selectedDrw) return null;
            return (
              <DrawingStyleToolbar
                drawing={selectedDrw}
                onUpdateStyle={(id, nextStyle) => {
                  drawingStylesMapRef.current.set(id, nextStyle);
                  const style = toVelaDrawingStyle(nextStyle);
                  if (style) {
                    chartRef.current?.drawings.update(id, { style });
                  }
                  emitCurrentDrawings();
                }}
                onToggleLock={(id) => {
                  const existing = chartRef.current?.drawings.all().find((d) => d.id === id);
                  if (!existing) return;
                  chartRef.current?.drawings.lock(id, !existing.locked);
                  emitCurrentDrawings();
                }}
                onToggleVisibility={(id) => {
                  const existing = chartRef.current?.drawings.all().find((d) => d.id === id);
                  if (!existing) return;
                  chartRef.current?.drawings.show(id, !existing.visible);
                  emitCurrentDrawings();
                }}
                onClone={(id) => {
                  const src = savedDrawings.find((d) => d.id === id);
                  const chart = chartRef.current;
                  if (!src || !chart) return;
                  const clonedPoints = src.points.map((p) => ({
                    time: p.timestamp ?? visibleBars[visibleBars.length - 1]?.timestamp ?? Date.now(),
                    price: typeof p.value === 'number' ? Number((p.value * 0.992).toFixed(2)) : 0,
                  }));
                  const created = chart.drawings.add(mapDrawingToolToVela(src.name), {
                    anchors: clonedPoints,
                    ...(src.style ? { style: toVelaDrawingStyle(src.style) } : {}),
                    ...(typeof src.extendData === 'string'
                      ? { text: { value: src.extendData, size: 'normal' as const, hAlign: 'center' as const, vAlign: 'center' as const } }
                      : {}),
                  });
                  if (created) {
                    if (src.style) {
                      drawingStylesMapRef.current.set(created.id, { ...src.style });
                    }
                    setSelectedDrawingId(created.id);
                  }
                  emitCurrentDrawings();
                }}
                onDelete={(id) => {
                  chartRef.current?.drawings.remove(id);
                  drawingStylesMapRef.current.delete(id);
                  setSelectedDrawingId(null);
                  emitCurrentDrawings();
                }}
                onClose={() => setSelectedDrawingId(null)}
              />
            );
          })()}

          {loading && visibleBars.length === 0 && (
            <div className="absolute inset-0 bg-nv-canvas/85 flex items-center justify-center gap-2 text-xs text-nv-ink-muted">
              <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
              Loading live NSE OHLCV for {symbol}...
            </div>
          )}

          {error && (
            <div className="absolute inset-0 bg-nv-canvas/90 flex flex-col items-center justify-center gap-2 p-4 text-center">
              <AlertTriangle className="w-5 h-5 text-nv-negative" />
              <div className="text-xs font-medium text-nv-ink">{error}</div>
              <div className="text-[11px] text-nv-ink-subtle">
                Verify ticker symbol or switch to Daily (1D) interval for wider historical coverage.
              </div>
            </div>
          )}

          {activeAltronConfig && activeAltronParams && (
            <AltronHudOverlay
              symbol={symbol}
              interval={interval}
              hud={altronHudSnapshot}
              params={activeAltronParams}
              stock={stock}
              isLoadingMtf={altronMtfLoading}
              isMultichart={isMultichart}
              onOpenSettings={
                onEditIndicator ? () => onEditIndicator(activeAltronConfig.id) : undefined
              }
              onSwitchTo15m={
                onPaneChangeInterval ? () => onPaneChangeInterval('15m') : undefined
              }
            />
          )}

          {activeGfsConfig && activeGfsParams && (
            <GfsHudOverlay
              symbol={symbol}
              interval={interval}
              evaluation={gfsEvaluation}
              params={activeGfsParams}
              isLoadingMtf={gfsLoading}
              isMultichart={isMultichart}
              onOpenSettings={
                onEditIndicator ? () => onEditIndicator(activeGfsConfig.id) : undefined
              }
              onSwitchTo1d={
                onPaneChangeInterval ? () => onPaneChangeInterval('1d') : undefined
              }
            />
          )}

          {activeHmVisible && hmHudData && (
            <HilegaHudOverlay
              symbol={symbol}
              interval={interval}
              snapshot={hmHudData.snapshot}
              sevenStar={hmHudData.sevenStar}
              isMultichart={isMultichart}
            />
          )}

          {deskOverlays.showOiProfile && oiSummary && (
            <div
              data-testid={`oi-profile-mode-bar-${paneKey}`}
              onClick={(e) => e.stopPropagation()}
              className="absolute top-2 right-[74px] z-20 inline-flex items-center gap-1 bg-nv-surface/92 border border-nv-border-strong rounded-md p-0.5 text-[10px] font-mono shadow-md backdrop-blur-xs"
            >
              {(
                [
                  { id: 'TOTAL_OI', label: 'Total OI' },
                  { id: 'CHG_OI', label: 'ΔOI' },
                  { id: 'COMBINED', label: 'OI+ΔOI' },
                  { id: 'NET_PUT_CALL', label: 'Net P−C' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleSelectOiProfileMode(m.id)}
                  className={`px-1.5 py-0.5 rounded cursor-pointer whitespace-nowrap transition-colors ${
                    resolvedOiProfileMode === m.id
                      ? 'bg-nv-primary text-nv-on-primary font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}

          {onTogglePatternsOverlay && (
            <button
              type="button"
              data-testid={`canvas-pattern-toggle-${paneKey}`}
              onClick={(e) => {
                e.stopPropagation();
                onActivatePane();
                onTogglePatternsOverlay();
              }}
              title={
                focusedPatternObj && deskOverlays.showPatterns
                  ? `Active: ${focusedPatternObj.label} (Pivot ₹${focusedPatternObj.breakoutPrice.toFixed(1)}) — click to hide patterns`
                  : 'Toggle Auto Chart Pattern Detector on canvas (19 patterns)'
              }
              className={`absolute bottom-8 right-[72px] z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10.5px] font-medium shadow-md backdrop-blur-xs cursor-pointer transition-all ${
                deskOverlays.showPatterns
                  ? 'bg-sky-500/20 border-sky-400/60 text-nv-info font-semibold'
                  : 'bg-nv-surface/90 border-nv-border-strong text-nv-ink-muted hover:text-nv-ink hover:border-nv-accent/50'
              }`}
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>Pattern Detector</span>
              {chartIntel && (
                <span
                  className={`num px-1 rounded text-[9.5px] font-mono ${
                    deskOverlays.showPatterns
                      ? 'bg-sky-500/25 text-nv-info'
                      : 'bg-nv-canvas text-nv-ink-subtle'
                  }`}
                >
                  {chartIntel.structuralPatterns.length}
                </span>
              )}
              <span
                className={`text-[9px] font-mono uppercase px-1 rounded ${
                  deskOverlays.showPatterns
                    ? 'bg-emerald-500/20 text-nv-positive'
                    : 'bg-nv-canvas text-nv-ink-subtle'
                }`}
              >
                {deskOverlays.showPatterns ? 'ON' : 'OFF'}
              </span>
            </button>
          )}

          {activeDrawingTool && isActivePane && (
            <div className="absolute bottom-2 left-2 px-2.5 py-1 rounded bg-nv-surface/95 border border-nv-accent/40 text-[10.5px] text-nv-accent pointer-events-none">
              Drawing mode: <strong>{activeDrawingTool}</strong> — click on chart to place points (Esc to cancel)
            </div>
          )}
        </div>

        {/* Right-Click Chart Context Menu */}
        <ChartContextMenu
          menu={contextMenu}
          symbol={symbol}
          selectedDrawing={
            selectedDrawingId
              ? savedDrawings.find((d) => d.id === selectedDrawingId) ?? null
              : null
          }
          showAutoSR={deskOverlays.showAutoSR}
          showVolumeProfile={deskOverlays.showVolumeProfile}
          hasDrawings={savedDrawings.length > 0}
          onClose={() => setContextMenu(null)}
          onAddAlertAtPrice={(price, condition) => {
            onAddAlertAtPrice?.(symbol, price, condition);
          }}
          onAddHorizontalLineAtPrice={(price) => {
            const chart = chartRef.current;
            if (!chart) return;
            const ts =
              contextMenu?.timestamp ??
              visibleBars[visibleBars.length - 1]?.timestamp ??
              Date.now();
            const defaultStyle: ChartDrawingStyle = {
              color: '#38BDF8',
              lineWidth: 1.5,
              lineStyle: 'solid',
            };
            const created = chart.drawings.add('hline', {
              anchors: [{ time: ts, price }],
              style: toVelaDrawingStyle(defaultStyle),
            });
            if (created) {
              drawingStylesMapRef.current.set(created.id, defaultStyle);
              setSelectedDrawingId(created.id);
            }
            emitCurrentDrawings();
            onNotifyMessage?.(`S/R Line · ${symbol} ₹${price.toFixed(1)}`);
          }}
          onCopyPrice={(price) => {
            const text = price.toFixed(2);
            void navigator.clipboard?.writeText(text).catch(() => {});
            onNotifyMessage?.(`Copied ₹${text}`);
          }}
          onToggleAutoSR={() => onToggleAutoSR?.()}
          onToggleVolumeProfile={() => onToggleVolumeProfile?.()}
          showOiProfile={Boolean(deskOverlays.showOiProfile)}
          onToggleOiProfile={onToggleOiProfile ? () => onToggleOiProfile() : undefined}
          showPatterns={Boolean(deskOverlays.showPatterns)}
          onTogglePatterns={() => onTogglePatternsOverlay?.()}
          onResetView={() => chartRef.current?.setVisibleRangePreset('ALL')}
          onClearDrawings={() => {
            const chart = chartRef.current;
            if (chart) {
              const systemIds = new Set<string>([
                ...deskDrawingIdsRef.current,
                ...strategyDrawingIdsRef.current,
                ...alertDrawingIdsRef.current.keys(),
              ]);
              const userIds = chart.drawings
                .all()
                .filter((d) => !systemIds.has(d.id))
                .map((d) => d.id);
              if (userIds.length > 0) chart.drawings.removeMany(userIds);
            }
            drawingStylesMapRef.current.clear();
            setSelectedDrawingId(null);
            onDrawingsChange(symbol, []);
          }}
          onToggleSelectedLock={(id) => {
            const existing = chartRef.current?.drawings.all().find((d) => d.id === id);
            if (!existing) return;
            chartRef.current?.drawings.lock(id, !existing.locked);
            emitCurrentDrawings();
          }}
          onToggleSelectedVisibility={(id) => {
            const existing = chartRef.current?.drawings.all().find((d) => d.id === id);
            if (!existing) return;
            chartRef.current?.drawings.show(id, !existing.visible);
            emitCurrentDrawings();
          }}
          onDeleteSelectedDrawing={(id) => {
            chartRef.current?.drawings.remove(id);
            drawingStylesMapRef.current.delete(id);
            setSelectedDrawingId(null);
            emitCurrentDrawings();
          }}
          onQuickTradeAtPrice={(side, price) => {
            onOpenOrderTicket?.({ symbol, side, price });
          }}
        />
      </div>
    );
  }
);

BrokerChartPane.displayName = 'BrokerChartPane';
