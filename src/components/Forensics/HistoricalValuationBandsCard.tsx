import React, { useEffect, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { StockForensicProfile, ValuationBandRegime } from '../../types/market';

interface HistoricalValuationBandsCardProps {
  ticker: string;
  profile: StockForensicProfile;
}

function regimeBadgeClasses(regime: ValuationBandRegime): string {
  if (regime === 'Deep Discount < -1σ') {
    return 'bg-nv-positive/15 text-nv-positive border-nv-positive/40';
  }
  if (regime === 'Expensive > +1σ') {
    return 'bg-nv-negative/15 text-nv-negative border-nv-negative/40';
  }
  return 'bg-nv-accent/15 text-nv-accent border-nv-accent/40';
}

export const HistoricalValuationBandsCard: React.FC<HistoricalValuationBandsCardProps> = ({
  ticker,
  profile,
}) => {
  const [metric, setMetric] = useState<'PE' | 'PB'>(profile.isBfsi ? 'PB' : 'PE');

  useEffect(() => {
    setMetric(profile.isBfsi ? 'PB' : 'PE');
  }, [ticker, profile.isBfsi]);

  const stats = metric === 'PE' ? profile.peBandStats : profile.pbBandStats;
  const dataKey = metric === 'PE' ? 'pe' : 'pb';
  const metricLabel = metric === 'PE' ? '12M Forward P/E' : 'Price-to-Book (P/B)';

  if (!profile.valuationBands60m || profile.valuationBands60m.length === 0) {
    return (
      <section
        data-testid="historical-valuation-bands-card"
        className="bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-1.5"
        aria-label={`5-Year Historical Valuation Bands for ${ticker}`}
      >
        <h3 className="text-xs font-bold uppercase tracking-wider text-nv-ink font-display">
          Historical Valuation Bands (5Y · 60M Cone)
        </h3>
        <p className="text-[11px] text-nv-ink-muted">
          60-month historical P/E &amp; P/B dispersion cone for {ticker} is not yet populated in the live quote feed. No synthetic bands are generated.
        </p>
      </section>
    );
  }

  const minVal = Math.max(
    0.2,
    Math.min(stats.minus2Sd, ...profile.valuationBands60m.map((p) => p[dataKey])) * 0.92
  );
  const maxVal =
    Math.max(stats.plus2Sd, ...profile.valuationBands60m.map((p) => p[dataKey])) * 1.06;

  return (
    <section
      data-testid="historical-valuation-bands-card"
      className="bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-3.5"
      aria-label={`5-Year Historical Valuation Bands for ${ticker}`}
    >
      {/* Header + Metric Toggle + Current Regime Badge */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-nv-border">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-xs font-bold uppercase tracking-wider text-nv-ink font-display">
              Historical Valuation Bands (5Y · 60M Cone)
            </h3>
            <span
              className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-bold tracking-wider uppercase whitespace-nowrap ${
                profile.isEstimatedFallback
                  ? 'bg-nv-warning/15 text-nv-warning border-nv-warning/40'
                  : 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
              }`}
              title={
                profile.isEstimatedFallback
                  ? 'Includes estimated fallback dispersion bands where full 60M filing history is unavailable'
                  : 'Backed by historical valuation series'
              }
            >
              {profile.isEstimatedFallback ? 'ESTIMATED FALLBACK' : 'HISTORICAL DATA'}
            </span>
            <span
              data-testid="valuation-band-regime"
              className={`px-2 py-0.5 rounded border text-[11px] font-mono font-bold whitespace-nowrap ${regimeBadgeClasses(
                stats.regime
              )}`}
            >
              {stats.regime}
            </span>
          </div>
          <p className="text-[11px] text-nv-ink-subtle mt-0.5">
            {metricLabel} vs. 5-year Median, ±1σ &amp; ±2σ institutional dispersion bands
          </p>
        </div>

        <div
          className="inline-flex bg-nv-surface border border-nv-border rounded-md p-0.5"
          role="tablist"
          aria-label="Valuation Band Multiple Toggle"
        >
          <button
            type="button"
            role="tab"
            data-testid="band-toggle-pe"
            aria-selected={metric === 'PE'}
            onClick={() => setMetric('PE')}
            className={`px-2.5 py-1 text-[11px] font-mono font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
              metric === 'PE'
                ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/40'
                : 'text-nv-ink-muted hover:text-nv-ink border border-transparent'
            }`}
          >
            12M Fwd P/E
          </button>
          <button
            type="button"
            role="tab"
            data-testid="band-toggle-pb"
            aria-selected={metric === 'PB'}
            onClick={() => setMetric('PB')}
            className={`px-2.5 py-1 text-[11px] font-mono font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
              metric === 'PB'
                ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/40'
                : 'text-nv-ink-muted hover:text-nv-ink border border-transparent'
            }`}
          >
            Price-to-Book P/B
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
        {[
          { label: 'Current', value: `${stats.current.toFixed(metric === 'PB' ? 2 : 1)}x`, cls: 'text-nv-ink' },
          { label: '5Y Median', value: `${stats.median.toFixed(metric === 'PB' ? 2 : 1)}x`, cls: 'text-nv-accent' },
          { label: '+1 SD', value: `${stats.plus1Sd.toFixed(metric === 'PB' ? 2 : 1)}x`, cls: 'text-orange-700 dark:text-orange-400' },
          { label: '+2 SD', value: `${stats.plus2Sd.toFixed(metric === 'PB' ? 2 : 1)}x`, cls: 'text-nv-negative' },
          { label: '-1 SD', value: `${stats.minus1Sd.toFixed(metric === 'PB' ? 2 : 1)}x`, cls: 'text-nv-positive' },
          {
            label: 'Z-Score',
            value: `${stats.zScore >= 0 ? '+' : ''}${stats.zScore.toFixed(2)}σ`,
            cls: stats.zScore < -1 ? 'text-nv-positive' : stats.zScore > 1 ? 'text-nv-negative' : 'text-nv-info',
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="bg-nv-surface border border-nv-border rounded-md px-2 py-1.5"
          >
            <div className="text-[11px] uppercase text-nv-ink-subtle">{kpi.label}</div>
            <div className={`num text-xs font-bold mt-0.5 ${kpi.cls}`}>{kpi.value}</div>
          </div>
        ))}
      </div>

      {/* 60-Month Cone Chart */}
      <div className="h-[235px] w-full bg-nv-surface border border-nv-border rounded-lg p-2.5">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={profile.valuationBands60m}
            margin={{ top: 10, right: 44, left: 4, bottom: 4 }}
          >
            <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} opacity={0.45} />
            <XAxis
              dataKey="month"
              interval={9}
              tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              domain={[Number(minVal.toFixed(1)), Number(maxVal.toFixed(1))]}
              width={44}
              tickFormatter={(v) => `${Number(v).toFixed(metric === 'PB' ? 1 : 0)}x`}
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
              formatter={(val: unknown) => [
                `${Number(val).toFixed(metric === 'PB' ? 2 : 1)}x`,
                metricLabel,
              ]}
            />
            <ReferenceLine
              y={stats.plus2Sd}
              stroke="var(--nv-negative)"
              strokeDasharray="4 4"
              strokeOpacity={0.75}
              label={{ value: '+2σ', position: 'right', fill: 'var(--nv-negative)', fontSize: 10 }}
            />
            <ReferenceLine
              y={stats.plus1Sd}
              stroke="#FB923C"
              strokeDasharray="3 3"
              strokeOpacity={0.7}
              label={{ value: '+1σ', position: 'right', fill: '#FB923C', fontSize: 10 }}
            />
            <ReferenceLine
              y={stats.median}
              stroke="var(--nv-accent)"
              strokeWidth={1.5}
              strokeDasharray="5 3"
              label={{ value: 'Med', position: 'right', fill: 'var(--nv-accent)', fontSize: 10 }}
            />
            <ReferenceLine
              y={stats.minus1Sd}
              stroke="var(--nv-positive)"
              strokeDasharray="3 3"
              strokeOpacity={0.75}
              label={{ value: '-1σ', position: 'right', fill: 'var(--nv-positive)', fontSize: 10 }}
            />
            <ReferenceLine
              y={stats.minus2Sd}
              stroke="#14B8A6"
              strokeDasharray="4 4"
              strokeOpacity={0.65}
              label={{ value: '-2σ', position: 'right', fill: '#14B8A6', fontSize: 10 }}
            />
            <Line
              type="monotone"
              dataKey={dataKey}
              stroke="var(--nv-info)"
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, fill: 'var(--nv-accent)', stroke: 'var(--nv-surface)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
};
