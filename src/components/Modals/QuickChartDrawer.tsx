import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Vela,
  type IndicatorHandle,
  type MarketDataFeed,
  type OHLCV as VelaBar,
} from '@luxalgo/vela';
import {
  Bookmark,
  BookmarkCheck,
  Calculator,
  CandlestickChart,
  Check,
  Copy,
  Eye,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import type { ChartOhlcvBar, StockRecord } from '../../types/market';
import type { StockStageAnalysis } from '../../utils/stageAnalysisEngine';
import {
  detectStructuralChartPatterns,
  type StructuralChartPattern,
  type StructuralPatternType,
} from '../../utils/chartPatternEngine';
import {
  buildPipelineItemFromPattern,
  formatPatternAgeShort,
  formatPatternDateShort,
  makePipelineKey,
  usePatternPipeline,
} from '../../utils/patternPipeline';
import { formatInr, formatInrCr, formatSignedPct } from '../../utils/analytics';
import { getDisplaySector } from '../../utils/stockDisplay';
import { registerInstitutionalVelaExtensions } from '../Charts/velaExtensions';
import { renderStructuralPatternsOnVela } from '../Charts/velaPatternRenderer';
import { GradeBadge, SectorBadge } from '../ui/Badges';

export interface QuickChartOpenOptions {
  patternId?: string;
  patternType?: StructuralPatternType;
  patternLabel?: string;
}

interface QuickChartDrawerProps {
  stock: StockRecord | null;
  stageAnalysis?: StockStageAnalysis | null;
  selectedPattern?: QuickChartOpenOptions | null;
  isDark?: boolean;
  isWatchlisted?: boolean;
  onClose: () => void;
  onToggleWatchlist?: (ticker: string) => void;
  onOpenSupercharts?: (
    ticker: string,
    strategyId?: string,
    options?: { enablePatterns?: boolean; patternId?: string }
  ) => void;
  onOpenPositionSizer?: (ticker: string, stopPrice?: number) => void;
  onInspectFull?: (ticker: string) => void;
}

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

function computePatternViewportStartIndex(
  pattern: StructuralChartPattern,
  totalBars: number
): number | null {
  if (totalBars < 30) return null;
  let minIdx = totalBars - 1;
  for (const line of pattern.lines) {
    for (const pt of line.points) {
      if (typeof pt.barIndex === 'number' && pt.barIndex >= 0) {
        minIdx = Math.min(minIdx, pt.barIndex);
      }
    }
  }
  for (const z of pattern.zones ?? []) {
    if (z.kind === 'RECT') {
      minIdx = Math.min(minIdx, z.start.barIndex, z.end.barIndex);
    } else if (z.kind === 'BAND') {
      for (const pt of [...z.upper, ...z.lower]) {
        minIdx = Math.min(minIdx, pt.barIndex);
      }
    } else if (z.kind === 'POLYGON') {
      for (const pt of z.points) {
        minIdx = Math.min(minIdx, pt.barIndex);
      }
    }
  }
  for (const a of pattern.anchors ?? []) {
    if (typeof a.barIndex === 'number' && a.barIndex >= 0) {
      minIdx = Math.min(minIdx, a.barIndex);
    }
  }
  const padded = Math.max(0, minIdx - 14);
  if (padded <= 12 || totalBars - padded < 28) return null;
  return padded;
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

export const QuickChartDrawer: React.FC<QuickChartDrawerProps> = ({
  stock,
  stageAnalysis,
  selectedPattern = null,
  isDark = true,
  isWatchlisted = false,
  onClose,
  onToggleWatchlist,
  onOpenSupercharts,
  onOpenPositionSizer,
  onInspectFull,
}) => {
  const hasSelectedPattern = Boolean(
    selectedPattern?.patternId || selectedPattern?.patternType
  );
  const [range, setRange] = useState<'3mo' | '6mo' | '1y' | '2y'>('1y');
  const [showMAs, setShowMAs] = useState<boolean>(() => !hasSelectedPattern);
  const [loading, setLoading] = useState(false);
  const [loadedData, setLoadedData] = useState<{
    ticker: string;
    range: string;
    bars: ChartOhlcvBar[];
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [hoveredBar, setHoveredBar] = useState<ChartOhlcvBar | null>(null);
  const { items: pipelineItems, toggleItem: togglePipelineItem } = usePatternPipeline();

  const velaContainerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<Vela | null>(null);
  const barsRef = useRef<ChartOhlcvBar[]>([]);
  const maIndicatorRef = useRef<IndicatorHandle | null>(null);
  const patternDrawingIdsRef = useRef<string[]>([]);

  // Reset to 1Y and clean pattern-focused view when opening a new ticker/pattern
  useEffect(() => {
    if (!stock?.ticker) return;
    setRange('1y');
    setShowMAs(!Boolean(selectedPattern?.patternId || selectedPattern?.patternType));
  }, [stock?.ticker, selectedPattern?.patternId, selectedPattern?.patternType]);

  // Fetch full daily OHLCV candlesticks
  useEffect(() => {
    const ticker = stock?.ticker;
    if (!ticker) return;
    const controller = new AbortController();
    const requestedTicker = ticker;
    const requestedRange = range;
    setLoading(true);
    setHoveredBar(null);

    fetch(
      `/api/charts/ohlcv?symbol=${encodeURIComponent(requestedTicker)}&interval=1d&range=${encodeURIComponent(requestedRange)}&includeNifty=0`,
      { signal: controller.signal }
    )
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as {
          bars?: ChartOhlcvBar[];
        };
        if (!res.ok || !Array.isArray(json.bars)) {
          setLoadedData({ ticker: requestedTicker, range: requestedRange, bars: [] });
          return;
        }
        setLoadedData({
          ticker: requestedTicker,
          range: requestedRange,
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
          setLoadedData({ ticker: requestedTicker, range: requestedRange, bars: [] });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [stock?.ticker, range]);

  // Escape key closes drawer
  useEffect(() => {
    if (!stock) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stock, onClose]);

  const effectiveBars = useMemo<ChartOhlcvBar[]>(() => {
    if (!stock) return [];
    if (
      loadedData &&
      loadedData.ticker === stock.ticker &&
      loadedData.range === range &&
      loadedData.bars.length > 0
    ) {
      return loadedData.bars;
    }
    const hist =
      stock.priceHistory ??
      stock.priceHistory12m?.map((m) => ({ date: m.month, close: m.close })) ??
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
  }, [loadedData, range, stock]);

  // Match strictly ONLY the selected pattern (never concurrent patterns)
  const matchedPattern = useMemo<StructuralChartPattern | null>(() => {
    if (!hasSelectedPattern || effectiveBars.length < 25) return null;
    const detected = detectStructuralChartPatterns(effectiveBars);
    if (detected.length === 0) return null;
    if (selectedPattern?.patternId) {
      const exact = detected.find((p) => p.id === selectedPattern.patternId);
      if (exact) return exact;
    }
    if (selectedPattern?.patternType) {
      const byType = detected.find(
        (p) => p.patternType === selectedPattern.patternType
      );
      if (byType) return byType;
    }
    return null;
  }, [hasSelectedPattern, selectedPattern, effectiveBars]);

  barsRef.current = effectiveBars;

  const focusChartViewport = useCallback(
    (chart: Vela, dataBars: ChartOhlcvBar[], pattern: StructuralChartPattern | null) => {
      if (dataBars.length === 0) return;
      if (pattern) {
        const startIdx = computePatternViewportStartIndex(pattern, dataBars.length);
        if (startIdx !== null) {
          const fromTs = dataBars[startIdx].timestamp;
          const toTs = dataBars[dataBars.length - 1].timestamp;
          try {
            chart.setVisibleRange({ from: fromTs, to: toTs });
            return;
          } catch {
            // Fall through to ALL preset
          }
        }
      }
      chart.setVisibleRangePreset('ALL');
    },
    []
  );

  // Mount miniature Vela candlesticks chart whenever the drawer opens
  const ticker = stock?.ticker ?? null;
  useEffect(() => {
    if (!ticker) return;
    const el = velaContainerRef.current;
    if (!el) return;

    registerInstitutionalVelaExtensions();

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
      setHoveredBar(
        curBars.length > 0 ? curBars[curBars.length - 1] : null
      );
    });

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      offCrosshair();
      ro.disconnect();
      if (patternDrawingIdsRef.current.length > 0) {
        try {
          chart.drawings.removeMany(patternDrawingIdsRef.current);
        } catch {}
        patternDrawingIdsRef.current = [];
      }
      if (maIndicatorRef.current) {
        try {
          maIndicatorRef.current.remove();
        } catch {}
        maIndicatorRef.current = null;
      }
      chart.destroy();
      chartRef.current = null;
    };
  }, [ticker]);

  // Sync theme on open chart
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setTheme(isDark ? 'dark' : 'light');
  }, [isDark]);

  // Sync OHLCV bars into Vela + frame viewport
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !ticker) return;
    barsRef.current = effectiveBars;
    setHoveredBar(
      effectiveBars.length > 0 ? effectiveBars[effectiveBars.length - 1] : null
    );

    void chart
      .setMarket({ symbol: ticker, timeframe: '1d', force: true } as Parameters<
        typeof chart.setMarket
      >[0])
      .then(() => {
        if (chartRef.current === chart) {
          focusChartViewport(chart, effectiveBars, matchedPattern);
        }
      })
      .catch(() => {});
  }, [ticker, effectiveBars, matchedPattern, focusChartViewport]);

  // Toggle optional 20/50/150 DMAs cleanly via Vela native indicator
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !ticker) return;

    if (!showMAs) {
      if (maIndicatorRef.current) {
        maIndicatorRef.current.remove();
        maIndicatorRef.current = null;
      }
      return;
    }

    if (!maIndicatorRef.current) {
      maIndicatorRef.current = chart.addNativeIndicator('indus.MA', {
        inputs: {
          p1: 20,
          p2: 50,
          p3: 150,
          p4: 0,
        },
      });
    }
  }, [ticker, showMAs]);

  // Render strictly ONLY the selected pattern on the miniature Vela candlesticks chart
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    if (patternDrawingIdsRef.current.length > 0) {
      chart.drawings.removeMany(patternDrawingIdsRef.current);
      patternDrawingIdsRef.current = [];
    }

    if (!matchedPattern || effectiveBars.length === 0) return;

    const latestTs = effectiveBars[effectiveBars.length - 1].timestamp;
    renderStructuralPatternsOnVela({
      patterns: [matchedPattern],
      focusedPatternId: matchedPattern.id,
      latestTimestamp: latestTs,
      isDark,
      addDrawing: (type, anchors, props) => {
        const created = chart.drawings.add(type, {
          anchors,
          ...(props ? { props } : {}),
        });
        if (created) {
          chart.drawings.lock(created.id, true);
          patternDrawingIdsRef.current.push(created.id);
        }
      },
    });
  }, [matchedPattern, effectiveBars, isDark]);

  if (!stock) return null;

  const displayBar =
    hoveredBar ??
    (effectiveBars.length > 0 ? effectiveBars[effectiveBars.length - 1] : null);

  const handleCopy = () => {
    navigator.clipboard?.writeText(stock.ticker).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex justify-end"
      onClick={onClose}
      data-testid="quick-chart-drawer"
    >
      <div
        className="w-full max-w-[680px] h-full bg-nv-surface border-l border-nv-border-strong shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-nv-border bg-nv-chrome flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-base font-bold text-nv-ink">
                {stock.ticker}
              </span>
              <GradeBadge grade={stock.vgmGrade} />
              <SectorBadge sector={getDisplaySector(stock)} />
              {stageAnalysis && (
                <span className="px-1.5 py-0.5 text-[10.5px] font-mono font-semibold rounded bg-nv-positive/15 text-nv-positive border border-nv-positive/35">
                  {stageAnalysis.stageShortBadge} · RS {stageAnalysis.rsRating}
                </span>
              )}
              <button
                type="button"
                onClick={handleCopy}
                title="Copy NSE ticker"
                className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-nv-positive" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <div className="text-[11px] text-nv-ink-muted truncate mt-0.5">
              {stock.name} · MCap {formatInrCr(stock.marketCapCr)}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick chart"
            className="p-1.5 rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Price + Key Action Strip */}
        <div className="px-4 py-2.5 border-b border-nv-border bg-nv-canvas/60 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <span className="font-mono text-xl font-bold text-nv-ink">
              {formatInr(stock.cmp)}
            </span>
            <span
              className={`font-mono text-xs font-semibold ${
                stock.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
              }`}
            >
              {formatSignedPct(stock.change1dPct)}
            </span>
            <span className="text-[11px] text-nv-ink-muted font-mono">
              52W: {formatInr(stock.low52w)} – {formatInr(stock.high52w)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onToggleWatchlist && (
              <button
                type="button"
                onClick={() => onToggleWatchlist(stock.ticker)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border cursor-pointer ${
                  isWatchlisted
                    ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                    : 'bg-nv-surface text-nv-ink-2 border-nv-border hover:text-nv-ink'
                }`}
              >
                {isWatchlisted ? (
                  <BookmarkCheck className="w-3.5 h-3.5" />
                ) : (
                  <Bookmark className="w-3.5 h-3.5" />
                )}
                <span>{isWatchlisted ? 'Watchlisted' : 'Watchlist'}</span>
              </button>
            )}
            {onOpenPositionSizer && (
              <button
                type="button"
                onClick={() =>
                  onOpenPositionSizer(
                    stock.ticker,
                    matchedPattern?.stopLoss ?? stageAnalysis?.setup.stopLoss
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-nv-accent/40 bg-nv-accent/15 text-nv-accent hover:bg-nv-accent/25 cursor-pointer"
              >
                <Calculator className="w-3.5 h-3.5" />
                <span>Size It</span>
              </button>
            )}
            {onOpenSupercharts && (
              <button
                type="button"
                onClick={() => {
                  const targetPatternId =
                    matchedPattern?.id ?? selectedPattern?.patternId;
                  onOpenSupercharts(
                    stock.ticker,
                    undefined,
                    targetPatternId
                      ? { enablePatterns: true, patternId: targetPatternId }
                      : undefined
                  );
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-nv-info/40 bg-nv-info/15 text-nv-info hover:bg-nv-info/25 cursor-pointer"
              >
                <CandlestickChart className="w-3.5 h-3.5" />
                <span>Supercharts</span>
              </button>
            )}
            {onInspectFull && (
              <button
                type="button"
                onClick={() => {
                  onInspectFull(stock.ticker);
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-nv-border bg-nv-surface text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Full Dossier</span>
              </button>
            )}
          </div>
        </div>

        {/* Miniature Vela Candlesticks Chart Area */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {/* Selected Single-Pattern Callout Bar */}
          {hasSelectedPattern && (
            <div
              data-testid="quick-chart-pattern-banner"
              className="px-3 py-2 rounded-lg border border-nv-border bg-nv-canvas flex flex-wrap items-center justify-between gap-2"
            >
              {matchedPattern ? (
                <>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Sparkles className="w-3.5 h-3.5 text-nv-info shrink-0" />
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                        matchedPattern.polarity === 'BEARISH'
                          ? 'bg-nv-negative/12 border-nv-negative/35 text-nv-negative'
                          : 'bg-nv-info/15 border-nv-info/40 text-nv-info'
                      }`}
                    >
                      {matchedPattern.label}
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-nv-surface border border-nv-border text-nv-ink-2">
                      {matchedPattern.status === 'BREAKOUT'
                        ? 'BREAKOUT'
                        : matchedPattern.status === 'NEAR_PIVOT'
                          ? 'NEAR PIVOT'
                          : 'FORMING'}{' '}
                      · {matchedPattern.confidence}%
                    </span>
                    {matchedPattern.formedAtTs && (
                      <span
                        data-testid="quick-chart-pattern-formed"
                        className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-nv-surface border border-nv-border text-nv-ink-muted"
                        title={`Pattern formed on ${formatPatternDateShort(matchedPattern.formedAtTs)}`}
                      >
                        {matchedPattern.startedAtTs
                          ? `${formatPatternDateShort(matchedPattern.startedAtTs)} → `
                          : ''}
                        {matchedPattern.status === 'BREAKOUT' ? 'Breakout' : 'Formed'}{' '}
                        <strong className="text-nv-ink">
                          {formatPatternDateShort(matchedPattern.formedAtTs)}
                        </strong>{' '}
                        ({formatPatternAgeShort(matchedPattern.formedDaysAgo, matchedPattern.formedBarsAgo)}) ·{' '}
                        {matchedPattern.durationBars}b
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-[11px] font-mono flex-wrap">
                    <span className="text-nv-ink-muted">
                      Pivot <strong className="text-nv-ink">{formatInr(matchedPattern.breakoutPrice)}</strong>
                    </span>
                    <span className="text-nv-ink-muted">
                      Target <strong className="text-nv-positive">{formatInr(matchedPattern.targetPrice)}</strong>
                    </span>
                    <span className="text-nv-ink-muted">
                      Stop <strong className="text-nv-negative">{formatInr(matchedPattern.stopLoss)}</strong>
                    </span>
                    <span className="text-nv-ink-muted">
                      R:R <strong className="text-nv-ink">{matchedPattern.rrRatio.toFixed(1)}x</strong>
                    </span>
                    {(() => {
                      const targetKey = makePipelineKey(stock.ticker, matchedPattern.id);
                      const inPipeline = pipelineItems.some((item) => item.key === targetKey);
                      return (
                        <button
                          type="button"
                          data-testid="quick-chart-pipeline-btn"
                          onClick={() =>
                            togglePipelineItem(
                              buildPipelineItemFromPattern({
                                ticker: stock.ticker,
                                cmp: stock.cmp,
                                pattern: matchedPattern,
                              })
                            )
                          }
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-sans font-semibold border cursor-pointer transition-colors ${
                            inPipeline
                              ? 'bg-nv-positive/15 border-nv-positive/40 text-nv-positive'
                              : 'bg-nv-surface border-nv-border text-nv-ink-2 hover:text-nv-ink hover:border-nv-border-strong'
                          }`}
                        >
                          {inPipeline ? (
                            <>
                              <Check className="w-3 h-3" /> In Pipeline
                            </>
                          ) : (
                            <>
                              <Plus className="w-3 h-3" /> + Pipeline
                            </>
                          )}
                        </button>
                      );
                    })()}
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between w-full gap-2 text-[11px]">
                  <span className="text-nv-ink-muted">
                    {loading
                      ? `Loading ${selectedPattern?.patternLabel ?? 'pattern'} structure...`
                      : `${selectedPattern?.patternLabel ?? 'Selected pattern'} requires the 1Y daily window to draw full geometry.`}
                  </span>
                  {range !== '1y' && !loading && (
                    <button
                      type="button"
                      onClick={() => setRange('1y')}
                      className="px-2 py-0.5 rounded bg-nv-primary text-nv-on-primary font-semibold cursor-pointer"
                    >
                      Switch to 1Y
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Toolbar: OHLC readout + MA toggle + Reset + Range */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-[11px] font-mono text-nv-ink-muted min-w-0">
              {displayBar ? (
                <span className="truncate">
                  <span className="text-nv-ink-subtle mr-1.5">
                    {formatShortBarDate(displayBar.timestamp)}
                  </span>
                  O <strong className="text-nv-ink">{displayBar.open.toFixed(1)}</strong>{' '}
                  H <strong className="text-nv-positive">{displayBar.high.toFixed(1)}</strong>{' '}
                  L <strong className="text-nv-negative">{displayBar.low.toFixed(1)}</strong>{' '}
                  C <strong className="text-nv-ink">{displayBar.close.toFixed(1)}</strong>
                </span>
              ) : (
                <span>1D Vela Candlesticks</span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowMAs((v) => !v)}
                className={`px-2 py-0.5 text-[10.5px] font-mono rounded border cursor-pointer ${
                  showMAs
                    ? 'bg-nv-accent/15 border-nv-accent/40 text-nv-accent font-semibold'
                    : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                }`}
                title="Toggle 20 / 50 / 150 Moving Averages"
              >
                MAs 20/50/150
              </button>

              <button
                type="button"
                onClick={() => {
                  if (chartRef.current) {
                    focusChartViewport(
                      chartRef.current,
                      effectiveBars,
                      matchedPattern
                    );
                  }
                }}
                title="Reset chart framing"
                className="p-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>

              <div className="inline-flex items-center gap-0.5 bg-nv-canvas border border-nv-border rounded p-0.5">
                {(['3mo', '6mo', '1y', '2y'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRange(r)}
                    className={`px-2 py-0.5 text-[11px] font-mono rounded cursor-pointer ${
                      range === r
                        ? 'bg-nv-primary text-nv-on-primary font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {r.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Miniature Vela Canvas */}
          <div
            className="relative h-[340px] bg-nv-canvas border border-nv-border rounded-lg overflow-hidden"
            data-testid="quick-chart-vela-host"
          >
            <div ref={velaContainerRef} className="w-full h-full" />

            {loading && (
              <div className="absolute inset-0 bg-nv-canvas/65 backdrop-blur-[1px] flex items-center justify-center gap-2 text-xs text-nv-ink-muted pointer-events-none">
                <Loader2 className="w-4 h-4 animate-spin text-nv-info" />
                <span>Loading 1D Vela candlesticks...</span>
              </div>
            )}

            {!loading && effectiveBars.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-nv-ink-muted pointer-events-none">
                No daily OHLCV bars available. Open Supercharts for live intraday feed.
              </div>
            )}
          </div>

          {/* Moving Average & Actionable Trade Levels */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="bg-nv-canvas border border-nv-border rounded-lg px-3 py-2">
              <div className="text-[10px] uppercase text-nv-ink-subtle">50-DMA</div>
              <div className="font-mono text-xs font-bold text-nv-ink mt-0.5">
                {formatInr(stock.dma50)}
              </div>
              <div
                className={`text-[10px] font-mono ${
                  stock.above50Dma ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {stock.above50Dma ? 'Above 50D' : 'Below 50D'}
              </div>
            </div>
            <div className="bg-nv-canvas border border-nv-border rounded-lg px-3 py-2">
              <div className="text-[10px] uppercase text-nv-ink-subtle">200-DMA</div>
              <div className="font-mono text-xs font-bold text-nv-ink mt-0.5">
                {formatInr(stock.dma200)}
              </div>
              <div
                className={`text-[10px] font-mono ${
                  stock.above200Dma ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {stock.above200Dma ? 'Above 200D' : 'Below 200D'}
              </div>
            </div>
            <div className="bg-nv-canvas border border-nv-border rounded-lg px-3 py-2">
              <div className="text-[10px] uppercase text-nv-ink-subtle">
                Delivery %
              </div>
              <div className="font-mono text-xs font-bold text-nv-ink mt-0.5">
                {stock.deliveryPct.toFixed(1)}%
              </div>
              <div className="text-[10px] font-mono text-nv-ink-muted">
                RSI {stock.swingRsi14 ? Math.round(stock.swingRsi14) : '—'}
              </div>
            </div>
            <div className="bg-nv-canvas border border-nv-border rounded-lg px-3 py-2">
              <div className="text-[10px] uppercase text-nv-ink-subtle">
                1M / 3M / 1Y
              </div>
              <div className="font-mono text-[11px] font-bold text-nv-ink mt-0.5">
                {formatSignedPct(stock.change1mPct)} /{' '}
                {formatSignedPct(stock.change3mPct)}
              </div>
              <div className="text-[10px] font-mono text-nv-ink-muted">
                1Y: {formatSignedPct(stock.change1yPct ?? 0)}
              </div>
            </div>
          </div>

          {stageAnalysis && (
            <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-nv-ink">
                <span>
                  Actionable Execution Levels (
                  {stageAnalysis.setup.pattern ?? 'Structural'})
                </span>
                <span className="font-mono text-nv-accent">
                  {stageAnalysis.checklistPassed}/{stageAnalysis.checklistTotal}{' '}
                  Stage Checks
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2 text-[11px] font-mono">
                <div>
                  <span className="text-nv-ink-subtle block">Trigger</span>
                  <strong className="text-nv-ink">
                    {formatInr(stageAnalysis.setup.triggerPrice)}
                  </strong>
                </div>
                <div>
                  <span className="text-nv-ink-subtle block">Stop Loss</span>
                  <strong className="text-nv-negative">
                    {formatInr(stageAnalysis.setup.stopLoss)}
                  </strong>
                </div>
                <div>
                  <span className="text-nv-ink-subtle block">Risk %</span>
                  <strong className="text-nv-accent">
                    {stageAnalysis.setup.riskPct}%
                  </strong>
                </div>
                <div>
                  <span className="text-nv-ink-subtle block">2R Target</span>
                  <strong className="text-nv-positive">
                    {formatInr(stageAnalysis.setup.target2R)}
                  </strong>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
