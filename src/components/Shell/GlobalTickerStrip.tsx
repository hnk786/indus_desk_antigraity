import React, { useEffect, useState } from 'react';
import type { TapeInstrument } from '../../types/market';

interface GiftChipData {
  price: number;
  trueGapPts: number;
  trueGapPct: number;
  source: string;
}

interface GlobalTickerStripProps {
  tape: TapeInstrument[];
  commodities?: TapeInstrument[];
  visible: boolean;
  onSelectSymbol?: (symbol: string) => void;
  onSelectGift?: () => void;
}

export const GlobalTickerStrip: React.FC<GlobalTickerStripProps> = ({
  tape,
  commodities = [],
  visible,
  onSelectSymbol,
  onSelectGift,
}) => {
  const [gift, setGift] = useState<GiftChipData | null>(null);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    const load = () => {
      void fetch('/api/intelligence/gift-nifty')
        .then(async (r) => (r.ok ? r.json() : null))
        .then((j: { ok?: boolean; price?: number; trueGapPts?: number; trueGapPct?: number; source?: string } | null) => {
          if (active && j?.ok && typeof j.price === 'number') {
            setGift({
              price: j.price,
              trueGapPts: j.trueGapPts ?? 0,
              trueGapPct: j.trueGapPct ?? 0,
              source: j.source ?? 'MODEL_EST',
            });
          }
        })
        .catch(() => {});
    };
    load();
    const id = setInterval(load, 60_000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [visible]);

  if (!visible) return null;

  const items = [...tape, ...commodities].slice(0, 18);
  if (items.length === 0 && !gift) return null;

  const giftTag =
    gift?.source === 'TV_LIVE'
      ? 'TV'
      : gift?.source === 'TV_DELAYED'
        ? 'DLY'
        : gift?.source === 'MANUAL'
          ? 'MAN'
          : 'EST';
  const giftPos = (gift?.trueGapPts ?? 0) >= 0;

  return (
    <div
      className="h-[22px] bg-nv-canvas border-b border-nv-border px-2.5 flex items-center gap-3.5 overflow-x-auto no-scrollbar text-[10.5px] font-mono shrink-0"
      data-testid="global-ticker-strip"
      aria-label="Live global and Indian market ticker strip"
    >
      {gift && (
        <button
          type="button"
          onClick={() => onSelectGift?.()}
          data-testid="ticker-strip-gift-chip"
          title={`GIFT Nifty (${gift.source}) — click to open full GIFT, ETF & ADR desk`}
          className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 pr-2.5 border-r border-nv-border hover:text-nv-ink text-nv-ink-2 cursor-pointer"
        >
          <span className="font-bold text-nv-accent">GIFT</span>
          <span
            className={`px-1 rounded text-[8.5px] font-bold leading-[14px] ${
              gift.source === 'TV_LIVE'
                ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
            }`}
          >
            {giftTag}
          </span>
          <span className="num text-nv-ink font-semibold">
            {gift.price.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
          </span>
          <span className={`num font-semibold ${giftPos ? 'text-nv-positive' : 'text-nv-negative'}`}>
            {giftPos ? '+' : ''}{gift.trueGapPct.toFixed(2)}%
          </span>
        </button>
      )}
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
