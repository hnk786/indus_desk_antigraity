import React from 'react';
import { CalendarClock, Radar, TrendingDown, TrendingUp } from 'lucide-react';
import type {
  CatalystCategory,
  ConsensusEstimatesSummary,
  ForwardCatalystItem,
} from '../../types/market';
import { formatInr, formatSignedPct } from '../../utils/analytics';

interface CatalystConsensusStripProps {
  ticker: string;
  cmp: number;
  consensus: ConsensusEstimatesSummary;
  catalysts: ForwardCatalystItem[];
}

function catalystCategoryColor(category: CatalystCategory): string {
  switch (category) {
    case 'Capex Commissioning':
      return 'text-nv-info bg-sky-500/12 border-sky-400/35';
    case 'PLI / Regulatory':
      return 'text-nv-accent bg-nv-accent/12 border-nv-accent/35';
    case 'M&A / Demerger NCLT':
      return 'text-purple-700 dark:text-purple-300 bg-purple-500/12 border-purple-400/35';
    case 'Anchor Lock-In':
      return 'text-orange-700 dark:text-orange-300 bg-orange-500/12 border-orange-400/35';
    case 'Credit Rating Review':
      return 'text-[#14B8A6] bg-teal-500/12 border-teal-400/35';
  }
}

function directionBadgeClass(direction: ForwardCatalystItem['direction']): string {
  if (direction === 'BULL') {
    return 'text-nv-positive bg-nv-positive/12 border-nv-positive/35';
  }
  if (direction === 'BEAR') {
    return 'text-nv-negative bg-nv-negative/12 border-nv-negative/35';
  }
  return 'text-nv-accent bg-nv-accent/12 border-nv-accent/35';
}

export const CatalystConsensusStrip: React.FC<CatalystConsensusStripProps> = ({
  ticker,
  cmp,
  consensus,
  catalysts,
}) => {
  const total30d = Math.max(1, consensus.upgrades30d + consensus.downgrades30d);
  const up30Pct = Math.round((consensus.upgrades30d / total30d) * 100);
  const total90d = Math.max(1, consensus.upgrades90d + consensus.downgrades90d);
  const up90Pct = Math.round((consensus.upgrades90d / total90d) * 100);

  return (
    <div className="space-y-4">
      {/* 1. Consensus Estimates & Revisions Summary Card */}
      <section
        className="bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-3"
        data-testid="consensus-estimates-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink">
              Consensus Estimates &amp; Street Revisions ({ticker})
            </h3>
            <p className="text-[11px] text-nv-ink-subtle">
              Aggregated sell-side EPS &amp; target revisions across {consensus.analystCount} institutional analysts
            </p>
          </div>
          <span className="num text-[11px] text-nv-ink-muted">
            CMP {formatInr(cmp, 1)} · Fwd {consensus.fy1Label}–{consensus.fy2Label}
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {/* FY1 EPS */}
          <div className="bg-nv-surface border border-nv-border rounded-md p-2.5">
            <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
              {consensus.fy1Label} EPS Est. (FY1)
            </div>
            <div className="num text-base font-bold text-nv-ink mt-0.5">
              {formatInr(consensus.fy1Eps, 1)}
            </div>
            <div
              className={`num text-[11px] font-semibold ${
                consensus.fy1EpsGrowthPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
              }`}
            >
              {formatSignedPct(consensus.fy1EpsGrowthPct, 1)} YoY
            </div>
          </div>

          {/* FY2 EPS */}
          <div className="bg-nv-surface border border-nv-border rounded-md p-2.5">
            <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
              {consensus.fy2Label} EPS Est. (FY2)
            </div>
            <div className="num text-base font-bold text-nv-ink mt-0.5">
              {formatInr(consensus.fy2Eps, 1)}
            </div>
            <div
              className={`num text-[11px] font-semibold ${
                consensus.fy2EpsGrowthPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
              }`}
            >
              {formatSignedPct(consensus.fy2EpsGrowthPct, 1)} YoY
            </div>
          </div>

          {/* Consensus Target Price */}
          <div className="bg-nv-surface border border-nv-border rounded-md p-2.5">
            <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
              Consensus Target
            </div>
            <div className="num text-base font-bold text-nv-accent mt-0.5">
              {formatInr(consensus.consensusTargetPrice, 0)}
            </div>
            <div
              className={`num text-[11px] font-semibold ${
                consensus.impliedUpsidePct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
              }`}
            >
              {formatSignedPct(consensus.impliedUpsidePct, 1)} Implied
            </div>
          </div>

          {/* 30D & 90D Upgrades vs Downgrades */}
          <div className="bg-nv-surface border border-nv-border rounded-md p-2.5 space-y-1.5">
            <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
              Upgrades vs. Downgrades
            </div>

            <div className="space-y-0.5">
              <div className="flex items-center justify-between text-[11px] num">
                <span className="text-nv-ink-muted">30D</span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-nv-positive font-semibold inline-flex items-center gap-0.5">
                    <TrendingUp className="w-2.5 h-2.5" />
                    {consensus.upgrades30d}
                  </span>
                  <span className="text-nv-border-strong">/</span>
                  <span className="text-nv-negative font-semibold inline-flex items-center gap-0.5">
                    <TrendingDown className="w-2.5 h-2.5" />
                    {consensus.downgrades30d}
                  </span>
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-nv-negative/40 overflow-hidden">
                <div className="h-full bg-nv-positive" style={{ width: `${up30Pct}%` }} />
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="flex items-center justify-between text-[11px] num">
                <span className="text-nv-ink-muted">90D</span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-nv-positive font-semibold">+{consensus.upgrades90d}</span>
                  <span className="text-nv-border-strong">/</span>
                  <span className="text-nv-negative font-semibold">-{consensus.downgrades90d}</span>
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-nv-negative/40 overflow-hidden">
                <div className="h-full bg-nv-positive" style={{ width: `${up90Pct}%` }} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Forward Catalyst Radar Timeline */}
      <section
        className="bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-3"
        data-testid="forward-catalyst-radar"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Radar className="w-3.5 h-3.5 text-nv-accent" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink">
              Forward Catalyst Radar
            </h3>
          </div>
          <span className="num text-[11px] text-nv-ink-muted">
            {catalysts.length} Tracked Institutional Triggers
          </span>
        </div>

        <div className="space-y-2.5">
          {catalysts.map((cat) => (
            <div
              key={cat.id}
              className="bg-nv-surface border border-nv-border rounded-md p-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold whitespace-nowrap ${catalystCategoryColor(
                      cat.category
                    )}`}
                  >
                    {cat.category}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-ink-2 whitespace-nowrap">
                    <CalendarClock className="w-3 h-3 text-nv-ink-subtle" />
                    {cat.expectedWindow}
                  </span>
                </div>
                <div className="text-xs font-semibold text-nv-ink leading-snug">
                  {cat.title}
                </div>
                <p className="text-[11px] text-nv-ink-muted leading-relaxed">{cat.detail}</p>
              </div>

              <div className="flex sm:flex-col items-center sm:items-end gap-1.5 shrink-0">
                <span
                  className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold whitespace-nowrap ${directionBadgeClass(
                    cat.direction
                  )}`}
                >
                  {cat.direction}
                </span>
                <span
                  className={`num text-[11px] font-mono font-semibold whitespace-nowrap ${
                    cat.impactMagnitude === 'HIGH'
                      ? 'text-nv-accent'
                      : cat.impactMagnitude === 'MED'
                      ? 'text-nv-info'
                      : 'text-nv-ink-subtle'
                  }`}
                >
                  IMPACT: {cat.impactMagnitude}
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
