import React, { useMemo, useState } from 'react';
import { ResponsiveContainer, Tooltip, Treemap } from 'recharts';
import { ArrowDownRight, ArrowUpRight, Grid3X3 } from 'lucide-react';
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

function getTileFill(metric: HeatmapColorMetric, val: number): string {
  if (metric === 'RS') {
    if (val >= 85) return '#059669';
    if (val >= 70) return '#047857';
    if (val >= 55) return '#1e3a5f';
    if (val >= 40) return '#334155';
    if (val >= 25) return '#991b1b';
    return '#7f1d1d';
  }
  const scale = metric === '1D' ? 1 : metric === '1W' ? 2.2 : 4.5;
  const norm = val / scale;
  if (norm >= 3.0) return '#059669';
  if (norm >= 1.5) return '#047857';
  if (norm >= 0.4) return '#065f46';
  if (norm > -0.4) return '#1e293b';
  if (norm > -1.5) return '#7f1d1d';
  if (norm > -3.0) return '#991b1b';
  return '#b91c1c';
}

interface CustomCellProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  depth?: number;
  name?: string;
  ticker?: string;
  metricValue?: number;
  metric: HeatmapColorMetric;
  onInspectStock: (ticker: string) => void;
}

const TreemapTileCell: React.FC<CustomCellProps> = ({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  depth = 0,
  name,
  ticker,
  metricValue = 0,
  metric,
  onInspectStock,
}) => {
  if (width < 4 || height < 4) return null;

  // Depth 1 = Sector group border header
  if (depth === 1) {
    return (
      <g>
        <rect
          x={x}
          y={y}
          width={width}
          height={height}
          fill="transparent"
          stroke="#0f172a"
          strokeWidth={2}
        />
      </g>
    );
  }

  if (depth !== 2) return null;
  const sym = ticker || name || '';
  const fill = getTileFill(metric, metricValue);
  const showTicker = width >= 44 && height >= 24;
  const showMetric = width >= 52 && height >= 40;
  const tickerFontSize = width > 95 && height > 55 ? 12 : width > 68 ? 10 : 9;
  const maxChars = Math.max(3, Math.floor((width - 10) / (tickerFontSize * 0.64)));
  const displayTicker =
    sym.length > maxChars ? `${sym.slice(0, Math.max(2, maxChars - 1))}…` : sym;
  const formattedVal =
    metric === 'RS'
      ? `RS ${Math.round(metricValue)}`
      : `${metricValue >= 0 ? '+' : ''}${metricValue.toFixed(1)}%`;

  return (
    <g
      onClick={() => sym && onInspectStock(sym)}
      style={{ cursor: 'pointer' }}
    >
      <rect
        x={x + 0.5}
        y={y + 0.5}
        width={Math.max(1, width - 1)}
        height={Math.max(1, height - 1)}
        fill={fill}
        stroke="#0b1120"
        strokeWidth={1}
        rx={2}
      />
      {showTicker && (
        <text
          x={x + width / 2}
          y={y + height / 2 - (showMetric ? 6 : 0)}
          textAnchor="middle"
          dominantBaseline="central"
          fill="#f8fafc"
          fontSize={tickerFontSize}
          fontWeight={700}
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          {displayTicker}
        </text>
      )}
      {showMetric && (
        <text
          x={x + width / 2}
          y={y + height / 2 + 9}
          textAnchor="middle"
          dominantBaseline="central"
          fill="#e2e8f0"
          fontSize={10}
          fontWeight={600}
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          {formattedVal}
        </text>
      )}
    </g>
  );
};

export const StockHeatmapTreemapPanel: React.FC<StockHeatmapTreemapPanelProps> = ({
  stocks,
  analyses,
  onInspectStock,
}) => {
  const [universe, setUniverse] = useState<HeatmapUniverseScope>('FNO');
  const [metric, setMetric] = useState<HeatmapColorMetric>('1D');
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');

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

  const treemapInput = useMemo(
    () =>
      heatmap.groups.map((g) => ({
        name: g.name,
        children: g.children.map((c) => ({
          ...c,
          name: c.ticker,
        })),
      })),
    [heatmap.groups]
  );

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
        </div>

        <div className="flex items-center gap-3 text-[11px] font-mono">
          <span className="text-nv-positive">Adv {heatmap.advancers}</span>
          <span className="text-nv-negative">Dec {heatmap.decliners}</span>
          <span className="text-nv-ink-muted">Breadth {advPct}%</span>
        </div>
      </div>

      {/* Main Market-Cap Weighted Treemap */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
        <div className="flex items-center justify-between mb-2 text-[11px] text-nv-ink-muted">
          <span>
            Tile area = Market Cap (₹ Cr) · Grouped by NSE Sector · Click any tile to inspect stock
          </span>
          <span className="font-mono">{totalCount} stocks rendered</span>
        </div>

        <div className="h-[460px] w-full" data-testid="stock-heatmap-canvas">
          <ResponsiveContainer width="100%" height="100%">
            <Treemap
              data={treemapInput}
              dataKey="size"
              aspectRatio={4 / 3}
              stroke="#0f172a"
              isAnimationActive={false}
              content={<TreemapTileCell metric={metric} onInspectStock={onInspectStock} />}
            >
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || !payload.length) return null;
                  const node = payload[0]?.payload as StockHeatmapTile | undefined;
                  if (!node || !node.ticker) return null;
                  return (
                    <div className="bg-nv-surface border border-nv-border-strong rounded-md px-3 py-2 text-xs shadow-lg space-y-1">
                      <div className="flex items-center justify-between gap-4">
                        <span className="font-mono font-bold text-nv-ink">{node.ticker}</span>
                        <span className="font-mono text-nv-ink-muted">{node.stageShort}</span>
                      </div>
                      <div className="text-[11px] text-nv-ink-muted truncate max-w-[200px]">
                        {node.name} · {node.sector}
                      </div>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 pt-1 border-t border-nv-border font-mono text-[11px]">
                        <span className="text-nv-ink-muted">CMP</span>
                        <span className="text-right text-nv-ink">
                          ₹{node.cmp.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                        </span>
                        <span className="text-nv-ink-muted">1D / 1M</span>
                        <span
                          className={`text-right ${
                            node.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {node.change1dPct >= 0 ? '+' : ''}
                          {node.change1dPct}% / {node.change1mPct >= 0 ? '+' : ''}
                          {node.change1mPct}%
                        </span>
                        <span className="text-nv-ink-muted">RS Rating</span>
                        <span className="text-right text-nv-info">{node.rsRating}</span>
                        <span className="text-nv-ink-muted">MCap</span>
                        <span className="text-right text-nv-ink">
                          ₹{Math.round(node.size).toLocaleString('en-IN')} Cr
                        </span>
                      </div>
                    </div>
                  );
                }}
              />
            </Treemap>
          </ResponsiveContainer>
        </div>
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
