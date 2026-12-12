import React from 'react';
import type { Grade, RrgQuadrant } from '../../types/market';

const GRADE_STYLES: Record<Grade, string> = {
  A: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
  B: 'bg-teal-500/12 text-teal-700 dark:text-teal-400 border-teal-500/30',
  C: 'bg-amber-500/12 text-amber-700 dark:text-amber-400 border-amber-500/30',
  D: 'bg-orange-500/12 text-orange-700 dark:text-orange-400 border-orange-500/30',
  F: 'bg-red-500/12 text-red-700 dark:text-red-400 border-red-500/30',
};

export const GradeBadge: React.FC<{ grade: Grade; emphasis?: boolean }> = ({
  grade,
  emphasis = false,
}) => (
  <span
    className={`num inline-flex items-center justify-center w-5 h-5 text-[11px] font-semibold rounded border ${GRADE_STYLES[grade]} ${
      emphasis ? 'ring-1 ring-inset ring-nv-ink/15 font-bold' : ''
    }`}
  >
    {grade}
  </span>
);

const QUADRANT_STYLES: Record<RrgQuadrant, string> = {
  LEADING: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
  IMPROVING: 'bg-blue-500/12 text-blue-700 dark:text-blue-400 border-blue-500/30',
  WEAKENING: 'bg-amber-500/12 text-amber-700 dark:text-amber-400 border-amber-500/30',
  LAGGING: 'bg-red-500/12 text-red-700 dark:text-red-400 border-red-500/30',
};

export const QuadrantBadge: React.FC<{ quadrant: RrgQuadrant }> = ({ quadrant }) => (
  <span
    className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-mono font-semibold tracking-wide rounded border whitespace-nowrap ${QUADRANT_STYLES[quadrant]}`}
  >
    {quadrant}
  </span>
);

export const SectorBadge: React.FC<{ sector?: string | null }> = ({ sector }) => {
  const label = sector && sector.trim() ? sector.trim() : 'Unclassified';
  const isUnclassified = label === 'Unclassified';
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded whitespace-nowrap border ${
        isUnclassified
          ? 'text-nv-ink-subtle bg-nv-surface-2/60 border-nv-border'
          : 'text-nv-ink-muted bg-nv-surface-2 border-nv-border'
      }`}
    >
      {label}
    </span>
  );
};

export const SideBadge: React.FC<{ side: 'BUY' | 'SELL' }> = ({ side }) => (
  <span
    className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded border whitespace-nowrap ${
      side === 'BUY'
        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
        : 'bg-red-500/12 text-red-700 dark:text-red-400 border-red-500/30'
    }`}
  >
    <span aria-hidden="true">{side === 'BUY' ? '▲' : '▼'}</span>
    {side}
  </span>
);

export const SentimentBadge: React.FC<{
  sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
}> = ({ sentiment }) => {
  const cls =
    sentiment === 'POSITIVE'
      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
      : sentiment === 'NEGATIVE'
      ? 'bg-red-500/12 text-red-700 dark:text-red-400 border-red-500/30'
      : 'bg-nv-surface-2 text-nv-ink-muted border-nv-border';
  const arrow = sentiment === 'POSITIVE' ? '▲' : sentiment === 'NEGATIVE' ? '▼' : '●';
  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded border whitespace-nowrap ${cls}`}
    >
      <span aria-hidden="true">{arrow}</span>
      {sentiment}
    </span>
  );
};
