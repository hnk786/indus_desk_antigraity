import React, { useEffect, useRef, useState } from 'react';
import { useLiveSymbolTick } from '../../lib/liveTickStore';

interface LiveTickPriceProps {
  ticker: string;
  fallbackCmp: number;
  fallbackChange1dPct: number;
  showChange?: boolean;
  compact?: boolean;
}

/**
 * Subscribes directly to liveTickStore for a single symbol so Screener & Heatmap
 * rows update tick-by-tick with a subtle flash without re-rendering the entire table.
 */
export const LiveTickPrice: React.FC<LiveTickPriceProps> = ({
  ticker,
  fallbackCmp,
  fallbackChange1dPct,
  showChange = true,
  compact = false,
}) => {
  const tick = useLiveSymbolTick(ticker);
  const cmp = tick && tick.ltp > 0 ? tick.ltp : fallbackCmp;
  const chgPct =
    tick && typeof tick.changePct === 'number' && Number.isFinite(tick.changePct)
      ? tick.changePct
      : fallbackChange1dPct;

  const prevCmpRef = useRef<number>(cmp);
  const [flash, setFlash] = useState<'up' | 'down' | null>(null);

  useEffect(() => {
    const prev = prevCmpRef.current;
    if (cmp !== prev && prev > 0) {
      setFlash(cmp > prev ? 'up' : 'down');
      const t = window.setTimeout(() => setFlash(null), 280);
      prevCmpRef.current = cmp;
      return () => window.clearTimeout(t);
    }
    prevCmpRef.current = cmp;
  }, [cmp]);

  const flashBg =
    flash === 'up'
      ? 'bg-emerald-500/20 text-nv-positive'
      : flash === 'down'
      ? 'bg-rose-500/20 text-nv-negative'
      : '';

  return (
    <span
      className={`inline-flex items-baseline gap-1.5 rounded px-1 -mx-1 transition-colors duration-200 num font-mono ${flashBg}`}
    >
      <span className={compact ? 'text-[11px] font-bold text-nv-ink' : 'font-semibold text-nv-ink'}>
        ₹{cmp.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </span>
      {showChange && (
        <span
          className={`text-[10.5px] font-semibold ${
            chgPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
          }`}
        >
          {chgPct >= 0 ? '+' : ''}
          {chgPct.toFixed(2)}%
        </span>
      )}
    </span>
  );
};
