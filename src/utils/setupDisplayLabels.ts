import { BRAND } from '../../shared/brand';

/**
 * Single source of truth for plain-English signal labels, tooltips,
 * conviction tiers, data freshness pills, and LIGHT + DARK theme-safe colors
 * shared across both ORB Strike and Momentum Flow.
 */

export type SemanticTone = 'bull' | 'bear' | 'tailwind' | 'caution' | 'apex' | 'neutral';

export interface SignalDisplayInfo {
  label: string;
  shortDesc: string;
  tone: SemanticTone;
}

export const TONE_CLASSES: Record<SemanticTone, string> = {
  bull: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-600/35 dark:border-emerald-500/40',
  bear: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-600/35 dark:border-rose-500/40',
  tailwind: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-600/35 dark:border-sky-500/40',
  caution: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/35 dark:border-amber-500/40',
  apex: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 border-indigo-600/35 dark:border-indigo-400/50',
  neutral: 'bg-nv-canvas text-nv-ink-2 border-nv-border',
};

const SIGNAL_MAP: Record<string, SignalDisplayInfo> = {
  // Hilega Milega signals
  BOTTOM_REVERSAL_BUY: {
    label: 'Bottom Turn · Buy',
    shortDesc: 'Momentum turned up from the oversold zone.',
    tone: 'bull',
  },
  ADD_LONG_20SMA: {
    label: 'Pullback Add · Buy',
    shortDesc: 'Healthy dip to the 20 SMA inside an uptrend.',
    tone: 'bull',
  },
  HIGH_BREAKOUT_LONG: {
    label: 'High Breakout · Buy',
    shortDesc: 'Price broke above prior swing high with strength.',
    tone: 'apex',
  },
  EXIT_LONG: {
    label: 'Exit Long',
    shortDesc: 'Bullish momentum weakened — lock profits or step out.',
    tone: 'caution',
  },
  TOP_REVERSAL_SHORT: {
    label: 'Top Turn · Short',
    shortDesc: 'Momentum rolled over from the overbought zone.',
    tone: 'bear',
  },
  ADD_SHORT_20SMA: {
    label: 'Pullback Add · Short',
    shortDesc: 'Weak bounce rejected at 20 SMA inside a downtrend.',
    tone: 'bear',
  },
  LOW_BREAKDOWN_SHORT: {
    label: 'Breakdown · Short',
    shortDesc: 'Price & oscillator broke below key support.',
    tone: 'bear',
  },
  EXIT_SHORT: {
    label: 'Exit Short',
    shortDesc: 'Bearish momentum eased — cover short position.',
    tone: 'tailwind',
  },
  EARLY_BULL_DIV: {
    label: 'Early Bull Div',
    shortDesc: 'Price made a lower low while momentum made a higher low.',
    tone: 'bull',
  },
  EARLY_BUY_TURN: {
    label: 'Early Turn · Buy',
    shortDesc: 'Fast oscillator hooked upward before classic cross.',
    tone: 'bull',
  },
  EARLY_WMA_HOOK: {
    label: 'WMA Hook · Buy',
    shortDesc: 'Trend line started curling up early.',
    tone: 'tailwind',
  },
  BUY_ENTRY: {
    label: 'Buy Entry',
    shortDesc: `Confirmed bullish ${BRAND.engines.momentum.name} crossover.`,
    tone: 'bull',
  },
  ADD_STRENGTH: {
    label: 'Add (Strong)',
    shortDesc: 'Momentum crossed above the 50 strength line.',
    tone: 'bull',
  },
  PULLBACK_20EMA: {
    label: '20 EMA Pullback',
    shortDesc: 'Supportive retest of the 20 EMA.',
    tone: 'tailwind',
  },
  ADV_HIGH_BREAK: {
    label: 'Advance High Break',
    shortDesc: 'Early breakout ahead of price confirmation.',
    tone: 'apex',
  },
  EARLY_BEAR_DIV: {
    label: 'Early Bear Div',
    shortDesc: 'Price made a higher high while momentum made a lower high.',
    tone: 'bear',
  },
  EARLY_TRIM: {
    label: 'Trim 50%',
    shortDesc: 'Early exhaustion warning — book partial gains.',
    tone: 'caution',
  },
  EARLY_FULL_EXIT: {
    label: 'Early Exit',
    shortDesc: 'Momentum broke down — close remaining size.',
    tone: 'bear',
  },
  EARLY_SHORT: {
    label: 'Early Short',
    shortDesc: 'Early downside momentum turn.',
    tone: 'bear',
  },
  ADV_LOW_BREAK: {
    label: 'Bear Breakdown',
    shortDesc: 'Advance low break signaling downside pressure.',
    tone: 'bear',
  },
  TOP_ZONE: {
    label: 'Overbought Zone',
    shortDesc: 'RSI in 80–95 stretched zone — watch for reversal.',
    tone: 'caution',
  },
  BOTTOM_ZONE: {
    label: 'Oversold Zone',
    shortDesc: 'RSI in 10–20 stretched zone — watch for bounce.',
    tone: 'tailwind',
  },
  SQUEEZE_SKIP: {
    label: 'Low Range (Skip)',
    shortDesc: 'Volatility squeeze — wait for expansion.',
    tone: 'neutral',
  },
  NEUTRAL: {
    label: 'No Signal',
    shortDesc: 'No active directional setup.',
    tone: 'neutral',
  },

  // Altron signals
  ALTRON_LONG_CONFIRMED: {
    label: 'Breakout Confirmed',
    shortDesc: 'Supertrend, EMA 50, and MACD all aligned bullish.',
    tone: 'bull',
  },
  ALTRON_LONG_FLIP: {
    label: 'Trend Flip · Buy',
    shortDesc: 'Supertrend + EMA 50 flipped bullish.',
    tone: 'bull',
  },
  ALTRON_SHORT_CONFIRMED: {
    label: 'Breakdown Confirmed',
    shortDesc: 'Supertrend, EMA 50, and MACD all aligned bearish.',
    tone: 'bear',
  },
  ALTRON_SHORT_FLIP: {
    label: 'Trend Flip · Short',
    shortDesc: 'Supertrend + EMA 50 flipped bearish.',
    tone: 'bear',
  },
};

export function getSignalDisplay(rawSignal?: string | null): SignalDisplayInfo {
  const key = String(rawSignal ?? '').trim().toUpperCase();
  if (SIGNAL_MAP[key]) return SIGNAL_MAP[key];
  const pretty = key
    ? key
        .toLowerCase()
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase())
    : 'No Signal';
  return {
    label: pretty,
    shortDesc: pretty,
    tone: key.includes('SHORT') || key.includes('BEAR') || key.includes('SELL')
      ? 'bear'
      : key.includes('LONG') || key.includes('BULL') || key.includes('BUY')
        ? 'bull'
        : 'neutral',
  };
}

export function getConvictionDisplay(
  tier?: string | null,
  alignment?: string | null
): { label: string; shortDesc: string; tone: SemanticTone } {
  const t = String(tier ?? '').trim().toUpperCase();
  if (t === 'DOUBLE_ALIGNED_PLUS') {
    return {
      label: 'Apex Setup',
      shortDesc: `VGM + Sector RRG + OI/${BRAND.engines.orb.name} all agree — highest conviction.`,
      tone: 'apex',
    };
  }
  if (t === 'SECTOR_RIDE') {
    return {
      label: 'Sector Ride',
      shortDesc: 'Strong sector flow driving the move; stock fundamentals mixed.',
      tone: 'tailwind',
    };
  }
  if (t === 'CONTRARIAN_TURN') {
    return {
      label: 'Early Turn',
      shortDesc: 'Strong fundamentals, sector still catching up — starter size.',
      tone: 'caution',
    };
  }
  const a = String(alignment ?? '').trim().toUpperCase();
  if (t === 'ALIGNED' || a === 'ALIGNED') {
    return {
      label: 'Aligned',
      shortDesc: 'Fundamentals and sector rotation support this direction.',
      tone: 'bull',
    };
  }
  if (t === 'CONFLICT' || a === 'CONFLICT') {
    return {
      label: 'Counter-Trend',
      shortDesc: 'Fighting fundamentals, sector, or OI — trade cautiously.',
      tone: 'bear',
    };
  }
  return {
    label: 'Neutral',
    shortDesc: 'Mixed or incomplete confirmation.',
    tone: 'neutral',
  };
}

export function getDataSourceDisplay(rawSource?: string | null): {
  label: string;
  title: string;
  tone: SemanticTone;
} {
  const s = String(rawSource ?? '').trim().toUpperCase();
  if (!s || s === 'AWAITING_QUOTE') {
    return { label: 'Pending', title: 'No option candle synced yet.', tone: 'caution' };
  }
  if (s.includes('CACHE')) {
    return { label: 'Cached', title: `Served from local option cache (${rawSource}).`, tone: 'tailwind' };
  }
  if (s.includes('UPSTOX') || s.includes('FYERS') || s.includes('FIVEPAISA') || s.includes('LIVE')) {
    return { label: 'Live', title: `Verified broker feed (${rawSource}).`, tone: 'bull' };
  }
  if (s.includes('YAHOO')) {
    return { label: 'Delayed', title: `Delayed public feed (${rawSource}).`, tone: 'caution' };
  }
  return { label: rawSource || '—', title: rawSource || '', tone: 'neutral' };
}

export function getOiDisplay(rawOi?: string | null): { label: string; tone: SemanticTone } {
  const o = String(rawOi ?? '').trim().toUpperCase();
  if (o === 'LONG_BUILDUP') return { label: 'Long Buildup', tone: 'bull' };
  if (o === 'SHORT_BUILDUP') return { label: 'Short Buildup', tone: 'bear' };
  if (o === 'SHORT_COVERING') return { label: 'Short Covering', tone: 'tailwind' };
  if (o === 'LONG_UNWINDING') return { label: 'Long Unwinding', tone: 'caution' };
  return { label: '—', tone: 'neutral' };
}
