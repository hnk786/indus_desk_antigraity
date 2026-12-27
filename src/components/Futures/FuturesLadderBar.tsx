import React from 'react';

interface FuturesLadderBarProps {
  side: 'LONG' | 'SHORT';
  slPx: number | null | undefined;
  entryPx: number | null | undefined;
  t1Px: number | null | undefined;
  t2Px: number | null | undefined;
  t3Px: number | null | undefined;
  peakPx: number | null | undefined;
  closePx: number | null | undefined;
  t1Hit?: boolean;
  t2Hit?: boolean;
  t3Hit?: boolean;
  slHit?: boolean;
}

/**
 * Compact horizontal price-ladder visual bar: SL -> Entry -> T1 -> T2 -> T3
 * with pinned markers for Peak FUT and Closing/Exit FUT price.
 * Direction-normalized so profitable movement always runs left-to-right.
 */
export const FuturesLadderBar: React.FC<FuturesLadderBarProps> = ({
  side,
  slPx,
  entryPx,
  t1Px,
  t2Px,
  t3Px,
  peakPx,
  closePx,
  t1Hit,
  t2Hit,
  t3Hit,
  slHit,
}) => {
  if (
    typeof entryPx !== 'number' ||
    typeof slPx !== 'number' ||
    typeof t3Px !== 'number' ||
    entryPx <= 0
  ) {
    return null;
  }

  const dir = side === 'SHORT' ? -1 : 1;
  // Project into direction-aligned progress from SL (0%) to T3 (100%)
  const minD = (slPx - entryPx) * dir;
  const maxD = (t3Px - entryPx) * dir;
  const span = maxD - minD;
  if (!(span > 0)) return null;

  const pctOf = (px: number | null | undefined): number | null => {
    if (typeof px !== 'number' || !Number.isFinite(px)) return null;
    const raw = (((px - entryPx) * dir - minD) / span) * 100;
    return Math.max(0, Math.min(100, raw));
  };

  const entryPos = pctOf(entryPx) ?? 25;
  const t1Pos = pctOf(t1Px);
  const t2Pos = pctOf(t2Px);
  const peakPos = pctOf(peakPx);
  const closePos = pctOf(closePx);

  return (
    <div className="space-y-1.5 select-none">
      <div className="relative h-5 rounded-full bg-nv-canvas border border-nv-border overflow-visible">
        {/* Loss zone (SL -> Entry) */}
        <div
          className="absolute top-0 bottom-0 left-0 rounded-l-full bg-rose-500/20"
          style={{ width: `${entryPos}%` }}
        />
        {/* Gain zone filled up to Peak */}
        {peakPos !== null && peakPos > entryPos && (
          <div
            className="absolute top-0 bottom-0 bg-emerald-500/25"
            style={{ left: `${entryPos}%`, width: `${peakPos - entryPos}%` }}
          />
        )}
        {/* Entry marker */}
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-slate-500 dark:bg-slate-300"
          style={{ left: `${entryPos}%` }}
          title={`Entry ₹${entryPx.toFixed(2)}`}
        />
        {/* T1 / T2 markers */}
        {t1Pos !== null && (
          <div
            className={`absolute top-0.5 bottom-0.5 w-0.5 ${t1Hit ? 'bg-emerald-500' : 'bg-slate-400/60'}`}
            style={{ left: `${t1Pos}%` }}
            title={`T1 ₹${t1Px?.toFixed(2)}`}
          />
        )}
        {t2Pos !== null && (
          <div
            className={`absolute top-0.5 bottom-0.5 w-0.5 ${t2Hit ? 'bg-emerald-500' : 'bg-slate-400/60'}`}
            style={{ left: `${t2Pos}%` }}
            title={`T2 ₹${t2Px?.toFixed(2)}`}
          />
        )}
        {/* Peak marker */}
        {peakPos !== null && (
          <div
            className="absolute -top-1 w-2.5 h-2.5 rounded-full bg-emerald-600 dark:bg-emerald-400 border border-white dark:border-slate-900 -translate-x-1/2 shadow"
            style={{ left: `${peakPos}%` }}
            title={`Peak FUT ₹${peakPx?.toFixed(2)}`}
          />
        )}
        {/* Close marker */}
        {closePos !== null && (
          <div
            className={`absolute -bottom-1 w-2.5 h-2.5 rotate-45 border border-white dark:border-slate-900 -translate-x-1/2 shadow ${
              slHit ? 'bg-rose-600 dark:bg-rose-400' : 'bg-sky-600 dark:bg-sky-400'
            }`}
            style={{ left: `${closePos}%` }}
            title={`Close FUT ₹${closePx?.toFixed(2)}`}
          />
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[9.5px] text-nv-ink-muted">
        <span className={slHit ? 'text-rose-700 dark:text-rose-300 font-bold' : ''}>
          SL ₹{slPx.toFixed(1)}
        </span>
        <span>Entry ₹{entryPx.toFixed(1)}</span>
        <span className={t1Hit ? 'text-emerald-700 dark:text-emerald-300 font-bold' : ''}>
          T1 ₹{t1Px?.toFixed(1) ?? '—'} {t1Hit ? '✓' : ''}
        </span>
        <span className={t2Hit ? 'text-emerald-700 dark:text-emerald-300 font-bold' : ''}>
          T2 ₹{t2Px?.toFixed(1) ?? '—'} {t2Hit ? '✓' : ''}
        </span>
        <span className={t3Hit ? 'text-emerald-700 dark:text-emerald-300 font-bold' : ''}>
          T3 ₹{t3Px.toFixed(1)} {t3Hit ? '✓' : ''}
        </span>
      </div>
      <div className="flex items-center gap-3 text-[9px] font-mono text-nv-ink-muted">
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-400 inline-block" /> Peak ₹{peakPx?.toFixed(1) ?? '—'}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rotate-45 bg-sky-600 dark:bg-sky-400 inline-block" /> Close ₹{closePx?.toFixed(1) ?? '—'}
        </span>
      </div>
    </div>
  );
};
