import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { StockRecord } from '../../types/market';
import { computeBfsiValuation } from '../../../server/engines/forensicEngine';
import { formatInr, formatSignedPct } from '../../utils/analytics';

interface BfsiValuationWorkbenchProps {
  stock: StockRecord;
  allStocks: StockRecord[];
  onInspectPeer?: (ticker: string) => void;
}

export const BfsiValuationWorkbench: React.FC<BfsiValuationWorkbenchProps> = ({
  stock,
  allStocks,
  onInspectPeer,
}) => {
  const profile = stock.forensicProfile;
  const metrics = profile?.bfsiMetrics;
  const baseValuation = profile?.bfsiValuation;

  const [sustainableRoePct, setSustainableRoePct] = useState<number>(
    metrics?.sustainableRoePct ?? stock.roePct
  );
  const [costOfEquityPct, setCostOfEquityPct] = useState<number>(
    baseValuation?.costOfEquityPct ?? 12.2
  );
  const [terminalGrowthPct, setTerminalGrowthPct] = useState<number>(
    baseValuation?.terminalGrowthPct ?? 6.0
  );

  useEffect(() => {
    if (!metrics || !baseValuation) return;
    setSustainableRoePct(metrics.sustainableRoePct);
    setCostOfEquityPct(baseValuation.costOfEquityPct);
    setTerminalGrowthPct(baseValuation.terminalGrowthPct);
  }, [stock.ticker, metrics, baseValuation]);

  const liveValuation = useMemo(() => {
    if (!metrics) return null;
    return computeBfsiValuation(stock, metrics, allStocks, {
      sustainableRoePct,
      costOfEquityPct,
      terminalGrowthPct,
    });
  }, [stock, metrics, allStocks, sustainableRoePct, costOfEquityPct, terminalGrowthPct]);

  if (!metrics || !liveValuation) return null;

  const blendedFairValue =
    (liveValuation.pbRoeRegressionFairValue + liveValuation.excessReturnFairValue) / 2;
  const blendedUpsidePct = ((blendedFairValue - stock.cmp) / Math.max(1, stock.cmp)) * 100;

  const chartData = [
    { name: 'CMP', value: Math.round(stock.cmp), color: '#64748B' },
    { name: 'P/B-RoE Reg.', value: Math.round(liveValuation.pbRoeRegressionFairValue), color: '#38BDF8' },
    { name: 'Excess Ret.', value: Math.round(liveValuation.excessReturnFairValue), color: '#10B981' },
    { name: 'Blended FV', value: Math.round(blendedFairValue), color: '#F59E0B' },
  ];

  const handleReset = () => {
    if (!baseValuation) return;
    setSustainableRoePct(metrics.sustainableRoePct);
    setCostOfEquityPct(baseValuation.costOfEquityPct);
    setTerminalGrowthPct(baseValuation.terminalGrowthPct);
  };

  return (
    <section
      data-testid="bfsi-valuation-workbench"
      className="bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-4"
      aria-label={`BFSI Valuation Workbench for ${stock.ticker}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-nv-border">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-nv-ink font-display">
            BFSI Polymorphic Valuation Anchor · P/B vs. RoE &amp; Excess Return Model
          </h3>
          <p className="text-[11px] text-nv-ink-subtle mt-0.5">
            Residual Income / Excess Return &amp; Sector P/B–RoE OLS Regression (replaces non-BFSI EV/EBITDA &amp; FCF DCF)
          </p>
        </div>
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-nv-ink-2 bg-nv-surface hover:bg-nv-surface-hover border border-nv-border rounded-md cursor-pointer whitespace-nowrap"
        >
          <RotateCcw className="w-3 h-3" />
          Reset Desk Base
        </button>
      </div>

      {/* 3 Valuation Output KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
            P/B vs. RoE Fair Value
          </div>
          <div data-testid="bfsi-pbroe-fv" className="num text-lg font-bold text-nv-info mt-1">
            {formatInr(liveValuation.pbRoeRegressionFairValue, 0)}
          </div>
          <div className="num text-[11px] text-nv-ink-muted mt-0.5">
            Fair P/B {liveValuation.pbRoeRegressionFairPb.toFixed(2)}x ·{' '}
            <span className={liveValuation.pbRoeUpsidePct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
              {formatSignedPct(liveValuation.pbRoeUpsidePct, 1)}
            </span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
            Excess Return (Residual Income)
          </div>
          <div data-testid="bfsi-excess-fv" className="num text-lg font-bold text-nv-positive mt-1">
            {formatInr(liveValuation.excessReturnFairValue, 0)}
          </div>
          <div className="num text-[11px] text-nv-ink-muted mt-0.5">
            RoE−Ke Spread {(sustainableRoePct - costOfEquityPct).toFixed(1)}% ·{' '}
            <span
              className={
                liveValuation.excessReturnUpsidePct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
              }
            >
              {formatSignedPct(liveValuation.excessReturnUpsidePct, 1)}
            </span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-accent/35 rounded-lg p-3">
          <div className="text-[11px] uppercase tracking-wider text-nv-accent">
            Blended Banking Fair Value
          </div>
          <div data-testid="bfsi-blended-fv" className="num text-lg font-bold text-nv-ink mt-1">
            {formatInr(blendedFairValue, 0)}
          </div>
          <div className="num text-[11px] mt-0.5">
            <span
              className={`font-semibold ${
                blendedUpsidePct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
              }`}
            >
              {formatSignedPct(blendedUpsidePct, 1)} vs CMP {formatInr(stock.cmp, 0)}
            </span>
          </div>
        </div>
      </div>

      {/* Interactive Sliders + Fair Value Comparison Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        <div className="lg:col-span-6 bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-2">
            Residual Income &amp; Regression Drivers
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor="bfsi-roe-slider" className="text-nv-ink-muted">
                Sustainable RoE (%)
              </label>
              <span className="num font-semibold text-nv-ink">{sustainableRoePct.toFixed(1)}%</span>
            </div>
            <input
              id="bfsi-roe-slider"
              data-testid="bfsi-roe-slider"
              type="range"
              min={10}
              max={26}
              step={0.2}
              value={sustainableRoePct}
              onChange={(e) => setSustainableRoePct(Number(e.target.value))}
              className="w-full accent-nv-accent cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor="bfsi-ke-slider" className="text-nv-ink-muted">
                Cost of Equity — Ke (%)
              </label>
              <span className="num font-semibold text-nv-ink">{costOfEquityPct.toFixed(1)}%</span>
            </div>
            <input
              id="bfsi-ke-slider"
              data-testid="bfsi-ke-slider"
              type="range"
              min={9.5}
              max={15.5}
              step={0.1}
              value={costOfEquityPct}
              onChange={(e) => setCostOfEquityPct(Number(e.target.value))}
              className="w-full accent-nv-accent cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <label htmlFor="bfsi-tgr-slider" className="text-nv-ink-muted">
                Terminal Book Growth (g %)
              </label>
              <span className="num font-semibold text-nv-ink">{terminalGrowthPct.toFixed(1)}%</span>
            </div>
            <input
              id="bfsi-tgr-slider"
              type="range"
              min={3.5}
              max={8.0}
              step={0.1}
              value={terminalGrowthPct}
              onChange={(e) => setTerminalGrowthPct(Number(e.target.value))}
              className="w-full accent-nv-accent cursor-pointer"
            />
          </div>

          <div className="pt-2 border-t border-nv-border text-[11px] text-nv-ink-muted num flex items-center justify-between gap-2">
            <span>
              OLS: P/B = {liveValuation.regressionSlope.toFixed(2)}×RoE{' '}
              {liveValuation.regressionIntercept >= 0 ? '+' : ''}
              {liveValuation.regressionIntercept.toFixed(2)}
            </span>
            <span className="text-nv-accent whitespace-nowrap">
              Justified P/B {liveValuation.justifiedPb.toFixed(2)}x
            </span>
          </div>
        </div>

        {/* Fair Value Bar Chart */}
        <div className="lg:col-span-6 bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-2">
              Intrinsic Fair Value vs. Market Price (INR)
            </span>
            <span className="num text-[11px] text-nv-ink-subtle">
              ABVPS ₹{metrics.adjustedBookValuePerShare.toFixed(0)}
            </span>
          </div>
          <div className="h-[175px] w-full flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <XAxis
                  dataKey="name"
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  width={54}
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--nv-chart-tooltip-bg)',
                    borderColor: 'var(--nv-chart-tooltip-border)',
                    borderRadius: 6,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                  formatter={(v: unknown) => [formatInr(Number(v), 0), 'Value / Sh']}
                />
                <ReferenceLine y={stock.cmp} stroke="var(--nv-accent)" strokeDasharray="3 3" strokeOpacity={0.75} />
                <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={44} isAnimationActive={false}>
                  {chartData.map((d) => (
                    <Cell key={d.name} fill={d.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Peer P/ABV Comparison Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3 py-2 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-semibold uppercase tracking-wider text-nv-ink-2">
            BFSI Peer P/ABV (Price to Adjusted Book Value) Matrix
          </span>
          <span className="num text-nv-accent">
            Peer Median P/ABV: {liveValuation.peerMedianPAbv.toFixed(2)}x ({formatSignedPct(liveValuation.pAbvPremiumDiscountPct, 1)} vs Peer)
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="border-b border-nv-border text-[11px] uppercase text-nv-ink-subtle">
                <th className="text-left px-3 py-1.5 font-medium">Lender</th>
                <th className="text-left px-2 py-1.5 font-medium">Type</th>
                <th className="text-right px-2 py-1.5 font-medium">CMP</th>
                <th className="text-right px-2 py-1.5 font-medium">P/B</th>
                <th className="text-right px-2 py-1.5 font-medium">P/ABV</th>
                <th className="text-right px-2 py-1.5 font-medium">RoE %</th>
                <th className="text-right px-2 py-1.5 font-medium">RoA %</th>
                <th className="text-right px-2 py-1.5 font-medium">NIM %</th>
                <th className="text-right px-3 py-1.5 font-medium">GNPA %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {liveValuation.peerComparison.map((row) => (
                <tr
                  key={row.ticker}
                  className={row.isSubject ? 'bg-nv-accent/10' : 'hover:bg-nv-surface-hover/70'}
                >
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    {onInspectPeer && !row.isSubject ? (
                      <button
                        type="button"
                        onClick={() => onInspectPeer(row.ticker)}
                        className="num font-semibold text-nv-ink hover:text-nv-accent cursor-pointer"
                      >
                        {row.ticker}
                      </button>
                    ) : (
                      <span className="num font-semibold text-nv-ink">
                        {row.ticker} {row.isSubject && <span className="text-nv-accent">★</span>}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-nv-ink-muted whitespace-nowrap">{row.subType}</td>
                  <td className="num text-right px-2 py-1.5 text-nv-ink-2 whitespace-nowrap">
                    {formatInr(row.cmp, 0)}
                  </td>
                  <td className="num text-right px-2 py-1.5 text-nv-ink-2 whitespace-nowrap">
                    {row.pb.toFixed(2)}x
                  </td>
                  <td className="num text-right px-2 py-1.5 font-bold text-nv-accent whitespace-nowrap">
                    {row.pAbv.toFixed(2)}x
                  </td>
                  <td className="num text-right px-2 py-1.5 text-nv-ink whitespace-nowrap">
                    {row.roePct.toFixed(1)}%
                  </td>
                  <td className="num text-right px-2 py-1.5 text-nv-positive whitespace-nowrap">
                    {row.roaPct.toFixed(2)}%
                  </td>
                  <td className="num text-right px-2 py-1.5 text-nv-ink-2 whitespace-nowrap">
                    {row.nimPct.toFixed(2)}%
                  </td>
                  <td className="num text-right px-3 py-1.5 text-nv-ink-2 whitespace-nowrap">
                    {row.gnpaPct.toFixed(2)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};
