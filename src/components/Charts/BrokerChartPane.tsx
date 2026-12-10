import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  dispose,
  init,
  type Chart,
  type KLineData,
  type OverlayMode,
} from 'klinecharts';
import {
  AlertTriangle,
  FastForward,
  Loader2,
  Maximize2,
  Minimize2,
  MousePointerClick,
  Pause,
  Play,
  SkipBack,
  SkipForward,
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
  createIndicatorInstance,
} from './indicatorRegistry';
import {
  buildKLineStyles,
  registerInstitutionalKlineExtensions,
  toHeikinAshiBars,
  type ExtendedKLineBar,
} from './klineExtensions';
import {
  buildDrawingOverlayStyles,
  formatAlertOverlayLabel,
  inferAlertConditionForCursor,
  isAlertTriggered,
  serializeDrawingsSignature,
} from './chartPhase1Helpers';
import { isIntradayChartInterval } from './chartPhase2Helpers';
import { ChartContextMenu, type ChartContextMenuState } from './ChartContextMenu';
import { DrawingStyleToolbar } from './DrawingStyleToolbar';
import {
  computeAltronOverlay,
  normalizeAltronParams,
  type AltronMtfBundle,
} from '../../../server/engines/altronEngine';
import { AltronHudOverlay } from './AltronHudOverlay';
import { liveTickStore } from '../../lib/liveTickStore';
import {
  mergeLiveTickIntoBar,
  toSingleHeikinAshiBar,
} from '../../utils/liveTickBarUpdater';
import {
  clampCrosshairBarIndex,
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
}

export interface DeskOverlayToggles {
  showDcfTargets: boolean;
  show52wAndDma: boolean;
  showEventMarkers: boolean;
  showAutoSR: boolean;
  showPatterns?: boolean;
  showVolumeProfile: boolean;
  showSessionBreaks: boolean;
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
  magnetMode: OverlayMode;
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
  onNotifyMessage?: (message: string) => void;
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

function mapIntervalToPeriod(interval: ChartInterval): {
  span: number;
  type: 'minute' | 'hour' | 'day' | 'week' | 'month';
} {
  switch (interval) {
    case '1m':
      return { span: 1, type: 'minute' };
    case '3m':
      return { span: 3, type: 'minute' };
    case '5m':
      return { span: 5, type: 'minute' };
    case '15m':
      return { span: 15, type: 'minute' };
    case '30m':
      return { span: 30, type: 'minute' };
    case '75m':
      return { span: 75, type: 'minute' };
    case '1h':
      return { span: 1, type: 'hour' };
    case '2h':
      return { span: 2, type: 'hour' };
    case '4h':
      return { span: 4, type: 'hour' };
    case '1w':
      return { span: 1, type: 'week' };
    case '1M':
      return { span: 1, type: 'month' };
    case '1d':
    default:
      return { span: 1, type: 'day' };
  }
}

function toCalcParamsArray(cfg: IndicatorInstanceConfig): number[] {
  const p = cfg.params ?? {};
  switch (cfg.name) {
    case 'EMA':
    case 'MA':
    case 'BBI':
      return [Number(p.p1 ?? 20), Number(p.p2 ?? 50), Number(p.p3 ?? 200), Number(p.p4 ?? 0)];
    case 'HULL_MA':
      return [Number(p.p1 ?? 21), Number(p.p2 ?? 55)];
    case 'TEMA':
    case 'DONCHIAN':
    case 'MFI':
    case 'CMF':
    case 'ATR':
    case 'WR':
    case 'ROC':
      return [Number(p.period ?? 14)];
    case 'BOLL':
    case 'LINEAR_REG':
      return [Number(p.period ?? 20), Number(p.stdDev ?? 2)];
    case 'KELTNER':
      return [Number(p.emaPeriod ?? 20), Number(p.atrPeriod ?? 10), Number(p.mult ?? 2)];
    case 'SUPERTREND':
      return [Number(p.period ?? 10), Number(p.mult ?? 3)];
    case 'ICHIMOKU':
      return [
        Number(p.tenkan ?? 9),
        Number(p.kijun ?? 26),
        Number(p.senkouB ?? 52),
        Number(p.displacement ?? 26),
      ];
    case 'SAR':
      return [Number(p.step ?? 0.02), Number(p.maxStep ?? 0.2)];
    case 'RS_NIFTY':
      return [Number(p.lookback ?? 52), Number(p.signalMa ?? 10)];
    case 'RSI':
      return [Number(p.period ?? 14), Number(p.maPeriod ?? 9)];
    case 'STOCH_RSI':
      return [
        Number(p.rsiPeriod ?? 14),
        Number(p.stochPeriod ?? 14),
        Number(p.kSmooth ?? 3),
        Number(p.dSmooth ?? 3),
      ];
    case 'MACD':
      return [Number(p.fast ?? 12), Number(p.slow ?? 26), Number(p.signal ?? 9)];
    case 'TTM_SQUEEZE':
      return [
        Number(p.bbPeriod ?? 20),
        Number(p.bbMult ?? 2),
        Number(p.kcPeriod ?? 20),
        Number(p.kcMult ?? 1.5),
        Number(p.momPeriod ?? 20),
      ];
    case 'DMI':
      return [Number(p.diPeriod ?? 14), Number(p.adxSmooth ?? 14)];
    case 'KDJ':
      return [Number(p.kPeriod ?? 9), Number(p.dPeriod ?? 3), Number(p.jSmooth ?? 3)];
    case 'CCI':
      return [Number(p.period ?? 20), Number(p.constant ?? 0.015)];
    case 'VOL':
      return [Number(p.ma1 ?? 5), Number(p.ma2 ?? 20)];
    case 'OBV':
      return [Number(p.maPeriod ?? 20)];
    case 'AO':
      return [Number(p.fast ?? 5), Number(p.slow ?? 34)];
    case 'HV':
      return [Number(p.period ?? 20), Number(p.maPeriod ?? 50)];
    default:
      return [];
  }
}

function findClosestBarIndex(bars: ExtendedKLineBar[], targetTs: number): number {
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
      onNotifyMessage,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<Chart | null>(null);
    const barsRef = useRef<ExtendedKLineBar[]>([]);
    const rawBarsRef = useRef<ChartOhlcvBar[]>([]);
    const subscribeBarCallbackRef = useRef<((data: KLineData) => void) | null>(null);
    const cumVolRef = useRef<number | undefined>(undefined);
    const isHoveringHistoricalRef = useRef<boolean>(false);
    const appliedSymbolRef = useRef<string | null>(null);
    const appliedPeriodRef = useRef<string | null>(null);
    const subPaneIdsRef = useRef<Map<string, string>>(new Map());
    const suppressCrosshairEmitRef = useRef<boolean>(false);
    const suppressScrollEmitRef = useRef<boolean>(false);
    const drawingStylesMapRef = useRef<Map<string, ChartDrawingStyle>>(new Map());
    const lastRenderedDrawingsSigRef = useRef<string>('');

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
    const [hoveredBar, setHoveredBar] = useState<ExtendedKLineBar | null>(null);
    const [crosshairBadge, setCrosshairBadge] = useState<{
      timestamp: number;
      anchorX: number;
      anchorY: number;
      containerWidth: number;
      containerHeight: number;
    } | null>(null);
    const [focusedTradeOffset, setFocusedTradeOffset] = useState<number>(0);
    const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
    const [contextMenu, setContextMenu] = useState<ChartContextMenuState | null>(null);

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

    const transformedAllBars = useMemo<ExtendedKLineBar[]>(() => {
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

    const visibleBars = useMemo<ExtendedKLineBar[]>(() => {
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
        const displayBar: ExtendedKLineBar =
          chartStyle === 'heikin_ashi'
            ? {
                ...(toSingleHeikinAshiBar(merged.bar, prevHa) as ExtendedKLineBar),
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

    const emitCurrentDrawings = useCallback(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const overlays = chart.getOverlays({ groupId: userGroupId });
      const serialized: SavedChartDrawing[] = overlays
        .filter((o) => Array.isArray(o.points) && o.points.length > 0)
        .map((o) => {
          const style = drawingStylesMapRef.current.get(o.id);
          return {
            id: o.id,
            name: o.name,
            paneId: o.paneId,
            points: o.points.map((p) => ({
              timestamp: p.timestamp,
              value: p.value,
            })),
            extendData: typeof o.extendData === 'string' ? o.extendData : undefined,
            lock: o.lock,
            visible: o.visible,
            ...(style ? { style } : {}),
          };
        });
      lastRenderedDrawingsSigRef.current = serializeDrawingsSignature(serialized);
      onDrawingsChange(symbol, serialized);
    }, [symbol, userGroupId, onDrawingsChange]);

    // Initialize KLineCharts instance once
    useEffect(() => {
      registerInstitutionalKlineExtensions();
      const el = containerRef.current;
      if (!el) return;

      const chart = init(el, {
        timezone: 'Asia/Kolkata',
        styles: buildKLineStyles(isDark, chartStyle),
      });
      if (!chart) return;
      chartRef.current = chart;

      chart.setFormatter({
        formatDate: ({ timestamp, type, template }) =>
          formatChartCrosshairTimestamp(
            timestamp,
            intervalRef.current,
            type === 'xAxis' ? 'xAxis' : type === 'tooltip' ? 'tooltip' : 'crosshair',
            template
          ),
      });

      chart.setDataLoader({
        getBars: ({ callback }) => {
          callback(barsRef.current, false);
        },
        subscribeBar: ({ callback }) => {
          subscribeBarCallbackRef.current = callback;
        },
        unsubscribeBar: () => {
          subscribeBarCallbackRef.current = null;
        },
      });

      // Crosshair HUD + Floating Timestamp + Multi-pane Crosshair Sync
      chart.subscribeAction('onCrosshairChange', (data) => {
        const ch = data as
          | {
              x?: number;
              y?: number;
              paneId?: string;
              kLineData?: ExtendedKLineBar;
            }
          | undefined;

        let resolvedBar: ExtendedKLineBar | undefined = ch?.kLineData;
        let resolvedX: number | undefined = ch?.x;

        if (!resolvedBar && ch && typeof ch.x === 'number' && Number.isFinite(ch.x) && barsRef.current.length > 0) {
          try {
            const converted = chart.convertFromPixel(
              [{ x: ch.x, y: typeof ch.y === 'number' ? ch.y : 16 }],
              { paneId: ch.paneId || 'candle_pane' }
            );
            const pt = Array.isArray(converted) ? converted[0] : converted;
            const idx = clampCrosshairBarIndex(pt?.dataIndex, barsRef.current.length);
            if (idx !== null) {
              resolvedBar = barsRef.current[idx];
              const snapped = chart.convertToPixel(
                { dataIndex: idx },
                { paneId: ch.paneId || 'candle_pane' }
              ) as { x?: number } | undefined;
              if (typeof snapped?.x === 'number' && Number.isFinite(snapped.x)) {
                resolvedX = snapped.x;
              }
            }
          } catch {
            // ignore conversion errors during resize/teardown
          }
        }

        if (resolvedBar) {
          const latestTs = barsRef.current[barsRef.current.length - 1]?.timestamp;
          isHoveringHistoricalRef.current =
            typeof latestTs === 'number' && resolvedBar.timestamp !== latestTs;
          setHoveredBar(resolvedBar);

          const rect = surfaceRef.current?.getBoundingClientRect();
          const ptr = pointerCoordsRef.current;
          const anchorX =
            typeof resolvedX === 'number' && Number.isFinite(resolvedX)
              ? resolvedX
              : ptr?.x ?? 0;
          const anchorY =
            ptr?.y ?? (typeof ch?.y === 'number' && Number.isFinite(ch.y) ? ch.y : 40);
          if (rect && rect.width > 0 && rect.height > 0 && Number.isFinite(anchorX)) {
            setCrosshairBadge({
              timestamp: resolvedBar.timestamp,
              anchorX,
              anchorY,
              containerWidth: rect.width,
              containerHeight: rect.height,
            });
          }
        } else {
          isHoveringHistoricalRef.current = false;
          setCrosshairBadge(null);
          if (barsRef.current.length > 0) {
            setHoveredBar(barsRef.current[barsRef.current.length - 1]);
          }
        }

        if (!suppressCrosshairEmitRef.current) {
          onCrosshairSyncRef.current?.(paneKey, resolvedBar?.timestamp ?? null);
        }
      });

      // Multi-pane Visible Range / Scroll Sync
      const emitScroll = () => {
        if (suppressScrollEmitRef.current || barsRef.current.length === 0) return;
        const vr = chart.getVisibleRange();
        const rightIdx = Math.max(0, Math.min(barsRef.current.length - 1, vr.to));
        const ts = barsRef.current[rightIdx]?.timestamp;
        if (typeof ts === 'number') {
          onScrollSyncRef.current?.(paneKey, ts);
        }
      };
      chart.subscribeAction('onScroll', emitScroll);
      chart.subscribeAction('onZoom', emitScroll);

      // Native Tooltip ⚙ Settings & ✕ Remove Actions
      chart.subscribeAction('onIndicatorTooltipFeatureClick', (data) => {
        const ev = data as
          | { feature?: { id?: string }; indicator?: { id?: string; name?: string } }
          | undefined;
        const targetId = ev?.indicator?.id ?? ev?.indicator?.name;
        if (!targetId) return;
        if (ev?.feature?.id === 'remove_indicator') {
          onRemoveIndicatorRef.current?.(targetId);
        } else if (ev?.feature?.id === 'settings_indicator') {
          onEditIndicatorRef.current?.(targetId);
        }
      });

      const ro = new ResizeObserver(() => {
        chart.resize();
      });
      ro.observe(el);

      return () => {
        ro.disconnect();
        subscribeBarCallbackRef.current = null;
        appliedSymbolRef.current = null;
        appliedPeriodRef.current = null;
        dispose(el);
        chartRef.current = null;
        subPaneIdsRef.current.clear();
      };
    }, [paneKey]);

    // Push updated historical bars / symbol / period ONLY on structural dataset changes (never on live ticks)
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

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
          const patchedDisplay: ExtendedKLineBar =
            chartStyle === 'heikin_ashi'
              ? {
                  ...(toSingleHeikinAshiBar(
                    merged.bar,
                    prevDisplay
                  ) as ExtendedKLineBar),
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

      let didReset = false;
      if (appliedSymbolRef.current !== symbol) {
        appliedSymbolRef.current = symbol;
        cumVolRef.current = undefined;
        chart.setSymbol({
          ticker: symbol,
          pricePrecision: 2,
          volumePrecision: 0,
        });
        didReset = true;
      }
      if (appliedPeriodRef.current !== interval) {
        appliedPeriodRef.current = interval;
        chart.setPeriod(mapIntervalToPeriod(interval));
        didReset = true;
      }
      if (!didReset) {
        chart.resetData();
      }

      if (nextDisplay.length > 0) {
        isHoveringHistoricalRef.current = false;
        setCrosshairBadge(null);
        setHoveredBar(nextDisplay[nextDisplay.length - 1]);
      }
    }, [symbol, interval, visibleBars, visibleRawBars, chartStyle, replayEnabled]);

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      chart.setStyles(buildKLineStyles(isDark, chartStyle));
    }, [isDark, chartStyle]);

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      try {
        chart.overrideYAxis({
          paneId: 'candle_pane',
          name: scaleType === 'log' ? 'logarithm' : scaleType,
        });
      } catch {
        // fallback cleanly
      }
    }, [scaleType]);

    // Reconcile Main-Pane & Sub-Pane Indicator Instances cleanly via overrideIndicator / createIndicator
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      // 1. Main-pane overlays
      const existingMain = chart.getIndicators({ paneId: 'candle_pane' });
      const desiredMainMap = new Map(mainIndicatorConfigs.map((c) => [c.id, c]));

      for (const ind of existingMain) {
        if (ind.id === '__desk_canvas_layers__') continue;
        if (!desiredMainMap.has(ind.id)) {
          chart.removeIndicator({ id: ind.id, paneId: 'candle_pane' });
        }
      }

      const existingMainIds = new Set(
        chart.getIndicators({ paneId: 'candle_pane' }).map((i) => i.id)
      );

      for (const cfg of mainIndicatorConfigs) {
        const calcParams = toCalcParamsArray(cfg);
        const extendData =
          cfg.name === 'ALTRON' ? { ...cfg, __altronMtf: altronMtf } : cfg;
        if (existingMainIds.has(cfg.id)) {
          chart.overrideIndicator({
            id: cfg.id,
            name: cfg.name,
            paneId: 'candle_pane',
            visible: cfg.visible,
            extendData,
            ...(calcParams.length > 0 ? { calcParams } : {}),
          });
        } else {
          chart.createIndicator(
            {
              id: cfg.id,
              name: cfg.name,
              paneId: 'candle_pane',
              visible: cfg.visible,
              extendData,
              ...(calcParams.length > 0 ? { calcParams } : {}),
            },
            true
          );
        }
      }

      // 2. Sub-pane oscillators & volume
      const effectiveSubConfigs = [...subIndicatorConfigs];
      if (compareSymbol && !effectiveSubConfigs.some((s) => s.name === 'COMPARE_SYM')) {
        effectiveSubConfigs.push(
          createIndicatorInstance('COMPARE_SYM', { id: 'compare_sym_auto' })
        );
      }
      const desiredSubMap = new Map(effectiveSubConfigs.map((c) => [c.id, c]));

      const allIndicators = chart.getIndicators();
      const existingSubIds = new Set<string>();
      for (const ind of allIndicators) {
        if (ind.paneId === 'candle_pane') continue;
        if (!desiredSubMap.has(ind.id)) {
          chart.removeIndicator({ id: ind.id, paneId: ind.paneId });
          subPaneIdsRef.current.delete(ind.id);
        } else {
          existingSubIds.add(ind.id);
          subPaneIdsRef.current.set(ind.id, ind.paneId);
        }
      }

      for (const cfg of effectiveSubConfigs) {
        const calcParams = toCalcParamsArray(cfg);
        const targetPaneId = subPaneIdsRef.current.get(cfg.id) ?? `sub_pane_${cfg.id}`;
        if (existingSubIds.has(cfg.id)) {
          chart.overrideIndicator({
            id: cfg.id,
            name: cfg.name,
            paneId: targetPaneId,
            visible: cfg.visible,
            extendData: cfg,
            ...(calcParams.length > 0 ? { calcParams } : {}),
          });
        } else {
          const createdId = chart.createIndicator(
            {
              id: cfg.id,
              name: cfg.name,
              paneId: targetPaneId,
              visible: cfg.visible,
              extendData: cfg,
              ...(calcParams.length > 0 ? { calcParams } : {}),
            },
            false
          );
          if (createdId) {
            subPaneIdsRef.current.set(cfg.id, targetPaneId);
            const subHeight = isMultichart
              ? cfg.name === 'VOL'
                ? 64
                : 84
              : cfg.name === 'VOL'
              ? 86
              : 112;
            chart.setPaneOptions({
              id: targetPaneId,
              height: subHeight,
              minHeight: 52,
              dragEnabled: true,
            });
          }
        }
      }

      const raf = window.requestAnimationFrame(() => {
        chartRef.current?.resize();
      });
      return () => window.cancelAnimationFrame(raf);
    }, [mainIndicatorConfigs, subIndicatorConfigs, compareSymbol, isMultichart, altronMtf]);

    // Sync internal Desk Canvas Layer (Visible Range Volume Profile Histogram + Session Breaks)
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const shouldShow = deskOverlays.showVolumeProfile || deskOverlays.showSessionBreaks;
      const intervalMode: 'intraday' | 'daily' | 'weekly' = isIntradayChartInterval(interval)
        ? 'intraday'
        : interval === '1d'
        ? 'daily'
        : 'weekly';
      const extendData = {
        showVpvr: deskOverlays.showVolumeProfile,
        showSessionBreaks: deskOverlays.showSessionBreaks,
        intervalMode,
        isDark,
      };
      const existing = chart
        .getIndicators({ paneId: 'candle_pane' })
        .some((i) => i.id === '__desk_canvas_layers__');

      if (!shouldShow) {
        if (existing) {
          chart.removeIndicator({ id: '__desk_canvas_layers__', paneId: 'candle_pane' });
        }
        return;
      }

      if (existing) {
        chart.overrideIndicator({
          id: '__desk_canvas_layers__',
          name: 'DESK_CANVAS_LAYERS',
          paneId: 'candle_pane',
          visible: true,
          extendData,
        });
      } else {
        chart.createIndicator(
          {
            id: '__desk_canvas_layers__',
            name: 'DESK_CANVAS_LAYERS',
            paneId: 'candle_pane',
            visible: true,
            extendData,
          },
          true
        );
      }
    }, [deskOverlays.showVolumeProfile, deskOverlays.showSessionBreaks, interval, isDark]);

    // Render Institutional Desk Intelligence Overlays
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;

      chart.removeOverlay({ groupId: deskGroupId });
      if (visibleBars.length === 0) return;

      const latestBar = visibleBars[visibleBars.length - 1];
      const latestTs = latestBar.timestamp;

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
            chart.createOverlay({
              name: 'dcfTargetLine',
              groupId: deskGroupId,
              lock: true,
              points: [{ timestamp: latestTs, value: t.value }],
              extendData: { label: t.label, color: t.color },
            });
          }
        }
      }

      if (deskOverlays.show52wAndDma && stock) {
        const hi = stock.high52w;
        const lo = stock.low52w;
        const dma200 = stock.dma200;
        if (typeof hi === 'number' && hi > 0) {
          chart.createOverlay({
            name: 'dcfTargetLine',
            groupId: deskGroupId,
            lock: true,
            points: [{ timestamp: latestTs, value: hi }],
            extendData: { label: `52W High ₹${Math.round(hi)}`, color: '#64748B' },
          });
        }
        if (typeof lo === 'number' && lo > 0) {
          chart.createOverlay({
            name: 'dcfTargetLine',
            groupId: deskGroupId,
            lock: true,
            points: [{ timestamp: latestTs, value: lo }],
            extendData: { label: `52W Low ₹${Math.round(lo)}`, color: '#64748B' },
          });
        }
        if (typeof dma200 === 'number' && dma200 > 0) {
          chart.createOverlay({
            name: 'dcfTargetLine',
            groupId: deskGroupId,
            lock: true,
            points: [{ timestamp: latestTs, value: dma200 }],
            extendData: { label: `200-DMA ₹${Math.round(dma200)}`, color: '#A78BFA' },
          });
        }
      }

      if (deskOverlays.showEventMarkers) {
        const symUpper = symbol.toUpperCase();
        const barByDate = new Map<string, ExtendedKLineBar>();
        for (const b of visibleBars) {
          barByDate.set(new Date(b.timestamp).toISOString().slice(0, 10), b);
        }

        const findClosestBar = (dateStr: string): ExtendedKLineBar | null => {
          const iso = dateStr.slice(0, 10);
          if (barByDate.has(iso)) return barByDate.get(iso)!;
          const targetMs = Date.parse(dateStr);
          if (!Number.isFinite(targetMs)) return null;
          let best: ExtendedKLineBar | null = null;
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
          chart.createOverlay({
            name: 'deskEventMarker',
            groupId: deskGroupId,
            lock: true,
            points: [{ timestamp: b.timestamp, value: b.high }],
            extendData: {
              badge: deal.side === 'BUY' ? 'DEAL BUY' : 'DEAL SELL',
              title: `₹${deal.dealSizeCr.toFixed(0)}Cr`,
              color: deal.side === 'BUY' ? '#10B981' : '#EF4444',
            },
          });
        }

        for (const reg of disclosures) {
          if (pinCount >= 16) break;
          if (reg.ticker.toUpperCase() !== symUpper) continue;
          const b = findClosestBar(reg.dateIso);
          if (!b) continue;
          pinCount += 1;
          chart.createOverlay({
            name: 'deskEventMarker',
            groupId: deskGroupId,
            lock: true,
            points: [{ timestamp: b.timestamp, value: b.high }],
            extendData: {
              badge: 'REG-30',
              title: reg.category.split(' ')[0],
              color:
                reg.impact === 'BEAT / POSITIVE'
                  ? '#10B981'
                  : reg.impact === 'MISS / CAUTIOUS'
                  ? '#EF4444'
                  : '#38BDF8',
            },
          });
        }

        for (const ev of calendars) {
          if (pinCount >= 20) break;
          if ((ev.ticker ?? '').toUpperCase() !== symUpper) continue;
          const b = findClosestBar(ev.exDateIso ?? ev.date);
          if (!b) continue;
          pinCount += 1;
          chart.createOverlay({
            name: 'deskEventMarker',
            groupId: deskGroupId,
            lock: true,
            points: [{ timestamp: b.timestamp, value: b.high }],
            extendData: {
              badge: ev.category === 'EARNINGS' ? 'EARN' : 'CORP',
              title: ev.corporateActionType ?? ev.category,
              color: '#F59E0B',
            },
          });
        }
      }

      if (deskOverlays.showAutoSR && chartIntel) {
        for (const r of chartIntel.resistances) {
          chart.createOverlay({
            name: 'dcfTargetLine',
            groupId: deskGroupId,
            lock: true,
            points: [{ timestamp: latestTs, value: r.price }],
            extendData: {
              label: `${r.label} Res ₹${r.price.toFixed(1)} (+${r.pctFromCmp.toFixed(1)}%)`,
              color: '#F43F5E',
            },
          });
        }
        for (const s of chartIntel.supports) {
          chart.createOverlay({
            name: 'dcfTargetLine',
            groupId: deskGroupId,
            lock: true,
            points: [{ timestamp: latestTs, value: s.price }],
            extendData: {
              label: `${s.label} Sup ₹${s.price.toFixed(1)} (${s.pctFromCmp.toFixed(1)}%)`,
              color: '#10B981',
            },
          });
        }
      }

      if ((deskOverlays.showPatterns ?? true) && chartIntel && chartIntel.structuralPatterns.length > 0) {
        const topPat = chartIntel.structuralPatterns[0];
        const patColor =
          topPat.polarity === 'BULLISH'
            ? '#38BDF8'
            : topPat.polarity === 'BEARISH'
              ? '#F43F5E'
              : '#A855F7';

        for (const line of topPat.lines) {
          if (line.points.length >= 2) {
            for (let i = 0; i < line.points.length - 1; i++) {
              const p1 = line.points[i];
              const p2 = line.points[i + 1];
              chart.createOverlay({
                name: 'segment',
                groupId: deskGroupId,
                lock: true,
                points: [
                  { timestamp: p1.timestamp, value: p1.price },
                  { timestamp: p2.timestamp, value: p2.price },
                ],
                styles: {
                  line: {
                    color: line.kind === 'RESISTANCE' || line.kind === 'NECKLINE' ? patColor : '#10B981',
                    size: 2,
                    style: line.kind === 'NECKLINE' ? 'dashed' : 'solid',
                  },
                },
              });
            }
          }
        }

        chart.createOverlay({
          name: 'dcfTargetLine',
          groupId: deskGroupId,
          lock: true,
          points: [{ timestamp: latestTs, value: topPat.breakoutPrice }],
          extendData: {
            label: `${topPat.label} Pivot ₹${topPat.breakoutPrice.toFixed(1)} (${topPat.confidence}%)`,
            color: patColor,
          },
        });
        chart.createOverlay({
          name: 'dcfTargetLine',
          groupId: deskGroupId,
          lock: true,
          points: [{ timestamp: latestTs, value: topPat.targetPrice }],
          extendData: {
            label: `Pattern Target ₹${topPat.targetPrice.toFixed(1)} (${topPat.rrRatio.toFixed(1)}x R:R)`,
            color: '#10B981',
          },
        });
      }

      // Volume Profile histogram + synchronized VAH / POC / VAL are rendered live by DESK_CANVAS_LAYERS
    }, [deskOverlays, chartIntel, dcfTargets, stock, visibleBars, symbol, deals, disclosures, calendars, deskGroupId]);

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

      chart.removeOverlay({ groupId: strategyGroupId });
      if (!strategyOverlay || visibleBars.length === 0) return;

      const latestTs = visibleBars[visibleBars.length - 1].timestamp;
      const latestClose = visibleBars[visibleBars.length - 1].close;

      // 1. Clean dashed trade connector lines from Entry -> Exit (or current bar if open)
      for (const trade of strategyOverlay.simulatedTrades) {
        const endTs = trade.exitTimestampMs ?? latestTs;
        const endPrice = trade.exitPrice ?? latestClose;
        const isSelected = focusedSimulatedTrade?.tradeId === trade.tradeId;
        chart.createOverlay({
          name: 'strategyTradeConnector',
          groupId: strategyGroupId,
          lock: true,
          points: [
            { timestamp: trade.entryTimestampMs, value: trade.entryPrice },
            { timestamp: endTs, value: endPrice },
          ],
          extendData: {
            color: trade.netPnlPct >= 0 ? '#10B981' : '#EF4444',
            isSelected,
          },
        });
      }

      // 2. Concise Entry & Exit price markers (placed cleanly above high so candles aren't obscured)
      for (const mark of strategyOverlay.historicalMarks) {
        chart.createOverlay({
          name: 'deskEventMarker',
          groupId: strategyGroupId,
          lock: true,
          points: [{ timestamp: mark.timestamp, value: mark.high }],
          extendData: {
            badge: mark.badge,
            title: mark.title,
            color: mark.color,
          },
        });
      }

      // 3. Plot horizontal ENTRY / SL / TARGET lines ONLY for active live signal OR focused trade (prevents clutter!)
      const sig = strategyOverlay.activeSignal;
      const refEntry = sig ? sig.entryPrice : focusedSimulatedTrade?.entryPrice;
      const refSl = sig ? sig.suggestedStopLoss : focusedSimulatedTrade?.stopLossPrice;
      const refTgt = sig ? sig.suggestedTarget : focusedSimulatedTrade?.targetPrice;
      const refRr =
        refEntry && refSl && refTgt
          ? Math.abs(refTgt - refEntry) / Math.max(0.01, Math.abs(refEntry - refSl))
          : focusedSimulatedTrade?.plannedRiskReward ?? null;

      if (typeof refEntry === 'number' && typeof refSl === 'number' && typeof refTgt === 'number') {
        chart.createOverlay({
          name: 'dcfTargetLine',
          groupId: strategyGroupId,
          lock: true,
          points: [{ timestamp: latestTs, value: refEntry }],
          extendData: {
            label: `${activeStrategy?.segment === 'FNO' ? 'SPOT ' : ''}ENTRY ₹${refEntry.toFixed(1)}${refRr ? ` · 1:${refRr.toFixed(1)}R` : ''}`,
            color: '#38BDF8',
          },
        });
        chart.createOverlay({
          name: 'dcfTargetLine',
          groupId: strategyGroupId,
          lock: true,
          points: [{ timestamp: latestTs, value: refSl }],
          extendData: {
            label: `SL ₹${refSl.toFixed(1)}`,
            color: '#EF4444',
          },
        });
        chart.createOverlay({
          name: 'dcfTargetLine',
          groupId: strategyGroupId,
          lock: true,
          points: [{ timestamp: latestTs, value: refTgt }],
          extendData: {
            label: `TARGET ₹${refTgt.toFixed(1)}`,
            color: '#10B981',
          },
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
          chart.createOverlay({
            name: 'dcfTargetLine',
            groupId: strategyGroupId,
            lock: true,
            points: [{ timestamp: latestTs, value: leg.strike }],
            extendData: {
              label: `${leg.side} ${leg.instrument} ${leg.strike}`,
              color: leg.side === 'BUY' ? '#22C55E' : '#F97316',
            },
          });
        }
      }
    }, [strategyOverlay, visibleBars, strategyGroupId, focusedSimulatedTrade, activeStrategy?.segment]);

    // Render On-Canvas Price Alert Lines (`alertTargetLine`) — draggable vertically
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart) return;
      chart.removeOverlay({ groupId: alertGroupId });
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
        chart.createOverlay({
          id: `canvas_alert_${al.id}`,
          name: 'alertTargetLine',
          groupId: alertGroupId,
          lock: false,
          points: [{ timestamp: latestTs, value: al.targetPrice }],
          extendData: {
            label: formatAlertOverlayLabel(al, triggered),
            color,
            triggered,
          },
          onPressedMoveEnd: (ev) => {
            const nextVal = ev.overlay.points[0]?.value;
            if (typeof nextVal === 'number' && Number.isFinite(nextVal) && nextVal > 0) {
              const rounded = nextVal >= 100 ? Number(nextVal.toFixed(1)) : Number(nextVal.toFixed(2));
              onUpdateAlertPriceRef.current?.(al.id, rounded);
            }
          },
        });
      }
    }, [symbolAlerts, visibleBars, alertGroupId]);

    // Rehydrate & Sync saved user drawings when symbol OR external drawings state changes (MTF sync + Undo/Redo)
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

      chart.removeOverlay({ groupId: userGroupId });
      for (const drw of savedDrawings) {
        const computedStyles = buildDrawingOverlayStyles(drw.style, isDark);
        chart.createOverlay({
          id: drw.id,
          name: drw.name,
          groupId: userGroupId,
          paneId: drw.paneId || 'candle_pane',
          points: drw.points,
          extendData: drw.extendData,
          lock: Boolean(drw.lock || drawingsLocked),
          visible: drw.visible !== false && drawingsVisible,
          ...(computedStyles ? { styles: computedStyles } : {}),
          onSelected: (ev) => {
            setSelectedDrawingId(ev.overlay.id);
          },
          onDeselected: (ev) => {
            setSelectedDrawingId((cur) => (cur === ev.overlay.id ? null : cur));
          },
          onPressedMoveEnd: () => emitCurrentDrawings(),
          onRemoved: () => emitCurrentDrawings(),
        });
      }
    }, [
      symbol,
      visibleBars.length,
      savedDrawings,
      userGroupId,
      drawingsLocked,
      drawingsVisible,
      isDark,
      emitCurrentDrawings,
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
          chartRef.current?.removeOverlay({ id: selectedDrawingId });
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
      chart.overrideOverlay({
        groupId: userGroupId,
        lock: drawingsLocked,
        visible: drawingsVisible,
      });
    }, [drawingsLocked, drawingsVisible, userGroupId]);

    useEffect(() => {
      const chart = chartRef.current;
      if (!chart || !isActivePane || !activeDrawingTool) return;

      let activePendingId: string | null = null;
      let cancelled = false;

      const startDrawing = () => {
        if (cancelled) return;
        const created = chart.createOverlay({
          name: activeDrawingTool,
          groupId: userGroupId,
          mode: magnetMode,
          lock: false,
          visible: true,
          extendData: activeDrawingTool === 'simpleAnnotation' ? 'Desk Note' : undefined,
          onDrawEnd: (ev) => {
            activePendingId = null;
            setSelectedDrawingId(ev.overlay.id);
            emitCurrentDrawings();
            if (stayInDrawingMode && !cancelled) {
              startDrawing();
            } else {
              onDrawingComplete();
            }
          },
          onSelected: (ev) => {
            setSelectedDrawingId(ev.overlay.id);
          },
          onDeselected: (ev) => {
            setSelectedDrawingId((cur) => (cur === ev.overlay.id ? null : cur));
          },
          onPressedMoveEnd: () => emitCurrentDrawings(),
          onRemoved: () => emitCurrentDrawings(),
        });
        activePendingId = typeof created === 'string' ? created : null;
      };

      startDrawing();

      return () => {
        cancelled = true;
        if (activePendingId) {
          chart.removeOverlay({ id: activePendingId });
          activePendingId = null;
        }
      };
    }, [activeDrawingTool, isActivePane, magnetMode, stayInDrawingMode, userGroupId, emitCurrentDrawings, onDrawingComplete]);

    // Imperative API including Crosshair & Scroll Sync
    useImperativeHandle(
      ref,
      () => ({
        exportPng: () => {
          const chart = chartRef.current;
          if (!chart) return null;
          return chart.getConvertPictureUrl(true, 'png', isDark ? '#0B1120' : '#FFFFFF');
        },
        resetView: () => {
          chartRef.current?.scrollToRealTime(200);
        },
        deleteDrawingById: (id: string) => {
          chartRef.current?.removeOverlay({ id });
          emitCurrentDrawings();
        },
        toggleDrawingVisibility: (id: string) => {
          const chart = chartRef.current;
          if (!chart) return;
          const existing = chart.getOverlays({ id })[0];
          if (!existing) return;
          chart.overrideOverlay({ id, visible: !existing.visible });
          emitCurrentDrawings();
        },
        toggleDrawingLock: (id: string) => {
          const chart = chartRef.current;
          if (!chart) return;
          const existing = chart.getOverlays({ id })[0];
          if (!existing) return;
          chart.overrideOverlay({ id, lock: !existing.lock });
          emitCurrentDrawings();
        },
        clearUserDrawings: () => {
          chartRef.current?.removeOverlay({ groupId: userGroupId });
          onDrawingsChange(symbol, []);
        },
        syncCrosshairTimestamp: (timestamp: number | null) => {
          const chart = chartRef.current;
          if (!chart) return;
          suppressCrosshairEmitRef.current = true;
          try {
            if (timestamp === null || barsRef.current.length === 0) {
              chart.executeAction('onCrosshairChange', null as never);
              return;
            }
            const idx = findClosestBarIndex(barsRef.current, timestamp);
            if (idx >= 0) {
              const pt = chart.convertToPixel(
                { dataIndex: idx },
                { paneId: 'candle_pane' }
              ) as { x?: number };
              if (typeof pt?.x === 'number' && Number.isFinite(pt.x)) {
                chart.executeAction('onCrosshairChange', {
                  x: pt.x,
                  y: 16,
                  paneId: 'candle_pane',
                } as never);
              }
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
            const idx = findClosestBarIndex(barsRef.current, timestamp);
            if (idx >= 0) {
              const targetTs = barsRef.current[idx].timestamp;
              chart.scrollToTimestamp(targetTs, 0);
            }
          } finally {
            window.requestAnimationFrame(() => {
              suppressScrollEmitRef.current = false;
            });
          }
        },
      }),
      [isDark, emitCurrentDrawings, userGroupId, onDrawingsChange, symbol]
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
      if (ds === 'FYERS_LIVE' || ds === 'DHAN_LIVE' || ds === 'TRUEDATA_LIVE') {
        const brokerTag = ds === 'DHAN_LIVE' ? 'DHAN LIVE' : ds === 'TRUEDATA_LIVE' ? 'TRUEDATA LIVE' : 'FYERS LIVE';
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
                title="Click to switch ticker in this pane"
                className="font-bold text-nv-ink tracking-tight font-mono hover:text-nv-accent cursor-pointer whitespace-nowrap shrink-0"
              >
                {symbol}
              </button>
            ) : (
              <span className="font-bold text-nv-ink tracking-tight font-mono whitespace-nowrap shrink-0">
                {symbol}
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
            setCrosshairBadge((prev) =>
              prev
                ? {
                    ...prev,
                    anchorY: relY,
                    containerWidth: rect.width,
                    containerHeight: rect.height,
                  }
                : prev
            );
          }}
          onMouseLeave={() => {
            pointerCoordsRef.current = null;
            isHoveringHistoricalRef.current = false;
            setCrosshairBadge(null);
            if (barsRef.current.length > 0) {
              setHoveredBar(barsRef.current[barsRef.current.length - 1]);
            }
            if (!suppressCrosshairEmitRef.current) {
              onCrosshairSyncRef.current?.(paneKey, null);
            }
          }}
          onClick={(e) => {
            if (!replayEnabled || !jumpToBarArmed) return;
            const chart = chartRef.current;
            const el = containerRef.current;
            if (!chart || !el) return;
            const rect = el.getBoundingClientRect();
            const relX = e.clientX - rect.left;
            const relY = e.clientY - rect.top;
            try {
              const converted = chart.convertFromPixel(
                [{ x: relX, y: relY }],
                { paneId: 'candle_pane' }
              );
              const pt = Array.isArray(converted) ? converted[0] : converted;
              if (typeof pt?.dataIndex === 'number' && Number.isFinite(pt.dataIndex)) {
                const targetIdx = Math.max(
                  10,
                  Math.min(transformedAllBars.length - 1, Math.round(pt.dataIndex))
                );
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
            } catch {
              // ignore out-of-bounds conversion
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onActivatePane();
            const chart = chartRef.current;
            const el = containerRef.current;
            let cursorPrice: number | null = null;
            let cursorTs: number | null = null;
            if (chart && el) {
              const rect = el.getBoundingClientRect();
              const relX = e.clientX - rect.left;
              const relY = e.clientY - rect.top;
              try {
                const converted = chart.convertFromPixel(
                  [{ x: relX, y: relY }],
                  { paneId: 'candle_pane' }
                );
                const pt = Array.isArray(converted) ? converted[0] : converted;
                if (typeof pt?.value === 'number' && Number.isFinite(pt.value) && pt.value > 0) {
                  cursorPrice = pt.value >= 100 ? Number(pt.value.toFixed(1)) : Number(pt.value.toFixed(2));
                }
                if (typeof pt?.timestamp === 'number' && Number.isFinite(pt.timestamp)) {
                  cursorTs = pt.timestamp;
                }
              } catch {
                // ignore out-of-bounds conversion
              }
            }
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

          {/* Floating Timestamp Tag on the Crosshair */}
          {crosshairBadge && !loading && !error && (() => {
            const label = formatChartCrosshairTimestamp(
              crosshairBadge.timestamp,
              interval,
              'crosshair'
            );
            const estWidth = Math.max(112, label.length * 6.8 + 20);
            const pos = computeCrosshairBadgePosition({
              anchorX: crosshairBadge.anchorX,
              anchorY: crosshairBadge.anchorY,
              containerWidth: crosshairBadge.containerWidth,
              containerHeight: crosshairBadge.containerHeight,
              badgeWidth: estWidth,
              badgeHeight: 22,
            });
            return (
              <div
                data-testid={`crosshair-timestamp-${paneKey}`}
                className={`pointer-events-none select-none absolute z-20 inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[10.5px] font-mono font-semibold tabular-nums whitespace-nowrap shadow-md ${
                  isDark
                    ? 'bg-slate-900/95 border-sky-400/50 text-slate-100'
                    : 'bg-slate-900/92 border-sky-500/60 text-white'
                }`}
                style={{ left: pos.left, top: pos.top }}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
                <span>{label}</span>
              </div>
            );
          })()}

          {/* Floating Drawing Style Toolbar when a drawing is selected */}
          {isActivePane && !activeDrawingTool && selectedDrawingId && (() => {
            const selectedDrw = savedDrawings.find((d) => d.id === selectedDrawingId);
            if (!selectedDrw) return null;
            return (
              <DrawingStyleToolbar
                drawing={selectedDrw}
                onUpdateStyle={(id, nextStyle) => {
                  drawingStylesMapRef.current.set(id, nextStyle);
                  const computed = buildDrawingOverlayStyles(nextStyle, isDark);
                  if (computed) {
                    chartRef.current?.overrideOverlay({ id, styles: computed });
                  }
                  emitCurrentDrawings();
                }}
                onToggleLock={(id) => {
                  const existing = chartRef.current?.getOverlays({ id })[0];
                  if (!existing) return;
                  chartRef.current?.overrideOverlay({ id, lock: !existing.lock });
                  emitCurrentDrawings();
                }}
                onToggleVisibility={(id) => {
                  const existing = chartRef.current?.getOverlays({ id })[0];
                  if (!existing) return;
                  chartRef.current?.overrideOverlay({ id, visible: !existing.visible });
                  emitCurrentDrawings();
                }}
                onClone={(id) => {
                  const src = savedDrawings.find((d) => d.id === id);
                  const chart = chartRef.current;
                  if (!src || !chart) return;
                  const cloneId = `${src.name}_clone_${Date.now().toString(36)}`;
                  const clonedPoints = src.points.map((p) => ({
                    timestamp: p.timestamp,
                    value: typeof p.value === 'number' ? Number((p.value * 0.992).toFixed(2)) : p.value,
                  }));
                  if (src.style) {
                    drawingStylesMapRef.current.set(cloneId, { ...src.style });
                  }
                  const computed = buildDrawingOverlayStyles(src.style, isDark);
                  chart.createOverlay({
                    id: cloneId,
                    name: src.name,
                    groupId: userGroupId,
                    paneId: src.paneId || 'candle_pane',
                    points: clonedPoints,
                    extendData: src.extendData,
                    lock: false,
                    visible: true,
                    ...(computed ? { styles: computed } : {}),
                    onSelected: (ev) => setSelectedDrawingId(ev.overlay.id),
                    onDeselected: (ev) =>
                      setSelectedDrawingId((cur) => (cur === ev.overlay.id ? null : cur)),
                    onPressedMoveEnd: () => emitCurrentDrawings(),
                    onRemoved: () => emitCurrentDrawings(),
                  });
                  setSelectedDrawingId(cloneId);
                  emitCurrentDrawings();
                }}
                onDelete={(id) => {
                  chartRef.current?.removeOverlay({ id });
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
            const id = `hline_${Date.now().toString(36)}`;
            const ts =
              contextMenu?.timestamp ??
              visibleBars[visibleBars.length - 1]?.timestamp ??
              Date.now();
            const defaultStyle: ChartDrawingStyle = {
              color: '#38BDF8',
              lineWidth: 1.5,
              lineStyle: 'solid',
            };
            drawingStylesMapRef.current.set(id, defaultStyle);
            chart.createOverlay({
              id,
              name: 'horizontalStraightLine',
              groupId: userGroupId,
              paneId: 'candle_pane',
              points: [{ timestamp: ts, value: price }],
              lock: false,
              visible: true,
              styles: buildDrawingOverlayStyles(defaultStyle, isDark),
              onSelected: (ev) => setSelectedDrawingId(ev.overlay.id),
              onDeselected: (ev) =>
                setSelectedDrawingId((cur) => (cur === ev.overlay.id ? null : cur)),
              onPressedMoveEnd: () => emitCurrentDrawings(),
              onRemoved: () => emitCurrentDrawings(),
            });
            setSelectedDrawingId(id);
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
          onResetView={() => chartRef.current?.scrollToRealTime(200)}
          onClearDrawings={() => {
            chartRef.current?.removeOverlay({ groupId: userGroupId });
            drawingStylesMapRef.current.clear();
            setSelectedDrawingId(null);
            onDrawingsChange(symbol, []);
          }}
          onToggleSelectedLock={(id) => {
            const existing = chartRef.current?.getOverlays({ id })[0];
            if (!existing) return;
            chartRef.current?.overrideOverlay({ id, lock: !existing.lock });
            emitCurrentDrawings();
          }}
          onToggleSelectedVisibility={(id) => {
            const existing = chartRef.current?.getOverlays({ id })[0];
            if (!existing) return;
            chartRef.current?.overrideOverlay({ id, visible: !existing.visible });
            emitCurrentDrawings();
          }}
          onDeleteSelectedDrawing={(id) => {
            chartRef.current?.removeOverlay({ id });
            drawingStylesMapRef.current.delete(id);
            setSelectedDrawingId(null);
            emitCurrentDrawings();
          }}
        />
      </div>
    );
  }
);

BrokerChartPane.displayName = 'BrokerChartPane';
