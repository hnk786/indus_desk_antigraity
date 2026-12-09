import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import type { InstitutionalReport, ValuationFootballMethod } from '../types/research';
import { formatInr, formatSignedPct } from '../utils/analytics';

interface ReportExhibitsProps {
  report: InstitutionalReport;
}

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: 'var(--nv-chart-tooltip-bg)',
  border: '1px solid var(--nv-chart-tooltip-border)',
  borderRadius: '6px',
  fontSize: '11px',
  fontFamily: 'JetBrains Mono, monospace',
  color: 'var(--nv-ink)',
};

function computePaddedDomain(values: number[], padRatio = 0.14): [number, number] {
  const valid = values.filter((v) => Number.isFinite(v));
  if (valid.length === 0) return [0, 100];
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const span = Math.max(max - min, Math.abs(max) * 0.1, 1);
  return [Math.floor((min - span * padRatio) * 10) / 10, Math.ceil((max + span * padRatio) * 10) / 10];
}

const ExhibitShell: React.FC<{
  code: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
  className?: string;
}> = ({ code, title, subtitle, children, className = '' }) => (
  <div
    className={`report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 flex flex-col justify-between print-avoid-break ${className}`}
  >
    <div className="mb-2.5 flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="num text-[11px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-nv-surface border border-nv-border text-nv-accent print-amber">
            {code}
          </span>
          <h4 className="text-xs font-semibold text-nv-ink truncate">{title}</h4>
        </div>
        <p className="text-[11px] text-nv-ink-subtle print-muted mt-0.5 truncate">{subtitle}</p>
      </div>
    </div>
    {children}
  </div>
);

/**
 * Custom crisp SVG Valuation Football Field (5 methods + vertical CMP marker)
 */
const ValuationFootballFieldChart: React.FC<{
  methods: ValuationFootballMethod[];
  cmp: number;
  baseTarget: number;
}> = ({ methods, cmp, baseTarget }) => {
  const allPrices = [...methods.flatMap((m) => [m.low, m.high]), cmp, baseTarget];
  const minPrice = Math.min(...allPrices) * 0.94;
  const maxPrice = Math.max(...allPrices) * 1.06;
  const span = Math.max(maxPrice - minPrice, 1);
  const pct = (val: number) => Math.max(0, Math.min(100, ((val - minPrice) / span) * 100));

  const cmpPct = pct(cmp);
  const targetPct = pct(baseTarget);

  return (
    <div className="space-y-2.5 pt-1">
      {/* Legend & Reference Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <span className="text-nv-ink-muted print-muted">
          Range: {formatInr(minPrice, 0)} – {formatInr(maxPrice, 0)}
        </span>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-nv-accent print-amber">
            <span className="w-2.5 h-0.5 bg-nv-accent inline-block" />
            CMP {formatInr(cmp, 0)}
          </span>
          <span className="inline-flex items-center gap-1.5 text-nv-positive print-positive">
            <span className="w-2.5 h-0.5 bg-nv-positive inline-block" />
            Target {formatInr(baseTarget, 0)}
          </span>
        </div>
      </div>

      {/* Horizontal Floating Range Bars */}
      <div className="relative space-y-2.5 pt-2 pb-1">
        {/* Vertical CMP line */}
        <div
          className="absolute top-0 bottom-0 border-l border-dashed border-nv-accent/80 z-10 pointer-events-none"
          style={{ left: `calc(130px + (100% - 130px) * ${(cmpPct / 100).toFixed(4)})` }}
        />
        {/* Vertical Base Target line */}
        <div
          className="absolute top-0 bottom-0 border-l border-dashed border-nv-positive/70 z-10 pointer-events-none"
          style={{ left: `calc(130px + (100% - 130px) * ${(targetPct / 100).toFixed(4)})` }}
        />

        {methods.map((m) => {
          const left = pct(m.low);
          const right = pct(m.high);
          const mid = pct(m.mid);
          const width = Math.max(4, right - left);
          return (
            <div key={m.method} className="flex items-center gap-2.5">
              <div className="w-[122px] shrink-0 text-right pr-1">
                <div className="text-[11px] font-medium text-nv-ink truncate">{m.method}</div>
                <div className="text-[11px] text-nv-ink-subtle print-muted truncate">{m.note}</div>
              </div>
              <div className="flex-1 relative h-7 bg-nv-surface border border-nv-border/80 rounded overflow-hidden">
                <div
                  className="absolute top-1.5 bottom-1.5 rounded bg-sky-500/30 border border-sky-400/70"
                  style={{ left: `${left}%`, width: `${width}%` }}
                />
                <div
                  className="absolute top-1 bottom-1 w-1 rounded bg-nv-ink"
                  style={{ left: `calc(${mid}% - 2px)` }}
                  title={`Midpoint: ${formatInr(m.mid, 0)}`}
                />
                <span
                  className="num absolute top-1/2 -translate-y-1/2 text-[11px] text-nv-ink-2 px-1"
                  style={{ left: `${Math.min(Math.max(left, 1), 62)}%` }}
                >
                  {formatInr(m.low, 0)} – {formatInr(m.high, 0)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ReportExhibits: React.FC<ReportExhibitsProps> = ({ report }) => {
  if (report.reportType === 'sector') {
    const traj = report.section2.sectorTrajectory ?? [];
    const scatter = report.section2.sectorPeerScatter ?? [];
    const rrg = report.section2.sectorRrgPeers ?? [];
    const breadth = report.section2.sectorBreadth;

    const peDomain = computePaddedDomain(scatter.map((p) => p.fwdPe), 0.18);
    const grDomain = computePaddedDomain(scatter.map((p) => p.fwdEpsGrowthPct), 0.22);
    const medianPe =
      scatter.length > 0
        ? scatter.reduce((a, b) => a + b.fwdPe, 0) / scatter.length
        : 22;
    const medianGr =
      scatter.length > 0
        ? scatter.reduce((a, b) => a + b.fwdEpsGrowthPct, 0) / scatter.length
        : 15;

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {/* Sector Exhibit 2A: Revenue, EPS & Margin Trajectory */}
        <ExhibitShell
          code="EXH 2A"
          title={`NSE ${report.sector} Revenue, EPS & OPM Trajectory`}
          subtitle="Indexed Revenue & EPS (FY25A = 100) vs. Aggregate Operating Margin %"
        >
          <div className="h-[225px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={traj} margin={{ top: 10, right: 10, left: -12, bottom: 2 }}>
                <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="fy" tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }} axisLine={{ stroke: 'var(--nv-chart-grid)' }} tickLine={false} />
                <YAxis
                  yAxisId="left"
                  domain={computePaddedDomain(traj.flatMap((d) => [d.revenueIndex, d.epsIndex]), 0.16)}
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  domain={computePaddedDomain(traj.map((d) => d.opmPct), 0.2)}
                  tick={{ fill: 'var(--nv-accent)', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `${v}%`}
                />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Bar yAxisId="left" dataKey="revenueIndex" name="Revenue Idx" fill="var(--nv-info)" radius={[3, 3, 0, 0]} maxBarSize={22} isAnimationActive={false} />
                <Bar yAxisId="left" dataKey="epsIndex" name="EPS Idx" fill="var(--nv-positive)" radius={[3, 3, 0, 0]} maxBarSize={22} isAnimationActive={false} />
                <Line yAxisId="right" type="monotone" dataKey="opmPct" name="OPM %" stroke="var(--nv-accent)" strokeWidth={2} dot={{ r: 3, fill: 'var(--nv-accent)' }} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </ExhibitShell>

        {/* Sector Exhibit 2B: Peer Valuation vs Fwd EPS Growth Scatter */}
        <ExhibitShell
          code="EXH 2B"
          title="Peer Valuation (Fwd P/E) vs. Fwd EPS Growth"
          subtitle="Constituent valuation-growth trade-off with sector average crosshairs"
        >
          <div className="h-[225px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 18, right: 24, left: -8, bottom: 8 }}>
                <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" />
                <XAxis
                  type="number"
                  dataKey="fwdEpsGrowthPct"
                  name="3Y EPS Growth"
                  domain={grDomain}
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                  tickFormatter={(v) => `${v}%`}
                  axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                />
                <YAxis
                  type="number"
                  dataKey="fwdPe"
                  name="Fwd P/E"
                  domain={peDomain}
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                  tickFormatter={(v) => `${v}x`}
                  axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                />
                <ZAxis type="number" dataKey="marketCapCr" range={[60, 220]} />
                <ReferenceLine x={medianGr} stroke="var(--nv-border-strong)" strokeDasharray="3 3" />
                <ReferenceLine y={medianPe} stroke="var(--nv-border-strong)" strokeDasharray="3 3" />
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  formatter={(value, name) => [
                    name === 'Fwd P/E' ? `${Number(value).toFixed(1)}x` : `${Number(value).toFixed(1)}%`,
                    name,
                  ]}
                />
                <Scatter data={scatter} fill="var(--nv-info)" isAnimationActive={false}>
                  {scatter.map((entry) => (
                    <Cell
                      key={entry.ticker}
                      fill={entry.vgmGrade === 'A' ? '#10B981' : entry.vgmGrade === 'B' ? '#38BDF8' : '#F59E0B'}
                    />
                  ))}
                  <LabelList dataKey="ticker" position="top" offset={7} style={{ fill: 'var(--nv-ink)', fontSize: 10, fontFamily: 'JetBrains Mono' }} />
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </ExhibitShell>

        {/* Sector Exhibit 2C: RRG + Technical Breadth (% > 50/200 DMA) */}
        <ExhibitShell
          code="EXH 2C"
          title="Relative Rotation Graph (RRG) & Technical Breadth"
          subtitle="JdK RS-Ratio vs. RS-Momentum across all 6 NSE sectors + constituent DMA breadth"
          className="lg:col-span-2"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
            <div className="lg:col-span-8 h-[230px]">
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 18, right: 20, left: -10, bottom: 8 }}>
                  <ReferenceArea x1={100} x2={109} y1={100} y2={109} fill="var(--nv-positive)" fillOpacity={0.07} />
                  <ReferenceArea x1={91} x2={100} y1={100} y2={109} fill="var(--nv-info)" fillOpacity={0.06} />
                  <ReferenceArea x1={100} x2={109} y1={91} y2={100} fill="var(--nv-accent)" fillOpacity={0.06} />
                  <ReferenceArea x1={91} x2={100} y1={91} y2={100} fill="var(--nv-negative)" fillOpacity={0.06} />
                  <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" />
                  <XAxis type="number" dataKey="rsRatio" domain={[91, 109]} tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }} axisLine={{ stroke: 'var(--nv-chart-grid)' }} />
                  <YAxis type="number" dataKey="rsMomentum" domain={[91, 109]} tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }} axisLine={{ stroke: 'var(--nv-chart-grid)' }} />
                  <ReferenceLine x={100} stroke="var(--nv-border-strong)" strokeDasharray="4 4" />
                  <ReferenceLine y={100} stroke="var(--nv-border-strong)" strokeDasharray="4 4" />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Scatter data={rrg} isAnimationActive={false}>
                    {rrg.map((pt) => (
                      <Cell
                        key={pt.sector}
                        fill={pt.isSubject ? '#F59E0B' : pt.quadrant === 'LEADING' ? '#10B981' : pt.quadrant === 'LAGGING' ? '#EF4444' : '#38BDF8'}
                        stroke={pt.isSubject ? '#F8FAFC' : 'none'}
                        strokeWidth={pt.isSubject ? 2 : 0}
                      />
                    ))}
                    <LabelList dataKey="sector" position="top" offset={7} style={{ fill: 'var(--nv-ink)', fontSize: 10, fontFamily: 'JetBrains Mono' }} />
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            </div>

            {breadth && (
              <div className="lg:col-span-4 space-y-3 bg-nv-surface border border-nv-border rounded-lg p-3.5 report-subcard">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
                  NSE {report.sector} Breadth Pulse
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-nv-ink-2">Above 50-DMA</span>
                    <span className="num font-bold text-nv-positive print-positive">{breadth.above50DmaPct}%</span>
                  </div>
                  <div className="h-2 bg-nv-surface-2 rounded-full overflow-hidden">
                    <div className="h-full bg-nv-positive rounded-full" style={{ width: `${breadth.above50DmaPct}%` }} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-nv-ink-2">Above 200-DMA</span>
                    <span className="num font-bold text-nv-info">{breadth.above200DmaPct}%</span>
                  </div>
                  <div className="h-2 bg-nv-surface-2 rounded-full overflow-hidden">
                    <div className="h-full bg-sky-400 rounded-full" style={{ width: `${breadth.above200DmaPct}%` }} />
                  </div>
                </div>
                <div className="pt-2 border-t border-nv-border flex items-center justify-between text-xs">
                  <span className="text-nv-ink-muted print-muted">Session Advance / Decline</span>
                  <span className="num font-semibold">
                    <span className="text-nv-positive print-positive">{breadth.advCount} Adv</span>
                    <span className="text-nv-ink-subtle mx-1.5">/</span>
                    <span className="text-nv-negative print-negative">{breadth.decCount} Dec</span>
                  </span>
                </div>
              </div>
            )}
          </div>
        </ExhibitShell>
      </div>
    );
  }

  // =========================================================================
  // STOCK EXHIBITS (All 9 Institutional Exhibits)
  // =========================================================================
  const priceRel = report.section2.priceVsNifty12m ?? [];
  const qSurprise = report.section2.quarterlySurprise ?? [];
  const annual = report.section2.annualTrajectory ?? [];
  const football = report.section2.valuationFootballField ?? [];
  const fcff = report.section2.fcffVsPv5y ?? [];
  const revDcf = report.section2.reverseDcfCurve ?? [];
  const boll = report.section2.bollinger60d ?? [];
  const kpi = report.stockKpis!;
  const tech = report.section7.technicals;

  const targetMin = Math.min(kpi.bearTarget, kpi.cmp) * 0.94;
  const targetMax = Math.max(kpi.bullTarget, kpi.cmp) * 1.05;
  const targetSpan = Math.max(targetMax - targetMin, 1);
  const targetPos = (v: number) => Math.max(2, Math.min(98, ((v - targetMin) / targetSpan) * 100));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
      {/* Exhibit 2A: 12M Price vs NIFTY 500 (Rebased = 100) */}
      <ExhibitShell
        code="EXH 2A"
        title={`12M Relative Performance: ${report.subjectKey} vs. NIFTY 500`}
        subtitle="Rebased = 100 from Dec 25 through Nov 26"
      >
        <div className="h-[205px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={priceRel} margin={{ top: 10, right: 12, left: -14, bottom: 2 }}>
              <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="month" tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }} axisLine={{ stroke: 'var(--nv-chart-grid)' }} tickLine={false} interval={1} />
              <YAxis
                domain={computePaddedDomain(priceRel.flatMap((d) => [d.stock, d.nifty500]), 0.14)}
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <ReferenceLine y={100} stroke="var(--nv-border-strong)" strokeDasharray="3 3" />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Line type="monotone" dataKey="stock" name={report.subjectKey} stroke="var(--nv-accent)" strokeWidth={2.2} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="nifty500" name="NIFTY 500" stroke="var(--nv-border-strong)" strokeWidth={1.6} strokeDasharray="4 4" dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </ExhibitShell>

      {/* Exhibit 2B: Quarterly EPS Surprise & OPM % */}
      <ExhibitShell
        code="EXH 2B"
        title="Quarterly EPS Surprise & Operating Margin %"
        subtitle="Consensus Est. EPS vs. Actual EPS (INR) and OPM % trajectory"
      >
        <div className="h-[205px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={qSurprise} margin={{ top: 10, right: 8, left: -14, bottom: 2 }}>
              <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="quarter" tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }} axisLine={{ stroke: 'var(--nv-chart-grid)' }} tickLine={false} />
              <YAxis
                yAxisId="left"
                domain={computePaddedDomain(qSurprise.flatMap((q) => [q.estEps, q.actEps]), 0.22)}
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={computePaddedDomain(qSurprise.map((q) => q.opmPct), 0.25)}
                tick={{ fill: 'var(--nv-accent)', fontSize: 10 }}
                tickFormatter={(v) => `${v}%`}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Bar yAxisId="left" dataKey="estEps" name="Est EPS (₹)" fill="var(--nv-border-strong)" radius={[3, 3, 0, 0]} maxBarSize={20} isAnimationActive={false} />
              <Bar yAxisId="left" dataKey="actEps" name="Act EPS (₹)" fill="var(--nv-positive)" radius={[3, 3, 0, 0]} maxBarSize={20} isAnimationActive={false} />
              <Line yAxisId="right" type="monotone" dataKey="opmPct" name="OPM %" stroke="var(--nv-accent)" strokeWidth={2} dot={{ r: 3, fill: 'var(--nv-accent)' }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </ExhibitShell>

      {/* Exhibit 2C: Revenue & EBITDA Margin Trajectory */}
      <ExhibitShell
        code="EXH 2C"
        title="Revenue & EBITDA Margin Trajectory (FY23A–FY28E)"
        subtitle="Consolidated Revenue (INR Cr) bars with EBITDA Margin % overlay"
      >
        <div className="h-[205px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={annual} margin={{ top: 10, right: 8, left: -4, bottom: 2 }}>
              <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="fy" tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }} axisLine={{ stroke: 'var(--nv-chart-grid)' }} tickLine={false} />
              <YAxis
                yAxisId="left"
                domain={computePaddedDomain(annual.map((a) => a.revenueCr), 0.16)}
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                tickFormatter={(v) => `${(Number(v) / 1000).toFixed(0)}k`}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={computePaddedDomain(annual.map((a) => a.ebitdaMarginPct), 0.25)}
                tick={{ fill: 'var(--nv-positive)', fontSize: 10 }}
                tickFormatter={(v) => `${v}%`}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Bar yAxisId="left" dataKey="revenueCr" name="Revenue (₹ Cr)" radius={[3, 3, 0, 0]} maxBarSize={24} isAnimationActive={false}>
                {annual.map((row) => (
                  <Cell key={row.fy} fill={row.isProjected ? '#38BDF8' : '#1E3A5F'} />
                ))}
              </Bar>
              <Line yAxisId="right" type="monotone" dataKey="ebitdaMarginPct" name="EBITDA Margin %" stroke="var(--nv-positive)" strokeWidth={2} dot={{ r: 3, fill: 'var(--nv-positive)' }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </ExhibitShell>

      {/* Exhibit 2D: Diluted EPS & ROE % */}
      <ExhibitShell
        code="EXH 2D"
        title="Diluted EPS & Return on Equity (FY23A–FY28E)"
        subtitle="Annual Diluted EPS (INR) vs. Return on Equity (%)"
      >
        <div className="h-[205px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={annual} margin={{ top: 10, right: 8, left: -12, bottom: 2 }}>
              <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="fy" tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }} axisLine={{ stroke: 'var(--nv-chart-grid)' }} tickLine={false} />
              <YAxis
                yAxisId="left"
                domain={computePaddedDomain(annual.map((a) => a.dilutedEps), 0.18)}
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={computePaddedDomain(annual.map((a) => a.roePct), 0.22)}
                tick={{ fill: 'var(--nv-accent)', fontSize: 10 }}
                tickFormatter={(v) => `${v}%`}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Bar yAxisId="left" dataKey="dilutedEps" name="Diluted EPS (₹)" radius={[3, 3, 0, 0]} maxBarSize={24} isAnimationActive={false}>
                {annual.map((row) => (
                  <Cell key={row.fy} fill={row.isProjected ? '#818CF8' : '#312E81'} />
                ))}
              </Bar>
              <Line yAxisId="right" type="monotone" dataKey="roePct" name="ROE %" stroke="var(--nv-accent)" strokeWidth={2} dot={{ r: 3, fill: 'var(--nv-accent)' }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </ExhibitShell>

      {/* Exhibit 2E: Bear / Base / Bull Target Bar */}
      <ExhibitShell
        code="EXH 2E"
        title="12-Month Scenario Target Corridor (Bear / Base / Bull)"
        subtitle="Probability-weighted target price range anchored against current NSE CMP"
      >
        <div className="space-y-4 py-2">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="bg-nv-surface border border-nv-negative/30 rounded-md p-2 report-subcard">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted">Bear Case (20%)</div>
              <div className="num text-sm font-bold text-nv-negative print-negative mt-0.5">{formatInr(kpi.bearTarget, 0)}</div>
              <div className="num text-[11px] text-nv-negative print-negative">
                {formatSignedPct(((kpi.bearTarget - kpi.cmp) / kpi.cmp) * 100, 1)}
              </div>
            </div>
            <div className="bg-nv-surface border border-nv-accent/40 rounded-md p-2 report-subcard">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted">Base Target (60%)</div>
              <div className="num text-sm font-bold text-nv-accent print-amber mt-0.5">{formatInr(kpi.targetPrice12m, 0)}</div>
              <div className={`num text-[11px] ${kpi.upsidePct >= 0 ? 'text-nv-positive print-positive' : 'text-nv-negative print-negative'}`}>
                {formatSignedPct(kpi.upsidePct, 1)}
              </div>
            </div>
            <div className="bg-nv-surface border border-nv-positive/35 rounded-md p-2 report-subcard">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted">Bull Case (20%)</div>
              <div className="num text-sm font-bold text-nv-positive print-positive mt-0.5">{formatInr(kpi.bullTarget, 0)}</div>
              <div className="num text-[11px] text-nv-positive print-positive">
                {formatSignedPct(((kpi.bullTarget - kpi.cmp) / kpi.cmp) * 100, 1)}
              </div>
            </div>
          </div>

          {/* Visual Spectrum Track */}
          <div className="pt-4 pb-2 px-1">
            <div className="relative h-3 rounded-full bg-gradient-to-r from-[#EF4444]/60 via-[#F59E0B]/60 to-[#10B981]/60 border border-nv-border-strong">
              {/* CMP Marker */}
              <div
                className="absolute -top-5 -translate-x-1/2 flex flex-col items-center"
                style={{ left: `${targetPos(kpi.cmp)}%` }}
              >
                <span className="num text-[11px] font-bold text-nv-ink bg-nv-surface-2 px-1.5 py-0.5 rounded border border-nv-border-strong whitespace-nowrap">
                  CMP {formatInr(kpi.cmp, 0)}
                </span>
                <span className="w-0.5 h-4 bg-nv-ink" />
              </div>
              {/* Base Target Dot */}
              <div
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-nv-accent border-2 border-nv-canvas"
                style={{ left: `${targetPos(kpi.targetPrice12m)}%` }}
                title={`Base Target ${formatInr(kpi.targetPrice12m, 0)}`}
              />
            </div>
            <div className="flex justify-between text-[11px] num text-nv-ink-subtle print-muted mt-2">
              <span>Bear {formatInr(kpi.bearTarget, 0)}</span>
              <span>Base {formatInr(kpi.targetPrice12m, 0)}</span>
              <span>Bull {formatInr(kpi.bullTarget, 0)}</span>
            </div>
          </div>
        </div>
      </ExhibitShell>

      {/* Exhibit 2F: Multi-Method Valuation Football Field */}
      <ExhibitShell
        code="EXH 2F"
        title={`${football.length}-Method Valuation Football Field${
          football.some((m) => m.method.includes('SOTP')) ? ' (Incl. SOTP)' : ''
        }`}
        subtitle="Cross-methodology intrinsic range vs. live CMP and 12M Base Target"
      >
        <ValuationFootballFieldChart methods={football} cmp={kpi.cmp} baseTarget={kpi.targetPrice12m} />
      </ExhibitShell>

      {/* Exhibit 2G: 5Y FCFF vs Present Value (PV) Bars */}
      <ExhibitShell
        code="EXH 2G"
        title="5-Year Explicit FCFF vs. Present Value (INR Cr)"
        subtitle={`Discounted at WACC ${report.section5.dcf.waccPct.toFixed(1)}% · Explicit PV ₹${report.section5.dcf.explicitPvCr.toLocaleString('en-IN')} Cr`}
      >
        <div className="h-[205px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={fcff} margin={{ top: 10, right: 8, left: -4, bottom: 2 }}>
              <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="fy" tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }} axisLine={{ stroke: 'var(--nv-chart-grid)' }} tickLine={false} />
              <YAxis
                domain={computePaddedDomain(fcff.flatMap((d) => [d.fcffCr, d.pvFcffCr]), 0.16)}
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                tickFormatter={(v) => `${(Number(v) / 1000).toFixed(0)}k`}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Bar dataKey="fcffCr" name="Projected FCFF (₹ Cr)" fill="var(--nv-info)" radius={[3, 3, 0, 0]} maxBarSize={22} isAnimationActive={false} />
              <Bar dataKey="pvFcffCr" name="Discounted PV (₹ Cr)" fill="var(--nv-positive)" radius={[3, 3, 0, 0]} maxBarSize={22} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </ExhibitShell>

      {/* Exhibit 2H: Reverse DCF Sensitivity Curve */}
      <ExhibitShell
        code="EXH 2H"
        title="Reverse DCF Implied Growth Sensitivity Curve"
        subtitle="Implied intrinsic value (INR) across 10Y FCFF CAGR assumptions vs. CMP"
      >
        <div className="h-[205px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={revDcf} margin={{ top: 10, right: 14, left: -6, bottom: 2 }}>
              <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="impliedCagrPct"
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                tickFormatter={(v) => `${v}%`}
                axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                tickLine={false}
              />
              <YAxis
                domain={computePaddedDomain([...revDcf.map((d) => d.impliedValue), kpi.cmp], 0.14)}
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <ReferenceLine
                y={kpi.cmp}
                stroke="var(--nv-accent)"
                strokeDasharray="4 4"
                label={{ value: `CMP ₹${Math.round(kpi.cmp)}`, position: 'insideTopRight', fill: 'var(--nv-accent)', fontSize: 10 }}
              />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                labelFormatter={(l) => `Implied FCFF CAGR: ${l}%`}
                formatter={(v) => [formatInr(Number(v), 0), 'Implied Value']}
              />
              <Line type="monotone" dataKey="impliedValue" name="Implied Fair Value" stroke="var(--nv-info)" strokeWidth={2.2} dot={{ r: 3.5, fill: 'var(--nv-info)' }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </ExhibitShell>

      {/* Exhibit 2I: 60-Session Price + Bollinger Bands + Floor Pivots */}
      <ExhibitShell
        code="EXH 2I"
        title="60-Session Price Action, Bollinger Bands (20,2) & Floor Pivots"
        subtitle={`R1 ${formatInr(tech.r1, 0)} · Pivot ${formatInr(tech.pivot, 0)} · S1 ${formatInr(tech.s1, 0)} · RSI(14) ${tech.rsi14}`}
        className="lg:col-span-2"
      >
        <div className="h-[225px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={boll} margin={{ top: 10, right: 20, left: -4, bottom: 2 }}>
              <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="session" tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }} axisLine={{ stroke: 'var(--nv-chart-grid)' }} tickLine={false} interval={9} />
              <YAxis
                domain={computePaddedDomain(
                  [...boll.flatMap((b) => [b.upper, b.lower]), tech.r1, tech.s1],
                  0.08
                )}
                tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <ReferenceLine y={tech.r1} stroke="var(--nv-negative)" strokeDasharray="3 3" strokeOpacity={0.65} label={{ value: `R1 ${Math.round(tech.r1)}`, position: 'insideTopRight', fill: 'var(--nv-negative)', fontSize: 9.5 }} />
              <ReferenceLine y={tech.pivot} stroke="var(--nv-accent)" strokeDasharray="3 3" strokeOpacity={0.75} label={{ value: `P ${Math.round(tech.pivot)}`, position: 'insideRight', fill: 'var(--nv-accent)', fontSize: 9.5 }} />
              <ReferenceLine y={tech.s1} stroke="var(--nv-positive)" strokeDasharray="3 3" strokeOpacity={0.65} label={{ value: `S1 ${Math.round(tech.s1)}`, position: 'insideBottomRight', fill: 'var(--nv-positive)', fontSize: 9.5 }} />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Line type="monotone" dataKey="upper" name="BB Upper" stroke="var(--nv-border-strong)" strokeWidth={1.2} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="middle" name="20-SMA" stroke="var(--nv-info)" strokeWidth={1.3} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="lower" name="BB Lower" stroke="var(--nv-border-strong)" strokeWidth={1.2} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="close" name="Close (₹)" stroke="var(--nv-chart-line-neutral)" strokeWidth={2} dot={false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </ExhibitShell>
    </div>
  );
};
