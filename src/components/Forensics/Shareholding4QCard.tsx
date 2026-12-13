import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Shareholding4QSummary } from '../../types/market';

interface Shareholding4QCardProps {
  ticker: string;
  summary: Shareholding4QSummary;
}

function formatDeltaPct(val: number): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

export const Shareholding4QCard: React.FC<Shareholding4QCardProps> = ({
  ticker,
  summary,
}) => {
  if (!summary?.quarters || summary.quarters.length < 2) {
    return (
      <section
        data-testid="shareholding-4q-card"
        className="bg-nv-canvas border border-nv-border rounded-lg p-4 text-xs text-nv-ink-muted"
      >
        4-Quarter NSE/BSE shareholding pattern for {ticker} is awaiting exchange disclosure sync.
      </section>
    );
  }
  const latest = summary.quarters[summary.quarters.length - 1];
  const prior = summary.quarters[summary.quarters.length - 2];

  const signalColor =
    summary.signal === 'INSTITUTIONAL ACCUMULATION'
      ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
      : summary.signal === 'PROMOTER DILUTION' || summary.signal === 'FII DISTRIBUTION'
      ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/40'
      : 'bg-nv-accent/15 text-nv-accent border-nv-accent/40';

  return (
    <section
      data-testid="shareholding-4q-card"
      className="bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-3.5"
      aria-label={`4-Quarter Shareholding Pattern for ${ticker}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-nv-border">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-xs font-bold uppercase tracking-wider text-nv-ink font-display">
              Shareholding Pattern (4Q) &amp; Institutional Ownership Shift
            </h3>
            {(summary as { isEstimatedFallback?: boolean }).isEstimatedFallback && (
              <span
                className="px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-bold tracking-wider uppercase bg-nv-warning/15 text-nv-warning border-nv-warning/40 whitespace-nowrap"
                title="Estimated fallback shareholding series awaiting exchange filing sync"
              >
                ESTIMATED FALLBACK
              </span>
            )}
          </div>
          <p className="text-[11px] text-nv-ink-subtle mt-0.5">
            Promoters, Promoter Pledge %, FIIs, DIIs (Mutual Funds + Insurance) &amp; Public/Retail across last 4 quarters
          </p>
        </div>
        <span
          data-testid="shareholding-signal-badge"
          className={`px-2 py-0.5 rounded border text-[11px] font-mono font-bold whitespace-nowrap ${signalColor}`}
        >
          {summary.signal}
        </span>
      </div>

      {/* Stacked Bar Chart */}
      <div className="h-[195px] w-full bg-nv-surface border border-nv-border rounded-lg p-2.5">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={summary.quarters}
            margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
          >
            <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} opacity={0.4} />
            <XAxis
              dataKey="quarter"
              tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'JetBrains Mono, monospace' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              domain={[0, 100]}
              width={40}
              tickFormatter={(v) => `${v}%`}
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
              formatter={(val: unknown, name: unknown) => [`${Number(val).toFixed(2)}%`, String(name)]}
            />
            <Legend
              wrapperStyle={{ fontSize: 10.5, paddingTop: 4 }}
              iconType="square"
              iconSize={8}
            />
            <Bar dataKey="promoterPct" name="Promoters" stackId="sh" fill="var(--nv-accent)" maxBarSize={48} isAnimationActive={false} />
            <Bar dataKey="fiiPct" name="FIIs" stackId="sh" fill="var(--nv-info)" maxBarSize={48} isAnimationActive={false} />
            <Bar dataKey="diiPct" name="DIIs (MF+Ins)" stackId="sh" fill="var(--nv-positive)" maxBarSize={48} isAnimationActive={false} />
            <Bar dataKey="publicPct" name="Public/Retail" stackId="sh" fill="#475569" radius={[3, 3, 0, 0]} maxBarSize={48} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* 4-Quarter Ownership & QoQ Delta Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                <th className="text-left px-3 py-1.5 font-medium">Holder Cohort</th>
                {summary.quarters.map((q) => (
                  <th key={q.quarter} className="num text-right px-2 py-1.5 font-medium whitespace-nowrap">
                    {q.quarter}
                  </th>
                ))}
                <th className="num text-right px-3 py-1.5 font-medium whitespace-nowrap">QoQ Δ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {[
                {
                  label: 'Promoters',
                  values: summary.quarters.map((q) => q.promoterPct),
                  delta: summary.promoterQoqDelta,
                  color: 'text-nv-accent',
                },
                {
                  label: '  ↳ Promoter Pledge (% of Prom.)',
                  values: summary.quarters.map((q) => q.promoterPledgePct),
                  delta: summary.pledgeQoqDelta,
                  color: latest.promoterPledgePct > 15 ? 'text-nv-negative' : 'text-nv-ink-muted',
                  invertDeltaColor: true,
                },
                {
                  label: 'FIIs / FPIs',
                  values: summary.quarters.map((q) => q.fiiPct),
                  delta: summary.fiiQoqDelta,
                  color: 'text-nv-info',
                },
                {
                  label: 'DIIs (Mutual Funds + Insurance)',
                  values: summary.quarters.map((q) => q.diiPct),
                  delta: summary.diiQoqDelta,
                  color: 'text-nv-positive',
                },
                {
                  label: '  ↳ Domestic Mutual Funds',
                  values: summary.quarters.map((q) => q.mfPct),
                  delta: latest.mfPct - prior.mfPct,
                  color: 'text-nv-ink-2',
                },
                {
                  label: '  ↳ Insurance & Domestic Inst.',
                  values: summary.quarters.map((q) => q.insuranceOtherDiiPct),
                  delta: latest.insuranceOtherDiiPct - prior.insuranceOtherDiiPct,
                  color: 'text-nv-ink-muted',
                },
                {
                  label: 'Public / Retail',
                  values: summary.quarters.map((q) => q.publicPct),
                  delta: summary.publicQoqDelta,
                  color: 'text-nv-ink-muted',
                },
              ].map((row) => {
                const deltaCls = row.invertDeltaColor
                  ? row.delta > 0.05
                    ? 'text-nv-negative'
                    : row.delta < -0.05
                    ? 'text-nv-positive'
                    : 'text-nv-ink-subtle'
                  : row.delta > 0.05
                  ? 'text-nv-positive'
                  : row.delta < -0.05
                  ? 'text-nv-negative'
                  : 'text-nv-ink-subtle';

                return (
                  <tr key={row.label} className="hover:bg-nv-surface-hover/60">
                    <td className={`px-3 py-1.5 font-medium whitespace-nowrap ${row.color}`}>
                      {row.label}
                    </td>
                    {row.values.map((val, idx) => (
                      <td
                        key={`${row.label}-${idx}`}
                        className="num text-right px-2 py-1.5 text-nv-ink whitespace-nowrap"
                      >
                        {val.toFixed(2)}%
                      </td>
                    ))}
                    <td className={`num text-right px-3 py-1.5 font-semibold whitespace-nowrap ${deltaCls}`}>
                      {formatDeltaPct(row.delta)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Institutional Signal Commentary */}
      <div className="text-[11px] text-nv-ink-muted bg-nv-surface border border-nv-border rounded-md px-3 py-2">
        <span className="text-nv-ink-2 font-semibold">4Q Positioning Note: </span>
        {summary.signalNote}
      </div>
    </section>
  );
};
