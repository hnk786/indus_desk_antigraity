import React from 'react';
import { formatInr, type DailyCapitalMetrics } from '../../../shared/paperTradeMetrics';

interface DailyCapitalSummaryStripProps {
  metrics: DailyCapitalMetrics | null | undefined;
  title?: string;
  extraRight?: React.ReactNode;
}

export const DailyCapitalSummaryStrip: React.FC<DailyCapitalSummaryStripProps> = ({
  metrics,
  title,
  extraRight,
}) => {
  if (!metrics) return null;
  const totalPos = metrics.totalPnlInr >= 0;
  const realizedPos = metrics.realizedPnlInr >= 0;
  const unrealPos = metrics.unrealizedPnlInr >= 0;
  const roiPos = metrics.roiOnPeakMarginPct >= 0;
  const sumPos = metrics.cumulativeGainPctSum >= 0;

  return (
    <div className="rounded-xl border border-nv-border bg-nv-canvas p-3 space-y-2 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-nv-ink flex items-center gap-2">
          <span>{title ?? `Daily Capital & P&L Summary (${metrics.dateIst})`}</span>
          <span className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface font-mono text-[10px] text-nv-ink-muted">
            {metrics.tradesCount} trade{metrics.tradesCount === 1 ? '' : 's'} · {metrics.openCount} open / {metrics.closedCount} closed
            {metrics.wins + metrics.losses > 0 ? ` · ${metrics.wins}W/${metrics.losses}L` : ''}
          </span>
          {metrics.skippedSpotFallbackCount > 0 && (
            <span
              className="px-1.5 py-0.5 rounded border border-nv-warn/40 bg-nv-warn/15 font-mono text-[10px] text-nv-warn"
              title="Legacy spot-fallback or spot-only rows excluded from ₹ Margin & ₹ P&L totals"
            >
              {metrics.skippedSpotFallbackCount} spot-only excluded from ₹
            </span>
          )}
        </div>
        {extraRight}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono tabular-nums">
        <div className="rounded-lg border border-nv-border bg-nv-surface px-2.5 py-1.5">
          <div className="text-[9.5px] uppercase text-nv-ink-muted">Cumulative ₹ (Total)</div>
          <div className={`text-sm font-bold ${totalPos ? 'text-nv-positive' : 'text-nv-negative'}`}>
            {formatInr(metrics.totalPnlInr, true)}
          </div>
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface px-2.5 py-1.5">
          <div className="text-[9.5px] uppercase text-nv-ink-muted">Realized / Open ₹</div>
          <div className="text-[11.5px] font-bold">
            <span className={realizedPos ? 'text-nv-positive' : 'text-nv-negative'}>
              {formatInr(metrics.realizedPnlInr, true)}
            </span>
            <span className="text-nv-ink-subtle font-normal"> / </span>
            <span className={unrealPos ? 'text-nv-positive' : 'text-nv-negative'}>
              {formatInr(metrics.unrealizedPnlInr, true)}
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface px-2.5 py-1.5">
          <div className="text-[9.5px] uppercase text-nv-ink-muted">Day ROI % (on Peak)</div>
          <div className={`text-sm font-bold ${roiPos ? 'text-nv-positive' : 'text-nv-negative'}`}>
            {metrics.peakMarginInr > 0
              ? `${metrics.roiOnPeakMarginPct >= 0 ? '+' : ''}${metrics.roiOnPeakMarginPct.toFixed(2)}%`
              : '—'}
          </div>
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface px-2.5 py-1.5">
          <div className="text-[9.5px] uppercase text-nv-ink-muted">Sum of Trade %</div>
          <div className={`text-sm font-bold ${sumPos ? 'text-nv-positive' : 'text-nv-negative'}`}>
            {metrics.cumulativeGainPctSum >= 0 ? '+' : ''}
            {metrics.cumulativeGainPctSum.toFixed(2)}%
          </div>
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface px-2.5 py-1.5">
          <div className="text-[9.5px] uppercase text-nv-ink-muted">Locked Margin Now</div>
          <div className="text-sm font-bold text-nv-ink">
            {metrics.currentMarginInr > 0 ? formatInr(metrics.currentMarginInr) : '₹0'}
          </div>
        </div>

        <div className="rounded-lg border border-nv-border bg-nv-surface px-2.5 py-1.5">
          <div className="text-[9.5px] uppercase text-nv-ink-muted">Peak Margin (Day)</div>
          <div className="text-sm font-bold text-nv-accent">
            {metrics.peakMarginInr > 0 ? formatInr(metrics.peakMarginInr) : '—'}
          </div>
          {metrics.peakMarginTimeIst && (
            <div className="text-[9.5px] text-nv-ink-subtle">@ {metrics.peakMarginTimeIst}</div>
          )}
        </div>
      </div>
    </div>
  );
};
