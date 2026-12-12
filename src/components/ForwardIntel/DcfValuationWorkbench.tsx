import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw, SlidersHorizontal, TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DcfAssumptions, ReverseDcfVerdict, StockRecord } from '../../types/market';
import {
  deriveBaseDcfFundamentals,
  runValuationWorkbench,
} from '../../../server/engines/valuationEngine';
import { formatInr, formatInrCr, formatSignedPct } from '../../utils/analytics';

interface DcfValuationWorkbenchProps {
  stock: StockRecord;
}

function verdictStyle(verdict: ReverseDcfVerdict): {
  badgeCls: string;
  accentText: string;
  subNote: string;
} {
  if (verdict === 'Underpricing Growth') {
    return {
      badgeCls: 'bg-nv-positive/15 text-nv-positive border-nv-positive/40',
      accentText: 'text-nv-positive',
      subNote: 'Market embeds slower FCF compounding than historical 5Y execution.',
    };
  }
  if (verdict === 'Priced for Perfection') {
    return {
      badgeCls: 'bg-nv-negative/15 text-nv-negative border-nv-negative/40',
      accentText: 'text-nv-negative',
      subNote: 'Current price demands faster FCF compounding than trailing 5Y delivery.',
    };
  }
  return {
    badgeCls: 'bg-nv-accent/15 text-nv-accent border-nv-accent/40',
    accentText: 'text-nv-accent',
    subNote: 'Implied FCF trajectory tracks closely with 5-year historical cash compounding.',
  };
}

export const DcfValuationWorkbench: React.FC<DcfValuationWorkbenchProps> = ({ stock }) => {
  const fundamentals = useMemo(() => {
    if (stock.forwardIntelligence?.fundamentals) {
      return stock.forwardIntelligence.fundamentals;
    }
    return deriveBaseDcfFundamentals({
      ticker: stock.ticker,
      sector: stock.sector,
      cmp: stock.cmp,
      marketCapCr: stock.marketCapCr,
      trailingPe: stock.trailingPe,
      fwdPe: stock.fwdPe,
      evEbitda: stock.evEbitda,
      opmPct: stock.opmPct,
      revenueCagr3yPct: stock.revenueCagr3yPct,
      revenueCagr5yPct: stock.revenueCagr5yPct,
      patCagr3yPct: stock.patCagr3yPct,
      roePct: stock.roePct,
      vgmScore: stock.vgmScore,
      statementFundamentals: stock.statementFundamentals,
    });
  }, [stock]);

  const [assumptions, setAssumptions] = useState<DcfAssumptions>(
    fundamentals.defaultAssumptions
  );

  // Reset live sliders whenever the inspected ticker changes
  useEffect(() => {
    setAssumptions(fundamentals.defaultAssumptions);
  }, [stock.ticker, fundamentals.defaultAssumptions]);

  const workbench = useMemo(
    () => runValuationWorkbench(fundamentals, stock.cmp, assumptions),
    [fundamentals, stock.cmp, assumptions]
  );

  const updateAssumption = (field: keyof DcfAssumptions, rawVal: number) => {
    if (!Number.isFinite(rawVal)) return;
    setAssumptions((prev) => {
      const next = { ...prev, [field]: rawVal };
      if (field === 'waccPct' && next.terminalGrowthPct > next.waccPct - 1.5) {
        next.terminalGrowthPct = Math.round((next.waccPct - 1.5) * 10) / 10;
      }
      if (field === 'terminalGrowthPct' && next.terminalGrowthPct > next.waccPct - 1.5) {
        next.terminalGrowthPct = Math.round((next.waccPct - 1.5) * 10) / 10;
      }
      return next;
    });
  };

  const resetDefaults = () => {
    setAssumptions(fundamentals.defaultAssumptions);
  };

  const reverse = workbench.reverseDcf;
  const vStyle = verdictStyle(reverse.verdict);
  const bear = workbench.scenarios[0];
  const base = workbench.scenarios[1];
  const bull = workbench.scenarios[2];

  const chartData = useMemo(
    () =>
      workbench.scenarios.map((s) => ({
        scenario: s.scenario,
        fairValue: s.fairValuePerShare,
        upsidePct: s.upsidePct,
      })),
    [workbench.scenarios]
  );

  const chartMaxY = useMemo(() => {
    const peak = Math.max(stock.cmp, ...chartData.map((d) => d.fairValue));
    return Math.ceil((peak * 1.14) / 50) * 50;
  }, [chartData, stock.cmp]);

  const maxAllowedTgr = Math.max(2.5, Math.min(8.0, Math.round((assumptions.waccPct - 1.5) * 10) / 10));

  const sliderConfigs: Array<{
    key: keyof DcfAssumptions;
    label: string;
    unit: string;
    min: number;
    max: number;
    step: number;
    testId: string;
  }> = [
    {
      key: 'revenueCagr5yPct',
      label: '5-Year Revenue CAGR',
      unit: '%',
      min: 0,
      max: 35,
      step: 0.5,
      testId: 'dcf-slider-revenue-cagr',
    },
    {
      key: 'targetEbitdaMarginPct',
      label: 'Target Steady-State EBITDA Margin',
      unit: '%',
      min: 6,
      max: 60,
      step: 0.5,
      testId: 'dcf-slider-ebitda-margin',
    },
    {
      key: 'waccPct',
      label: 'WACC / Discount Rate',
      unit: '%',
      min: 8.0,
      max: 16.0,
      step: 0.1,
      testId: 'dcf-slider-wacc',
    },
    {
      key: 'terminalGrowthPct',
      label: 'Terminal Growth Rate (g)',
      unit: '%',
      min: 2.0,
      max: maxAllowedTgr,
      step: 0.1,
      testId: 'dcf-slider-tgr',
    },
    {
      key: 'exitEvEbitdaMultiple',
      label: 'Exit EV / EBITDA Multiple',
      unit: 'x',
      min: 5.0,
      max: 40.0,
      step: 0.5,
      testId: 'dcf-slider-exit-multiple',
    },
  ];

  return (
    <div className="space-y-4" data-testid="dcf-valuation-workbench">
      {/* 1. Reverse DCF ("What's Priced In?") Card */}
      <section
        className="bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-3"
        data-testid="reverse-dcf-card"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-nv-accent" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink">
                Reverse DCF — What&apos;s Priced In?
              </h3>
            </div>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Solves backward from CMP {formatInr(stock.cmp)} at {reverse.waccPct.toFixed(1)}% WACC &amp;{' '}
              {reverse.terminalGrowthPct.toFixed(1)}% TGR
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold whitespace-nowrap ${
                workbench.dataBasis === 'AUDITED_STATEMENTS'
                  ? 'bg-nv-positive/12 text-nv-positive border-nv-positive/35'
                  : 'bg-amber-500/12 text-amber-400 border-amber-500/35'
              }`}
            >
              {workbench.dataBasis === 'AUDITED_STATEMENTS'
                ? 'AUDITED STATEMENTS'
                : 'SECTOR HEURISTIC'}
            </span>
            <span
              data-testid="reverse-dcf-verdict"
              className={`px-2.5 py-1 rounded border text-[11px] font-mono font-semibold whitespace-nowrap ${vStyle.badgeCls}`}
            >
              {reverse.verdict}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="bg-nv-surface border border-nv-border rounded-md p-2.5">
            <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
              Implied 5Y FCF CAGR
            </div>
            <div
              data-testid="reverse-dcf-implied-cagr"
              className={`num text-base font-bold mt-0.5 ${vStyle.accentText}`}
            >
              {reverse.implied5yFcfCagrPct.toFixed(1)}%
            </div>
            <div className="text-[11px] text-nv-ink-subtle">Required by CMP</div>
          </div>

          <div className="bg-nv-surface border border-nv-border rounded-md p-2.5">
            <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
              Historical 5Y FCF CAGR
            </div>
            <div className="num text-base font-bold text-nv-ink mt-0.5">
              {reverse.historical5yFcfCagrPct.toFixed(1)}%
            </div>
            <div className="text-[11px] text-nv-ink-subtle">Trailing execution</div>
          </div>

          <div className="bg-nv-surface border border-nv-border rounded-md p-2.5">
            <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
              Expectation Spread
            </div>
            <div
              className={`num text-base font-bold mt-0.5 ${
                reverse.spreadPct <= -1.5
                  ? 'text-nv-positive'
                  : reverse.spreadPct >= 1.5
                  ? 'text-nv-negative'
                  : 'text-nv-accent'
              }`}
            >
              {reverse.spreadPct >= 0 ? '+' : ''}
              {reverse.spreadPct.toFixed(1)}%
            </div>
            <div className="text-[11px] text-nv-ink-subtle">Implied − Historical</div>
          </div>

          <div className="bg-nv-surface border border-nv-border rounded-md p-2.5">
            <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
              Market Implied EV
            </div>
            <div className="num text-sm font-bold text-nv-ink mt-1">
              {formatInrCr(reverse.marketImpliedEvCr)}
            </div>
            <div className="num text-[11px] text-nv-ink-subtle">
              Base FCF {formatInrCr(reverse.currentFcfCr)}
            </div>
          </div>
        </div>

        <p className="text-[11px] text-nv-ink-2">{vStyle.subNote}</p>
      </section>

      {/* 2. Interactive DCF Assumptions Sliders + Bear / Base / Bull Scenario Bar */}
      <section className="bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-nv-accent" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink">
                Interactive DCF &amp; Valuation Workbench
              </h3>
            </div>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              50/50 blended Gordon Growth ({formatInr(workbench.gordonBaseFairValue, 0)}) &amp; Exit EV/EBITDA (
              {formatInr(workbench.exitMultipleBaseFairValue, 0)}) · Base Rev{' '}
              {formatInrCr(fundamentals.baseRevenueCr)}
            </p>
          </div>
          <button
            type="button"
            onClick={resetDefaults}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-nv-ink-2 bg-nv-surface hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3 text-nv-ink-muted" />
            Reset Base
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: 5 Live Range Sliders + Synced Numeric Inputs */}
          <div className="lg:col-span-6 space-y-2.5">
            {sliderConfigs.map((cfg) => {
              const val = assumptions[cfg.key];
              return (
                <div
                  key={cfg.key}
                  className="bg-nv-surface border border-nv-border rounded-md px-3 py-2 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={cfg.testId}
                      className="text-[11px] font-medium text-nv-ink-2"
                    >
                      {cfg.label}
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        aria-label={`${cfg.label} numeric value`}
                        data-testid={`${cfg.testId}-input`}
                        min={cfg.min}
                        max={cfg.max}
                        step={cfg.step}
                        value={val}
                        onChange={(e) => updateAssumption(cfg.key, Number(e.target.value))}
                        className="num w-16 h-6 px-1.5 text-right text-[11px] font-semibold text-nv-ink bg-nv-canvas border border-nv-border-strong focus:border-nv-accent rounded focus:outline-none"
                      />
                      <span className="num text-[11px] text-nv-ink-muted w-3">{cfg.unit}</span>
                    </div>
                  </div>
                  <input
                    id={cfg.testId}
                    data-testid={cfg.testId}
                    type="range"
                    min={cfg.min}
                    max={cfg.max}
                    step={cfg.step}
                    value={val}
                    onChange={(e) => updateAssumption(cfg.key, Number(e.target.value))}
                    className="w-full h-1.5 bg-nv-surface-2 rounded-lg appearance-none cursor-pointer accent-nv-accent"
                  />
                  <div className="flex justify-between text-[11px] num text-nv-ink-subtle">
                    <span>
                      {cfg.min}
                      {cfg.unit}
                    </span>
                    <span>
                      Desk Default: {fundamentals.defaultAssumptions[cfg.key]}
                      {cfg.unit}
                    </span>
                    <span>
                      {cfg.max}
                      {cfg.unit}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right: Bear / Base / Bull Scenario Cards + Live Recharts Bar */}
          <div className="lg:col-span-6 space-y-3">
            <div className="grid grid-cols-3 gap-2">
              {[
                { item: bear, label: 'Bear Case', accent: 'text-nv-negative', border: 'border-nv-negative/30', testId: 'dcf-bear-fv' },
                { item: base, label: 'Base Case', accent: 'text-nv-accent', border: 'border-nv-accent/45', testId: 'dcf-base-fv' },
                { item: bull, label: 'Bull Case', accent: 'text-nv-positive', border: 'border-nv-positive/35', testId: 'dcf-bull-fv' },
              ].map(({ item, label, accent, border, testId }) => (
                <div
                  key={item.scenario}
                  className={`bg-nv-surface border ${border} rounded-md p-2.5`}
                >
                  <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                    {label}
                  </div>
                  <div data-testid={testId} className={`num text-sm font-bold mt-0.5 ${accent}`}>
                    {formatInr(item.fairValuePerShare, 0)}
                  </div>
                  <div
                    className={`num text-[11px] font-semibold ${
                      item.upsidePct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {formatSignedPct(item.upsidePct, 1)} vs CMP
                  </div>
                  <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                    CAGR {item.revenueCagr5yPct.toFixed(1)}% · {item.waccPct.toFixed(1)}% WACC
                  </div>
                </div>
              ))}
            </div>

            {/* Live Recharts Bear/Base/Bull Comparison Bar */}
            <div className="bg-nv-surface border border-nv-border rounded-md p-3">
              <div className="flex items-center justify-between text-[11px] text-nv-ink-muted mb-1.5">
                <span className="uppercase tracking-wider font-semibold">
                  Scenario Fair Value vs. CMP (₹/sh)
                </span>
                <span className="num text-nv-accent">CMP: {formatInr(stock.cmp, 0)}</span>
              </div>
              <div className="h-[195px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    margin={{ top: 10, right: 12, left: 4, bottom: 2 }}
                  >
                    <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="scenario"
                      tick={{ fill: 'var(--nv-chart-axis)', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, chartMaxY]}
                      width={52}
                      tickFormatter={(v) => `₹${v}`}
                      tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: 'var(--nv-surface-hover)', opacity: 0.55 }}
                      contentStyle={{
                        backgroundColor: 'var(--nv-chart-tooltip-bg)',
                        borderColor: 'var(--nv-chart-tooltip-border)',
                        borderRadius: 6,
                        fontSize: 11,
                        fontFamily: 'JetBrains Mono, monospace',
                      }}
                      formatter={(val: unknown, _name, props) => {
                        const row = props?.payload as { upsidePct?: number } | undefined;
                        const up = row?.upsidePct ?? 0;
                        return [
                          `${formatInr(Number(val), 0)} (${up >= 0 ? '+' : ''}${up.toFixed(1)}%)`,
                          'Fair Value',
                        ];
                      }}
                    />
                    <ReferenceLine
                      y={stock.cmp}
                      stroke="var(--nv-accent)"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      label={{
                        value: `CMP ₹${Math.round(stock.cmp)}`,
                        position: 'insideTopLeft',
                        fill: 'var(--nv-accent)',
                        fontSize: 10,
                        fontFamily: 'JetBrains Mono, monospace',
                      }}
                    />
                    <Bar dataKey="fairValue" radius={[4, 4, 0, 0]} maxBarSize={54} isAnimationActive={false}>
                      {chartData.map((entry) => (
                        <Cell
                          key={entry.scenario}
                          fill={
                            entry.scenario === 'Bear'
                              ? '#EF4444'
                              : entry.scenario === 'Base'
                              ? '#38BDF8'
                              : '#10B981'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. 5x5 WACC vs. Terminal Growth Sensitivity Matrix */}
      <section
        className="bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-2.5"
        data-testid="dcf-sensitivity-grid"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink">
              5×5 WACC vs. Terminal Growth Rate Sensitivity (Fair Value ₹/sh)
            </h3>
            <p className="text-[11px] text-nv-ink-subtle">
              Emerald cells trade above CMP ({formatInr(stock.cmp, 0)}); amber ring marks active Base Case
            </p>
          </div>
          <span className="num text-[11px] text-nv-ink-muted">
            Net Debt: {formatInrCr(fundamentals.netDebtCr)}
          </span>
        </div>

        <div className="overflow-x-auto border border-nv-border rounded-md">
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="bg-nv-chrome border-b border-nv-border text-nv-ink-muted">
                <th className="px-2.5 py-2 text-left font-mono text-[11px] uppercase">
                  WACC \ TGR
                </th>
                {workbench.sensitivity.tgrSteps.map((tgr, cIdx) => (
                  <th
                    key={`tgr-${cIdx}`}
                    className={`num px-2.5 py-2 text-right font-semibold ${
                      cIdx === workbench.sensitivity.baseColIdx ? 'text-nv-accent' : 'text-nv-ink-muted'
                    }`}
                  >
                    {tgr.toFixed(1)}%
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {workbench.sensitivity.waccSteps.map((wacc, rIdx) => (
                <tr key={`wacc-${rIdx}`} className="bg-nv-surface">
                  <td
                    className={`num px-2.5 py-2 font-semibold bg-nv-chrome border-r border-nv-border ${
                      rIdx === workbench.sensitivity.baseRowIdx ? 'text-nv-accent' : 'text-nv-ink-muted'
                    }`}
                  >
                    {wacc.toFixed(1)}%
                  </td>
                  {workbench.sensitivity.grid[rIdx].map((fv, cIdx) => {
                    const isBase =
                      rIdx === workbench.sensitivity.baseRowIdx &&
                      cIdx === workbench.sensitivity.baseColIdx;
                    const deltaPct = ((fv - stock.cmp) / Math.max(1, stock.cmp)) * 100;
                    const cellTone = isBase
                      ? 'bg-nv-accent/20 text-nv-ink font-bold ring-1 ring-inset ring-nv-accent'
                      : deltaPct >= 10
                      ? 'bg-nv-positive/14 text-nv-positive font-semibold'
                      : deltaPct >= 0
                      ? 'bg-nv-positive/6 text-nv-ink-2'
                      : deltaPct <= -10
                      ? 'bg-nv-negative/12 text-nv-negative'
                      : 'bg-nv-surface text-nv-ink-muted';

                    return (
                      <td
                        key={`cell-${rIdx}-${cIdx}`}
                        className={`num px-2.5 py-2 text-right whitespace-nowrap ${cellTone}`}
                        title={`WACC ${wacc.toFixed(1)}% · TGR ${workbench.sensitivity.tgrSteps[cIdx].toFixed(1)}% -> ${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}% vs CMP`}
                      >
                        {formatInr(fv, 0)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Compact 5-Year FCF Projection Strip */}
        <div className="pt-1">
          <div className="text-[11px] uppercase tracking-wider text-nv-ink-subtle mb-1.5">
            Explicit 5-Year Unlevered FCF Trajectory (INR Cr)
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            {workbench.projections5y.map((yr) => (
              <div
                key={yr.fy}
                className="bg-nv-surface border border-nv-border rounded px-2 py-1.5 text-center"
              >
                <div className="num text-[11px] text-nv-ink-muted">{yr.fy}</div>
                <div className="num text-[11px] font-semibold text-nv-ink mt-0.5">
                  ₹{yr.fcfCr.toLocaleString('en-IN')}
                </div>
                <div className="num text-[11px] text-nv-ink-subtle">
                  OPM {yr.ebitdaMarginPct.toFixed(1)}%
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
