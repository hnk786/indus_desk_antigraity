export interface OhlcvBar {
  time?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export type HilegaMilegaSignalType =
  | 'BUY_ENTRY'
  | 'ADD_STRENGTH'
  | 'PULLBACK_20EMA'
  | 'ADV_HIGH_BREAK'
  | 'ADV_LOW_BREAK'
  | 'TOP_ZONE'
  | 'BOTTOM_ZONE'
  | 'FULL_EXIT'
  | 'SQUEEZE_SKIP'
  | 'NEUTRAL';

export interface HilegaMilegaSnapshot {
  rsi9: number;
  ema3: number;
  wma21: number;
  ema20: number;
  bbUpper: number;
  bbMid: number;
  bbLower: number;
  bbWidthPct: number;
  bbSqueeze: boolean;
  distToEma20Pct: number;
  signal: HilegaMilegaSignalType;
  side: 'LONG' | 'SHORT' | 'NEUTRAL';
  headline: string;
  reasons: string[];
  entryPrice: number;
  stopLoss: number;
  partialExitHint: string;
  score: number; // 0-100 conviction score
}

/**
 * Wilder's RMA (matching TradingView Pine Script `rma` / `rsi`).
 */
export function computeWilderRsi(closes: number[], length = 9): Array<number | null> {
  const n = closes.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (n <= length) return out;

  const gains: number[] = [0];
  const losses: number[] = [0];
  for (let i = 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    gains.push(diff > 0 ? diff : 0);
    losses.push(diff < 0 ? -diff : 0);
  }

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= length; i++) {
    avgGain += gains[i];
    avgLoss += losses[i];
  }
  avgGain /= length;
  avgLoss /= length;

  out[length] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = length + 1; i < n; i++) {
    avgGain = (avgGain * (length - 1) + gains[i]) / length;
    avgLoss = (avgLoss * (length - 1) + losses[i]) / length;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  return out;
}

export function computeEmaSeries(values: Array<number | null>, length: number): Array<number | null> {
  const n = values.length;
  const out: Array<number | null> = new Array(n).fill(null);
  const k = 2 / (length + 1);
  let ema: number | null = null;
  let seedSum = 0;
  let seedCount = 0;

  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v === null || !Number.isFinite(v)) continue;
    if (ema === null) {
      seedSum += v;
      seedCount++;
      if (seedCount === length) {
        ema = seedSum / length;
        out[i] = ema;
      }
    } else {
      ema = v * k + ema * (1 - k);
      out[i] = ema;
    }
  }
  return out;
}

export function computeWmaSeries(values: Array<number | null>, length: number): Array<number | null> {
  const n = values.length;
  const out: Array<number | null> = new Array(n).fill(null);
  const denom = (length * (length + 1)) / 2;

  for (let i = length - 1; i < n; i++) {
    let valid = true;
    let weightedSum = 0;
    for (let j = 0; j < length; j++) {
      const v = values[i - (length - 1 - j)];
      if (v === null || !Number.isFinite(v)) {
        valid = false;
        break;
      }
      weightedSum += v * (j + 1);
    }
    if (valid) {
      out[i] = weightedSum / denom;
    }
  }
  return out;
}

export function computeBollingerBands(
  closes: number[],
  length = 20,
  mult = 2
): {
  upper: Array<number | null>;
  mid: Array<number | null>;
  lower: Array<number | null>;
  widthPct: Array<number | null>;
} {
  const n = closes.length;
  const upper: Array<number | null> = new Array(n).fill(null);
  const mid: Array<number | null> = new Array(n).fill(null);
  const lower: Array<number | null> = new Array(n).fill(null);
  const widthPct: Array<number | null> = new Array(n).fill(null);

  for (let i = length - 1; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < length; j++) sum += closes[i - j];
    const mean = sum / length;
    let sq = 0;
    for (let j = 0; j < length; j++) {
      const d = closes[i - j] - mean;
      sq += d * d;
    }
    const sd = Math.sqrt(sq / length);
    const u = mean + mult * sd;
    const l = mean - mult * sd;
    mid[i] = mean;
    upper[i] = u;
    lower[i] = l;
    widthPct[i] = mean > 0 ? ((u - l) / mean) * 100 : 0;
  }

  return { upper, mid, lower, widthPct };
}

/**
 * Evaluates all Hilega-Milega Pine v4 + Trading Rules on OHLCV bars:
 *  - RSI(9), Price EMA(3) of RSI, Strength WMA(21) of RSI
 *  - 20 EMA trailing stop & pullback zone + Bollinger Band (20,2) Squeeze filter
 *  - Entry (RSI>50 & EMA3>50 + green follow-through), Add (WMA21 crosses >50)
 *  - Tops (RSI 80-95), Bottoms (RSI 10-20)
 *  - Advanced High-Break (WMA turns back inside >50 band without RSI dipping <50)
 *  - Advanced Bear Trap (RSI crosses >50 then immediately reverses <50)
 */
export function evaluateHilegaMilega(
  bars: OhlcvBar[],
  options?: { rsiLen?: number; emaLen?: number; wmaLen?: number }
): HilegaMilegaSnapshot | null {
  if (!bars || bars.length < 35) return null;

  const rsiLen = options?.rsiLen ?? 9;
  const emaLen = options?.emaLen ?? 3;
  const wmaLen = options?.wmaLen ?? 21;

  const closes = bars.map((b) => b.close);
  const rsiSeries = computeWilderRsi(closes, rsiLen);
  const ema3Series = computeEmaSeries(rsiSeries, emaLen);
  const wma21Series = computeWmaSeries(rsiSeries, wmaLen);
  const ema20Series = computeEmaSeries(closes, 20);
  const bb = computeBollingerBands(closes, 20, 2);

  const i = bars.length - 1;
  const prev = i - 1;

  const rsi9 = rsiSeries[i];
  const ema3 = ema3Series[i];
  const wma21 = wma21Series[i];
  const ema20 = ema20Series[i];
  const bbUpper = bb.upper[i];
  const bbMid = bb.mid[i];
  const bbLower = bb.lower[i];
  const bbWidthPct = bb.widthPct[i];

  const prevRsi = rsiSeries[prev];
  const prevEma3 = ema3Series[prev];
  const prevWma21 = wma21Series[prev];

  if (
    rsi9 === null ||
    ema3 === null ||
    wma21 === null ||
    ema20 === null ||
    bbUpper === null ||
    bbMid === null ||
    bbLower === null ||
    bbWidthPct === null ||
    prevRsi === null ||
    prevEma3 === null ||
    prevWma21 === null
  ) {
    return null;
  }

  // Bollinger Band squeeze: width in bottom 20% of recent 60 bars or < 2.2%
  const recentWidths = bb.widthPct
    .slice(Math.max(0, i - 59), i + 1)
    .filter((w): w is number => w !== null && Number.isFinite(w))
    .sort((a, b) => a - b);
  const p20Width = recentWidths.length >= 10 ? recentWidths[Math.floor(recentWidths.length * 0.2)] : 2.5;
  const bbSqueeze = bbWidthPct <= Math.max(2.0, p20Width) && Math.abs(bars[i].close - bbMid) / bbMid < 0.012;

  const cur = bars[i];
  const prevBar = bars[prev];
  const isGreenCandle = cur.close > cur.open;
  const isFollowThroughGreen = isGreenCandle && cur.close > prevBar.close;
  const distToEma20Pct = ema20 > 0 ? ((cur.close - ema20) / ema20) * 100 : 0;

  // Check if RSI stayed >= 50 over the last 6 bars (for Advanced High-Break signal)
  let rsiStayedAbove50 = true;
  for (let k = Math.max(0, i - 6); k <= i; k++) {
    const r = rsiSeries[k];
    if (r === null || r < 50) {
      rsiStayedAbove50 = false;
      break;
    }
  }

  // Bear trap: RSI crossed above 50 within last 1-3 bars and immediately reversed below 50 on current bar
  let bearTrapDetected = false;
  if (rsi9 < 50 && prevRsi >= 50) {
    for (let k = Math.max(1, i - 3); k < i; k++) {
      const rk = rsiSeries[k];
      const rkPrev = rsiSeries[k - 1];
      if (rk !== null && rkPrev !== null && rkPrev < 50 && rk >= 50) {
        bearTrapDetected = true;
        break;
      }
    }
  }

  // Advanced High-Break: WMA(21) turns/re-enters upward inside RSI>50 band without RSI dropping <50
  const prev2Wma = i >= 2 ? wma21Series[i - 2] : null;
  const advHighBreak =
    rsiStayedAbove50 &&
    rsi9 > 55 &&
    ema3 > 50 &&
    wma21 > prevWma21 &&
    prev2Wma !== null &&
    prevWma21 <= prev2Wma &&
    wma21 >= 50;

  // Rule evaluations
  const reasons: string[] = [];
  let signal: HilegaMilegaSignalType = 'NEUTRAL';
  let side: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
  let headline = 'Neutral — awaiting Hilega-Milega alignment';
  let score = 45;

  const partialExitHint =
    wma21 < prevWma21 && prevWma21 >= 68
      ? 'Red WMA leaving upper zone — book partial profits'
      : rsi9 >= 80
        ? 'RSI in Top Zone (80–95) — tighten trailing stop to 20 EMA'
        : 'Trail SL on 20 EMA; book partial when Red WMA exits zone';

  if (bbSqueeze && rsi9 >= 42 && rsi9 <= 58) {
    signal = 'SQUEEZE_SKIP';
    side = 'NEUTRAL';
    headline = `BB Squeeze (${bbWidthPct.toFixed(2)}% width) — Skip sideways chop`;
    reasons.push('Bollinger Bands squeezed', 'RSI near 50 equilibrium');
    score = 20;
  } else if (bearTrapDetected) {
    signal = 'ADV_LOW_BREAK';
    side = 'SHORT';
    headline = 'Advanced Trap: RSI crossed >50 and immediately reversed <50 — Low break likely';
    reasons.push('False 50-cross trap', `RSI(9) ${rsi9.toFixed(1)} < 50`, 'Bearish momentum');
    score = 82;
  } else if (rsi9 < 50 && cur.close < ema20 && (prevRsi >= 50 || prevBar.close >= ema20)) {
    signal = 'FULL_EXIT';
    side = 'SHORT';
    headline = 'Exit Triggered: RSI < 50 & Close below 20 EMA';
    reasons.push(`RSI(9) ${rsi9.toFixed(1)} < 50`, `Close ₹${cur.close.toFixed(2)} < 20 EMA ₹${ema20.toFixed(2)}`);
    score = 78;
  } else if (rsi9 >= 80) {
    signal = 'TOP_ZONE';
    side = 'NEUTRAL';
    headline = `Top Alert: RSI(9) at ${rsi9.toFixed(1)} (80–95+ exhaustion zone)`;
    reasons.push('Overbought 80–95+ zone', partialExitHint);
    score = 72;
  } else if (rsi9 >= 10 && rsi9 <= 22) {
    signal = 'BOTTOM_ZONE';
    side = 'LONG';
    headline = `Bottom Alert: RSI(9) at ${rsi9.toFixed(1)} (10–20 oversold reversal watch)`;
    reasons.push('Oversold 10–20 bottom zone', 'Watch for RSI & Green EMA3 > 50 turn');
    score = 74;
  } else if (advHighBreak) {
    signal = 'ADV_HIGH_BREAK';
    side = 'LONG';
    headline = 'Advanced Signal: Red WMA re-entered RSI >50 band — Previous high likely to break';
    reasons.push('RSI held >50', 'Red WMA hooked back up inside band', 'Breakout continuation');
    score = 90;
  } else if (rsi9 > 50 && ema3 > 50 && prevWma21 <= 50 && wma21 > 50) {
    signal = 'ADD_STRENGTH';
    side = 'LONG';
    headline = 'Add / Pyramid Signal: Red WMA(21) Strength crossed above 50';
    reasons.push('RSI(9) > 50 & EMA(3) > 50', 'WMA(21) Strength confirmed > 50');
    score = 88;
  } else if (
    rsi9 > 50 &&
    ema3 > 50 &&
    distToEma20Pct >= -0.4 &&
    distToEma20Pct <= 1.2 &&
    isGreenCandle &&
    !bbSqueeze
  ) {
    signal = 'PULLBACK_20EMA';
    side = 'LONG';
    headline = `20 EMA Pullback Entry (+${distToEma20Pct.toFixed(2)}% above 20 EMA)`;
    reasons.push('Near 20 EMA support', 'RSI(9) > 50 & EMA(3) > 50', 'BB mid confirmation');
    score = 86;
  } else if (rsi9 > 50 && ema3 > 50 && isFollowThroughGreen && !bbSqueeze) {
    signal = 'BUY_ENTRY';
    side = 'LONG';
    headline = 'Buy Signal: RSI(9) & Green EMA(3) > 50 with green follow-through';
    reasons.push(
      `RSI(9) ${rsi9.toFixed(1)} > 50`,
      `EMA(3) ${ema3.toFixed(1)} > 50`,
      wma21 > 50 ? 'WMA(21) Strength > 50' : 'Awaiting WMA(21) > 50 to add'
    );
    score = wma21 > 50 ? 85 : 78;
  } else if (rsi9 > 50 && ema3 > 50) {
    side = 'LONG';
    reasons.push(`RSI(9) ${rsi9.toFixed(1)} > 50`, `EMA(3) ${ema3.toFixed(1)} > 50`);
    score = 62;
  } else if (rsi9 < 50 && ema3 < 50) {
    side = 'SHORT';
    reasons.push(`RSI(9) ${rsi9.toFixed(1)} < 50`, `EMA(3) ${ema3.toFixed(1)} < 50`);
    score = 35;
  }

  // Structural stop: below entry candle low or 20 EMA (whichever is tighter/protective)
  const stopLoss =
    side === 'SHORT'
      ? Number(Math.max(cur.high, ema20).toFixed(2))
      : Number(Math.min(cur.low, ema20).toFixed(2));

  return {
    rsi9: Number(rsi9.toFixed(2)),
    ema3: Number(ema3.toFixed(2)),
    wma21: Number(wma21.toFixed(2)),
    ema20: Number(ema20.toFixed(2)),
    bbUpper: Number(bbUpper.toFixed(2)),
    bbMid: Number(bbMid.toFixed(2)),
    bbLower: Number(bbLower.toFixed(2)),
    bbWidthPct: Number(bbWidthPct.toFixed(2)),
    bbSqueeze,
    distToEma20Pct: Number(distToEma20Pct.toFixed(2)),
    signal,
    side,
    headline,
    reasons,
    entryPrice: Number(cur.close.toFixed(2)),
    stopLoss,
    partialExitHint,
    score,
  };
}
