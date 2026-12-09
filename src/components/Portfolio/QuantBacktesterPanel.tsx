import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Play,
  Shield,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  FACTOR_LABELS,
  runFactorBacktest,
} from '../../../server/engines/backtestEngine';
import type {
  BacktestConfig,
  BacktestHorizon,
  BacktestRankingFactor,
  BacktestRebalanceFreq,
  BacktestResult,
  StockRecord,
} from '../../types/market';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import { GradeBadge, SectorBadge } from '../ui/Badges';

interface QuantBacktesterPanelProps {
  stocks: StockRecord[];
  onInspectStock: (ticker: string) => void;
}

const FACTOR_OPTIONS: { id: BacktestRankingFactor; shortLabel: string; hint: string }[] = [
  { id: 'COMPOSITE_VGM', shortLabel: 'Composite VGM', hint: 'Balanced 35V/35G/30M' },
  { id: 'VALUE', shortLabel: 'Value', hint: 'Low Fwd P/E & EV/EBITDA' },
  { id: 'GROWTH', shortLabel: 'Growth', hint: '3Y PAT CAGR & ROCE' },
  { id: 'MOMENTUM', shortLabel: 'Momentum', hint: '1M/3M RS & Delivery' },
  { id: 'PIOTROSKI_7', shortLabel: 'Piotroski F ≥ 7', hint: 'Forensic Quality Screen' },
];

const HORIZON_OPTIONS: BacktestHorizon[] = ['1Y', '3Y', '5Y'];
const REBALANCE_OPTIONS: { id: BacktestRebalanceFreq; label: string }[] = [
  { id: 'MONTHLY', label: 'Monthly' },
  { id: 'QUARTERLY', label: 'Quarterly' },
];

function formatLakhsInr(amount: number): string {
  const lakhs = amount / 100000;
  return `₹${lakhs.toFixed(2)}L`;
}

export const QuantBacktesterPanel: React.FC<QuantBacktesterPanelProps> = ({
  stocks,
  onInspectStock,
}) => {
  const [config, setConfig] = useState<BacktestConfig>({
    universe: 'NIFTY_500',
    rebalance: 'MONTHLY',
    topN: 15,
    rankingFactor: 'COMPOSITE_VGM',
    above200DmaFilter: true,
    horizon: '5Y',
  });

  // Immediate deterministic computation for 0ms UI reactivity
  const localResult = useMemo(() => runFactorBacktest(stocks, config), [stocks, config]);
  const [serverResult, setServerResult] = useState<BacktestResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);

  // Sync with live POST /api/backtest/run backend engine
  useEffect(() => {
    let active = true;
    setIsRunning(true);
    fetch('/api/backtest/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: BacktestResult | null) => {
        if (active && data && Array.isArray(data.series) && data.series.length > 0) {
          setServerResult(data);
        }
      })
      .catch(() => {
        // Local engine already produces identical deterministic series
      })
      .finally(() => {
        if (active) setIsRunning(false);
      });

    return () => {
      active = false;
    };
  }, [config]);

  const result = serverResult ?? localResult;
  const { metrics, series, currentConstituents, factorComparison } = result;

  const cashRegimeMonths = useMemo(
    () => series.filter((pt) => pt.inCashRegime).length,
    [series]
  );

  return (
    <div className="space-y-3.5" data-testid="quant-backtester-panel">
      {/* Strategy Rule Builder Bar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-nv-border">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-nv-accent" />
            <div>
              <h2 className="text-[13px] font-semibold text-nv-ink font-display">
                Quantitative Factor &amp; VGM Strategy Backtester
              </h2>
              <p className="text-[11px] text-nv-ink-muted">
                Systematic equal-weight Nifty 500 backtest vs. Nifty 500 TRI (Rebased = 100 · Net of 15 bps Indian STT/impact slippage)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="num text-[11px] px-2.5 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-2">
              Universe: <strong className="text-nv-ink">Nifty 500</strong>
            </span>
            <span className="num text-[11px] px-2.5 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
              {isRunning ? 'Recalculating…' : `${metrics.rebalanceCount} Rebalances`}
            </span>
          </div>
        </div>

        {/* Controls Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-3 items-end">
          {/* Ranking Factor */}
          <div className="xl:col-span-5 space-y-1.5">
            <label className="block text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
              Ranking Factor
            </label>
            <div className="flex flex-wrap gap-1 bg-nv-canvas border border-nv-border rounded-md p-1">
              {FACTOR_OPTIONS.map((opt) => {
                const active = config.rankingFactor === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`bt-factor-${opt.id.toLowerCase()}`}
                    onClick={() => setConfig((p) => ({ ...p, rankingFactor: opt.id }))}
                    title={opt.hint}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/40'
                        : 'text-nv-ink-muted hover:text-nv-ink border border-transparent'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Top N Stocks Slider (10 - 30) */}
          <div className="xl:col-span-2 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
              <label htmlFor="bt-topn-slider">Top N Stocks</label>
              <span className="num text-nv-accent font-bold">{config.topN}</span>
            </div>
            <div className="h-9 px-2.5 bg-nv-canvas border border-nv-border rounded-md flex items-center gap-2">
              <span className="num text-[11px] text-nv-ink-subtle">10</span>
              <input
                id="bt-topn-slider"
                type="range"
                min={10}
                max={30}
                step={1}
                value={config.topN}
                onChange={(e) => setConfig((p) => ({ ...p, topN: Number(e.target.value) }))}
                className="w-full accent-nv-accent cursor-pointer"
              />
              <span className="num text-[11px] text-nv-ink-subtle">30</span>
            </div>
          </div>

          {/* Rebalance Frequency */}
          <div className="xl:col-span-2 space-y-1.5">
            <span className="block text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
              Rebalance
            </span>
            <div className="grid grid-cols-2 gap-1 bg-nv-canvas border border-nv-border rounded-md p-1 h-9">
              {REBALANCE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`bt-rebalance-${opt.id.toLowerCase()}`}
                  onClick={() => setConfig((p) => ({ ...p, rebalance: opt.id }))}
                  className={`text-[11px] font-medium rounded transition-colors cursor-pointer ${
                    config.rebalance === opt.id
                      ? 'bg-nv-surface-2 text-nv-ink'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Horizon */}
          <div className="xl:col-span-1 space-y-1.5">
            <span className="block text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
              Horizon
            </span>
            <div className="grid grid-cols-3 gap-0.5 bg-nv-canvas border border-nv-border rounded-md p-1 h-9">
              {HORIZON_OPTIONS.map((h) => (
                <button
                  key={h}
                  type="button"
                  data-testid={`bt-horizon-${h.toLowerCase()}`}
                  onClick={() => setConfig((p) => ({ ...p, horizon: h }))}
                  className={`num text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                    config.horizon === h
                      ? 'bg-nv-accent/15 text-nv-accent'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {h}
                </button>
              ))}
            </div>
          </div>

          {/* Above 200-DMA Trend Filter */}
          <div className="xl:col-span-2 space-y-1.5">
            <span className="block text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
              Trend Filter
            </span>
            <label
              data-testid="bt-200dma-toggle"
              className={`h-9 px-2.5 rounded-md border flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                config.above200DmaFilter
                  ? 'bg-nv-positive/10 border-nv-positive/40 text-nv-positive'
                  : 'bg-nv-canvas border-nv-border text-nv-ink-muted'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap">
                <Shield className="w-3.5 h-3.5" />
                Above 200-DMA
              </span>
              <input
                type="checkbox"
                checked={config.above200DmaFilter}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, above200DmaFilter: e.target.checked }))
                }
                className="accent-[#10B981]"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Performance Metrics Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Strategy CAGR</div>
          <div className="num text-lg font-bold text-nv-positive mt-1">
            {metrics.strategyCagrPct.toFixed(2)}%
          </div>
          <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
            Nifty 500 TRI: {metrics.benchmarkCagrPct.toFixed(2)}%
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Annualized Alpha</div>
          <div
            className={`num text-lg font-bold mt-1 ${
              metrics.alphaPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
            }`}
          >
            {formatSignedPct(metrics.alphaPct, 2)}
          </div>
          <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
            Vol: {metrics.annualizedVolPct.toFixed(1)}% · Turn: {metrics.avgTurnoverPct}%
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Max Drawdown</div>
          <div className="num text-lg font-bold text-nv-negative mt-1">
            {metrics.maxDrawdownPct.toFixed(2)}%
          </div>
          <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
            Benchmark DD: {metrics.benchmarkMaxDrawdownPct.toFixed(2)}%
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Sharpe Ratio</div>
          <div className="num text-lg font-bold text-nv-accent mt-1">
            {metrics.sharpeRatio.toFixed(2)}
          </div>
          <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
            Bench: {metrics.benchmarkSharpeRatio.toFixed(2)} · Calmar {metrics.calmarRatio.toFixed(2)}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Monthly Win Rate</div>
          <div className="num text-lg font-bold text-nv-ink mt-1">
            {metrics.winRatePct.toFixed(1)}%
          </div>
          <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
            {config.above200DmaFilter
              ? `200-DMA Shield: ${cashRegimeMonths}M`
              : 'Unhedged Equity Exposure'}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">₹10L Invested Value</div>
          <div className="num text-lg font-bold text-nv-info mt-1">
            {formatLakhsInr(metrics.finalValue10L)}
          </div>
          <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
            vs. {formatLakhsInr(metrics.benchmarkFinalValue10L)} Bench
          </div>
        </div>
      </div>

      {/* Equity Curve + Underwater Drawdown Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
        {/* Equity Curve (7 cols) */}
        <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-nv-positive" />
              <div>
                <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                  Equity Curve: {FACTOR_LABELS[config.rankingFactor]} vs. Nifty 500 TRI
                </h3>
                <span className="text-[11px] text-nv-ink-muted">
                  Rebased = 100 · {config.horizon} Horizon · {config.rebalance === 'MONTHLY' ? 'Monthly' : 'Quarterly'} Rebalance
                </span>
              </div>
            </div>
            <span className="num text-[11px] text-nv-positive font-semibold">
              Terminal NAV: {series[series.length - 1]?.strategyNav.toFixed(1)} vs{' '}
              {series[series.length - 1]?.benchmarkNav.toFixed(1)}
            </span>
          </div>

          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series} margin={{ top: 6, right: 14, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  minTickGap={24}
                />
                <YAxis
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  domain={['auto', 'auto']}
                  width={44}
                />
                <ReferenceLine y={100} stroke="var(--nv-chart-grid)" strokeDasharray="3 3" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--nv-chart-tooltip-bg)',
                    borderColor: 'var(--nv-chart-tooltip-border)',
                    borderRadius: 6,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                  formatter={(value, name) => [
                    typeof value === 'number' ? value.toFixed(2) : String(value ?? ''),
                    String(name ?? ''),
                  ]}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line
                  type="monotone"
                  dataKey="strategyNav"
                  name="Factor Strategy"
                  stroke="var(--nv-positive)"
                  strokeWidth={2.2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="benchmarkNav"
                  name="Nifty 500 TRI"
                  stroke="#94A3B8"
                  strokeWidth={1.6}
                  strokeDasharray="4 4"
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Underwater Drawdown Chart (5 cols) */}
        <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-nv-negative" />
              <div>
                <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                  Underwater Drawdown (%)
                </h3>
                <span className="text-[11px] text-nv-ink-muted">
                  Peak-to-trough decline comparison
                </span>
              </div>
            </div>
            <span className="num text-[11px] text-nv-negative font-semibold">
              Max DD: {metrics.maxDrawdownPct.toFixed(1)}%
            </span>
          </div>

          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series} margin={{ top: 6, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" />
                <XAxis
                  dataKey="date"
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  minTickGap={28}
                />
                <YAxis
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  tickFormatter={(v) => `${v}%`}
                  width={44}
                />
                <ReferenceLine y={0} stroke="var(--nv-chart-grid)" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--nv-chart-tooltip-bg)',
                    borderColor: 'var(--nv-chart-tooltip-border)',
                    borderRadius: 6,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                  formatter={(value, name) => [
                    typeof value === 'number' ? `${value.toFixed(2)}%` : String(value ?? ''),
                    String(name ?? ''),
                  ]}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Area
                  type="monotone"
                  dataKey="strategyDrawdownPct"
                  name="Strategy DD %"
                  stroke="var(--nv-negative)"
                  fill="var(--nv-negative)"
                  fillOpacity={0.18}
                  strokeWidth={1.8}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="benchmarkDrawdownPct"
                  name="Nifty 500 TRI DD %"
                  stroke="var(--nv-border-strong)"
                  fill="var(--nv-chart-axis)"
                  fillOpacity={0.08}
                  strokeWidth={1.4}
                  strokeDasharray="3 3"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Split: Current Ranked Constituents + Factor Comparison Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
        {/* Ranked Constituents (8 cols) */}
        <div className="xl:col-span-8 bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Play className="w-3.5 h-3.5 text-nv-accent" />
              <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                Current Active Ranked Constituents ({currentConstituents.length} Equities)
              </h3>
            </div>
            <span className="num text-[11px] text-nv-ink-muted">
              Equal-Weight Rebalance · Click ticker to inspect
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">#</th>
                  <th className="text-left px-3 py-2 font-medium">Ticker</th>
                  <th className="text-left px-2 py-2 font-medium">Sector</th>
                  <th className="text-center px-2 py-2 font-medium">VGM</th>
                  <th className="text-right px-2.5 py-2 font-medium">Factor Score</th>
                  <th className="text-right px-2.5 py-2 font-medium">Piotroski</th>
                  <th className="text-center px-2 py-2 font-medium">200-DMA</th>
                  <th className="text-right px-2.5 py-2 font-medium">Target Wt</th>
                  <th className="text-right px-3 py-2 font-medium">CMP · 1M %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/60">
                {currentConstituents.map((item, idx) => (
                  <tr
                    key={item.ticker}
                    onClick={() => onInspectStock(item.ticker)}
                    className="hover:bg-nv-surface-hover/80 cursor-pointer transition-colors"
                  >
                    <td className="num px-3 py-2 text-nv-ink-subtle">{idx + 1}</td>
                    <td className="px-3 py-2">
                      <div className="font-mono font-semibold text-nv-ink hover:text-nv-accent">
                        {item.ticker}
                      </div>
                      <div className="text-[11px] text-nv-ink-subtle truncate max-w-[140px]">
                        {item.name}
                      </div>
                    </td>
                    <td className="px-2 py-2">
                      <SectorBadge sector={item.sector ?? 'Unclassified'} />
                    </td>
                    <td className="px-2 py-2 text-center">
                      <GradeBadge grade={item.vgmGrade} />
                    </td>
                    <td className="num text-right px-2.5 py-2 font-semibold text-nv-accent">
                      {item.factorScore.toFixed(1)}
                    </td>
                    <td className="num text-right px-2.5 py-2 text-nv-ink-2">
                      {item.piotroskiScore !== null ? `F ${item.piotroskiScore}/9` : '—'}
                    </td>
                    <td className="px-2 py-2 text-center">
                      <span
                        className={`num text-[11px] font-semibold px-1.5 py-0.5 rounded border ${
                          item.above200Dma
                            ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/35'
                            : 'bg-nv-negative/15 text-nv-negative border-nv-negative/35'
                        }`}
                      >
                        {item.above200Dma ? 'ABOVE' : 'BELOW'}
                      </span>
                    </td>
                    <td className="num text-right px-2.5 py-2 text-nv-ink-2">
                      {item.weightPct.toFixed(1)}%
                    </td>
                    <td className="num text-right px-3 py-2 whitespace-nowrap">
                      <div className="text-nv-ink font-medium">{formatInr(item.cmp, 1)}</div>
                      <div
                        className={`text-[11px] ${
                          item.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {formatSignedPct(item.change1mPct, 1)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Cross-Factor Summary Matrix (4 cols) */}
        <div className="xl:col-span-4 bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-nv-border flex items-center gap-2">
            <BarChart3 className="w-3.5 h-3.5 text-nv-accent" />
            <h3 className="text-[13px] font-semibold text-nv-ink font-display">
              Cross-Factor Scorecard ({config.horizon})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">Factor</th>
                  <th className="text-right px-2 py-2 font-medium">CAGR</th>
                  <th className="text-right px-2 py-2 font-medium">Alpha</th>
                  <th className="text-right px-2 py-2 font-medium">Max DD</th>
                  <th className="text-right px-3 py-2 font-medium">Sharpe</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/60">
                {factorComparison.map((row) => {
                  const isActive = row.factor === config.rankingFactor;
                  return (
                    <tr
                      key={row.factor}
                      onClick={() => setConfig((p) => ({ ...p, rankingFactor: row.factor }))}
                      className={`cursor-pointer transition-colors ${
                        isActive ? 'bg-nv-accent/10' : 'hover:bg-nv-surface-hover/70'
                      }`}
                    >
                      <td className="px-3 py-2.5">
                        <div
                          className={`text-[11px] font-semibold ${
                            isActive ? 'text-nv-accent' : 'text-nv-ink'
                          }`}
                        >
                          {FACTOR_OPTIONS.find((f) => f.id === row.factor)?.shortLabel ??
                            row.factor}
                        </div>
                      </td>
                      <td className="num text-right px-2 py-2.5 text-nv-positive font-semibold">
                        {row.cagrPct.toFixed(1)}%
                      </td>
                      <td
                        className={`num text-right px-2 py-2.5 ${
                          row.alphaPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {formatSignedPct(row.alphaPct, 1)}
                      </td>
                      <td className="num text-right px-2 py-2.5 text-nv-negative">
                        {row.maxDrawdownPct.toFixed(1)}%
                      </td>
                      <td className="num text-right px-3 py-2.5 text-nv-ink font-medium">
                        {row.sharpeRatio.toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-3 bg-nv-chrome border-t border-nv-border text-[11px] text-nv-ink-muted leading-relaxed">
            Click any factor row to switch the active equity curve. Toggle <strong className="text-nv-ink">Above 200-DMA</strong> to evaluate systematic trend-shielded downside protection during Indian rate-cycle drawdowns.
          </div>
        </div>
      </div>
    </div>
  );
};
