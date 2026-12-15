import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Grid3X3, RotateCcw } from 'lucide-react';
import type { StockRecord } from '../../types/market';
import type { StockStageAnalysis } from '../../utils/stageAnalysisEngine';
import {
  computeStockMarketTreemap,
  type HeatmapColorMetric,
  type HeatmapUniverseScope,
  type StockHeatmapTile,
} from '../../utils/phase5Engines';

interface StockHeatmapTreemapPanelProps {
  stocks: StockRecord[];
  analyses: Map<string, StockStageAnalysis>;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
}

type SizingMode = 'BALANCED' | 'RAW_MCAP';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface LayoutNode<T> extends Rect {
  item: T;
}

/**
 * Bruls-Huizing-van Wijk Squarified Treemap layout algorithm.
 * Produces near-square, non-overlapping tiles without Recharts SVG clipping quirks.
 */
function squarify<T>(
  items: Array<{ item: T; weight: number }>,
  bounds: Rect
): Array<LayoutNode<T>> {
  const valid = items
    .filter((i) => Number.isFinite(i.weight) && i.weight > 0)
    .sort((a, b) => b.weight - a.weight);
  if (valid.length === 0 || bounds.w <= 1 || bounds.h <= 1) return [];

  const totalWeight = valid.reduce((acc, i) => acc + i.weight, 0);
  const totalArea = bounds.w * bounds.h;
  const scaled = valid.map((i) => ({
    item: i.item,
    area: (i.weight / totalWeight) * totalArea,
  }));

  const out: Array<LayoutNode<T>> = [];

  const worstAspect = (row: Array<{ area: number }>, shortSide: number): number => {
    if (row.length === 0 || shortSide <= 0) return Infinity;
    const sum = row.reduce((a, r) => a + r.area, 0);
    let maxA = 0;
    let minA = Infinity;
    for (const r of row) {
      if (r.area > maxA) maxA = r.area;
      if (r.area < minA) minA = r.area;
    }
    const s2 = shortSide * shortSide;
    const sum2 = sum * sum;
    if (minA <= 0 || sum2 <= 0) return Infinity;
    return Math.max((s2 * maxA) / sum2, sum2 / (s2 * minA));
  };

  let curBounds = { ...bounds };
  let idx = 0;

  while (idx < scaled.length) {
    const shortSide = Math.min(curBounds.w, curBounds.h);
    const horizontalStrip = curBounds.w >= curBounds.h;
    const row: Array<{ item: T; area: number }> = [scaled[idx]];
    idx++;

    while (idx < scaled.length) {
      const candidate = scaled[idx];
      const curWorst = worstAspect(row, shortSide);
      const nextWorst = worstAspect([...row, candidate], shortSide);
      if (nextWorst <= curWorst) {
        row.push(candidate);
        idx++;
      } else {
        break;
      }
    }

    const rowArea = row.reduce((a, r) => a + r.area, 0);
    if (horizontalStrip) {
      const stripW = curBounds.h > 0 ? rowArea / curBounds.h : 0;
      let yOff = curBounds.y;
      for (const cell of row) {
        const cellH = stripW > 0 ? cell.area / stripW : 0;
        out.push({
          item: cell.item,
          x: curBounds.x,
          y: yOff,
          w: stripW,
          h: cellH,
        });
        yOff += cellH;
      }
      curBounds = {
        x: curBounds.x + stripW,
        y: curBounds.y,
        w: Math.max(0, curBounds.w - stripW),
        h: curBounds.h,
      };
    } else {
      const stripH = curBounds.w > 0 ? rowArea / curBounds.w : 0;
      let xOff = curBounds.x;
      for (const cell of row) {
        const cellW = stripH > 0 ? cell.area / stripH : 0;
        out.push({
          item: cell.item,
          x: xOff,
          y: curBounds.y,
          w: cellW,
          h: stripH,
        });
        xOff += cellW;
      }
      curBounds = {
        x: curBounds.x,
        y: curBounds.y + stripH,
        w: curBounds.w,
        h: Math.max(0, curBounds.h - stripH),
      };
    }
  }

  return out;
}

function getTileColors(metric: HeatmapColorMetric, val: number): {
  bg: string;
  text: string;
  sub: string;
} {
  if (metric === 'RS') {
    if (val >= 85) return { bg: '#059669', text: '#ffffff', sub: '#d1fae5' };
    if (val >= 70) return { bg: '#047857', text: '#f0fdf4', sub: '#a7f3d0' };
    if (val >= 55) return { bg: '#1d4ed8', text: '#eff6ff', sub: '#bfdbfe' };
    if (val >= 40) return { bg: '#334155', text: '#f1f5f9', sub: '#cbd5e1' };
    if (val >= 25) return { bg: '#991b1b', text: '#fef2f2', sub: '#fecaca' };
    return { bg: '#7f1d1d', text: '#ffffff', sub: '#fecaca' };
  }
  const scale = metric === '1D' ? 1 : metric === '1W' ? 2.2 : 4.5;
  const norm = val / scale;
  if (norm >= 3.0) return { bg: '#10b981', text: '#022c22', sub: '#064e3b' };
  if (norm >= 1.5) return { bg: '#059669', text: '#ffffff', sub: '#d1fae5' };
  if (norm >= 0.4) return { bg: '#065f46', text: '#ecfdf5', sub: '#a7f3d0' };
  if (norm > -0.4) return { bg: '#1e293b', text: '#e2e8f0', sub: '#94a3b8' };
  if (norm > -1.5) return { bg: '#7f1d1d', text: '#fef2f2', sub: '#fecaca' };
  if (norm > -3.0) return { bg: '#b91c1c', text: '#ffffff', sub: '#fee2e2' };
  return { bg: '#dc2626', text: '#ffffff', sub: '#fee2e2' };
}

export const StockHeatmapTreemapPanel: React.FC<StockHeatmapTreemapPanelProps> = ({
  stocks,
  analyses,
  onInspectStock,
}) => {
  const [universe, setUniverse] = useState<HeatmapUniverseScope>('FNO');
  const [metric, setMetric] = useState<HeatmapColorMetric>('1D');
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [sizingMode, setSizingMode] = useState<SizingMode>('BALANCED');
  const [hoveredTile, setHoveredTile] = useState<{
    tile: StockHeatmapTile;
    clientX: number;
    clientY: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 1120, h: 600 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 120) {
        setCanvasSize({ w: Math.floor(rect.width), h: Math.floor(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const allSectors = useMemo(() => {
    const set = new Set<string>();
    const full = computeStockMarketTreemap(stocks, analyses, { universe, metric });
    full.groups.forEach((g) => set.add(g.name));
    return Array.from(set).sort();
  }, [stocks, analyses, universe, metric]);

  const heatmap = useMemo(
    () =>
      computeStockMarketTreemap(stocks, analyses, {
        universe,
        metric,
        sectorFilter,
        maxStocks: universe === 'NIFTY500' ? 150 : 180,
      }),
    [stocks, analyses, universe, metric, sectorFilter]
  );

  const sectorLayouts = useMemo(() => {
    const weightOf = (mcap: number) =>
      sizingMode === 'BALANCED' ? Math.pow(Math.max(100, mcap), 0.58) : Math.max(100, mcap);

    const groupItems = heatmap.groups.map((g) => {
      const wSum = g.children.reduce((acc, c) => acc + weightOf(c.size), 0);
      const avgMetric =
        g.children.length > 0
          ? g.children.reduce((acc, c) => acc + c.metricValue, 0) / g.children.length
          : 0;
      return {
        item: { ...g, avgMetric },
        weight: wSum,
      };
    });

    const outer = squarify(groupItems, { x: 0, y: 0, w: canvasSize.w, h: canvasSize.h });

    return outer.map((secBox) => {
      const pad = 2;
      const showHeader = secBox.w >= 72 && secBox.h >= 46;
      const headerH = showHeader ? 20 : 0;
      const innerRect: Rect = {
        x: secBox.x + pad,
        y: secBox.y + headerH + (showHeader ? 1 : pad),
        w: Math.max(0, secBox.w - pad * 2),
        h: Math.max(0, secBox.h - headerH - pad * 2),
      };
      const stockNodes = squarify(
        secBox.item.children.map((c) => ({ item: c, weight: weightOf(c.size) })),
        innerRect
      );
      return {
        sector: secBox.item.name,
        avgMetric: secBox.item.avgMetric,
        count: secBox.item.children.length,
        showHeader,
        headerH,
        x: secBox.x,
        y: secBox.y,
        w: secBox.w,
        h: secBox.h,
        stocks: stockNodes,
      };
    });
  }, [heatmap.groups, canvasSize.w, canvasSize.h, sizingMode]);

  const totalCount = heatmap.flatTiles.length;
  const advPct = totalCount > 0 ? Math.round((heatmap.advancers / totalCount) * 100) : 0;

  return (
    <div className="space-y-3.5" data-testid="stock-heatmap-treemap-panel">
      {/* Controls & Breadth Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-nv-ink mr-1">
            <Grid3X3 className="w-3.5 h-3.5 text-nv-info" />
            <span>Market-Cap Stock Heatmap</span>
          </div>
          <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5">
            {(
              [
                { id: 'FNO', label: 'All F&O' },
                { id: 'NIFTY50', label: 'Nifty 50' },
                { id: 'NIFTY500', label: 'Nifty 500 (Top 150)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`heatmap-universe-${opt.id.toLowerCase()}`}
                onClick={() => {
                  setUniverse(opt.id);
                  setSectorFilter('ALL');
                }}
                className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer whitespace-nowrap shrink-0 ${
                  universe === opt.id
                    ? 'bg-nv-primary text-nv-on-primary font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5">
            {(
              [
                { id: '1D', label: '1D Move' },
                { id: '1W', label: '1W Move' },
                { id: '1M', label: '1M Move' },
                { id: 'RS', label: 'RS Rating' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                data-testid={`heatmap-metric-${m.id.toLowerCase()}`}
                onClick={() => setMetric(m.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer whitespace-nowrap shrink-0 ${
                  metric === m.id
                    ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5">
            {(
              [
                { id: 'BALANCED', label: 'Balanced Area' },
                { id: 'RAW_MCAP', label: 'Raw MCap' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSizingMode(s.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer whitespace-nowrap shrink-0 ${
                  sizingMode === s.id
                    ? 'bg-sky-500/20 text-sky-300 font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <select
            value={sectorFilter}
            onChange={(e) => setSectorFilter(e.target.value)}
            aria-label="Filter heatmap by sector"
            className="h-7 px-2 text-[11px] bg-nv-canvas border border-nv-border rounded text-nv-ink focus:outline-none focus:border-nv-border-strong"
          >
            <option value="ALL">All Sectors ({allSectors.length})</option>
            {allSectors.map((sec) => (
              <option key={sec} value={sec}>
                {sec}
              </option>
            ))}
          </select>

          {sectorFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setSectorFilter('ALL')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[11px] font-semibold cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              All Sectors
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px] font-mono">
          <span className="text-nv-positive">Adv {heatmap.advancers}</span>
          <span className="text-nv-negative">Dec {heatmap.decliners}</span>
          <span className="text-nv-ink-muted">Breadth {advPct}%</span>
        </div>
      </div>

      {/* Finviz / TradingView-Style Squarified Treemap */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-nv-ink-muted">
          <span>
            Click any <strong>Sector Header</strong> to zoom in · Click any stock tile to inspect ·{' '}
            {sizingMode === 'BALANCED' ? 'Balanced MCap scaling' : 'Raw MCap proportional'}
          </span>
          <div className="flex items-center gap-2 font-mono text-[10px]">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#dc2626]" /> &le;-3%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#7f1d1d]" /> -1%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#1e293b]" /> 0%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#065f46]" /> +1%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#10b981]" /> &ge;+3%
            </span>
            <span className="ml-2 text-nv-ink-2">{totalCount} stocks</span>
          </div>
        </div>

        <div
          ref={containerRef}
          onMouseLeave={() => setHoveredTile(null)}
          className="relative h-[600px] w-full rounded-md overflow-hidden bg-[#070b14] border border-slate-800 select-none"
          data-testid="stock-heatmap-canvas"
        >
          {sectorLayouts.map((sec) => (
            <div
              key={sec.sector}
              style={{
                left: sec.x,
                top: sec.y,
                width: sec.w,
                height: sec.h,
              }}
              className="absolute border border-slate-900 bg-[#0b1120] overflow-hidden"
            >
              {sec.showHeader && (
                <button
                  type="button"
                  onClick={() =>
                    setSectorFilter(sectorFilter === sec.sector ? 'ALL' : sec.sector)
                  }
                  title={`Click to ${sectorFilter === sec.sector ? 'show all sectors' : `zoom into ${sec.sector}`}`}
                  style={{ height: sec.headerH }}
                  className="w-full px-1.5 flex items-center justify-between bg-slate-900/95 hover:bg-slate-800 border-b border-slate-800 text-[10px] font-bold tracking-wide text-slate-200 cursor-pointer truncate"
                >
                  <span className="truncate uppercase">
                    {sec.sector}
                    {sec.w >= 145 ? ` (${sec.count})` : ''}
                  </span>
                  {sec.w >= 115 && (
                    <span
                      className={`font-mono shrink-0 ml-1 ${
                        metric === 'RS'
                          ? 'text-sky-400'
                          : sec.avgMetric >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {metric === 'RS'
                        ? `RS ${Math.round(sec.avgMetric)}`
                        : `${sec.avgMetric >= 0 ? '+' : ''}${sec.avgMetric.toFixed(1)}%`}
                    </span>
                  )}
                </button>
              )}

              {sec.stocks.map((node) => {
                const t = node.item;
                const colors = getTileColors(metric, t.metricValue);
                const innerX = node.x - sec.x;
                const innerY = node.y - sec.y;
                const showTicker = node.w >= 34 && node.h >= 20;
                const showMetric = node.w >= 42 && node.h >= 34;
                const showCmp = node.w >= 86 && node.h >= 54;
                const fontSize =
                  node.w >= 120 && node.h >= 72
                    ? 13
                    : node.w >= 80 && node.h >= 46
                    ? 11
                    : node.w >= 54
                    ? 10
                    : 8.5;
                const formattedVal =
                  metric === 'RS'
                    ? `RS ${Math.round(t.metricValue)}`
                    : `${t.metricValue >= 0 ? '+' : ''}${t.metricValue.toFixed(1)}%`;

                return (
                  <button
                    key={t.ticker}
                    type="button"
                    onClick={() => onInspectStock(t.ticker)}
                    onMouseEnter={(e) =>
                      setHoveredTile({
                        tile: t,
                        clientX: e.clientX,
                        clientY: e.clientY,
                      })
                    }
                    onMouseMove={(e) =>
                      setHoveredTile({
                        tile: t,
                        clientX: e.clientX,
                        clientY: e.clientY,
                      })
                    }
                    style={{
                      left: innerX + 0.75,
                      top: innerY + 0.75,
                      width: Math.max(1, node.w - 1.5),
                      height: Math.max(1, node.h - 1.5),
                      backgroundColor: colors.bg,
                      color: colors.text,
                    }}
                    className="absolute flex flex-col items-center justify-center text-center px-1 rounded-[2px] hover:ring-1 hover:ring-white/90 hover:z-10 transition-shadow cursor-pointer overflow-hidden leading-tight"
                  >
                    {showTicker && (
                      <span
                        style={{ fontSize }}
                        className="font-mono font-bold tracking-tight truncate max-w-full"
                      >
                        {t.ticker}
                      </span>
                    )}
                    {showMetric && (
                      <span
                        style={{ color: colors.sub, fontSize: Math.max(8.5, fontSize - 1.5) }}
                        className="font-mono font-semibold tabular-nums truncate max-w-full"
                      >
                        {formattedVal}
                      </span>
                    )}
                    {showCmp && (
                      <span
                        style={{ color: colors.sub }}
                        className="font-mono text-[9px] opacity-85 truncate max-w-full"
                      >
                        ₹{t.cmp.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Floating Tooltip */}
        {hoveredTile && (
          <div
            style={{
              left: Math.min(window.innerWidth - 250, hoveredTile.clientX + 14),
              top: Math.max(12, hoveredTile.clientY - 12),
            }}
            className="fixed z-50 pointer-events-none bg-nv-surface/95 backdrop-blur border border-nv-border-strong rounded-md px-3 py-2 text-xs shadow-2xl space-y-1 min-w-[210px]"
          >
            <div className="flex items-center justify-between gap-4">
              <span className="font-mono font-bold text-nv-ink">{hoveredTile.tile.ticker}</span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-nv-canvas text-nv-ink-muted">
                {hoveredTile.tile.stageShort}
              </span>
            </div>
            <div className="text-[11px] text-nv-ink-muted truncate max-w-[220px]">
              {hoveredTile.tile.name} · {hoveredTile.tile.sector}
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 pt-1 border-t border-nv-border font-mono text-[11px]">
              <span className="text-nv-ink-muted">CMP</span>
              <span className="text-right text-nv-ink">
                ₹{hoveredTile.tile.cmp.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
              </span>
              <span className="text-nv-ink-muted">1D / 1M</span>
              <span
                className={`text-right ${
                  hoveredTile.tile.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {hoveredTile.tile.change1dPct >= 0 ? '+' : ''}
                {hoveredTile.tile.change1dPct}% / {hoveredTile.tile.change1mPct >= 0 ? '+' : ''}
                {hoveredTile.tile.change1mPct}%
              </span>
              <span className="text-nv-ink-muted">RS Rating</span>
              <span className="text-right text-nv-info">{hoveredTile.tile.rsRating}</span>
              <span className="text-nv-ink-muted">MCap</span>
              <span className="text-right text-nv-ink">
                ₹{Math.round(hoveredTile.tile.size).toLocaleString('en-IN')} Cr
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Sector Summary + Heat Leaders / Laggards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-positive mb-2">
            <ArrowUpRight className="w-3.5 h-3.5" />
            <span>Top Heat Leaders ({metric})</span>
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {heatmap.topGainers.map((t) => (
              <button
                key={t.ticker}
                type="button"
                onClick={() => onInspectStock(t.ticker)}
                className="bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded px-2 py-1.5 text-left cursor-pointer"
              >
                <div className="font-mono text-[11px] font-bold text-nv-ink truncate">{t.ticker}</div>
                <div className="font-mono text-[11px] font-semibold text-nv-positive mt-0.5">
                  {metric === 'RS' ? `RS ${t.rsRating}` : `+${t.metricValue.toFixed(1)}%`}
                </div>
                <div className="text-[10px] text-nv-ink-subtle truncate">{t.sector}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-negative mb-2">
            <ArrowDownRight className="w-3.5 h-3.5" />
            <span>Weakest Laggards ({metric})</span>
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {heatmap.topLosers.map((t) => (
              <button
                key={t.ticker}
                type="button"
                onClick={() => onInspectStock(t.ticker)}
                className="bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded px-2 py-1.5 text-left cursor-pointer"
              >
                <div className="font-mono text-[11px] font-bold text-nv-ink truncate">{t.ticker}</div>
                <div className="font-mono text-[11px] font-semibold text-nv-negative mt-0.5">
                  {metric === 'RS' ? `RS ${t.rsRating}` : `${t.metricValue.toFixed(1)}%`}
                </div>
                <div className="text-[10px] text-nv-ink-subtle truncate">{t.sector}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
