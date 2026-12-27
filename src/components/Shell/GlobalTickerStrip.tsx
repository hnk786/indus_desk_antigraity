import React from 'react';
import type { TapeInstrument } from '../../types/market';

interface GlobalTickerStripProps {
  tape: TapeInstrument[];
  commodities?: TapeInstrument[];
  visible: boolean;
  onSelectSymbol?: (symbol: string) => void;
}

export const GlobalTickerStrip: React.FC<GlobalTickerStripProps> = ({
  tape,
  commodities = [],
  visible,
  onSelectSymbol,
}) => {
  if (!visible) return null;

  const items = [...tape, ...commodities].slice(0, 18);
  if (items.length === 0) return null;

  return (
    <div
      className="h-[22px] bg-nv-canvas border-b border-nv-border px-2.5 flex items-center gap-3.5 overflow-x-auto no-scrollbar text-[10.5px] font-mono shrink-0"
      data-testid="global-ticker-strip"
      aria-label="Live global and Indian market ticker strip"
    >
      {items.map((inst) => {
        const isPos = inst.change1dPct >= 0;
        const formatted =
          inst.format === 'fx' || inst.format === 'vol'
            ? inst.lastValue.toFixed(2)
            : inst.lastValue.toLocaleString('en-IN', { maximumFractionDigits: 1 });
        return (
          <button
            key={inst.id || inst.symbol}
            type="button"
            onClick={() => onSelectSymbol?.(inst.symbol)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:text-nv-ink text-nv-ink-2 cursor-pointer"
          >
            <span className="font-semibold text-nv-ink">{inst.symbol}</span>
            <span className="num text-nv-ink-2">{formatted}</span>
            <span className={`num font-semibold ${isPos ? 'text-nv-positive' : 'text-nv-negative'}`}>
              {isPos ? '+' : ''}{inst.change1dPct.toFixed(2)}%
            </span>
          </button>
        );
      })}
    </div>
  );
};
