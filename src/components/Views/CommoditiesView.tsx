import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  Flame,
  Layers,
  Plus,
  Search,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { McxFnoPanel } from '../Commodities/McxFnoPanel';
import type {
  CommodityCategory,
  CommodityTimeframe,
  CommodityTrendSignal,
  StockRecord,
  TapeInstrument,
} from '../../types/market';
import {
  buildRebasedCommoditySeries,
  compute52WeekPositionPct,
  formatCommoditySpot,
  getCommodityMarginImpactPanel,
  computeCommodityRrgMatrix,
} from '../../../server/engines/commodityEngine';
import { formatSignedPct } from '../../utils/analytics';
import { GradeBadge, SectorBadge } from '../ui/Badges';
import { Nifty500ExposureMatrix } from '../Commodities/Nifty500ExposureMatrix';

interface CommoditiesViewProps {
  commodities: TapeInstrument[];
  stocks: StockRecord[];
  onInspectStock: (ticker: string) => void;
  onOpenReport: (ticker: string) => void;
}

const CATEGORIES: readonly ('All' | CommodityCategory)[] = [
  'All',
  'Energy',
  'Base Metals',
  'Precious Metals',
  'Agri',
  'FX',
];

const SIGNALS: readonly ('All' | CommodityTrendSignal)[] = [
  'All',
  'BULLISH BREAKOUT',
  'RANGEBOUND',
  'COST RELIEF',
];

const TIMEFRAMES: readonly CommodityTimeframe[] = ['1M', '3M', '6M', '1Y'];

const OVERLAY_COLORS = ['#10B981', '#F59E0B', '#38BDF8'] as const;

const CATEGORY_STYLES: Record<CommodityCategory, string> = {
  Energy: 'bg-nv-accent/15 text-nv-accent border-nv-accent/35',
  'Base Metals': 'bg-nv-info/15 text-nv-info border-nv-info/35',
  'Precious Metals': 'bg-[#FACC15]/15 text-[#FACC15] border-[#FACC15]/35',
  Agri: 'bg-[#A3E635]/15 text-[#A3E635] border-[#A3E635]/35',
  FX: 'bg-[#A78BFA]/15 text-[#A78BFA] border-[#A78BFA]/35',
};

function getTrendSignalStyle(signal?: CommodityTrendSignal): string {
  if (signal === 'BULLISH BREAKOUT') {
    return 'bg-nv-positive/15 text-nv-positive border-nv-positive/35';
  }
  if (signal === 'COST RELIEF') {
    return 'bg-[#06B6D4]/15 text-[#22D3EE] border-[#06B6D4]/35';
  }
  return 'bg-nv-surface-2 text-nv-ink-2 border-nv-border-strong';
}

export const CommoditiesView: React.FC<CommoditiesViewProps> = ({
  commodities,
  stocks,
  onInspectStock,
  onOpenReport,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'All' | CommodityCategory>('All');
  const [signalFilter, setSignalFilter] = useState<'All' | CommodityTrendSignal>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [timeframe, setTimeframe] = useState<CommodityTimeframe>('3M');
  const [showMomentumBars, setShowMomentumBars] = useState<boolean>(true);

  const [selectedCommodityId, setSelectedCommodityId] = useState<string>(() => {
    const preferred = commodities.find((c) => c.id === 'lme_zinc');
    return preferred?.id ?? commodities[0]?.id ?? 'brent_crude';
  });

  const [overlayIds, setOverlayIds] = useState<string[]>(() => {
    const defaults = ['lme_zinc', 'brent_crude', 'usd_inr'].filter((id) =>
      commodities.some((c) => c.id === id)
    );
    return defaults.length > 0 ? defaults : commodities.slice(0, 3).map((c) => c.id);
  });

  const [subTab, setSubTab] = useState<'OVERVIEW' | 'MCX_FNO' | 'RRG' | 'STRESS_TEST' | 'MACRO_POLICY'>('OVERVIEW');
  const [stressCommodityId, setStressCommodityId] = useState<string>(() => commodities[0]?.id ?? 'brent_crude');
  const [shockPct, setShockPct] = useState<number>(5);

  const rrgMatrix = useMemo(() => computeCommodityRrgMatrix(commodities), [commodities]);
  const stressCommodity = useMemo(
    () => commodities.find((c) => c.id === stressCommodityId) ?? commodities[0],
    [commodities, stressCommodityId]
  );
  const stressPanel = useMemo(
    () => (stressCommodity ? getCommodityMarginImpactPanel(stressCommodity, stocks) : null),
    [stressCommodity, stocks]
  );

  const summary = useMemo(() => {
    const breakouts = commodities.filter((c) => c.trendSignal === 'BULLISH BREAKOUT').length;
    const costRelief = commodities.filter((c) => c.trendSignal === 'COST RELIEF').length;
    const rangebound = commodities.length - breakouts - costRelief;
    const totalLinks = commodities.reduce(
      (sum, c) => sum + (c.marginSensitivities?.length ?? 0),
      0
    );
    return {
      total: commodities.length,
      breakouts,
      costRelief,
      rangebound,
      totalLinks,
    };
  }, [commodities]);

  const filteredCommodities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return commodities.filter((c) => {
      if (categoryFilter !== 'All' && c.category !== categoryFilter) return false;
      if (signalFilter !== 'All' && c.trendSignal !== signalFilter) return false;
      if (q.length > 0) {
        const hay = [
          c.label,
          c.symbol,
          c.category ?? '',
          c.secondaryQuote ?? '',
          ...c.impactSectors,
          ...c.beneficiaries,
          ...c.headwinds,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [commodities, categoryFilter, signalFilter, searchQuery]);

  const selectedCommodity = useMemo(
    () => commodities.find((c) => c.id === selectedCommodityId) ?? commodities[0],
    [commodities, selectedCommodityId]
  );

  const impactPanel = useMemo(
    () =>
      selectedCommodity
        ? getCommodityMarginImpactPanel(selectedCommodity, stocks)
        : null,
    [selectedCommodity, stocks]
  );

  const rebasedSeries = useMemo(
    () => buildRebasedCommoditySeries(commodities, overlayIds, timeframe),
    [commodities, overlayIds, timeframe]
  );

  const overlayCommodities = useMemo(
    () =>
      overlayIds
        .map((id) => commodities.find((c) => c.id === id))
        .filter((c): c is TapeInstrument => Boolean(c)),
    [commodities, overlayIds]
  );

  const momentumCompareData = useMemo(
    () =>
      filteredCommodities.map((c) => {
        const low52w = c.low52w ?? c.lastValue * 0.85;
        const high52w = c.high52w ?? c.lastValue * 1.1;
        return {
          id: c.id,
          symbol: c.symbol,
          label: c.label,
          change1mPct: Number(c.change1mPct.toFixed(1)),
          changeYtdPct: Number((c.changeYtdPct ?? 0).toFixed(1)),
          pos52wPct: compute52WeekPositionPct(c.lastValue, low52w, high52w),
        };
      }),
    [filteredCommodities]
  );

  const marginSensitivityBars = useMemo(() => {
    if (!impactPanel) return [];
    const tw = impactPanel.beneficiaries.map((b) => ({
      ticker: b.ticker,
      companyName: b.companyName,
      sector: b.sector,
      bps: Math.abs(b.ebitdaBpsPer5PctMove),
      direction: 'TAILWIND' as const,
    }));
    const hw = impactPanel.headwinds.map((h) => ({
      ticker: h.ticker,
      companyName: h.companyName,
      sector: h.sector,
      bps: -Math.abs(h.ebitdaBpsPer5PctMove),
      direction: 'HEADWIND' as const,
    }));
    return [...tw, ...hw].sort((a, b) => b.bps - a.bps);
  }, [impactPanel]);

  const handleToggleOverlay = (id: string) => {
    setOverlayIds((prev) => {
      if (prev.includes(id)) {
        // Keep at least 1 series on the chart
        if (prev.length === 1) return prev;
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 3) {
        // Replace oldest overlay so user smoothly overlays up to 3 commodities
        return [...prev.slice(1), id];
      }
      return [...prev, id];
    });
  };

  return (
    <div className="space-y-3.5" data-testid="commodities-view">
      {/* Institutional Top Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
            Tracked Benchmarks
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="num text-lg font-bold text-nv-ink">{summary.total}</span>
            <span className="text-[11px] text-nv-ink-muted">Energy · Metals · Agri · FX</span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
            Bullish Breakouts
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="num text-lg font-bold text-nv-positive">{summary.breakouts}</span>
            <span className="text-[11px] text-nv-ink-muted">Upstream &amp; FX tailwinds</span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
            Cost Relief Benchmarks
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="num text-lg font-bold text-[#22D3EE]">{summary.costRelief}</span>
            <span className="text-[11px] text-nv-ink-muted">Brent &amp; HRC Steel easing</span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
            Nifty 500 Margin Links
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <span className="num text-lg font-bold text-nv-accent">{summary.totalLinks}</span>
            <span className="text-[11px] text-nv-ink-muted">EBITDA bps / 5% move</span>
          </div>
        </div>
      </div>

      {/* Sub-Tab Navigation */}
      <div className="flex items-center gap-1.5 border-b border-nv-border pb-2.5 overflow-x-auto">
        {(
          [
            ['OVERVIEW', 'Live Spot & Margin Matrix'],
            ['MCX_FNO', 'MCX F&O Desk (12)'],
            ['RRG', 'Commodity RRG Rotation Matrix'],
            ['STRESS_TEST', 'What-If EBITDA Stress Test'],
            ['MACRO_POLICY', 'Macro Policy & Strategy Linker'],
          ] as const
        ).map(([tab, label]) => (
          <button
            key={tab}
            type="button"
            onClick={() => setSubTab(tab)}
            className={`px-3 py-1.5 text-xs font-medium rounded border cursor-pointer whitespace-nowrap transition-colors ${
              subTab === tab
                ? 'bg-nv-accent text-nv-canvas border-nv-accent font-semibold'
                : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="space-y-4 mt-1">
        {subTab === 'OVERVIEW' && (
          <div className="space-y-3.5">
          {/* Multi-Commodity Rebased = 100 Trend Chart (Overlay up to 3) */}
          <section
            data-testid="commodity-rebased-chart"
            className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3"
          >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[13px] font-semibold text-nv-ink font-display flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-nv-accent" />
              Multi-Commodity Normalized Trend (Rebased = 100)
            </h2>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Overlay up to 3 commodities simultaneously across 1M / 3M / 6M / 1Y windows to spot relative input-cost divergence
            </p>
          </div>

          <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                data-testid={`commodity-tf-${tf.toLowerCase()}`}
                onClick={() => setTimeframe(tf)}
                className={`num px-2.5 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                  timeframe === tf
                    ? 'bg-nv-accent/15 text-nv-accent'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>
        </div>

        {/* Overlay Selector Strip */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] uppercase tracking-wider text-nv-ink-subtle font-semibold mr-1">
            Overlays ({overlayIds.length}/3):
          </span>
          {commodities.map((c) => {
            const idx = overlayIds.indexOf(c.id);
            const active = idx !== -1;
            const color = active ? OVERLAY_COLORS[idx] : undefined;
            const lastPt = rebasedSeries[rebasedSeries.length - 1];
            const rebasedEnd = active && lastPt ? Number(lastPt[c.id]) : null;
            const netPct = rebasedEnd !== null ? rebasedEnd - 100 : null;

            return (
              <button
                key={c.id}
                type="button"
                data-testid={`overlay-chip-${c.id}`}
                onClick={() => handleToggleOverlay(c.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-nv-surface-2 border-nv-border-strong text-nv-ink font-semibold'
                    : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {active ? (
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: color }}
                  />
                ) : (
                  <Plus className="w-3 h-3 text-nv-ink-subtle" />
                )}
                <span>{c.symbol}</span>
                {netPct !== null && (
                  <span
                    className={`num text-[11px] ${
                      netPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {netPct >= 0 ? '+' : ''}
                    {netPct.toFixed(1)}%
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Recharts LineChart */}
        <div className="h-[230px] w-full bg-nv-canvas border border-nv-border rounded-md p-2.5">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rebasedSeries} margin={{ top: 8, right: 16, left: 0, bottom: 2 }}>
              <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                minTickGap={28}
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                tickLine={false}
              />
              <YAxis
                width={46}
                domain={['auto', 'auto']}
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={false}
                tickLine={false}
              />
              <ReferenceLine y={100} stroke="var(--nv-border-strong)" strokeDasharray="4 4" />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'var(--nv-chart-tooltip-bg)',
                  borderColor: 'var(--nv-chart-tooltip-border)',
                  borderRadius: 6,
                  fontSize: 11,
                  fontFamily: 'JetBrains Mono, monospace',
                }}
                formatter={(value: unknown, name: unknown) => {
                  const num = Number(value);
                  const delta = num - 100;
                  const comm = commodities.find((c) => c.id === String(name));
                  return [
                    `${num.toFixed(1)} (${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%)`,
                    comm?.label ?? String(name),
                  ];
                }}
              />
              {overlayCommodities.map((c, idx) => (
                <Line
                  key={c.id}
                  type="monotone"
                  dataKey={c.id}
                  name={c.id}
                  stroke={OVERLAY_COLORS[idx]}
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Cross-Commodity 1M vs YTD Momentum & 52W Range Matrix */}
      {momentumCompareData.length > 0 && (
        <section className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-4 py-2 border-b border-nv-border bg-nv-chrome/70 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-3.5 h-3.5 text-nv-accent" />
              <h2 className="text-xs font-semibold text-nv-ink font-display">
                Cross-Commodity 1M vs. YTD Momentum Comparison
              </h2>
              <span className="text-[11px] text-nv-ink-subtle hidden sm:inline">
                Click any benchmark bar to inspect Nifty 500 margin sensitivity
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowMomentumBars((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-nv-ink-muted hover:text-nv-ink bg-nv-canvas border border-nv-border rounded cursor-pointer"
            >
              {showMomentumBars ? (
                <>
                  <ChevronUp className="w-3 h-3" /> Hide Visual
                </>
              ) : (
                <>
                  <ChevronDown className="w-3 h-3" /> Show Visual
                </>
              )}
            </button>
          </div>
          {showMomentumBars && (
            <div className="p-3.5">
              <div className="flex items-center justify-between mb-2 text-[11px] text-nv-ink-muted">
                <span>Spot Change (%) across {momentumCompareData.length} filtered benchmarks</span>
                <div className="flex items-center gap-3 font-mono text-[11px]">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-sm bg-[#38BDF8] inline-block" /> 1M %
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-sm bg-[#F59E0B] inline-block" /> YTD %
                  </span>
                </div>
              </div>
              <div className="h-[195px] w-full bg-nv-canvas border border-nv-border rounded-md p-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={momentumCompareData}
                    margin={{ top: 8, right: 12, left: -10, bottom: 4 }}
                  >
                    <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="symbol"
                      tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                      axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                      tickLine={false}
                      interval={0}
                    />
                    <YAxis
                      tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                      tickFormatter={(v) => `${v}%`}
                      axisLine={false}
                      tickLine={false}
                      width={44}
                    />
                    <ReferenceLine y={0} stroke="var(--nv-border-strong)" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--nv-chart-tooltip-bg)',
                        borderColor: 'var(--nv-chart-tooltip-border)',
                        borderRadius: 6,
                        fontSize: 11,
                        fontFamily: 'JetBrains Mono, monospace',
                      }}
                      formatter={(val: unknown, name: unknown) => [
                        `${Number(val) >= 0 ? '+' : ''}${Number(val).toFixed(1)}%`,
                        name === 'change1mPct' ? '1M Change' : 'YTD Change',
                      ]}
                      labelFormatter={(label, payload) => {
                        const p = payload?.[0]?.payload as (typeof momentumCompareData)[number] | undefined;
                        return p ? `${p.label} (52W Pos: ${p.pos52wPct}%)` : String(label);
                      }}
                    />
                    <Bar
                      dataKey="change1mPct"
                      name="change1mPct"
                      fill="#38BDF8"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={18}
                      isAnimationActive={false}
                      onClick={(data) => {
                        const p = data as unknown as { id?: string };
                        if (p?.id) setSelectedCommodityId(p.id);
                      }}
                      className="cursor-pointer"
                    />
                    <Bar
                      dataKey="changeYtdPct"
                      name="changeYtdPct"
                      fill="#F59E0B"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={18}
                      isAnimationActive={false}
                      onClick={(data) => {
                        const p = data as unknown as { id?: string };
                        if (p?.id) setSelectedCommodityId(p.id);
                      }}
                      className="cursor-pointer"
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Filterable Institutional Commodity Matrix Table */}
      <section className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-nv-border flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Category Pills */}
            <div className="flex flex-wrap items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  data-testid={`commodity-cat-${cat.toLowerCase().replace(/[^a-z]/g, '-')}`}
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-2.5 py-1 text-[11px] rounded transition-colors cursor-pointer whitespace-nowrap ${
                    categoryFilter === cat
                      ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* Signal Pills */}
            <div className="flex flex-wrap items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {SIGNALS.map((sig) => (
                <button
                  key={sig}
                  type="button"
                  data-testid={`commodity-sig-${sig.toLowerCase().replace(/[^a-z]/g, '-')}`}
                  onClick={() => setSignalFilter(sig)}
                  className={`px-2 py-1 text-[11px] font-mono rounded transition-colors cursor-pointer whitespace-nowrap ${
                    signalFilter === sig
                      ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {sig}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter commodity or ticker..."
              aria-label="Filter commodities"
              className="w-full h-8 pl-8 pr-3 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded text-xs text-nv-ink placeholder-nv-ink-subtle focus:outline-none"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs" data-testid="commodity-matrix-table">
            <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
              <tr>
                <th className="text-left px-4 py-2.5 font-medium whitespace-nowrap">
                  Commodity / Benchmark
                </th>
                <th className="text-center px-2.5 py-2.5 font-medium whitespace-nowrap">
                  Category
                </th>
                <th className="text-right px-3 py-2.5 font-medium whitespace-nowrap">
                  Spot Price
                </th>
                <th className="text-right px-2.5 py-2.5 font-medium whitespace-nowrap">1D %</th>
                <th className="text-right px-2.5 py-2.5 font-medium whitespace-nowrap">1W %</th>
                <th className="text-right px-2.5 py-2.5 font-medium whitespace-nowrap">1M %</th>
                <th className="text-right px-2.5 py-2.5 font-medium whitespace-nowrap">YTD %</th>
                <th className="text-left px-3 py-2.5 font-medium whitespace-nowrap min-w-[155px]">
                  52W Range (Low — High)
                </th>
                <th className="text-center px-3 py-2.5 font-medium whitespace-nowrap">
                  Trend Signal
                </th>
                <th className="text-center px-3 py-2.5 font-medium whitespace-nowrap">
                  Chart
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {filteredCommodities.map((c) => {
                const isSelected = selectedCommodity?.id === c.id;
                const overlayIdx = overlayIds.indexOf(c.id);
                const isOnChart = overlayIdx !== -1;
                const low52w = c.low52w ?? c.lastValue * 0.85;
                const high52w = c.high52w ?? c.lastValue * 1.1;
                const posPct = compute52WeekPositionPct(c.lastValue, low52w, high52w);
                const cat = c.category ?? 'Base Metals';

                return (
                  <tr
                    key={c.id}
                    data-testid={`commodity-row-${c.id}`}
                    onClick={() => setSelectedCommodityId(c.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-nv-surface-2 border-l-2 border-l-nv-accent'
                        : 'hover:bg-nv-surface-hover/70'
                    }`}
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-nv-ink leading-snug">{c.label}</div>
                      <div className="num text-[11px] text-nv-ink-subtle">
                        {c.secondaryQuote ?? `${c.symbol} · ${c.unit}`}
                      </div>
                    </td>

                    <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                      <span
                        className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded border ${CATEGORY_STYLES[cat]}`}
                      >
                        {cat}
                      </span>
                    </td>

                    <td className="num text-right px-3 py-2.5 whitespace-nowrap">
                      <div className="font-bold text-nv-ink">
                        {formatCommoditySpot(c.lastValue, c.unit)}
                      </div>
                      <div className="text-[11px] text-nv-ink-subtle">{c.unit}</div>
                    </td>

                    <td
                      className={`num text-right px-2.5 py-2.5 font-semibold whitespace-nowrap ${
                        c.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(c.change1dPct)}
                    </td>

                    <td
                      className={`num text-right px-2.5 py-2.5 whitespace-nowrap ${
                        (c.change1wPct ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(c.change1wPct ?? 0)}
                    </td>

                    <td
                      className={`num text-right px-2.5 py-2.5 font-semibold whitespace-nowrap ${
                        c.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(c.change1mPct)}
                    </td>

                    <td
                      className={`num text-right px-2.5 py-2.5 font-semibold whitespace-nowrap ${
                        (c.changeYtdPct ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(c.changeYtdPct ?? 0)}
                    </td>

                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between num text-[11px] text-nv-ink-subtle">
                          <span>{formatCommoditySpot(low52w, c.unit)}</span>
                          <span>{formatCommoditySpot(high52w, c.unit)}</span>
                        </div>
                        <div className="relative h-1.5 bg-nv-canvas border border-nv-border rounded-full">
                          <div
                            style={{ width: `${posPct}%` }}
                            className={`h-full rounded-full ${
                              c.trendSignal === 'BULLISH BREAKOUT'
                                ? 'bg-nv-positive'
                                : c.trendSignal === 'COST RELIEF'
                                ? 'bg-[#22D3EE]'
                                : 'bg-nv-accent'
                            }`}
                          />
                          <span
                            style={{ left: `calc(${posPct}% - 4px)` }}
                            className="absolute -top-[2px] w-2 h-2 rounded-full bg-nv-ink border border-nv-canvas"
                          />
                        </div>
                      </div>
                    </td>

                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      <span
                        className={`num text-[11px] font-semibold px-2 py-0.5 rounded border ${getTrendSignalStyle(
                          c.trendSignal
                        )}`}
                      >
                        {c.trendSignal ?? 'RANGEBOUND'}
                      </span>
                    </td>

                    <td className="px-3 py-2.5 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleOverlay(c.id);
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap ${
                          isOnChart
                            ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40 font-semibold'
                            : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                        }`}
                      >
                        {isOnChart ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                        <span>{isOnChart ? 'On Chart' : 'Overlay'}</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Dedicated Nifty 500 Margin & Earnings Impact Panel */}
      {selectedCommodity && impactPanel && (
        <section
          data-testid="commodity-margin-impact-panel"
          className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
        >
          {/* Impact Panel Header */}
          <div className="px-4 py-3.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 max-w-3xl">
              <div className="flex flex-wrap items-center gap-2">
                <Layers className="w-4 h-4 text-nv-accent" />
                <h2 className="text-sm font-semibold text-nv-ink font-display">
                  Nifty 500 Margin &amp; Earnings Impact Panel — {selectedCommodity.label}
                </h2>
                <span
                  className={`num text-[11px] font-semibold px-2 py-0.5 rounded border ${getTrendSignalStyle(
                    selectedCommodity.trendSignal
                  )}`}
                >
                  {selectedCommodity.trendSignal ?? 'RANGEBOUND'}
                </span>
              </div>
              {selectedCommodity.macroNote && (
                <p className="text-xs text-nv-ink-muted leading-relaxed">
                  {selectedCommodity.macroNote}
                </p>
              )}
            </div>

            <div className="text-right shrink-0">
              <div className="num text-base font-bold text-nv-ink">
                {formatCommoditySpot(selectedCommodity.lastValue, selectedCommodity.unit)}{' '}
                <span className="text-xs font-normal text-nv-ink-muted">
                  {selectedCommodity.unit}
                </span>
              </div>
              <div className="num text-[11px] flex items-center justify-end gap-2 mt-0.5">
                <span
                  className={
                    selectedCommodity.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                  }
                >
                  1M {formatSignedPct(selectedCommodity.change1mPct)}
                </span>
                <span className="text-nv-ink-subtle">·</span>
                <span
                  className={
                    (selectedCommodity.changeYtdPct ?? 0) >= 0
                      ? 'text-nv-positive'
                      : 'text-nv-negative'
                  }
                >
                  YTD {formatSignedPct(selectedCommodity.changeYtdPct ?? 0)}
                </span>
              </div>
            </div>
          </div>

          {/* Diverging EBITDA Margin Sensitivity Tornado Chart (bps per 5% move) */}
          {marginSensitivityBars.length > 0 && (
            <div className="px-4 pt-4">
              <div className="bg-nv-canvas border border-nv-border rounded-lg p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="text-[11px] font-semibold text-nv-ink">
                    EBITDA Margin Sensitivity Map — bps Impact per +5% Move in {selectedCommodity.symbol}
                  </span>
                  <div className="flex items-center gap-3 text-[11px] font-mono text-nv-ink-muted">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-sm bg-nv-positive inline-block" /> Tailwind (+bps)
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-sm bg-nv-negative inline-block" /> Headwind (-bps)
                    </span>
                  </div>
                </div>
                <div className="h-[185px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={marginSensitivityBars}
                      margin={{ top: 8, right: 16, left: -6, bottom: 4 }}
                    >
                      <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="ticker"
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                        axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                        tickLine={false}
                        interval={0}
                      />
                      <YAxis
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                        tickFormatter={(v) => `${v > 0 ? `+${v}` : v}`}
                        axisLine={false}
                        tickLine={false}
                        width={44}
                      />
                      <ReferenceLine y={0} stroke="var(--nv-border-strong)" />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--nv-chart-tooltip-bg)',
                          borderColor: 'var(--nv-chart-tooltip-border)',
                          borderRadius: 6,
                          fontSize: 11,
                          fontFamily: 'JetBrains Mono, monospace',
                        }}
                        formatter={(val: unknown, _name: unknown, entry: { payload?: (typeof marginSensitivityBars)[number] }) => {
                          const p = entry?.payload;
                          const bpsVal = Number(val);
                          return [
                            `${bpsVal > 0 ? '+' : ''}${bpsVal} bps EBITDA / +5% move`,
                            p ? `${p.companyName} (${p.direction})` : 'Sensitivity',
                          ];
                        }}
                      />
                      <Bar
                        dataKey="bps"
                        radius={[3, 3, 0, 0]}
                        maxBarSize={32}
                        isAnimationActive={false}
                        onClick={(data) => {
                          const p = data as unknown as { ticker?: string };
                          if (p?.ticker) onInspectStock(p.ticker);
                        }}
                        className="cursor-pointer"
                      >
                        {marginSensitivityBars.map((item) => (
                          <Cell
                            key={`${item.ticker}-${item.direction}`}
                            fill={item.bps >= 0 ? '#10B981' : '#EF4444'}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {/* Two-Column Split: Margin Beneficiaries vs Margin Headwinds */}
          <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Margin Beneficiaries (Tailwind) */}
            <div className="bg-nv-canvas border border-nv-positive/30 rounded-lg overflow-hidden">
              <div className="px-3.5 py-2.5 bg-nv-positive/10 border-b border-nv-positive/25 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-positive">
                  <ArrowUpRight className="w-4 h-4" />
                  <span>Margin Beneficiaries (Tailwind)</span>
                </div>
                <span className="num text-[11px] font-semibold text-nv-positive">
                  {impactPanel.beneficiaries.length} Stocks
                </span>
              </div>

              {impactPanel.beneficiaries.length === 0 ? (
                <div className="p-4 text-xs text-nv-ink-subtle">
                  No direct Nifty 500 margin beneficiaries mapped for this move.
                </div>
              ) : (
                <div className="divide-y divide-nv-border/60">
                  {impactPanel.beneficiaries.map((row) => (
                    <div
                      key={row.ticker}
                      className="p-3 space-y-2 hover:bg-nv-surface/80 transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => onInspectStock(row.ticker)}
                            className="num px-2 py-0.5 text-[11px] font-bold text-nv-accent bg-nv-surface hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                          >
                            {row.ticker}
                          </button>
                          <span className="text-xs font-medium text-nv-ink">
                            {row.companyName}
                          </span>
                          <SectorBadge sector={row.sector} />
                          <GradeBadge grade={row.vgmGrade} />
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span className="num px-1.5 py-0.5 text-[11px] font-semibold rounded bg-nv-positive/15 text-nv-positive border border-nv-positive/35">
                            TAILWIND
                          </span>
                          <span className="num px-2 py-0.5 text-[11px] font-bold text-nv-positive bg-nv-surface border border-nv-positive/35 rounded">
                            +{Math.abs(row.ebitdaBpsPer5PctMove)} bps / 5%
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <p className="text-xs text-nv-ink-muted leading-snug">
                          {row.transmissionChannel}
                        </p>
                        <button
                          type="button"
                          onClick={() => onOpenReport(row.ticker)}
                          className="shrink-0 inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-nv-accent bg-nv-accent/10 hover:bg-nv-accent/20 border border-nv-accent/35 rounded cursor-pointer whitespace-nowrap"
                        >
                          <FileText className="w-3 h-3" />
                          Open Report
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Margin Headwinds (Cost Pressure) */}
            <div className="bg-nv-canvas border border-nv-negative/30 rounded-lg overflow-hidden">
              <div className="px-3.5 py-2.5 bg-nv-negative/10 border-b border-nv-negative/25 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-negative">
                  <ShieldAlert className="w-4 h-4" />
                  <span>Margin Headwinds (Cost Pressure)</span>
                </div>
                <span className="num text-[11px] font-semibold text-nv-negative">
                  {impactPanel.headwinds.length} Stocks
                </span>
              </div>

              {impactPanel.headwinds.length === 0 ? (
                <div className="p-4 text-xs text-nv-ink-subtle flex items-center gap-2">
                  <Flame className="w-3.5 h-3.5 text-nv-positive" />
                  No material raw-material headwinds mapped across the tracked Nifty 500 universe for this benchmark.
                </div>
              ) : (
                <div className="divide-y divide-nv-border/60">
                  {impactPanel.headwinds.map((row) => (
                    <div
                      key={row.ticker}
                      className="p-3 space-y-2 hover:bg-nv-surface/80 transition-colors"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => onInspectStock(row.ticker)}
                            className="num px-2 py-0.5 text-[11px] font-bold text-nv-accent bg-nv-surface hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                          >
                            {row.ticker}
                          </button>
                          <span className="text-xs font-medium text-nv-ink">
                            {row.companyName}
                          </span>
                          <SectorBadge sector={row.sector} />
                          <GradeBadge grade={row.vgmGrade} />
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span className="num px-1.5 py-0.5 text-[11px] font-semibold rounded bg-nv-negative/15 text-nv-negative border border-nv-negative/35 inline-flex items-center gap-0.5">
                            <ArrowDownRight className="w-3 h-3" />
                            HEADWIND
                          </span>
                          <span className="num px-2 py-0.5 text-[11px] font-bold text-nv-negative bg-nv-surface border border-nv-negative/35 rounded">
                            -{Math.abs(row.ebitdaBpsPer5PctMove)} bps / 5%
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <p className="text-xs text-nv-ink-muted leading-snug">
                          {row.transmissionChannel}
                        </p>
                        <button
                          type="button"
                          onClick={() => onOpenReport(row.ticker)}
                          className="shrink-0 inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-nv-accent bg-nv-accent/10 hover:bg-nv-accent/20 border border-nv-accent/35 rounded cursor-pointer whitespace-nowrap"
                        >
                          <FileText className="w-3 h-3" />
                          Open Report
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}
      </div>
    )}

      {subTab === 'RRG' && (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-nv-ink font-display">Commodity Relative Rotation Graph (RRG) Matrix</h3>
            <p className="text-xs text-nv-ink-muted mt-0.5">
              Classifies energy, metals, FX, and agri benchmarks into 4 institutional rotation quadrants based on RS Ratio and RS Momentum relative to the broader market.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(['LEADING', 'IMPROVING', 'WEAKENING', 'LAGGING'] as const).map((quad) => {
              const items = rrgMatrix.filter((i) => i.quadrant === quad);
              const qColor =
                quad === 'LEADING'
                  ? 'border-nv-positive/40 bg-nv-positive/5 text-nv-positive'
                  : quad === 'IMPROVING'
                  ? 'border-nv-accent/40 bg-nv-accent/5 text-nv-accent'
                  : quad === 'WEAKENING'
                  ? 'border-amber-500/40 bg-amber-500/5 text-amber-500'
                  : 'border-red-500/40 bg-red-500/5 text-red-500';
              return (
                <div key={quad} className={`border rounded-lg p-3.5 space-y-2.5 ${qColor}`}>
                  <div className="flex items-center justify-between border-b border-nv-border/40 pb-2">
                    <span className="text-xs font-bold uppercase tracking-wider">{quad} QUADRANT</span>
                    <span className="num text-xs font-semibold">{items.length} Benchmarks</span>
                  </div>
                  {items.length === 0 ? (
                    <div className="text-xs text-nv-ink-subtle py-2">No benchmarks currently in this quadrant.</div>
                  ) : (
                    <div className="space-y-2">
                      {items.map((it) => (
                        <div key={it.id} className="bg-nv-surface border border-nv-border rounded p-2.5 flex items-center justify-between text-xs">
                          <div>
                            <div className="font-semibold text-nv-ink">{it.label}</div>
                            <div className="text-[10px] text-nv-ink-muted">{it.symbol} · {it.category}</div>
                          </div>
                          <div className="text-right num">
                            <div className="text-nv-ink font-semibold">RS: {it.rsRatio.toFixed(1)}</div>
                            <div className={it.change1mPct >= 0 ? 'text-nv-positive text-[11px]' : 'text-nv-negative text-[11px]'}>
                              1M: {formatSignedPct(it.change1mPct)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {subTab === 'STRESS_TEST' && (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-nv-ink font-display">Interactive Commodity Margin & EBITDA Stress-Test Calculator</h3>
              <p className="text-xs text-nv-ink-muted mt-0.5">
                Adjust the input-cost shock slider to instantly simulate proportional EBITDA margin expansion or contraction across Nifty 500 beneficiary and headwind stocks.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-nv-ink-muted font-medium">Select Benchmark:</span>
              <select
                value={stressCommodityId}
                onChange={(e) => setStressCommodityId(e.target.value)}
                className="bg-nv-canvas border border-nv-border rounded px-2.5 py-1 text-xs text-nv-ink"
              >
                {commodities.map((c) => (
                  <option key={c.id} value={c.id}>{c.label} ({c.unit})</option>
                ))}
              </select>
            </div>
          </div>

          {/* Shock Slider */}
          <div className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-nv-ink">Input Shock Magnitude:</span>
              <span className={`num font-bold text-sm ${shockPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                {shockPct >= 0 ? `+${shockPct}%` : `${shockPct}%`} Price Move in {stressCommodity?.label}
              </span>
            </div>
            <input
              type="range"
              min="-20"
              max="20"
              step="1"
              value={shockPct}
              onChange={(e) => setShockPct(Number(e.target.value))}
              className="w-full accent-nv-accent cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-nv-ink-subtle num">
              <span>-20% (Deep Relief)</span>
              <span>-10%</span>
              <span>0% (Spot)</span>
              <span>+10%</span>
              <span>+20% (Severe Shock)</span>
            </div>
          </div>

          {/* Simulated Impact Table */}
          {stressPanel && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-3">
                <div className="text-xs font-semibold text-nv-positive flex items-center gap-1">
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Simulated Margin Beneficiaries (Tailwinds)</span>
                </div>
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {stressPanel.beneficiaries.map((b) => {
                    const scaledBps = Math.round(b.ebitdaBpsPer5PctMove * (shockPct / 5));
                    return (
                      <div key={b.ticker} className="bg-nv-surface border border-nv-border rounded p-2.5 flex items-center justify-between text-xs">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-nv-accent num">{b.ticker}</span>
                            <span className="font-medium text-nv-ink">{b.companyName}</span>
                          </div>
                          <div className="text-[10px] text-nv-ink-muted mt-0.5">{b.transmissionChannel}</div>
                        </div>
                        <div className="text-right num shrink-0">
                          <div className={`font-bold ${scaledBps >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                            {scaledBps >= 0 ? `+${scaledBps} bps` : `${scaledBps} bps`}
                          </div>
                          <div className="text-[10px] text-nv-ink-muted">EBITDA Impact</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-3">
                <div className="text-xs font-semibold text-nv-negative flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Simulated Margin Headwinds (Cost Pressures)</span>
                </div>
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {stressPanel.headwinds.map((h) => {
                    const scaledBps = Math.round(h.ebitdaBpsPer5PctMove * (shockPct / 5));
                    return (
                      <div key={h.ticker} className="bg-nv-surface border border-nv-border rounded p-2.5 flex items-center justify-between text-xs">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-nv-accent num">{h.ticker}</span>
                            <span className="font-medium text-nv-ink">{h.companyName}</span>
                          </div>
                          <div className="text-[10px] text-nv-ink-muted mt-0.5">{h.transmissionChannel}</div>
                        </div>
                        <div className="text-right num shrink-0">
                          <div className={`font-bold ${scaledBps >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                            {scaledBps >= 0 ? `+${scaledBps} bps` : `${scaledBps} bps`}
                          </div>
                          <div className="text-[10px] text-nv-ink-muted">EBITDA Impact</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'MACRO_POLICY' && (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-nv-ink font-display">Macro RBI Policy Transmission & Strategy Auto-Linker</h3>
            <p className="text-xs text-nv-ink-muted mt-0.5">
              Translates global commodity cycles directly into domestic interest rate expectations (RBI Repo trajectory) and recommended institutional trading presets.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-2">
              <div className="text-[11px] font-semibold uppercase text-nv-ink-muted">Estimated CPI Inflation Transmission</div>
              <div className="text-base font-bold text-nv-positive">4.1% (Benign / Controlled)</div>
              <p className="text-[11px] text-nv-ink-muted">Cooling Brent Crude & stable Henry Hub natural gas anchor headline retail inflation within RBI's 4.0% +/- 2% target band.</p>
            </div>
            <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-2">
              <div className="text-[11px] font-semibold uppercase text-nv-ink-muted">RBI Repo Rate Trajectory Outlook</div>
              <div className="text-base font-bold text-nv-accent">Neutral / Rate Pause (6.50%)</div>
              <p className="text-[11px] text-nv-ink-muted">Softening imported raw material pressures reduce urgency for further rate hikes, supporting banking NIM stability.</p>
            </div>
            <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-2">
              <div className="text-[11px] font-semibold uppercase text-nv-ink-muted">Supply Chain Freight Stress Index</div>
              <div className="text-base font-bold text-[#22D3EE]">Low Stress (Baltic Dry Normal)</div>
              <p className="text-[11px] text-nv-ink-muted">Global shipping lanes report zero container bottlenecks, keeping turnaround times swift for capital goods & auto exports.</p>
            </div>
          </div>

          <div className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2.5">
            <div className="text-xs font-semibold text-nv-ink">Recommended Strategy Playbook for Current Commodity Regimes</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="bg-nv-surface border border-nv-border rounded p-3 space-y-1.5">
                <div className="font-semibold text-nv-accent">Early VGM Ignition + Forensic Shield</div>
                <p className="text-[11px] text-nv-ink-muted">Capitalize on FMCG and Auto margin expansion beneficiaries benefiting from Brent Crude cost relief.</p>
              </div>
              <div className="bg-nv-surface border border-nv-border rounded p-3 space-y-1.5">
                <div className="font-semibold text-nv-accent">15m ORB + Stochastic + RVOL</div>
                <p className="text-[11px] text-nv-ink-muted">Trade intraday momentum breakouts on high-beta metal and energy stocks experiencing spot volume surges.</p>
              </div>
            </div>
          </div>
        </div>
      )}
      {subTab === 'MCX_FNO' && <McxFnoPanel />}
      </div>

      {/* Full Nifty 500 Commodity & FX Exposure Matrix */}
      <Nifty500ExposureMatrix stocks={stocks} onInspectStock={onInspectStock} />
    </div>
  );
};
