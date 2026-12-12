import React, { useMemo, useState } from 'react';
import {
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
import { ArrowRight, Calculator, CheckCircle2, ShieldAlert, Sliders, Sparkles } from 'lucide-react';
import type { StrategyPayoffAnalysis, StrategyPayoffLeg } from '../../utils/optionsPricingEngine';
import {
  computeRiskSizedLots,
  computeScenarioMatrixAndRepairs,
  computeStrategyDecayAndTouch,
  optimizeOptionsStrategies,
  type AnalyticOptionChain,
  type OptimizerOutlook,
  type ScenarioHorizon,
} from '../../utils/quantsappAnalyticsEngine';

interface FnoOptimizerAndMatrixPanelProps {
  chain: AnalyticOptionChain | null;
  nextExpiryChain?: AnalyticOptionChain | null;
  legs: StrategyPayoffLeg[];
  payoffAnalysis: StrategyPayoffAnalysis;
  onApplyStrategyLegs: (legs: StrategyPayoffLeg[], label: string) => void;
}

const OUTLOOK_OPTIONS: { id: OptimizerOutlook; label: string; hint: string }[] = [
  { id: 'NEUTRAL', label: 'Range / Neutral', hint: 'Harvest Theta inside writer walls' },
  { id: 'BULLISH', label: 'Bullish', hint: 'Upside capture or Put credit floor' },
  { id: 'BEARISH', label: 'Bearish', hint: 'Downside break or Call credit cap' },
  { id: 'VOLATILE', label: 'Breakout / Vol Expansion', hint: 'Explosive move either direction' },
];

export const FnoOptimizerAndMatrixPanel: React.FC<FnoOptimizerAndMatrixPanelProps> = ({
  chain,
  nextExpiryChain = null,
  legs,
  payoffAnalysis,
  onApplyStrategyLegs,
}) => {
  const [outlook, setOutlook] = useState<OptimizerOutlook>('NEUTRAL');
  const [targetMovePct, setTargetMovePct] = useState<number>(0);
  const [expectedIvShift, setExpectedIvShift] = useState<number>(-1);
  const [maxMarginCap, setMaxMarginCap] = useState<number>(0); // 0 = no cap
  const [matrixHorizon, setMatrixHorizon] = useState<ScenarioHorizon>('MID');

  // Position Sizer state
  const [accountCapitalInr, setAccountCapitalInr] = useState<number>(500_000);
  const [maxRiskPct, setMaxRiskPct] = useState<number>(2.0);

  const targetSpot = useMemo(() => {
    if (!chain) return 0;
    return Number((chain.spotPrice * (1 + targetMovePct / 100)).toFixed(1));
  }, [chain, targetMovePct]);

  const optimizedCandidates = useMemo(() => {
    if (!chain) return [];
    return optimizeOptionsStrategies({
      chain,
      nextExpiryChain,
      outlook,
      targetSpot,
      targetDateIso: chain.selectedExpiry,
      ivShiftPct: expectedIvShift,
      maxCapitalInr: maxMarginCap > 0 ? maxMarginCap : undefined,
    });
  }, [chain, nextExpiryChain, outlook, targetSpot, expectedIvShift, maxMarginCap]);

  const matrixAndRepairs = useMemo(() => {
    if (!chain) return null;
    return computeScenarioMatrixAndRepairs({
      legs,
      chain,
      payoffAnalysis,
      horizon: matrixHorizon,
    });
  }, [legs, chain, payoffAnalysis, matrixHorizon]);

  const decayAndTouch = useMemo(() => {
    if (!chain || legs.length === 0) return null;
    return computeStrategyDecayAndTouch({
      legs,
      chain,
      payoffAnalysis,
    });
  }, [legs, chain, payoffAnalysis]);

  const currentMinLots = useMemo(() => {
    if (legs.length === 0) return 1;
    return Math.max(1, Math.min(...legs.map((l) => Math.max(1, l.lots))));
  }, [legs]);

  const sizingPlan = useMemo(() => {
    if (legs.length === 0) return null;
    return computeRiskSizedLots({
      accountCapitalInr,
      maxRiskPct,
      payoffAnalysis,
      currentLotsScale: currentMinLots,
    });
  }, [legs.length, accountCapitalInr, maxRiskPct, payoffAnalysis, currentMinLots]);

  const handleApplySizedLots = () => {
    if (!sizingPlan || legs.length === 0) return;
    const base = Math.max(1, currentMinLots);
    const scaled = legs.map((l) => ({
      ...l,
      lots: Math.max(1, Math.round((l.lots / base) * sizingPlan.recommendedLots)),
    }));
    onApplyStrategyLegs(scaled, `Risk-Sized Basket (${sizingPlan.recommendedLots}× Lots)`);
  };

  if (!chain) return null;

  return (
    <div className="space-y-4">
      {/* 0. Portfolio 2nd-Order Greeks, Probability of Touch & Risk-Budget Position Sizer */}
      {legs.length > 0 && decayAndTouch && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* 2nd-Order Greeks + Multi-Day Theta Trajectory */}
          <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-nv-ink">
                  Higher-Order Portfolio Greeks &amp; Multi-Day Theta Decay Trajectory
                </h3>
                <p className="text-[11px] text-nv-ink-subtle">
                  Spot vs. ±1σ drift curve through expiry alongside analytical Vanna, Charm, Vomma &amp; Short-Strike Touch Risk
                </p>
              </div>
            </div>

            <div className="p-3.5 space-y-3">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 num text-xs">
                <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                  <div className="text-[11px] text-nv-ink-muted">Net Vanna (Δ/+1% IV)</div>
                  <div
                    className={`text-sm font-bold mt-0.5 ${
                      decayAndTouch.netVannaPerPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {decayAndTouch.netVannaPerPct >= 0 ? '+' : ''}
                    {decayAndTouch.netVannaPerPct.toFixed(4)}
                  </div>
                </div>
                <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                  <div className="text-[11px] text-nv-ink-muted">Net Charm (Δ / Day)</div>
                  <div
                    className={`text-sm font-bold mt-0.5 ${
                      decayAndTouch.netCharmPerDay >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {decayAndTouch.netCharmPerDay >= 0 ? '+' : ''}
                    {decayAndTouch.netCharmPerDay.toFixed(4)}
                  </div>
                </div>
                <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                  <div className="text-[11px] text-nv-ink-muted">Net Vomma (Volga)</div>
                  <div className="text-sm font-bold text-nv-info mt-0.5">
                    {decayAndTouch.netVommaPerPctSq >= 0 ? '+' : ''}
                    {decayAndTouch.netVommaPerPctSq.toFixed(3)}
                  </div>
                </div>
                <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                  <div className="text-[11px] text-nv-ink-muted">Short Touch Prob (PoT)</div>
                  <div
                    className={`text-sm font-bold mt-0.5 ${
                      decayAndTouch.maxShortTouchProbPct >= 65
                        ? 'text-nv-negative'
                        : decayAndTouch.maxShortTouchProbPct >= 40
                        ? 'text-nv-warn'
                        : 'text-nv-positive'
                    }`}
                  >
                    {decayAndTouch.mostThreatenedShortStrike
                      ? `${decayAndTouch.maxShortTouchProbPct.toFixed(1)}% (${decayAndTouch.mostThreatenedShortStrike})`
                      : 'No Short Legs'}
                  </div>
                </div>
              </div>

              {decayAndTouch.decayTimeline.length > 0 && (
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={decayAndTouch.decayTimeline}
                      margin={{ top: 8, right: 14, left: 0, bottom: 2 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                      <XAxis dataKey="dateLabel" tick={{ fontSize: 11, fill: '#94a3b8' }} />
                      <YAxis
                        tick={{ fontSize: 11, fill: '#94a3b8' }}
                        tickFormatter={(v) => `₹${Math.round(v / 1000)}k`}
                      />
                      <Tooltip
                        formatter={(val: unknown, name: unknown) => [
                          `₹${Number(val ?? 0).toLocaleString('en-IN')}`,
                          String(name ?? ''),
                        ]}
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          borderColor: '#334155',
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <ReferenceLine y={0} stroke="#64748b" strokeDasharray="3 3" />
                      <Line
                        type="monotone"
                        dataKey="pnlSpot"
                        name="P&L @ Static Spot"
                        stroke="#10b981"
                        strokeWidth={2.2}
                        dot={{ r: 2 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="pnlUp1Sigma"
                        name="P&L @ +0.65σ Drift"
                        stroke="#38bdf8"
                        strokeWidth={1.6}
                        strokeDasharray="4 2"
                        dot={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="pnlDown1Sigma"
                        name="P&L @ -0.65σ Drift"
                        stroke="#f43f5e"
                        strokeWidth={1.6}
                        strokeDasharray="4 2"
                        dot={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Risk-Budget Capital Position Sizer */}
          <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg overflow-hidden flex flex-col">
            <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex items-center justify-between">
              <h3 className="text-xs font-semibold text-nv-ink inline-flex items-center gap-1.5">
                <Calculator className="w-3.5 h-3.5 text-nv-accent" />
                <span>Risk-Budget Lot &amp; Margin Sizer</span>
              </h3>
              <span className="text-[11px] text-nv-ink-subtle">Cap drawdown to % of Capital</span>
            </div>

            {sizingPlan && (
              <div className="p-3.5 space-y-3 flex-1 flex flex-col justify-between text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-nv-ink-muted block mb-1">
                      Account Capital (₹)
                    </label>
                    <input
                      type="number"
                      min={25000}
                      step={50000}
                      value={accountCapitalInr}
                      onChange={(e) => setAccountCapitalInr(Math.max(10000, Number(e.target.value) || 0))}
                      className="h-8 w-full px-2.5 bg-nv-canvas border border-nv-border rounded-md num text-xs text-nv-ink"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-nv-ink-muted block mb-1">
                      Max Risk / Trade (%)
                    </label>
                    <input
                      type="number"
                      min={0.25}
                      max={15}
                      step={0.25}
                      value={maxRiskPct}
                      onChange={(e) => setMaxRiskPct(Math.max(0.25, Math.min(20, Number(e.target.value) || 1)))}
                      className="h-8 w-full px-2.5 bg-nv-canvas border border-nv-border rounded-md num text-xs text-nv-ink"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 num">
                  <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                    <div className="text-[11px] text-nv-ink-muted">Recommended Size</div>
                    <div className="text-base font-bold text-nv-accent mt-0.5">
                      {sizingPlan.recommendedLots} Lots
                    </div>
                    <div className="text-[10px] text-nv-ink-subtle">
                      Loss/Lot ₹{sizingPlan.maxLossPerLotInr.toLocaleString('en-IN')}
                    </div>
                  </div>
                  <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                    <div className="text-[11px] text-nv-ink-muted">Total Trade Risk</div>
                    <div className="text-base font-bold text-nv-negative mt-0.5">
                      ₹{sizingPlan.totalRiskInr.toLocaleString('en-IN')}
                    </div>
                    <div className="text-[10px] text-nv-ink-subtle">
                      Budget ₹{Math.round((accountCapitalInr * maxRiskPct) / 100).toLocaleString('en-IN')}
                    </div>
                  </div>
                  <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                    <div className="text-[11px] text-nv-ink-muted">Margin Required</div>
                    <div className="text-sm font-bold text-nv-ink mt-0.5">
                      ₹{sizingPlan.totalMarginInr.toLocaleString('en-IN')}
                    </div>
                    <div className="text-[10px] text-nv-ink-subtle">
                      Util {sizingPlan.marginUtilizationPct.toFixed(1)}% of capital
                    </div>
                  </div>
                  <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                    <div className="text-[11px] text-nv-ink-muted">Target Max Reward</div>
                    <div className="text-sm font-bold text-nv-positive mt-0.5">
                      {sizingPlan.projectedRewardAtMaxProfitInr !== null
                        ? `+₹${sizingPlan.projectedRewardAtMaxProfitInr.toLocaleString('en-IN')}`
                        : 'Unlimited'}
                    </div>
                    <div className="text-[10px] text-nv-ink-subtle">
                      Margin/Lot ₹{sizingPlan.marginPerLotInr.toLocaleString('en-IN')}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleApplySizedLots}
                  className="w-full h-8 rounded-md bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary text-xs font-semibold cursor-pointer"
                >
                  Apply {sizingPlan.recommendedLots}× Lots to Active Basket
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 1. Smart Adjustment / Roll Playbook (when active legs are stressed or naked) */}
      {matrixAndRepairs && matrixAndRepairs.adjustments.length > 0 && (
        <div className="bg-nv-surface border border-nv-accent/40 rounded-lg overflow-hidden">
          <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex items-center justify-between">
            <h3 className="text-xs font-semibold text-nv-ink inline-flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-nv-accent" />
              <span>Adjustment &amp; Repair Playbook ({matrixAndRepairs.adjustments.length} Active)</span>
            </h3>
            <span className="text-[11px] text-nv-ink-subtle">
              1-click strike roll or wing hedge updates Basket &amp; Payoff immediately
            </span>
          </div>
          <div className="divide-y divide-nv-border/60">
            {matrixAndRepairs.adjustments.map((adj) => (
              <div
                key={adj.id}
                className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-nv-ink flex items-center gap-2">
                    <span
                      className={
                        adj.severity === 'URGENT' ? 'text-nv-negative' : 'text-nv-accent'
                      }
                    >
                      {adj.severity}
                    </span>
                    <span>·</span>
                    <span>{adj.title}</span>
                  </div>
                  <div className="text-[11px] text-nv-ink-muted">
                    {adj.triggerReason} — {adj.actionSummary}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onApplyStrategyLegs(adj.adjustedLegs, adj.title)}
                  className="inline-flex items-center gap-1 h-7 px-3 rounded border border-nv-accent/50 bg-nv-accent/15 hover:bg-nv-accent/25 text-[11px] font-semibold text-nv-accent cursor-pointer shrink-0"
                >
                  <span>Apply Adjustment</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. 5x5 Spot Shock × IV Change Scenario Heatmap Matrix */}
      {matrixAndRepairs && matrixAndRepairs.rows.length > 0 && (
        <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-nv-ink">
                5×5 Scenario P&amp;L Heatmap Matrix (Spot Move × IV Shift)
              </h3>
              <p className="text-[11px] text-nv-ink-subtle">
                BSM portfolio revaluation across Spot shocks &amp; Volatility shifts at chosen horizon
              </p>
            </div>
            <div className="flex items-center gap-1 p-0.5 bg-nv-canvas border border-nv-border rounded-md">
              {(
                [
                  { id: 'T0', label: 'T+0 (Now)' },
                  { id: 'MID', label: 'Mid-Expiry' },
                  { id: 'EXPIRY', label: 'Expiry' },
                ] as const
              ).map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => setMatrixHorizon(h.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                    matrixHorizon === h.id
                      ? 'bg-nv-primary text-nv-on-primary'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {h.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto p-3">
            <table className="w-full text-center border-collapse text-xs num">
              <thead>
                <tr className="text-[11px] text-nv-ink-muted border-b border-nv-border">
                  <th className="py-2 px-2 text-left">IV \ Spot</th>
                  {matrixAndRepairs.spotShocksPct.map((sp) => (
                    <th key={sp} className="py-2 px-2">
                      <div>
                        {sp > 0 ? `+${sp}%` : sp === 0 ? 'Spot (0%)' : `${sp}%`}
                      </div>
                      <div className="text-[10px] font-normal text-nv-ink-subtle">
                        ₹{Math.round(chain.spotPrice * (1 + sp / 100)).toLocaleString('en-IN')}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50">
                {matrixAndRepairs.rows.map((rowCells, rIdx) => {
                  const ivShift = matrixAndRepairs.ivShocksPct[rIdx];
                  return (
                    <tr key={ivShift}>
                      <td className="py-2 px-2 text-left font-semibold text-nv-ink bg-nv-chrome border-r border-nv-border">
                        {ivShift > 0 ? `+${ivShift}% IV` : ivShift === 0 ? '0% IV' : `${ivShift}% IV`}
                      </td>
                      {rowCells.map((cell) => {
                        const isPos = cell.pnlInr >= 0;
                        const isCenter = cell.spotShockPct === 0 && cell.ivShockPct === 0;
                        const cellTone = isPos
                          ? Math.abs(cell.romPct) >= 18
                            ? 'bg-emerald-500/20'
                            : 'bg-emerald-500/10'
                          : Math.abs(cell.romPct) >= 18
                          ? 'bg-rose-500/20'
                          : 'bg-rose-500/10';
                        return (
                          <td
                            key={`${cell.ivShockPct}_${cell.spotShockPct}`}
                            className={`py-2 px-2 border border-nv-border/30 ${cellTone} ${
                              isCenter ? 'ring-1 ring-inset ring-nv-accent' : ''
                            }`}
                          >
                            <div
                              className={`font-bold ${
                                isPos ? 'text-nv-positive' : 'text-nv-negative'
                              }`}
                            >
                              {isPos ? '+' : ''}₹{cell.pnlInr.toLocaleString('en-IN')}
                            </div>
                            <div className="text-[10px] text-nv-ink-muted">
                              {cell.romPct >= 0 ? '+' : ''}
                              {cell.romPct.toFixed(1)}% · Δ{cell.netDelta.toFixed(2)}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. Quantsapp-Style View-Based Strategy Optimizer (includes Cross-Expiry Calendars & Diagonals) */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-nv-ink inline-flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-nv-accent" />
              <span>
                View-Based Strategy Optimizer · {chain.canonicalSymbol} ({chain.selectedExpiry})
                {nextExpiryChain ? ` + ${nextExpiryChain.selectedExpiry} Calendars` : ''}
              </span>
            </h3>
            <p className="text-[11px] text-nv-ink-subtle">
              Set directional view &amp; IV expectation to rank single-expiry and multi-expiry Calendar/Diagonal structures by POP, RoM &amp; Target P&amp;L
            </p>
          </div>
        </div>

        {/* Optimizer Input Controls */}
        <div className="p-3.5 border-b border-nv-border grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
          <div className="space-y-1.5">
            <span className="text-[11px] text-nv-ink-muted block">Market Outlook</span>
            <div className="grid grid-cols-2 gap-1">
              {OUTLOOK_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setOutlook(opt.id);
                    if (opt.id === 'BULLISH' && targetMovePct <= 0) setTargetMovePct(2);
                    else if (opt.id === 'BEARISH' && targetMovePct >= 0) setTargetMovePct(-2);
                    else if (opt.id === 'NEUTRAL') setTargetMovePct(0);
                  }}
                  className={`px-2 py-1.5 rounded text-[11px] font-medium border text-left cursor-pointer ${
                    outlook === opt.id
                      ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:bg-nv-surface-hover'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px]">
              <span className="text-nv-ink-muted">Expected Spot Target</span>
              <strong className="num text-nv-ink">
                {targetMovePct >= 0 ? '+' : ''}
                {targetMovePct.toFixed(1)}% (₹{targetSpot.toLocaleString('en-IN')})
              </strong>
            </div>
            <input
              type="range"
              min={-8}
              max={8}
              step={0.5}
              value={targetMovePct}
              onChange={(e) => setTargetMovePct(Number(e.target.value))}
              className="w-full"
            />
            <div className="flex justify-between text-[10px] num text-nv-ink-subtle">
              <button type="button" onClick={() => setTargetMovePct(-3)} className="hover:text-nv-ink cursor-pointer">-3%</button>
              <button type="button" onClick={() => setTargetMovePct(0)} className="hover:text-nv-ink cursor-pointer">Spot</button>
              <button
                type="button"
                onClick={() =>
                  setTargetMovePct(
                    Number((((chain.maxPainStrike - chain.spotPrice) / Math.max(1, chain.spotPrice)) * 100).toFixed(1))
                  )
                }
                className="hover:text-nv-ink cursor-pointer"
              >
                Max Pain
              </button>
              <button type="button" onClick={() => setTargetMovePct(3)} className="hover:text-nv-ink cursor-pointer">+3%</button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px]">
              <span className="text-nv-ink-muted">Expected IV Change</span>
              <strong className="num text-nv-ink">
                {expectedIvShift >= 0 ? '+' : ''}
                {expectedIvShift.toFixed(1)}% vol
              </strong>
            </div>
            <input
              type="range"
              min={-6}
              max={6}
              step={0.5}
              value={expectedIvShift}
              onChange={(e) => setExpectedIvShift(Number(e.target.value))}
              className="w-full"
            />
            <div className="text-[10px] text-nv-ink-subtle">
              Current ATM IV {chain.atmIvPct.toFixed(1)}% (IVR {chain.ivRank})
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[11px] text-nv-ink-muted block">Margin Cap Filter</span>
            <div className="flex flex-wrap gap-1">
              {[
                { val: 0, label: 'All Margins' },
                { val: 100_000, label: '≤ ₹1L' },
                { val: 200_000, label: '≤ ₹2L' },
                { val: 350_000, label: '≤ ₹3.5L' },
              ].map((cap) => (
                <button
                  key={cap.val}
                  type="button"
                  onClick={() => setMaxMarginCap(cap.val)}
                  className={`px-2.5 py-1.5 rounded text-[11px] font-medium border cursor-pointer ${
                    maxMarginCap === cap.val
                      ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {cap.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Ranked Strategy Candidates Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs num">
            <thead className="bg-nv-canvas border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
              <tr>
                <th className="px-3 py-2">Ranked Structure</th>
                <th className="px-2 py-2 text-right">PoP %</th>
                <th className="px-2 py-2 text-right">Max Profit</th>
                <th className="px-2 py-2 text-right">Max Loss</th>
                <th className="px-2 py-2 text-right">Est. Margin</th>
                <th className="px-2 py-2 text-right">RoM %</th>
                <th className="px-2 py-2 text-right">Target P&amp;L</th>
                <th className="px-2 py-2 text-right">Θ / Day</th>
                <th className="px-3 py-2 text-right">Load</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {optimizedCandidates.map((cand, idx) => (
                <tr key={cand.id} className="hover:bg-nv-surface-hover/50">
                  <td className="px-3 py-2">
                    <div className="font-semibold text-nv-ink flex items-center gap-1.5">
                      {idx === 0 && <Sparkles className="w-3 h-3 text-nv-accent shrink-0" />}
                      <span>{cand.name}</span>
                    </div>
                    <div className="text-[11px] text-nv-ink-subtle font-sans">
                      {cand.archetype} · {cand.rationale}
                    </div>
                  </td>
                  <td className="px-2 py-2 text-right font-semibold text-nv-info">
                    {cand.popPct.toFixed(1)}%
                  </td>
                  <td className="px-2 py-2 text-right font-semibold text-nv-positive">
                    {cand.isUnlimitedProfit
                      ? 'Unlimited'
                      : `₹${Math.round(cand.maxProfitInr).toLocaleString('en-IN')}`}
                  </td>
                  <td className="px-2 py-2 text-right font-semibold text-nv-negative">
                    {cand.isUnlimitedLoss
                      ? 'Unlimited'
                      : `₹${Math.round(cand.maxLossInr).toLocaleString('en-IN')}`}
                  </td>
                  <td className="px-2 py-2 text-right">
                    ₹{cand.estimatedMarginInr.toLocaleString('en-IN')}
                  </td>
                  <td className="px-2 py-2 text-right font-semibold text-nv-ink">
                    {cand.romPct !== null ? `${cand.romPct.toFixed(1)}%` : 'Unlim'}
                  </td>
                  <td
                    className={`px-2 py-2 text-right font-bold ${
                      cand.targetSpotPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {cand.targetSpotPnlInr >= 0 ? '+' : ''}₹
                    {Math.round(cand.targetSpotPnlInr).toLocaleString('en-IN')}
                  </td>
                  <td
                    className={`px-2 py-2 text-right ${
                      cand.netThetaPerDay >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {cand.netThetaPerDay >= 0 ? '+' : ''}₹
                    {Math.round(cand.netThetaPerDay).toLocaleString('en-IN')}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => onApplyStrategyLegs(cand.legs, cand.name)}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary text-[11px] font-semibold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Load</span>
                    </button>
                  </td>
                </tr>
              ))}
              {optimizedCandidates.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-6 text-center text-nv-ink-subtle">
                    No candidates fit under the current Margin Cap filter — raise Margin Cap or switch Outlook.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
