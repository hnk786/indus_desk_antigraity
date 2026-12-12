import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Vela,
  type IndicatorHandle,
  type MarketDataFeed,
  type OHLCV as VelaBar,
} from '@luxalgo/vela';
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  Calculator,
  CandlestickChart,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  FileText,
  Layers,
  Loader2,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {
  detectChartCandlestickMarkers,
  detectRecentCandlestickPatterns,
  type CandlestickPatternHit,
} from '../../../server/engines/candlestickEngine';
import type { GfsEvaluationResult } from '../../../server/engines/gfsEngine';
import { useTheme } from '../../hooks/useTheme';
import type {
  ChartDerivativeMeta,
  ChartOhlcvBar,
  ChartOhlcvResponse,
  ScreenerHorizon,
  ScreenerTimeframe,
  StockRecord,
  TechnicalScanRecord,
} from '../../types/market';
import { isIndexTicker, isNiftyFnoTicker } from '../../data/nseUniverses';
import { buildBrokerRequestHeaders } from '../../utils/brokerHeaders';
import {
  formatCompactFnoSymbolLabel,
  isFnoContractSymbol,
  makeNearFuturesSymbol,
  makeNextFuturesSymbol,
  parseVirtualFnoSymbol,
} from '../../utils/liveTickBarUpdater';
import { FnoQuickSwitchBar } from '../Charts/FnoQuickSwitchBar';
import {
  extractOiSrLevels,
  getOiChainSnapshots,
  recordOiChainSnapshot,
  type OiProfileDisplayMode,
  type OiSessionSnapshot,
  type OiSrSummary,
} from '../Charts/chartOiOverlayUtils';
import { formatInr, formatInrCr, formatSignedPct } from '../../utils/analytics';
import {
  detectStructuralChartPatterns,
  type StructuralChartPattern,
} from '../../utils/chartPatternEngine';
import {
  COLUMN_DEF_BY_ID,
  formatScreenerColHeader,
  getScreenerCellDisplay,
  makeScreenerColKey,
  parseScreenerColKey,
  SCREENER_COLUMN_CATALOG,
  type ScreenerColKey,
} from '../../utils/screenerColumns';
import { formatPiotroskiScore, getDisplaySector } from '../../utils/stockDisplay';
import {
  SCREENER_TIMEFRAMES,
  type EvaluatedScreenerRow,
  type UnifiedColumnSetId,
  type VelaChartIntent,
} from '../../utils/unifiedScreenerEngine';
import {
  applyVelaRightMarginForOi,
  bindVelaIndicatorToPane,
  clearVelaPaneExternalContext,
  pushVelaOiProfileLayerData,
  registerInstitutionalVelaExtensions,
  setVelaPaneExternalContext,
  unbindVelaIndicator,
} from '../Charts/velaExtensions';
import { renderStructuralPatternsOnVela } from '../Charts/velaPatternRenderer';
import { GradeBadge } from '../ui/Badges';

interface ScreenerQuickViewSplitPaneProps {
  row: EvaluatedScreenerRow;
  presetName: string;
  viewContextKey: string;
  columnSet: UnifiedColumnSetId;
  activeTableColumns: ScreenerColKey[];
  techByTimeframe?: Partial<Record<ScreenerTimeframe, Record<string, TechnicalScanRecord>>>;
  velaIntent: VelaChartIntent;
  activeHorizon?: ScreenerHorizon;
  allowedTimeframes?: ScreenerTimeframe[];
  rowIndex: number;
  totalRows: number;
  isWatchlisted?: boolean;
  onPrevRow?: () => void;
  onNextRow?: () => void;
  onClose: () => void;
  onToggleWatchlist?: (ticker: string) => void;
  onInspectStock: (ticker: string) => void;
  onOpenReport: (ticker: string) => void;
  onOpenPositionSizer?: (ticker: string, stopPrice?: number) => void;
  onOpenChart?: (
    ticker: string,
    strategyId?: string,
    options?: { enablePatterns?: boolean; patternId?: string }
  ) => void;
}

const SPLIT_PANE_KEY = 'screener_split_quickview';

function toVelaBars(bars: ChartOhlcvBar[]): VelaBar[] {
  return bars.map((b) => ({
    time: b.timestamp,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume,
  }));
}

function findClosestBarIndex(bars: ChartOhlcvBar[], targetTime: number): number {
  if (bars.length === 0) return -1;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].timestamp < targetTime) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0) {
    const prevDiff = Math.abs(bars[lo - 1].timestamp - targetTime);
    const curDiff = Math.abs(bars[lo].timestamp - targetTime);
    if (prevDiff < curDiff) return lo - 1;
  }
  return lo;
}

function formatShortBarDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
  } catch {
    return '';
  }
}

const QV_LAYERS_STORAGE_KEY = 'nv_screener_qv_layers_v1';
const QV_STATS_STORAGE_KEY = 'nv_screener_qv_stats_v1';

function toOhlcvIntervalAndRange(
  tf: ScreenerTimeframe,
  dailyRange: '3mo' | '6mo' | '1y' | '2y'
): {
  interval: '5m' | '15m' | '1h' | '4h' | '1d' | '1w' | '1M';
  range: string;
  deskMode: 'intraday' | 'daily' | 'weekly';
} {
  switch (tf) {
    case '5m':
      return { interval: '5m', range: '1mo', deskMode: 'intraday' };
    case '15m':
      return { interval: '15m', range: '1mo', deskMode: 'intraday' };
    case '1h':
      return { interval: '1h', range: '3mo', deskMode: 'intraday' };
    case '4h':
      return { interval: '4h', range: '6mo', deskMode: 'intraday' };
    case '1W':
      return { interval: '1w', range: '5y', deskMode: 'weekly' };
    case '1M':
      return { interval: '1M', range: '10y', deskMode: 'weekly' };
    case '1D':
    default:
      return { interval: '1d', range: dailyRange, deskMode: 'daily' };
  }
}

interface SavedQvStatsPrefs {
  mode: 'PILLARS' | 'CUSTOM';
  syncTableCols: boolean;
  customCols: ScreenerColKey[];
}

function loadQvLayersMap(): Record<string, VelaChartIntent> {
  try {
    const raw = localStorage.getItem(QV_LAYERS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, VelaChartIntent>) : {};
  } catch {
    return {};
  }
}

function saveQvLayersForKey(key: string, val: VelaChartIntent | null): void {
  try {
    const cur = loadQvLayersMap();
    if (val) cur[key] = val;
    else delete cur[key];
    localStorage.setItem(QV_LAYERS_STORAGE_KEY, JSON.stringify(cur));
  } catch {}
}

function loadQvStatsMap(): Record<string, SavedQvStatsPrefs> {
  try {
    const raw = localStorage.getItem(QV_STATS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, SavedQvStatsPrefs>) : {};
  } catch {
    return {};
  }
}

function saveQvStatsForKey(key: string, val: SavedQvStatsPrefs): void {
  try {
    const cur = loadQvStatsMap();
    cur[key] = val;
    localStorage.setItem(QV_STATS_STORAGE_KEY, JSON.stringify(cur));
  } catch {}
}

export const ScreenerQuickViewSplitPane: React.FC<ScreenerQuickViewSplitPaneProps> = ({
  row,
  presetName,
  viewContextKey,
  columnSet,
  activeTableColumns,
  techByTimeframe,
  velaIntent,
  activeHorizon,
  allowedTimeframes,
  rowIndex,
  totalRows,
  isWatchlisted = false,
  onPrevRow,
  onNextRow,
  onClose,
  onToggleWatchlist,
  onInspectStock,
  onOpenReport,
  onOpenPositionSizer,
  onOpenChart,
}) => {
  const { isDark } = useTheme();
  const s: StockRecord = row.stock;
  const ticker = s.ticker;
  const isFnoEligible =
    isNiftyFnoTicker(ticker) || isIndexTicker(ticker) || ticker.toUpperCase() === 'SENSEX';

  const tfChoices = useMemo(
    () => (allowedTimeframes && allowedTimeframes.length > 0 ? allowedTimeframes : SCREENER_TIMEFRAMES),
    [allowedTimeframes]
  );

  const [activeContractSymbol, setActiveContractSymbol] = useState<string>(ticker);
  useEffect(() => {
    setActiveContractSymbol((prev) => {
      if (!isFnoEligible) return ticker;
      const parsed = parseVirtualFnoSymbol(prev);
      if (parsed?.kind === 'FUT' && parsed.expirySelector === 'NEXT') {
        return makeNextFuturesSymbol(ticker);
      }
      if (parsed?.kind === 'FUT') {
        return makeNearFuturesSymbol(ticker);
      }
      return ticker;
    });
  }, [ticker, isFnoEligible]);

  const activeChartSymbol = isFnoEligible ? activeContractSymbol : ticker;
  const isDerivativeChart = isFnoContractSymbol(activeChartSymbol);

  const [chartTf, setChartTf] = useState<ScreenerTimeframe>(() => {
    if (velaIntent.timeframe && tfChoices.includes(velaIntent.timeframe)) {
      return velaIntent.timeframe;
    }
    return tfChoices.includes('1D') ? '1D' : tfChoices[0];
  });
  const [range, setRange] = useState<'3mo' | '6mo' | '1y' | '2y'>('1y');
  const [loadingBars, setLoadingBars] = useState(false);
  const [loadedData, setLoadedData] = useState<{
    symbol: string;
    interval: string;
    range: string;
    bars: ChartOhlcvBar[];
    derivativeMeta?: ChartDerivativeMeta;
    dataSource?: ChartOhlcvResponse['dataSource'];
    error?: string;
  } | null>(null);
  const [gfsEval, setGfsEval] = useState<GfsEvaluationResult | null>(null);
  const [loadingGfs, setLoadingGfs] = useState(false);
  const [hoveredBar, setHoveredBar] = useState<ChartOhlcvBar | null>(null);
  const [copied, setCopied] = useState(false);
  const [showOiProfile, setShowOiProfile] = useState(false);
  const [oiProfileMode, setOiProfileMode] = useState<OiProfileDisplayMode>('TOTAL_OI');
  const [showOiWriterRange, setShowOiWriterRange] = useState(true);
  const [showOiFlowSubPane, setShowOiFlowSubPane] = useState(false);
  const [splitOiSummary, setSplitOiSummary] = useState<OiSrSummary | null>(null);
  const [splitOiSnapshots, setSplitOiSnapshots] = useState<OiSessionSnapshot[]>([]);

  // Per-view persistent Vela layer & parameter customization
  const [showLayerCustomizer, setShowLayerCustomizer] = useState(false);
  const [toggles, setToggles] = useState<VelaChartIntent>(() => {
    const saved = loadQvLayersMap()[viewContextKey];
    return saved ? { ...velaIntent, ...saved } : velaIntent;
  });
  const intentSig = JSON.stringify(velaIntent);
  useEffect(() => {
    const saved = loadQvLayersMap()[viewContextKey];
    setToggles(saved ? { ...velaIntent, ...saved } : velaIntent);
    if (velaIntent.timeframe && tfChoices.includes(velaIntent.timeframe)) {
      setChartTf(velaIntent.timeframe);
    } else if (!tfChoices.includes(chartTf)) {
      setChartTf(tfChoices.includes('1D') ? '1D' : tfChoices[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewContextKey, intentSig, activeHorizon]);

  useEffect(() => {
    if (!tfChoices.includes(chartTf)) {
      setChartTf(tfChoices.includes('1D') ? '1D' : tfChoices[0]);
    }
  }, [tfChoices, chartTf]);

  const updateToggles = useCallback(
    (updater: (prev: VelaChartIntent) => VelaChartIntent) => {
      setToggles((prev) => {
        const next = updater(prev);
        saveQvLayersForKey(viewContextKey, next);
        return next;
      });
    },
    [viewContextKey]
  );

  // Per-view persistent Stat View customization ('PILLARS' vs 'CUSTOM' individual metrics)
  const [statsMode, setStatsMode] = useState<'PILLARS' | 'CUSTOM'>(() => {
    return loadQvStatsMap()[columnSet]?.mode ?? 'PILLARS';
  });
  const [syncStatsWithTable, setSyncStatsWithTable] = useState<boolean>(() => {
    return loadQvStatsMap()[columnSet]?.syncTableCols ?? false;
  });
  const [customStatCols, setCustomStatCols] = useState<ScreenerColKey[]>(() => {
    return loadQvStatsMap()[columnSet]?.customCols ?? activeTableColumns;
  });
  const [showStatPicker, setShowStatPicker] = useState(false);
  const [statSearch, setStatSearch] = useState('');

  useEffect(() => {
    const saved = loadQvStatsMap()[columnSet];
    if (saved) {
      setStatsMode(saved.mode);
      setSyncStatsWithTable(saved.syncTableCols);
      setCustomStatCols(saved.customCols.length > 0 ? saved.customCols : activeTableColumns);
    } else {
      setStatsMode('PILLARS');
      setSyncStatsWithTable(false);
      setCustomStatCols(activeTableColumns);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columnSet]);

  const persistStats = useCallback(
    (nextMode: 'PILLARS' | 'CUSTOM', nextSync: boolean, nextCols: ScreenerColKey[]) => {
      saveQvStatsForKey(columnSet, {
        mode: nextMode,
        syncTableCols: nextSync,
        customCols: nextCols,
      });
    },
    [columnSet]
  );

  const effectiveCustomStats = syncStatsWithTable ? activeTableColumns : customStatCols;

  const filteredStatCatalog = useMemo(() => {
    const q = statSearch.trim().toLowerCase();
    return SCREENER_COLUMN_CATALOG.filter(
      (c) =>
        !q ||
        c.label.toLowerCase().includes(q) ||
        c.shortLabel.toLowerCase().includes(q)
    );
  }, [statSearch]);

  const velaHostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<Vela | null>(null);
  const barsRef = useRef<ChartOhlcvBar[]>([]);
  const indicatorHandlesRef = useRef<Map<string, IndicatorHandle>>(new Map());
  const drawingIdsRef = useRef<string[]>([]);
  const prevQvOiProfileRef = useRef<boolean>(false);

  const {
    interval: chartInterval,
    range: effectiveChartRange,
    deskMode: chartDeskMode,
  } = useMemo(() => toOhlcvIntervalAndRange(chartTf, range), [chartTf, range]);

  // Fetch OHLCV bars for Vela chart across all 7 timeframes (Spot Equity OR F&O Futures/Options/Straddle)
  useEffect(() => {
    const controller = new AbortController();
    setLoadingBars(true);
    setHoveredBar(null);

    const brokerHeaders = buildBrokerRequestHeaders();

    fetch(
      `/api/charts/ohlcv?symbol=${encodeURIComponent(activeChartSymbol)}&interval=${encodeURIComponent(
        chartInterval
      )}&range=${encodeURIComponent(effectiveChartRange)}&includeNifty=0`,
      { headers: brokerHeaders, signal: controller.signal }
    )
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as Partial<ChartOhlcvResponse> & {
          error?: string;
        };
        if (!res.ok || !Array.isArray(json.bars)) {
          setLoadedData({
            symbol: activeChartSymbol,
            interval: chartInterval,
            range: effectiveChartRange,
            bars: [],
            error: json.error || 'No live candles available for this contract.',
          });
          return;
        }
        setLoadedData({
          symbol: activeChartSymbol,
          interval: chartInterval,
          range: effectiveChartRange,
          derivativeMeta: json.derivativeMeta,
          dataSource: json.dataSource,
          bars: json.bars.filter(
            (b) =>
              typeof b.timestamp === 'number' &&
              Number.isFinite(b.close) &&
              b.close > 0
          ),
        });
      })
      .catch((err) => {
        if ((err as Error).name !== 'AbortError') {
          setLoadedData({
            symbol: activeChartSymbol,
            interval: chartInterval,
            range: effectiveChartRange,
            bars: [],
            error: err instanceof Error ? err.message : 'Unable to fetch candles.',
          });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingBars(false);
      });

    return () => controller.abort();
  }, [activeChartSymbol, chartInterval, effectiveChartRange]);

  // Fetch live MTF GFS evaluation when GFS toggle is enabled (cash equity / underlying)
  useEffect(() => {
    if (!toggles.showGfs || isDerivativeChart) {
      setGfsEval(null);
      return;
    }
    const ctrl = new AbortController();
    setLoadingGfs(true);

    const brokerHeaders = buildBrokerRequestHeaders();

    fetch(`/api/charts/gfs-mtf?symbol=${encodeURIComponent(ticker)}&useConfirmed=true`, {
      headers: brokerHeaders,
      signal: ctrl.signal,
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: GfsEvaluationResult | null) => {
        if (data && Array.isArray(data.points)) {
          setGfsEval(data);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingGfs(false);
      });

    return () => ctrl.abort();
  }, [ticker, toggles.showGfs, isDerivativeChart]);

  // Keyboard navigation inside split view (Escape to close, Left/Right arrows optional when not in input)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowUp' && onPrevRow) {
        e.preventDefault();
        onPrevRow();
      } else if (e.key === 'ArrowDown' && onNextRow) {
        e.preventDefault();
        onNextRow();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onPrevRow, onNextRow]);

  const effectiveBars = useMemo<ChartOhlcvBar[]>(() => {
    if (
      loadedData &&
      loadedData.symbol === activeChartSymbol &&
      loadedData.interval === chartInterval &&
      loadedData.range === effectiveChartRange &&
      loadedData.bars.length > 0
    ) {
      return loadedData.bars;
    }
    if (isDerivativeChart || chartTf !== '1D') {
      return [];
    }
    const hist =
      s.priceHistory ??
      s.priceHistory12m?.map((m) => ({ date: m.month, close: m.close })) ??
      [];
    return hist
      .map((p, idx) => {
        const parsed = Date.parse(p.date);
        const ts = Number.isFinite(parsed)
          ? parsed
          : Date.now() - (hist.length - idx) * 86400_000;
        const prevClose = idx > 0 ? hist[idx - 1].close : p.close;
        return {
          timestamp: ts,
          open: prevClose,
          high: Math.max(prevClose, p.close),
          low: Math.min(prevClose, p.close),
          close: p.close,
          volume: 0,
        };
      })
      .filter((b) => Number.isFinite(b.close) && b.close > 0);
  }, [loadedData, activeChartSymbol, isDerivativeChart, chartInterval, effectiveChartRange, chartTf, s]);

  const activeDerivativeMeta =
    loadedData && loadedData.symbol === activeChartSymbol ? loadedData.derivativeMeta : undefined;
  const activeBarError =
    loadedData && loadedData.symbol === activeChartSymbol ? loadedData.error : undefined;

  const detectedStructuralPatterns = useMemo<StructuralChartPattern[]>(() => {
    if (!toggles.showPatterns || effectiveBars.length < 25) return [];
    const list = detectStructuralChartPatterns(effectiveBars);
    if (row.topPattern) {
      const exact = list.find((p) => p.id === row.topPattern?.id);
      if (exact) return [exact];
      const byType = list.find((p) => p.patternType === row.topPattern?.patternType);
      if (byType) return [byType];
    }
    return list.slice(0, 1);
  }, [toggles.showPatterns, effectiveBars, row.topPattern]);

  const recentCandles = useMemo<CandlestickPatternHit[]>(() => {
    if (effectiveBars.length >= 10) {
      return detectRecentCandlestickPatterns(effectiveBars, 3);
    }
    return row.tech?.candlestickPatterns ?? [];
  }, [effectiveBars, row.tech]);

  const chartCandleMarkers = useMemo<CandlestickPatternHit[]>(() => {
    if (!toggles.showCandlesticks || effectiveBars.length < 10) return [];
    return detectChartCandlestickMarkers(
      effectiveBars,
      45,
      toggles.focusedCandleIds
    ).slice(-10);
  }, [toggles.showCandlesticks, effectiveBars, toggles.focusedCandleIds]);

  barsRef.current = effectiveBars;

  const focusViewport = useCallback(
    (chart: Vela, bars: ChartOhlcvBar[]) => {
      if (bars.length === 0) return;
      if (detectedStructuralPatterns.length > 0 && bars.length > 35) {
        const pat = detectedStructuralPatterns[0];
        let minIdx = bars.length - 1;
        for (const l of pat.lines) {
          for (const pt of l.points) {
            if (typeof pt.barIndex === 'number') minIdx = Math.min(minIdx, pt.barIndex);
          }
        }
        const fromIdx = Math.max(0, minIdx - 12);
        if (bars.length - fromIdx >= 25) {
          try {
            chart.setVisibleRange({
              from: bars[fromIdx].timestamp,
              to: bars[bars.length - 1].timestamp,
            });
            return;
          } catch {}
        }
      }
      chart.setVisibleRangePreset('ALL');
    },
    [detectedStructuralPatterns]
  );

  // Mount Vela chart cleanly per symbol
  useEffect(() => {
    const el = velaHostRef.current;
    if (!el) return;

    registerInstitutionalVelaExtensions();
    const handlesMap = indicatorHandlesRef.current;

    const feed: MarketDataFeed = {
      load: async () => toVelaBars(barsRef.current),
      subscribe: () => () => {},
      symbolInfo: (cfg) => ({
        ticker: cfg.symbol ?? ticker,
        timezone: 'Asia/Kolkata',
        pricescale: 100,
        minmov: 1,
      }),
    };

    const chart = new Vela(
      el,
      {
        symbol: ticker,
        timeframe: '1d',
        live: false,
        theme: isDark ? 'dark' : 'light',
        priceStyle: 'candles',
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

    const offCrosshair = chart.renderer.onCrosshairMove((ev) => {
      const time =
        typeof ev.time === 'number' && Number.isFinite(ev.time) ? ev.time : null;
      const curBars = barsRef.current;
      if (time !== null && curBars.length > 0) {
        const idx = findClosestBarIndex(curBars, time);
        if (idx >= 0) {
          setHoveredBar(curBars[idx]);
          return;
        }
      }
      setHoveredBar(curBars.length > 0 ? curBars[curBars.length - 1] : null);
    });

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      offCrosshair();
      ro.disconnect();
      if (drawingIdsRef.current.length > 0) {
        try {
          chart.drawings.removeMany(drawingIdsRef.current);
        } catch {}
        drawingIdsRef.current = [];
      }
      for (const [id, handle] of handlesMap.entries()) {
        try {
          handle.remove();
          unbindVelaIndicator(id);
        } catch {}
      }
      handlesMap.clear();
      prevQvOiProfileRef.current = false;
      pushVelaOiProfileLayerData(chart, null);
      clearVelaPaneExternalContext(SPLIT_PANE_KEY);
      chart.destroy();
      chartRef.current = null;
    };
  }, [ticker]);

  // Sync theme
  useEffect(() => {
    const chart = chartRef.current;
    if (chart) chart.setTheme(isDark ? 'dark' : 'light');
  }, [isDark]);

  // Sync market bars + external context
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    barsRef.current = effectiveBars;
    setHoveredBar(effectiveBars.length > 0 ? effectiveBars[effectiveBars.length - 1] : null);

    setVelaPaneExternalContext(SPLIT_PANE_KEY, {
      bars: effectiveBars,
      rawBars: effectiveBars,
      altronMtf: null,
      gfsEvaluation: gfsEval,
      compareSymbol: null,
      deskCanvas: {
        showVolumeProfile: false,
        showOiProfile,
        oiProfileMode,
        showOiWriterRange,
        oiSummary: splitOiSummary,
        oiSessionSnapshots: splitOiSnapshots,
        showSessionBreaks: chartDeskMode === 'intraday',
        intervalMode: chartDeskMode,
        isDark,
      },
      configsById: new Map(),
    });

    void chart
      .setMarket({ symbol: activeChartSymbol, timeframe: chartInterval, force: true } as Parameters<
        typeof chart.setMarket
      >[0])
      .then(() => {
        if (chartRef.current === chart) {
          focusViewport(chart, effectiveBars);
        }
      })
      .catch(() => {});
  }, [
    activeChartSymbol,
    chartInterval,
    chartDeskMode,
    effectiveBars,
    gfsEval,
    isDark,
    focusViewport,
    showOiProfile,
    oiProfileMode,
    showOiWriterRange,
    splitOiSummary,
    splitOiSnapshots,
  ]);

  // Reconcile Context-Aware Indicators (MA, GFS, Supertrend, Bollinger, Volume, RSI, MACD)
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    setVelaPaneExternalContext(SPLIT_PANE_KEY, {
      bars: effectiveBars,
      rawBars: effectiveBars,
      altronMtf: null,
      gfsEvaluation: gfsEval,
      compareSymbol: null,
      deskCanvas: {
        showVolumeProfile: false,
        showOiProfile,
        oiProfileMode,
        showOiWriterRange,
        oiSummary: splitOiSummary,
        oiSessionSnapshots: splitOiSnapshots,
        showSessionBreaks: chartDeskMode === 'intraday',
        intervalMode: chartDeskMode,
        isDark,
      },
      configsById: new Map(),
    });

    const handles = indicatorHandlesRef.current;
    const syncIndicator = (
      key: string,
      enabled: boolean,
      type: string,
      inputs: Record<string, unknown>
    ) => {
      const existing = handles.get(key);
      if (!enabled) {
        if (existing) {
          try {
            existing.remove();
            unbindVelaIndicator(existing.id);
          } catch {}
          handles.delete(key);
        }
        return;
      }
      if (existing) {
        existing.setInputs(inputs as Record<string, string | number | boolean>);
      } else {
        const h = chart.addNativeIndicator(type, {
          inputs: inputs as Record<string, string | number | boolean>,
        });
        bindVelaIndicatorToPane(h.id, SPLIT_PANE_KEY);
        handles.set(key, h);
      }
    };

    const tfTech =
      techByTimeframe?.[chartTf]?.[ticker.toUpperCase()] ??
      (chartTf === '1D' ? row.tech : null);
    const hasPreciseCpr = Boolean(
      tfTech && tfTech.cprPivot != null && tfTech.cprTc != null && tfTech.cprBc != null
    );

    const [p1, p2, p3, p4] = toggles.maPeriods ?? [20, 50, 150, 200];
    syncIndicator('MA', toggles.showMAs, 'indus.MA', { p1, p2, p3, p4 });
    syncIndicator('BOLL', toggles.showBoll, 'indus.BOLL', {
      period: Math.max(5, toggles.bbPeriod ?? 20),
      stdDev: Math.max(0.5, toggles.bbStdDev ?? 2),
    });
    syncIndicator('ST', toggles.showSupertrend, 'indus.SUPERTREND', {
      atrPeriod: Math.max(2, toggles.stPeriod ?? 10),
      multiplier: Math.max(0.5, toggles.stMultiplier ?? 3),
    });
    syncIndicator('DONCHIAN', Boolean(toggles.showDonchian), 'indus.DONCHIAN', { period: 20 });
    syncIndicator('CPR', Boolean(toggles.showCpr) && !hasPreciseCpr, 'indus.CPR_PIVOTS', {});
    syncIndicator('VWAP', Boolean(toggles.showVwap), 'indus.VWAP', {});
    syncIndicator('ICHIMOKU', Boolean(toggles.showIchimoku), 'indus.ICHIMOKU', {
      tenkan: 9,
      kijun: 26,
      senkouB: 52,
    });
    syncIndicator('GFS', toggles.showGfs && !isDerivativeChart, 'indus.GFS', {
      __paneKey: SPLIT_PANE_KEY,
      __configId: 'qv_gfs',
      __sig: `${gfsEval?.snapshot?.asOfTs ?? 'local'}_${effectiveBars.length}`,
    });
    syncIndicator('VOL', toggles.showVolume, 'indus.VOL', {});
    const hasCandleOi =
      isDerivativeChart && effectiveBars.some((b) => typeof b.oi === 'number' && b.oi > 0);
    syncIndicator('OI', hasCandleOi, 'indus.OI', {
      __paneKey: SPLIT_PANE_KEY,
      __sig: `oi_${activeChartSymbol}_${effectiveBars.length}`,
    });
    syncIndicator('RSI', toggles.showRsi, 'indus.RSI', {
      period: Math.max(2, toggles.rsiPeriod ?? 14),
    });
    syncIndicator('MACD', toggles.showMacd, 'indus.MACD', {
      fast: Math.max(2, toggles.macdFast ?? 12),
      slow: Math.max(4, toggles.macdSlow ?? 26),
      signal: Math.max(2, toggles.macdSignal ?? 9),
    });
    syncIndicator('ADX', Boolean(toggles.showAdx), 'indus.DMI', { period: 14 });
    syncIndicator('SQZ', Boolean(toggles.showSqueeze), 'indus.TTM_SQUEEZE', { period: 20 });
    syncIndicator('SRSI', Boolean(toggles.showStochRsi), 'indus.STOCH_RSI', {
      rsiPeriod: 14,
      stochPeriod: 14,
    });
    syncIndicator('OBV', Boolean(toggles.showObv), 'indus.OBV', {});
    syncIndicator('ATR', Boolean(toggles.showAtr), 'indus.ATR', { period: 14 });
    syncIndicator(
      'OI_PCR',
      showOiFlowSubPane && isFnoEligible && splitOiSnapshots.length > 0,
      'indus.OI_PCR',
      {
        __paneKey: SPLIT_PANE_KEY,
        __sig: `oipcr_${ticker}_${splitOiSnapshots.length}_${effectiveBars.length}`,
      }
    );
    pushVelaOiProfileLayerData(
      chart,
      showOiProfile && splitOiSummary
        ? {
            enabled: true,
            summary: splitOiSummary,
            mode: oiProfileMode,
            showWriterRange: showOiWriterRange,
            isDark,
            isCompact: true,
          }
        : null
    );
    if (showOiProfile !== prevQvOiProfileRef.current) {
      prevQvOiProfileRef.current = showOiProfile;
      applyVelaRightMarginForOi(chart, showOiProfile, true);
    }

    syncIndicator(
      'DESK_LAYERS',
      showOiProfile && Boolean(splitOiSummary),
      'indus.DESK_CANVAS_LAYERS',
      {
        __paneKey: SPLIT_PANE_KEY,
        __configId: 'qv_desk_layers',
        __sig: `qv_${showOiProfile}_${oiProfileMode}_${showOiWriterRange}_${splitOiSummary?.selectedExpiry ?? ''}_${splitOiSummary?.strikes?.length ?? 0}_${effectiveBars.length}_${isDark}`,
      }
    );
  }, [
    ticker,
    activeChartSymbol,
    isDerivativeChart,
    toggles,
    chartDeskMode,
    chartTf,
    techByTimeframe,
    row.tech,
    effectiveBars,
    gfsEval,
    isDark,
    showOiProfile,
    oiProfileMode,
    showOiWriterRange,
    showOiFlowSubPane,
    isFnoEligible,
    splitOiSummary,
    splitOiSnapshots.length,
  ]);

  // Fetch option chain strikes for Quick View Strike OI Profile or OI Flow sub-pane when enabled
  useEffect(() => {
    const needsSplitChain = showOiProfile || showOiFlowSubPane;
    if (!needsSplitChain || !isFnoEligible) {
      setSplitOiSummary(null);
      setSplitOiSnapshots([]);
      return;
    }
    setSplitOiSnapshots(getOiChainSnapshots(ticker));
    let cancelled = false;
    const ctrl = new AbortController();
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
      signal: ctrl.signal,
      body: JSON.stringify({
        symbol: ticker,
        ...(brokerConfig ? { brokerConfig } : {}),
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setSplitOiSummary(extractOiSrLevels(data, 2));
          setSplitOiSnapshots(recordOiChainSnapshot(ticker, data));
        }
      })
      .catch(() => {
        if (!cancelled) setSplitOiSummary(null);
      });

    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [showOiProfile, showOiFlowSubPane, isFnoEligible, ticker]);

  // Render Structural Chart Patterns, Candlestick Tags, and DCF Fair Value Line
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    if (drawingIdsRef.current.length > 0) {
      try {
        chart.drawings.removeMany(drawingIdsRef.current);
      } catch {}
      drawingIdsRef.current = [];
    }
    if (effectiveBars.length === 0) return;

    const latestBar = effectiveBars[effectiveBars.length - 1];
    const latestTs = latestBar.timestamp;

    const addLocked = (
      type: string,
      anchors: Array<{ time: number; price: number }>,
      props?: Record<string, unknown>
    ) => {
      try {
        const created = chart.drawings.add(type, {
          anchors,
          ...(props ? { props } : {}),
        });
        if (created) {
          chart.drawings.lock(created.id, true);
          drawingIdsRef.current.push(created.id);
        }
      } catch {}
    };

    if (toggles.showPatterns && detectedStructuralPatterns.length > 0) {
      renderStructuralPatternsOnVela({
        patterns: detectedStructuralPatterns,
        focusedPatternId: detectedStructuralPatterns[0].id,
        latestTimestamp: latestTs,
        isDark,
        addDrawing: addLocked,
      });
    }

    if (toggles.showCandlesticks && chartCandleMarkers.length > 0) {
      for (const hit of chartCandleMarkers) {
        const b = effectiveBars[hit.barIndex];
        if (!b) continue;
        const price = hit.bias === 'BEARISH' ? b.high : b.low;
        const color =
          hit.bias === 'BULLISH' ? '#10B981' : hit.bias === 'BEARISH' ? '#EF4444' : '#F59E0B';
        addLocked('indus.deskEventMarker', [{ time: b.timestamp, price }], {
          badge: hit.label,
          title: `${hit.strength}%`,
          color,
        });
      }
      // Draw trigger/stop dashed lines for freshest recent candle hit (<=2 days ago)
      const freshest = recentCandles[0];
      if (freshest && freshest.daysAgo <= 2) {
        addLocked(
          'indus.dcfTargetLine',
          [{ time: latestTs, price: freshest.triggerPrice }],
          {
            label: `${freshest.label} Trigger ${formatInr(freshest.triggerPrice)}`,
            color: freshest.bias === 'BEARISH' ? '#EF4444' : '#10B981',
          }
        );
      }
    }

    if (toggles.showDcfLine && !isDerivativeChart && row.dcf && row.dcf.fairValuePerShare > 0) {
      addLocked(
        'indus.dcfTargetLine',
        [{ time: latestTs, price: row.dcf.fairValuePerShare }],
        {
          label: `DCF Fair ${formatInr(row.dcf.fairValuePerShare)} (${
            row.dcf.upsidePct >= 0 ? '+' : ''
          }${row.dcf.upsidePct.toFixed(0)}%)`,
          color: '#F59E0B',
        }
      );
    }

    const tfTech =
      techByTimeframe?.[chartTf]?.[ticker.toUpperCase()] ??
      (chartTf === '1D' ? row.tech : null);

    if (
      toggles.showCpr &&
      tfTech &&
      tfTech.cprPivot != null &&
      tfTech.cprTc != null &&
      tfTech.cprBc != null
    ) {
      addLocked('indus.dcfTargetLine', [{ time: latestTs, price: tfTech.cprTc }], {
        label: `CPR TC ${formatInr(tfTech.cprTc)}`,
        color: '#38BDF8',
      });
      addLocked('indus.dcfTargetLine', [{ time: latestTs, price: tfTech.cprPivot }], {
        label: `CPR P ${formatInr(tfTech.cprPivot)}`,
        color: '#F59E0B',
      });
      addLocked('indus.dcfTargetLine', [{ time: latestTs, price: tfTech.cprBc }], {
        label: `CPR BC ${formatInr(tfTech.cprBc)}`,
        color: '#38BDF8',
      });
    }

    if (toggles.showFib && effectiveBars.length >= 10) {
      let f382 = tfTech?.fib382 ?? null;
      let f500 = tfTech?.fib500 ?? null;
      let f618 = tfTech?.fib618 ?? null;
      if (f382 == null || f500 == null || f618 == null) {
        const win = effectiveBars.slice(-60);
        let hi = -Infinity;
        let lo = Infinity;
        for (const b of win) {
          if (b.high > hi) hi = b.high;
          if (b.low < lo) lo = b.low;
        }
        const span = hi - lo;
        if (span > 0) {
          f382 = hi - span * 0.382;
          f500 = hi - span * 0.5;
          f618 = hi - span * 0.618;
        }
      }
      if (f382 != null && f500 != null && f618 != null) {
        addLocked('indus.dcfTargetLine', [{ time: latestTs, price: f382 }], {
          label: `Fib 38.2% ${formatInr(f382)}`,
          color: '#A78BFA',
        });
        addLocked('indus.dcfTargetLine', [{ time: latestTs, price: f500 }], {
          label: `Fib 50.0% ${formatInr(f500)}`,
          color: '#8B5CF6',
        });
        addLocked('indus.dcfTargetLine', [{ time: latestTs, price: f618 }], {
          label: `Fib 61.8% ${formatInr(f618)}`,
          color: '#EC4899',
        });
      }
    }
  }, [
    effectiveBars,
    toggles.showPatterns,
    toggles.showCandlesticks,
    toggles.showDcfLine,
    toggles.showCpr,
    toggles.showFib,
    detectedStructuralPatterns,
    chartCandleMarkers,
    recentCandles,
    row.dcf,
    row.tech,
    techByTimeframe,
    chartTf,
    ticker,
    isDark,
  ]);

  const displayBar =
    hoveredBar ?? (effectiveBars.length > 0 ? effectiveBars[effectiveBars.length - 1] : null);
  const topCandle = recentCandles[0] ?? row.topCandle;
  const activeStopPrice =
    topCandle?.stopPrice ??
    detectedStructuralPatterns[0]?.stopLoss ??
    row.stage?.setup.stopLoss ??
    row.gfs?.stopLevel ??
    undefined;

  const isBfsi =
    Boolean(s.forensicProfile?.isBfsi) ||
    (s.sector ?? '').toLowerCase() === 'financial services';
  const bfsi = s.forensicProfile?.bfsiMetrics;
  const flags = s.forensicProfile?.activeRedFlags ?? [];

  const handleCopy = () => {
    navigator.clipboard?.writeText(ticker).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const toggleBoolKey = (
    key:
      | 'showMAs'
      | 'showVolume'
      | 'showRsi'
      | 'showMacd'
      | 'showSupertrend'
      | 'showBoll'
      | 'showGfs'
      | 'showPatterns'
      | 'showCandlesticks'
      | 'showDcfLine'
      | 'showVwap'
      | 'showIchimoku'
      | 'showAdx'
      | 'showSqueeze'
      | 'showStochRsi'
      | 'showObv'
      | 'showAtr'
      | 'showCpr'
      | 'showFib'
      | 'showDonchian'
  ) => {
    updateToggles((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <aside
      data-testid="screener-quickview-split-pane"
      className="bg-nv-surface border border-nv-border rounded-lg flex flex-col overflow-hidden h-full max-h-[calc(100vh-145px)]"
    >
      {/* Top Split Header with Prev/Next Row Navigation */}
      <div className="px-3 py-2 bg-nv-chrome border-b border-nv-border flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-mono text-sm font-bold text-nv-ink">{ticker}</span>
            <GradeBadge grade={s.vgmGrade} />
            {row.stage && (
              <span className="num font-mono text-[11px] text-nv-ink-2">
                {row.stage.stageShortBadge} · RS {row.stage.rsRating}
              </span>
            )}
            {row.sectorQuadrant && (
              <span
                className={`font-mono text-[10.5px] font-semibold ${
                  row.sectorQuadrant === 'LEADING'
                    ? 'text-nv-positive'
                    : row.sectorQuadrant === 'IMPROVING'
                    ? 'text-nv-info'
                    : row.sectorQuadrant === 'WEAKENING'
                    ? 'text-nv-accent'
                    : 'text-nv-negative'
                }`}
              >
                {row.sectorQuadrant}
              </span>
            )}
            <button
              type="button"
              onClick={handleCopy}
              title="Copy ticker"
              className="p-0.5 rounded text-nv-ink-muted hover:text-nv-ink cursor-pointer"
            >
              {copied ? (
                <Check className="w-3 h-3 text-nv-positive" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
            </button>
          </div>
          <div className="text-[11px] text-nv-ink-muted truncate">
            {s.name} · {getDisplaySector(s)} · {formatInrCr(s.marketCapCr)}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="inline-flex items-center bg-nv-canvas border border-nv-border rounded p-0.5 text-[11px] font-mono">
            <button
              type="button"
              disabled={!onPrevRow || rowIndex <= 0}
              onClick={onPrevRow}
              title="Previous stock (Arrow Up)"
              className="p-0.5 text-nv-ink-2 hover:text-nv-ink disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="num px-1.5 text-nv-ink-muted">
              {rowIndex + 1}/{totalRows}
            </span>
            <button
              type="button"
              disabled={!onNextRow || rowIndex >= totalRows - 1}
              onClick={onNextRow}
              title="Next stock (Arrow Down)"
              className="p-0.5 text-nv-ink-2 hover:text-nv-ink disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Quick View Split Panel"
            className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Price & Quick Action Strip */}
      <div className="px-3 py-1.5 border-b border-nv-border bg-nv-canvas/50 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-baseline gap-2 num font-mono">
          <span className="text-base font-bold text-nv-ink">{formatInr(s.cmp)}</span>
          <span
            className={`text-xs font-semibold ${
              s.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
            }`}
          >
            {formatSignedPct(s.change1dPct)}
          </span>
          <span className="text-[11px] text-nv-ink-subtle hidden sm:inline">
            Score <strong className="text-nv-accent">{row.threePillarScore}</strong>/99
          </span>
        </div>

        <div className="flex items-center gap-1 flex-wrap">
          {onToggleWatchlist && (
            <button
              type="button"
              onClick={() => onToggleWatchlist(ticker)}
              className={`inline-flex items-center gap-1 h-6.5 px-2 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                isWatchlisted
                  ? 'bg-nv-positive/15 border-nv-positive/40 text-nv-positive'
                  : 'bg-nv-surface border-nv-border text-nv-ink-2 hover:text-nv-ink'
              }`}
            >
              {isWatchlisted ? (
                <BookmarkCheck className="w-3 h-3" />
              ) : (
                <Bookmark className="w-3 h-3" />
              )}
              <span>{isWatchlisted ? 'Saved' : 'Watch'}</span>
            </button>
          )}
          {onOpenPositionSizer && (
            <button
              type="button"
              onClick={() => onOpenPositionSizer(ticker, activeStopPrice)}
              className="inline-flex items-center gap-1 h-6.5 px-2 rounded border border-nv-accent/35 bg-nv-accent/10 text-nv-accent hover:bg-nv-accent/20 text-[11px] font-medium cursor-pointer whitespace-nowrap"
            >
              <Calculator className="w-3 h-3" />
              <span>Size</span>
            </button>
          )}
          {onOpenChart && (
            <button
              type="button"
              onClick={() =>
                onOpenChart(
                  activeChartSymbol,
                  toggles.showGfs && !isDerivativeChart ? '__gfs_rsi_ls' : undefined,
                  !isDerivativeChart && detectedStructuralPatterns[0]
                    ? { enablePatterns: true, patternId: detectedStructuralPatterns[0].id }
                    : undefined
                )
              }
              className="inline-flex items-center gap-1 h-6.5 px-2 rounded border border-nv-info/35 bg-nv-info/10 text-nv-info hover:bg-nv-info/20 text-[11px] font-medium cursor-pointer whitespace-nowrap"
            >
              <CandlestickChart className="w-3 h-3" />
              <span>Full Chart</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onInspectStock(ticker)}
            className="inline-flex items-center gap-1 h-6.5 px-2 rounded border border-nv-border bg-nv-surface text-nv-ink-2 hover:text-nv-ink text-[11px] font-medium cursor-pointer whitespace-nowrap"
          >
            <Eye className="w-3 h-3" />
            <span>Dossier</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenReport(ticker)}
            title="Research Report"
            className="inline-flex items-center gap-1 h-6.5 px-2 rounded border border-nv-border bg-nv-surface text-nv-ink-2 hover:text-nv-ink text-[11px] font-medium cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Scrollable Split Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* F&O Spot | Near Fut | Next Fut | Options | Straddle Switcher */}
        {isFnoEligible && (
          <div className="bg-nv-canvas/80 border border-nv-border rounded-md px-2 py-1.5 flex flex-wrap items-center justify-between gap-2">
            <FnoQuickSwitchBar
              compact
              symbol={activeChartSymbol}
              spotPriceHint={s.cmp}
              onSelectSymbol={(nextSym) => setActiveContractSymbol(nextSym)}
            />
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setShowOiProfile((v) => !v)}
                className={`inline-flex items-center gap-1 h-6 px-2 rounded border text-[10px] font-mono cursor-pointer whitespace-nowrap transition-colors ${
                  showOiProfile
                    ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent font-semibold'
                    : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
                }`}
                title="Show horizontal Call & Put Open Interest profile per strike on the chart"
              >
                <Layers className="w-3 h-3 shrink-0" />
                <span>OI Profile</span>
                <span className="text-[9px] uppercase">{showOiProfile ? 'ON' : 'OFF'}</span>
              </button>
              {showOiProfile && (
                <>
                  <div className="inline-flex items-center bg-nv-surface border border-nv-border rounded p-0.5 text-[9.5px] font-mono">
                    {(
                      [
                        { id: 'TOTAL_OI', label: 'OI' },
                        { id: 'CHG_OI', label: 'ΔOI' },
                        { id: 'COMBINED', label: 'Mix' },
                        { id: 'NET_PUT_CALL', label: 'Net' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setOiProfileMode(m.id)}
                        className={`px-1.5 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                          oiProfileMode === m.id
                            ? 'bg-nv-accent text-white font-semibold'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowOiWriterRange((v) => !v)}
                    className={`inline-flex items-center h-6 px-1.5 rounded border text-[9.5px] font-mono cursor-pointer whitespace-nowrap ${
                      showOiWriterRange
                        ? 'bg-sky-500/15 border-sky-400/50 text-nv-info font-semibold'
                        : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
                    }`}
                    title="Shade Put S1 to Call R1 Writer Range Band on chart"
                  >
                    S1–R1
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setShowOiFlowSubPane((v) => !v)}
                className={`inline-flex items-center h-6 px-1.5 rounded border text-[9.5px] font-mono cursor-pointer whitespace-nowrap ${
                  showOiFlowSubPane
                    ? 'bg-emerald-500/15 border-emerald-500/50 text-nv-positive font-semibold'
                    : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
                }`}
                title="Toggle Option Chain OI Flow & PCR (%) sub-pane"
              >
                OI Flow
              </button>
              {isDerivativeChart && (
                <div className="text-[10.5px] font-mono text-nv-ink-muted num whitespace-nowrap">
                  <strong className="text-nv-accent">
                    {formatCompactFnoSymbolLabel(activeChartSymbol)}
                  </strong>
                  {activeDerivativeMeta?.lotSize ? (
                    <span> · Lot {activeDerivativeMeta.lotSize}</span>
                  ) : null}
                  {typeof activeDerivativeMeta?.basisAbs === 'number' &&
                  typeof activeDerivativeMeta?.basisPct === 'number' ? (
                    <span
                      className={
                        activeDerivativeMeta.basisAbs >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }
                    >
                      {' '}
                      · Basis {activeDerivativeMeta.basisAbs >= 0 ? '+' : ''}
                      ₹{activeDerivativeMeta.basisAbs.toFixed(1)} (
                      {activeDerivativeMeta.basisPct >= 0 ? '+' : ''}
                      {activeDerivativeMeta.basisPct.toFixed(2)}%)
                    </span>
                  ) : null}
                  {typeof activeDerivativeMeta?.currentOi === 'number' &&
                  activeDerivativeMeta.currentOi > 0 ? (
                    <span>
                      {' '}
                      · OI {(activeDerivativeMeta.currentOi / 100_000).toFixed(1)}L
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Context-Aware Vela Chart Toolbar */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10.5px]">
            <div className="flex items-center gap-1.5 font-mono text-nv-ink-muted min-w-0">
              {displayBar ? (
                <span className="truncate num">
                  <span className="text-nv-ink-subtle mr-1">
                    {chartTf} · {formatShortBarDate(displayBar.timestamp)}
                  </span>
                  O <strong className="text-nv-ink">{displayBar.open.toFixed(1)}</strong>{' '}
                  H <strong className="text-nv-positive">{displayBar.high.toFixed(1)}</strong>{' '}
                  L <strong className="text-nv-negative">{displayBar.low.toFixed(1)}</strong>{' '}
                  C <strong className="text-nv-ink">{displayBar.close.toFixed(1)}</strong>
                  {typeof displayBar.oi === 'number' && displayBar.oi > 0 && (
                    <>
                      {' '}
                      OI <strong className="text-amber-400">{(displayBar.oi / 100_000).toFixed(1)}L</strong>
                    </>
                  )}
                </span>
              ) : (
                <span>
                  {formatCompactFnoSymbolLabel(activeChartSymbol)} · {chartTf} Vela
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 flex-wrap shrink-0">
              <div
                data-testid="quickview-tf-selector"
                className="inline-flex items-center bg-nv-canvas border border-nv-border rounded p-0.5"
              >
                {tfChoices.map((tfOption) => (
                  <button
                    key={tfOption}
                    type="button"
                    data-testid={`qv-tf-${tfOption}`}
                    onClick={() => setChartTf(tfOption)}
                    className={`px-1.5 py-0.5 text-[10.5px] font-mono rounded cursor-pointer ${
                      chartTf === tfOption
                        ? 'bg-nv-accent text-white font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {tfOption}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  if (chartRef.current) focusViewport(chartRef.current, effectiveBars);
                }}
                title="Reset chart framing"
                className="p-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
              {chartTf === '1D' && (
                <div className="inline-flex items-center bg-nv-canvas border border-nv-border rounded p-0.5">
                  {(['3mo', '6mo', '1y', '2y'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRange(r)}
                      className={`px-1.5 py-0.5 text-[10.5px] font-mono rounded cursor-pointer ${
                        range === r
                          ? 'bg-nv-primary text-nv-on-primary font-semibold'
                          : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {r.toUpperCase()}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Interactive Context-Matched Indicator Strip + Custom Params Popover */}
          <div className="relative space-y-1.5">
            <div
              className="flex flex-wrap items-center gap-1"
              data-testid="quickview-indicator-toggles"
            >
              <button
                type="button"
                data-testid="quickview-customize-layers-btn"
                onClick={() => setShowLayerCustomizer((v) => !v)}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10.5px] font-mono cursor-pointer transition-colors ${
                  showLayerCustomizer
                    ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                    : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:text-nv-ink'
                }`}
                title="Add/remove indicators or change RSI / MA / BB / SuperTrend periods"
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>Layers</span>
              </button>

              {(
                [
                  {
                    key: 'showMAs',
                    label: toggles.maPeriods
                      ? `MA ${toggles.maPeriods[0]}/${toggles.maPeriods[1]}`
                      : 'MA 20/50/150/200',
                  },
                  { key: 'showGfs', label: loadingGfs ? 'GFS…' : 'GFS M/W/D' },
                  { key: 'showCandlesticks', label: 'Candles' },
                  { key: 'showPatterns', label: 'Chart Pat' },
                  {
                    key: 'showSupertrend',
                    label: `ST(${toggles.stPeriod ?? 10},${toggles.stMultiplier ?? 3})`,
                  },
                  { key: 'showBoll', label: `BB(${toggles.bbPeriod ?? 20})` },
                  { key: 'showRsi', label: `RSI(${toggles.rsiPeriod ?? 14})` },
                  { key: 'showMacd', label: 'MACD' },
                  { key: 'showVolume', label: 'Vol' },
                  { key: 'showDcfLine', label: 'DCF Fair' },
                  ...(toggles.showVwap ? [{ key: 'showVwap' as const, label: 'VWAP' }] : []),
                  ...(toggles.showCpr ? [{ key: 'showCpr' as const, label: 'CPR' }] : []),
                  ...(toggles.showFib ? [{ key: 'showFib' as const, label: 'Fib 38/50/61' }] : []),
                  ...(toggles.showDonchian
                    ? [{ key: 'showDonchian' as const, label: 'Donchian' }]
                    : []),
                  ...(toggles.showIchimoku
                    ? [{ key: 'showIchimoku' as const, label: 'Ichimoku' }]
                    : []),
                  ...(toggles.showAdx ? [{ key: 'showAdx' as const, label: 'ADX/DMI' }] : []),
                  ...(toggles.showSqueeze ? [{ key: 'showSqueeze' as const, label: 'Squeeze' }] : []),
                  ...(toggles.showStochRsi
                    ? [{ key: 'showStochRsi' as const, label: 'Stoch RSI' }]
                    : []),
                  ...(toggles.showObv ? [{ key: 'showObv' as const, label: 'OBV' }] : []),
                  ...(toggles.showAtr ? [{ key: 'showAtr' as const, label: 'ATR' }] : []),
                ] as const
              ).map((chip) => {
                const active = Boolean(toggles[chip.key]);
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => toggleBoolKey(chip.key)}
                    className={`px-1.5 py-0.5 rounded border text-[10.5px] font-mono cursor-pointer transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-nv-accent/15 border-nv-accent/45 text-nv-accent font-semibold'
                        : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            {showLayerCustomizer && (
              <div
                data-testid="quickview-layers-popover"
                className="bg-nv-chrome border border-nv-border-strong rounded-lg p-2.5 space-y-2 text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5 pb-1.5 border-b border-nv-border/60">
                  <span className="font-semibold text-nv-ink">
                    Chart Layers &amp; Indicator Parameters
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      data-testid="qv-only-rsi-btn"
                      onClick={() =>
                        updateToggles((prev) => ({
                          ...prev,
                          showMAs: false,
                          showVolume: false,
                          showMacd: false,
                          showSupertrend: false,
                          showBoll: false,
                          showGfs: false,
                          showDcfLine: false,
                          showVwap: false,
                          showCpr: false,
                          showFib: false,
                          showDonchian: false,
                          showIchimoku: false,
                          showAdx: false,
                          showSqueeze: false,
                          showStochRsi: false,
                          showObv: false,
                          showAtr: false,
                          showRsi: true,
                        }))
                      }
                      className="px-2 py-0.5 rounded bg-nv-info/12 border border-nv-info/35 text-nv-info font-mono text-[10px] cursor-pointer"
                      title="Hide extra overlays & keep only RSI (plus current Patterns/Candles if active)"
                    >
                      RSI Focus
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateToggles((prev) => ({
                          ...prev,
                          showMAs: false,
                          showVolume: false,
                          showRsi: false,
                          showMacd: false,
                          showSupertrend: false,
                          showBoll: false,
                          showGfs: false,
                          showPatterns: false,
                          showCandlesticks: false,
                          showDcfLine: false,
                          showVwap: false,
                          showCpr: false,
                          showFib: false,
                          showDonchian: false,
                          showIchimoku: false,
                          showAdx: false,
                          showSqueeze: false,
                          showStochRsi: false,
                          showObv: false,
                          showAtr: false,
                        }))
                      }
                      className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-ink font-mono text-[10px] cursor-pointer"
                    >
                      Clear All
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        saveQvLayersForKey(viewContextKey, null);
                        setToggles(velaIntent);
                      }}
                      className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-ink font-mono text-[10px] cursor-pointer"
                    >
                      Reset
                    </button>
                  </div>
                </div>

                {/* Extra Native Vela Overlays & Oscillators */}
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] font-mono text-nv-ink-subtle mr-1">More:</span>
                  {(
                    [
                      { key: 'showCpr', label: 'CPR Pivots' },
                      { key: 'showFib', label: 'Fib Levels' },
                      { key: 'showDonchian', label: 'Donchian' },
                      { key: 'showVwap', label: 'VWAP' },
                      { key: 'showIchimoku', label: 'Ichimoku' },
                      { key: 'showAdx', label: 'ADX / DMI' },
                      { key: 'showSqueeze', label: 'TTM Squeeze' },
                      { key: 'showStochRsi', label: 'Stoch RSI' },
                      { key: 'showObv', label: 'OBV' },
                      { key: 'showAtr', label: 'ATR (14)' },
                    ] as const
                  ).map((extra) => (
                    <button
                      key={extra.key}
                      type="button"
                      onClick={() => toggleBoolKey(extra.key)}
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                        toggles[extra.key]
                          ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                          : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      + {extra.label}
                    </button>
                  ))}
                </div>

                {/* Editable Indicator Period Inputs */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1 font-mono text-[10.5px]">
                  <label className="bg-nv-canvas border border-nv-border rounded px-2 py-1 flex items-center justify-between gap-1">
                    <span className="text-nv-ink-muted">RSI len</span>
                    <input
                      type="number"
                      min={2}
                      max={100}
                      value={toggles.rsiPeriod ?? 14}
                      onChange={(e) => {
                        const val = Math.max(2, Number(e.target.value) || 14);
                        updateToggles((prev) => ({ ...prev, rsiPeriod: val, showRsi: true }));
                      }}
                      className="w-11 bg-transparent text-right text-nv-ink font-semibold outline-none"
                    />
                  </label>
                  <label className="bg-nv-canvas border border-nv-border rounded px-2 py-1 flex items-center justify-between gap-1">
                    <span className="text-nv-ink-muted">BB len</span>
                    <input
                      type="number"
                      min={5}
                      max={100}
                      value={toggles.bbPeriod ?? 20}
                      onChange={(e) => {
                        const val = Math.max(5, Number(e.target.value) || 20);
                        updateToggles((prev) => ({ ...prev, bbPeriod: val, showBoll: true }));
                      }}
                      className="w-11 bg-transparent text-right text-nv-ink font-semibold outline-none"
                    />
                  </label>
                  <label className="bg-nv-canvas border border-nv-border rounded px-2 py-1 flex items-center justify-between gap-1">
                    <span className="text-nv-ink-muted">ST atr</span>
                    <input
                      type="number"
                      min={2}
                      max={50}
                      value={toggles.stPeriod ?? 10}
                      onChange={(e) => {
                        const val = Math.max(2, Number(e.target.value) || 10);
                        updateToggles((prev) => ({
                          ...prev,
                          stPeriod: val,
                          showSupertrend: true,
                        }));
                      }}
                      className="w-11 bg-transparent text-right text-nv-ink font-semibold outline-none"
                    />
                  </label>
                  <label className="bg-nv-canvas border border-nv-border rounded px-2 py-1 flex items-center justify-between gap-1">
                    <span className="text-nv-ink-muted">MA1 / MA2</span>
                    <input
                      type="number"
                      min={2}
                      max={300}
                      value={(toggles.maPeriods ?? [20, 50, 150, 200])[0]}
                      onChange={(e) => {
                        const p1 = Math.max(2, Number(e.target.value) || 20);
                        const cur = toggles.maPeriods ?? [20, 50, 150, 200];
                        updateToggles((prev) => ({
                          ...prev,
                          maPeriods: [p1, cur[1], cur[2], cur[3]],
                          showMAs: true,
                        }));
                      }}
                      className="w-11 bg-transparent text-right text-nv-ink font-semibold outline-none"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Embedded Vela Chart Host */}
        <div
          className="relative h-[330px] bg-nv-canvas border border-nv-border rounded-lg overflow-hidden"
          data-testid="quickview-split-vela-host"
        >
          <div ref={velaHostRef} className="w-full h-full" />
          {loadingBars && (
            <div className="absolute inset-0 bg-nv-canvas/65 backdrop-blur-[1px] flex items-center justify-center gap-2 text-xs text-nv-ink-muted pointer-events-none">
              <Loader2 className="w-4 h-4 animate-spin text-nv-info" />
              <span>
                Loading {formatCompactFnoSymbolLabel(activeChartSymbol)} ({chartTf})...
              </span>
            </div>
          )}
          {!loadingBars && effectiveBars.length === 0 && isDerivativeChart && (
            <div className="absolute inset-0 bg-nv-canvas/90 flex flex-col items-center justify-center p-4 text-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-400" />
              <div className="text-xs font-semibold text-nv-ink">
                Live Broker Required for {formatCompactFnoSymbolLabel(activeChartSymbol)}
              </div>
              <p className="text-[11px] text-nv-ink-muted max-w-xs leading-relaxed">
                {activeBarError ||
                  'Connect an active Fyers, Upstox, or Dhan session in Broker Settings to stream real F&O Futures & Options OHLCV + Open Interest candles.'}
              </p>
            </div>
          )}
        </div>

        {/* Active Rule Audit Matrix */}
        {row.ruleAudit.length > 0 && (
          <div className="bg-nv-canvas border border-nv-border rounded-lg p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-nv-ink flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-nv-accent" />
                Screener Match Audit ({presetName})
              </span>
              <span className="num font-mono text-nv-ink-muted">
                {row.matchedRulesCount}/{row.totalRulesCount} rules matched
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {row.ruleAudit.map(({ rule, passed, actualText }) => (
                <span
                  key={rule.id}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10.5px] font-mono ${
                    passed
                      ? 'bg-nv-positive/10 border-nv-positive/35 text-nv-positive'
                      : 'bg-nv-negative/10 border-nv-negative/35 text-nv-negative'
                  }`}
                >
                  <span>{passed ? '✓' : '×'}</span>
                  <span>{rule.label}</span>
                  <span className="opacity-80">({actualText})</span>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Quick View Metrics Mode Switcher: Focused Custom Params vs Full 3-Pillar Cards */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center bg-nv-canvas border border-nv-border rounded p-0.5 text-[10.5px] font-semibold">
              <button
                type="button"
                data-testid="qv-stats-mode-pillars"
                onClick={() => {
                  setStatsMode('PILLARS');
                  persistStats('PILLARS', syncStatsWithTable, customStatCols);
                }}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  statsMode === 'PILLARS'
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                3-Pillar Cards
              </button>
              <button
                type="button"
                data-testid="qv-stats-mode-custom"
                onClick={() => {
                  setStatsMode('CUSTOM');
                  persistStats('CUSTOM', syncStatsWithTable, customStatCols);
                }}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  statsMode === 'CUSTOM'
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Custom Params ({effectiveCustomStats.length})
              </button>
            </div>

            {statsMode === 'CUSTOM' && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const nextSync = !syncStatsWithTable;
                    setSyncStatsWithTable(nextSync);
                    persistStats('CUSTOM', nextSync, customStatCols);
                  }}
                  className={`px-2 py-0.5 rounded border text-[10.5px] font-mono cursor-pointer ${
                    syncStatsWithTable
                      ? 'bg-nv-info/15 border-nv-info/45 text-nv-info font-semibold'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  Sync Table
                </button>
                <button
                  type="button"
                  data-testid="qv-pick-stats-btn"
                  onClick={() => setShowStatPicker((v) => !v)}
                  className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas hover:text-nv-ink text-nv-ink-2 text-[10.5px] font-mono cursor-pointer"
                >
                  {showStatPicker ? 'Done' : '+ Pick Params'}
                </button>
              </div>
            )}
          </div>

          {statsMode === 'CUSTOM' && showStatPicker && (
            <div className="bg-nv-chrome border border-nv-border rounded-lg p-2 space-y-1.5">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="w-3 h-3 text-nv-ink-subtle absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={statSearch}
                    onChange={(e) => setStatSearch(e.target.value)}
                    placeholder="Pick exact metrics (e.g. Fwd P/E, RSI 14)..."
                    className="w-full h-6.5 pl-6 pr-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSyncStatsWithTable(false);
                    setCustomStatCols(['fwdPe']);
                    persistStats('CUSTOM', false, ['fwdPe']);
                  }}
                  className="px-2 h-6.5 rounded bg-nv-canvas border border-nv-border text-[10px] font-mono text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                >
                  Clear to 1
                </button>
              </div>
              <div className="max-h-36 overflow-y-auto flex flex-wrap gap-1">
                {filteredStatCatalog.map((col) => {
                  const candidateKey = makeScreenerColKey(
                    col.id,
                    col.supportsTimeframe ? chartTf : '1D'
                  );
                  const active = customStatCols.includes(candidateKey);
                  const hdr = formatScreenerColHeader(candidateKey);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => {
                        const nextCols = active
                          ? customStatCols.length > 1
                            ? customStatCols.filter((c) => c !== candidateKey)
                            : customStatCols
                          : [...customStatCols, candidateKey];
                        setSyncStatsWithTable(false);
                        setCustomStatCols(nextCols);
                        persistStats('CUSTOM', false, nextCols);
                      }}
                      className={`px-1.5 py-0.5 rounded border text-[10.5px] font-mono cursor-pointer ${
                        active
                          ? 'bg-nv-accent/15 border-nv-accent/45 text-nv-accent font-semibold'
                          : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}
                      {hdr.title}
                      {hdr.tfBadge ? ` [${hdr.tfBadge}]` : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {statsMode === 'CUSTOM' ? (
            <div
              data-testid="quickview-custom-params-grid"
              className="bg-nv-canvas border border-nv-border rounded-lg p-2.5 grid grid-cols-2 sm:grid-cols-3 gap-2"
            >
              {effectiveCustomStats.map((colKey) => {
                const { colId } = parseScreenerColKey(colKey);
                const def = COLUMN_DEF_BY_ID[colId];
                if (!def) return null;
                const hdr = formatScreenerColHeader(colKey);
                const cell = getScreenerCellDisplay(colKey, row, techByTimeframe);
                return (
                  <div
                    key={colKey}
                    className="bg-nv-surface border border-nv-border/70 rounded px-2 py-1.5 relative group"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] text-nv-ink-subtle font-mono truncate">
                        {hdr.title}
                        {hdr.tfBadge && (
                          <span className="ml-1 text-nv-accent font-semibold">
                            [{hdr.tfBadge}]
                          </span>
                        )}
                      </span>
                      {!syncStatsWithTable && effectiveCustomStats.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const nextCols = customStatCols.filter((c) => c !== colKey);
                            setCustomStatCols(nextCols);
                            persistStats('CUSTOM', false, nextCols);
                          }}
                          className="opacity-0 group-hover:opacity-100 text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                          title={`Hide ${hdr.title}`}
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>
                    <div
                      className={`text-xs font-mono num font-semibold mt-0.5 truncate ${
                        cell.toneClass ?? 'text-nv-ink'
                      }`}
                    >
                      {cell.primary}
                    </div>
                    {cell.secondary && (
                      <div className="text-[10px] text-nv-ink-muted font-mono truncate">
                        {cell.secondary}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5">
          {/* Pillar 1: Fundamentals */}
          <div className="bg-nv-canvas border border-nv-border rounded-lg p-2.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-info font-mono">
                [F] Pillar 1 · Fundamentals &amp; Cash Flow
              </span>
              <span className="num font-mono text-[11px] font-bold text-nv-info">
                {row.fundamentalScore}/99
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2 text-[11px] font-mono num">
              <div>
                <span className="text-nv-ink-subtle block text-[10px]">Fwd P/E</span>
                <strong className="text-nv-ink">
                  {s.fwdPe > 0 ? `${s.fwdPe.toFixed(1)}x` : '—'}
                </strong>
              </div>
              <div>
                <span className="text-nv-ink-subtle block text-[10px]">
                  {isBfsi ? 'P/ABV · P/B' : 'EV/EBITDA'}
                </span>
                <strong className="text-nv-ink">
                  {isBfsi
                    ? bfsi?.pAbv
                      ? `${bfsi.pAbv.toFixed(2)}x`
                      : s.pbRatio > 0
                      ? `${s.pbRatio.toFixed(2)}x`
                      : '—'
                    : s.evEbitda > 0
                    ? `${s.evEbitda.toFixed(1)}x`
                    : '—'}
                </strong>
              </div>
              <div>
                <span className="text-nv-ink-subtle block text-[10px]">ROE / ROCE</span>
                <strong className="text-nv-ink">
                  {s.roePct.toFixed(1)}% / {s.rocePct.toFixed(1)}%
                </strong>
              </div>
              <div>
                <span className="text-nv-ink-subtle block text-[10px]">
                  {s.patCagr3yPct !== 0 ? '3Y PAT' : 'EPS Gr'}
                </span>
                <strong
                  className={
                    (s.patCagr3yPct || s.epsGrowthPct) >= 15
                      ? 'text-nv-positive'
                      : (s.patCagr3yPct || s.epsGrowthPct) < 0
                      ? 'text-nv-negative'
                      : 'text-nv-ink'
                  }
                >
                  {formatSignedPct(s.patCagr3yPct !== 0 ? s.patCagr3yPct : s.epsGrowthPct, 1)}
                </strong>
              </div>
            </div>
            {isBfsi && bfsi && (
              <div className="pt-1 border-t border-nv-border/50 flex flex-wrap gap-x-3 gap-y-0.5 text-[10.5px] font-mono text-nv-ink-muted num">
                <span>NIM {bfsi.nimPct.toFixed(2)}%</span>
                {bfsi.casaRatioPct != null && <span>CASA {bfsi.casaRatioPct.toFixed(1)}%</span>}
                <span>GNPA {bfsi.gnpaPct.toFixed(2)}%</span>
                <span>CAR {bfsi.carPct.toFixed(1)}%</span>
              </div>
            )}
          </div>

          {/* Pillar 2: Technicals, Oscillators, Candlesticks & GFS */}
          {(() => {
            const tfTech =
              techByTimeframe?.[chartTf]?.[ticker.toUpperCase()] ??
              (chartTf === '1D' ? row.tech : null);
            return (
              <div className="bg-nv-canvas border border-nv-border rounded-lg p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-300 font-mono">
                    [T] Pillar 2 · {chartTf} Price Action, Oscillators &amp; Candles
                  </span>
                  <span className="num font-mono text-[11px] font-bold text-cyan-600 dark:text-cyan-300">
                    {row.technicalScore}/99
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2 text-[11px] font-mono num">
                  <div>
                    <span className="text-nv-ink-subtle block text-[10px]">50D / 200D</span>
                    <strong className="text-nv-ink">
                      {s.above50Dma ? '✓' : '×'} / {s.above200Dma ? '✓' : '×'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-nv-ink-subtle block text-[10px]">RSI 14 / ADX</span>
                    <strong className="text-nv-ink">
                      {tfTech?.rsi14 != null
                        ? tfTech.rsi14.toFixed(1)
                        : chartTf === '1D' && row.gfs?.rsiD != null
                        ? row.gfs.rsiD.toFixed(1)
                        : '—'}{' '}
                      / {tfTech?.adx14 != null ? tfTech.adx14.toFixed(0) : '—'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-nv-ink-subtle block text-[10px]">TV Rating ({chartTf})</span>
                    <strong
                      className={
                        tfTech?.techRating.includes('BUY')
                          ? 'text-nv-positive'
                          : tfTech?.techRating.includes('SELL')
                          ? 'text-nv-negative'
                          : 'text-nv-ink-muted'
                      }
                    >
                      {tfTech?.techRating ?? (chartTf === '1D' ? '—' : `Scan ${chartTf}`)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-nv-ink-subtle block text-[10px]">Deliv / RVol</span>
                    <strong className="text-nv-ink">
                      {s.deliveryPct.toFixed(0)}% ·{' '}
                      {tfTech?.volRatio20d != null ? `${tfTech.volRatio20d.toFixed(1)}x` : '—'}
                    </strong>
                  </div>
                </div>

                {/* Compact TradingView-Style Oscillator Matrix for active chart timeframe */}
                {tfTech && (
                  <div
                    data-testid="quickview-oscillator-matrix"
                    className="pt-1.5 border-t border-nv-border/50 grid grid-cols-4 gap-x-2 gap-y-1 text-[10.5px] font-mono num"
                  >
                    <div>
                      <span className="text-nv-ink-subtle">Stoch </span>
                      <strong className="text-nv-ink">
                        {tfTech.stochK != null ? tfTech.stochK.toFixed(1) : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-nv-ink-subtle">CCI </span>
                      <strong className="text-nv-ink">
                        {tfTech.cci20 != null ? tfTech.cci20.toFixed(0) : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-nv-ink-subtle">MFI </span>
                      <strong className="text-nv-ink">
                        {tfTech.mfi14 != null ? tfTech.mfi14.toFixed(1) : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-nv-ink-subtle">CMF </span>
                      <strong
                        className={
                          tfTech.cmf20 != null && tfTech.cmf20 >= 0
                            ? 'text-nv-positive'
                            : tfTech.cmf20 != null
                            ? 'text-nv-negative'
                            : 'text-nv-ink-muted'
                        }
                      >
                        {tfTech.cmf20 != null
                          ? `${tfTech.cmf20 >= 0 ? '+' : ''}${tfTech.cmf20.toFixed(2)}`
                          : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-nv-ink-subtle">W%R </span>
                      <strong className="text-nv-ink">
                        {tfTech.williamsR != null ? tfTech.williamsR.toFixed(0) : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-nv-ink-subtle">ROC </span>
                      <strong
                        className={
                          tfTech.roc12 != null && tfTech.roc12 >= 0
                            ? 'text-nv-positive'
                            : tfTech.roc12 != null
                            ? 'text-nv-negative'
                            : 'text-nv-ink-muted'
                        }
                      >
                        {tfTech.roc12 != null ? formatSignedPct(tfTech.roc12, 1) : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-nv-ink-subtle">MA </span>
                      <strong className={tfTech.maScore >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                        {tfTech.maScore > 0 ? `+${tfTech.maScore}` : tfTech.maScore}
                      </strong>
                    </div>
                    <div>
                      <span className="text-nv-ink-subtle">Osc </span>
                      <strong className={tfTech.oscScore >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                        {tfTech.oscScore > 0 ? `+${tfTech.oscScore}` : tfTech.oscScore}
                      </strong>
                    </div>
                    <div>
                      <span className="text-nv-ink-subtle">CPR </span>
                      <strong
                        className={
                          tfTech.cprPosition === 'ABOVE_TC'
                            ? 'text-nv-positive'
                            : tfTech.cprPosition === 'BELOW_BC'
                            ? 'text-nv-negative'
                            : 'text-nv-accent'
                        }
                      >
                        {tfTech.cprPosition === 'ABOVE_TC'
                          ? '>TC'
                          : tfTech.cprPosition === 'BELOW_BC'
                          ? '<BC'
                          : tfTech.cprPosition === 'INSIDE_CPR'
                          ? 'In'
                          : '—'}
                        {tfTech.cprWidthPct != null ? ` ${tfTech.cprWidthPct.toFixed(1)}%` : ''}
                      </strong>
                    </div>
                    <div>
                      <span className="text-nv-ink-subtle">Fib </span>
                      <strong
                        className={
                          tfTech.fibZone === 'GOLDEN_POCKET'
                            ? 'text-nv-accent'
                            : tfTech.fibZone === 'ABOVE_HIGH'
                            ? 'text-nv-positive'
                            : 'text-nv-ink'
                        }
                      >
                        {tfTech.fibRetracementPct != null
                          ? `${tfTech.fibRetracementPct.toFixed(0)}%`
                          : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-nv-ink-subtle">Donch </span>
                      <strong className="text-nv-ink">
                        {tfTech.donchianPosPct != null ? `${tfTech.donchianPosPct.toFixed(0)}%` : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-nv-ink-subtle">OBV </span>
                      <strong
                        className={
                          tfTech.obvTrend === 'BREAKOUT_HIGH' || tfTech.obvTrend === 'RISING'
                            ? 'text-nv-positive'
                            : tfTech.obvTrend === 'FALLING'
                            ? 'text-nv-negative'
                            : 'text-nv-ink-muted'
                        }
                      >
                        {tfTech.obvTrend === 'BREAKOUT_HIGH'
                          ? 'Break'
                          : tfTech.obvTrend === 'RISING'
                          ? 'Up'
                          : tfTech.obvTrend === 'FALLING'
                          ? 'Down'
                          : '—'}
                      </strong>
                    </div>
                  </div>
                )}

                {recentCandles.length > 0 && (
              <div className="pt-1 border-t border-nv-border/50 flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
                <span className="text-nv-ink-subtle">Candles:</span>
                {recentCandles.slice(0, 3).map((c) => (
                  <span
                    key={`${c.id}_${c.barIndex}`}
                    className={`px-1.5 py-0.5 rounded border ${
                      c.bias === 'BULLISH'
                        ? 'bg-nv-positive/10 border-nv-positive/35 text-nv-positive'
                        : c.bias === 'BEARISH'
                        ? 'bg-nv-negative/10 border-nv-negative/35 text-nv-negative'
                        : 'bg-nv-accent/10 border-nv-accent/35 text-nv-accent'
                    }`}
                  >
                    {c.label} ({c.daysAgo === 0 ? 'Today' : `${c.daysAgo}d`} · {c.strength}%)
                  </span>
                ))}
              </div>
            )}

            {(gfsEval?.snapshot || row.gfs) && (
              <div className="pt-1 border-t border-nv-border/50 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono num">
                <span className="text-nv-ink-muted">
                  GFS M/W/D RSI:{' '}
                  <strong className="text-nv-ink">
                    {(gfsEval?.snapshot?.rsiM ?? row.gfs?.rsiM)?.toFixed(1) ?? '—'}
                  </strong>{' '}
                  /{' '}
                  <strong className="text-nv-ink">
                    {(gfsEval?.snapshot?.rsiW ?? row.gfs?.rsiW)?.toFixed(1) ?? '—'}
                  </strong>{' '}
                  /{' '}
                  <strong className="text-nv-ink">
                    {(gfsEval?.snapshot?.rsiD ?? row.gfs?.rsiD)?.toFixed(1) ?? '—'}
                  </strong>
                </span>
                <span className="text-nv-accent font-semibold">
                  {gfsEval?.snapshot?.setupStage ?? row.gfs?.setupStage}
                </span>
              </div>
            )}
          </div>
            );
          })()}

          {/* Pillar 3: Proprietary Intelligence */}
          <div className="bg-nv-canvas border border-nv-border rounded-lg p-2.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-accent font-mono">
                [I] Pillar 3 · Custom Desk Intelligence
              </span>
              <span className="num font-mono text-[11px] font-bold text-nv-accent">
                {row.intelligenceScore}/99
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2 text-[11px] font-mono num">
              <div>
                <span className="text-nv-ink-subtle block text-[10px]">V / G / M</span>
                <strong className="text-nv-ink">
                  {row.vScore?.toFixed(0) ?? '—'}/{row.gScore?.toFixed(0) ?? '—'}/
                  {row.mScore?.toFixed(0) ?? '—'}
                </strong>
              </div>
              <div>
                <span className="text-nv-ink-subtle block text-[10px]">DCF Fair</span>
                <strong
                  className={
                    row.dcf && row.dcf.upsidePct >= 15
                      ? 'text-nv-positive'
                      : row.dcf && row.dcf.upsidePct < -10
                      ? 'text-nv-negative'
                      : 'text-nv-ink'
                  }
                >
                  {row.dcf ? formatInr(row.dcf.fairValuePerShare) : '—'}
                  {row.dcf
                    ? ` (${row.dcf.upsidePct >= 0 ? '+' : ''}${row.dcf.upsidePct.toFixed(0)}%)`
                    : ''}
                </strong>
              </div>
              <div>
                <span className="text-nv-ink-subtle block text-[10px]">Piotroski</span>
                <strong className="text-nv-ink">{formatPiotroskiScore(row.piotroski)}</strong>
              </div>
              <div>
                <span className="text-nv-ink-subtle block text-[10px]">Conviction</span>
                <strong className="text-nv-ink">
                  {row.conviction ? `${row.conviction.convictionScore}/100` : '—'}
                </strong>
              </div>
            </div>
            <div className="pt-1 border-t border-nv-border/50 flex flex-wrap items-center gap-2 text-[10.5px] font-mono">
              {flags.length > 0 ? (
                <span className="inline-flex items-center gap-1 text-nv-negative font-semibold">
                  <AlertTriangle className="w-3 h-3" />
                  {flags.map((f) => f.label).join(' · ')}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-nv-positive">
                  <ShieldCheck className="w-3 h-3" />
                  Clean Accounting · Pledge {s.promoterPledgePct.toFixed(1)}%
                </span>
              )}
              {row.dcf && (
                <span className="text-nv-ink-subtle num">
                  · Bear {formatInr(row.dcf.bearValue)} / Bull {formatInr(row.dcf.bullValue)}
                </span>
              )}
            </div>
          </div>
        </div>
          )}
        </div>
      </div>
    </aside>
  );
};
