export interface OhlcvBar {
  time?: number;
  timestamp?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export type HilegaMilegaSignalType =
  | 'BOTTOM_REVERSAL_BUY'
  | 'ADD_LONG_20SMA'
  | 'EXIT_LONG'
  | 'HIGH_BREAKOUT_LONG'
  | 'TOP_REVERSAL_SHORT'
  | 'ADD_SHORT_20SMA'
  | 'EXIT_SHORT'
  | 'LOW_BREAKDOWN_SHORT'
  | 'TOP_ZONE'
  | 'BOTTOM_ZONE'
  | 'SQUEEZE_SKIP'
  | 'NEUTRAL';

export interface HilegaMilegaSnapshot {
  rsi9: number;
  ema3: number;
  wma21: number;
  ema20: number;
  bbUpper: number;
  bbMid: number; // 20 SMA / BB mid line
  bbLower: number;
  bbWidthPct: number;
  bbSqueeze: boolean;
  distToEma20Pct: number;
  distToBbMidPct: number;
  nearBbMid: boolean;
  signal: HilegaMilegaSignalType;
  side: 'LONG' | 'SHORT' | 'NEUTRAL';
  headline: string;
  reasons: string[];
  entryPrice: number;
  stopLoss: number;
  partialExitHint: string;
  score: number; // 0-100 conviction score
}

export interface HilegaMilegaBarMarker {
  barIndex: number;
  time: number;
  signal: HilegaMilegaSignalType;
  side: 'LONG' | 'SHORT' | 'NEUTRAL';
  shortTag: string;
  price: number;
  rsi9: number;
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
 * Evaluates the exact Hilega-Milega state machine across all bars:
 *  1. Prolonged <50 (N bars) -> RSI & EMA cross >50 => BOTTOM_REVERSAL_BUY
 *     Post-bottom WMA crosses >50 near 20 SMA / BB Mid => ADD_LONG_20SMA
 *  2. Mirror: Prolonged >50 (N bars) -> RSI & EMA cross <50 => TOP_REVERSAL_SHORT
 *     Post-top WMA crosses <50 near 20 SMA / BB Mid => ADD_SHORT_20SMA
 *  3. Exit Long: RSI & EMA both cross under WMA (above 50) => EXIT_LONG
 *     Mirror Exit Short: RSI & EMA both cross above WMA (below 50) => EXIT_SHORT
 *  4. High Breakout: RSI & EMA both cross above WMA and all 3 >50 => HIGH_BREAKOUT_LONG
 *     Mirror Low Breakdown: RSI & EMA both cross below WMA and all 3 <50 => LOW_BREAKDOWN_SHORT
 */
export function evaluateHilegaMilegaSeries(
  bars: OhlcvBar[],
  options?: { rsiLen?: number; emaLen?: number; wmaLen?: number; prolongedBars?: number }
): Array<HilegaMilegaSnapshot | null> {
  const n = bars?.length ?? 0;
  const out: Array<HilegaMilegaSnapshot | null> = new Array(n).fill(null);
  if (n < 35) return out;

  const rsiLen = options?.rsiLen ?? 9;
  const emaLen = options?.emaLen ?? 3;
  const wmaLen = options?.wmaLen ?? 21;
  const prolongedBars = Math.max(4, options?.prolongedBars ?? 8);

  const closes = bars.map((b) => b.close);
  const rsiSeries = computeWilderRsi(closes, rsiLen);
  const ema3Series = computeEmaSeries(rsiSeries, emaLen);
  const wma21Series = computeWmaSeries(rsiSeries, wmaLen);
  const ema20Series = computeEmaSeries(closes, 20);
  const bb = computeBollingerBands(closes, 20, 2);

  let below50Streak = 0;
  let above50Streak = 0;
  let prolongedBearReady = false;
  let prolongedBullReady = false;
  let bottomArmed = false; // true after BOTTOM_REVERSAL_BUY until exit or WMA > 50 add
  let topArmed = false;    // true after TOP_REVERSAL_SHORT until exit or WMA < 50 add

  for (let i = 1; i < n; i++) {
    const rsi9 = rsiSeries[i];
    const ema3 = ema3Series[i];
    const wma21 = wma21Series[i];
    const ema20 = ema20Series[i];
    const bbUpper = bb.upper[i];
    const bbMid = bb.mid[i];
    const bbLower = bb.lower[i];
    const bbWidthPct = bb.widthPct[i];

    const prevRsi = rsiSeries[i - 1];
    const prevEma3 = ema3Series[i - 1];
    const prevWma21 = wma21Series[i - 1];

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
      continue;
    }

    const prevBelowStreak = below50Streak;
    const prevAboveStreak = above50Streak;

    // Track prolonged streaks of all 3 lines below 50 or above 50
    if (rsi9 < 50 && ema3 < 50 && wma21 < 50) {
      below50Streak++;
      above50Streak = 0;
      if (below50Streak >= prolongedBars) {
        prolongedBearReady = true;
        prolongedBullReady = false;
      }
    } else if (rsi9 > 50 && ema3 > 50 && wma21 > 50) {
      above50Streak++;
      below50Streak = 0;
      if (above50Streak >= prolongedBars) {
        prolongedBullReady = true;
        prolongedBearReady = false;
      }
    } else {
      below50Streak = 0;
      above50Streak = 0;
    }

    const cur = bars[i];
    const distToEma20Pct = ema20 > 0 ? ((cur.close - ema20) / ema20) * 100 : 0;
    const distToBbMidPct = bbMid > 0 ? ((cur.close - bbMid) / bbMid) * 100 : 0;
    const nearBbMid = Math.abs(distToBbMidPct) <= 2.5 || (cur.low <= bbMid && cur.high >= bbMid);

    const recentWidths = bb.widthPct
      .slice(Math.max(0, i - 59), i + 1)
      .filter((w): w is number => w !== null && Number.isFinite(w))
      .sort((a, b) => a - b);
    const p20Width = recentWidths.length >= 10 ? recentWidths[Math.floor(recentWidths.length * 0.2)] : 2.5;
    const bbSqueeze =
      bbWidthPct <= Math.max(2.0, p20Width) && Math.abs(cur.close - bbMid) / bbMid < 0.012;

    // 1. Bottom Reversal BUY: after prolonged <50 sell-off, both RSI & EMA cross above 50 from below
    const bothCrossedAbove50 =
      rsi9 > 50 && ema3 > 50 && (prevRsi <= 50 || prevEma3 <= 50);
    const isBottomBuy = prolongedBearReady && bothCrossedAbove50;

    // Mirror Top Reversal SHORT: after prolonged >50 rally, both RSI & EMA cross below 50 from above
    const bothCrossedBelow50 =
      rsi9 < 50 && ema3 < 50 && (prevRsi >= 50 || prevEma3 >= 50);
    const isTopShort = prolongedBullReady && bothCrossedBelow50;

    // 2. Add to Position when WMA crosses 50 post bottom/top (near 20 SMA / BB mid)
    const isAddLong = bottomArmed && prevWma21 <= 50 && wma21 > 50 && rsi9 > 50 && ema3 > 50;
    const isAddShort = topArmed && prevWma21 >= 50 && wma21 < 50 && rsi9 < 50 && ema3 < 50;

    // 3 & 4. Crossovers of both RSI & EMA relative to WMA
    const bothCrossUnderWma =
      rsi9 < wma21 && ema3 < wma21 && (prevRsi >= prevWma21 || prevEma3 >= prevWma21);
    const bothCrossAboveWma =
      rsi9 > wma21 && ema3 > wma21 && (prevRsi <= prevWma21 || prevEma3 <= prevWma21);

    const isExitLong = bothCrossUnderWma && (rsi9 > 50 || ema3 > 50 || wma21 > 50);
    const isExitShort = bothCrossAboveWma && (rsi9 < 50 || ema3 < 50 || wma21 < 50);

    const isHighBreakoutLong =
      bothCrossAboveWma && rsi9 > 50 && ema3 > 50 && wma21 > 50;
    const isLowBreakdownShort =
      bothCrossUnderWma && rsi9 < 50 && ema3 < 50 && wma21 < 50;

    let signal: HilegaMilegaSignalType = 'NEUTRAL';
    let side: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
    let headline = 'Neutral — awaiting Hilega-Milega crossover';
    const reasons: string[] = [];
    let score = 45;

    if (isBottomBuy) {
      signal = 'BOTTOM_REVERSAL_BUY';
      side = 'LONG';
      headline = `Bottom Buy: RSI(9) & EMA(3) crossed >50 after prolonged sell-off`;
      reasons.push('Prolonged <50 sell-off', 'RSI & EMA crossed >50');
      score = 90;
      prolongedBearReady = false;
      bottomArmed = true;
      topArmed = false;
    } else if (isTopShort) {
      signal = 'TOP_REVERSAL_SHORT';
      side = 'SHORT';
      headline = `Top Short: RSI(9) & EMA(3) crossed <50 after prolonged rally`;
      reasons.push('Prolonged >50 rally', 'RSI & EMA crossed <50');
      score = 90;
      prolongedBullReady = false;
      topArmed = true;
      bottomArmed = false;
    } else if (isAddLong) {
      signal = 'ADD_LONG_20SMA';
      side = 'LONG';
      headline = nearBbMid
        ? `Add Long @ 20 SMA (${distToBbMidPct >= 0 ? '+' : ''}${distToBbMidPct.toFixed(2)}%): WMA(21) crossed >50`
        : `Add Long Signal: WMA(21) crossed >50 (20 SMA dist ${distToBbMidPct >= 0 ? '+' : ''}${distToBbMidPct.toFixed(2)}%)`;
      reasons.push('WMA(21) > 50 post-bottom', nearBbMid ? 'Near 20 SMA / BB Mid' : 'Watch pullback to 20 SMA');
      score = nearBbMid ? 92 : 82;
      bottomArmed = false;
    } else if (isAddShort) {
      signal = 'ADD_SHORT_20SMA';
      side = 'SHORT';
      headline = nearBbMid
        ? `Add Short @ 20 SMA (${distToBbMidPct.toFixed(2)}%): WMA(21) crossed <50`
        : `Add Short Signal: WMA(21) crossed <50 (20 SMA dist ${distToBbMidPct.toFixed(2)}%)`;
      reasons.push('WMA(21) < 50 post-top', nearBbMid ? 'Near 20 SMA / BB Mid' : 'Watch bounce to 20 SMA');
      score = nearBbMid ? 90 : 80;
      topArmed = false;
    } else if (isHighBreakoutLong) {
      signal = 'HIGH_BREAKOUT_LONG';
      side = 'LONG';
      headline = 'High Breakout LONG: RSI(9) & EMA(3) crossed above WMA(21), all lines >50';
      reasons.push('RSI & EMA crossed above WMA', 'All 3 lines > 50');
      score = 88;
      topArmed = false;
    } else if (isLowBreakdownShort) {
      signal = 'LOW_BREAKDOWN_SHORT';
      side = 'SHORT';
      headline = 'Low Breakdown SHORT: RSI(9) & EMA(3) crossed below WMA(21), all lines <50';
      reasons.push('RSI & EMA crossed below WMA', 'All 3 lines < 50');
      score = 88;
      bottomArmed = false;
    } else if (isExitLong) {
      signal = 'EXIT_LONG';
      side = 'SHORT';
      headline = 'Exit Long: Both RSI(9) & EMA(3) crossed under WMA(21) above 50';
      reasons.push('RSI & EMA < WMA(21)', 'Momentum rollover above 50');
      score = 84;
      bottomArmed = false;
    } else if (isExitShort) {
      signal = 'EXIT_SHORT';
      side = 'LONG';
      headline = 'Exit Short: Both RSI(9) & EMA(3) crossed above WMA(21) below 50';
      reasons.push('RSI & EMA > WMA(21)', 'Short-covering bounce below 50');
      score = 84;
      topArmed = false;
    } else if (bbSqueeze && rsi9 >= 42 && rsi9 <= 58) {
      signal = 'SQUEEZE_SKIP';
      side = 'NEUTRAL';
      headline = `BB Squeeze (${bbWidthPct.toFixed(2)}% width) — Skip sideways chop`;
      reasons.push('Bollinger Bands squeezed', 'RSI near 50');
      score = 20;
    } else if (rsi9 >= 80) {
      signal = 'TOP_ZONE';
      side = 'NEUTRAL';
      headline = `Top Zone Alert: RSI(9) at ${rsi9.toFixed(1)} (80–95 exhaustion)`;
      reasons.push('Overbought 80–95 zone', 'Watch RSI & EMA cross under WMA');
      score = 70;
    } else if (rsi9 <= 20) {
      signal = 'BOTTOM_ZONE';
      side = 'LONG';
      headline = `Bottom Zone Alert: RSI(9) at ${rsi9.toFixed(1)} (10–20 oversold)`;
      reasons.push('Oversold 10–20 zone', 'Watch RSI & EMA cross above 50');
      score = 70;
    } else if (rsi9 > 50 && ema3 > 50) {
      side = 'LONG';
      reasons.push(`RSI(9) ${rsi9.toFixed(1)} > 50`, `EMA(3) ${ema3.toFixed(1)} > 50`);
      score = wma21 > 50 ? 64 : 56;
    } else if (rsi9 < 50 && ema3 < 50) {
      side = 'SHORT';
      reasons.push(`RSI(9) ${rsi9.toFixed(1)} < 50`, `EMA(3) ${ema3.toFixed(1)} < 50`);
      score = wma21 < 50 ? 36 : 44;
    }

    const stopLoss =
      side === 'SHORT'
        ? Number(Math.max(cur.high, bbMid).toFixed(2))
        : Number(Math.min(cur.low, bbMid).toFixed(2));

    const partialExitHint =
      signal === 'EXIT_LONG'
        ? 'Exit Long — RSI & EMA crossed under WMA above 50'
        : signal === 'EXIT_SHORT'
          ? 'Exit Short — RSI & EMA crossed above WMA below 50'
          : 'Exit when RSI & EMA both cross WMA on opposite side';

    out[i] = {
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
      distToBbMidPct: Number(distToBbMidPct.toFixed(2)),
      nearBbMid,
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

  return out;
}

export function evaluateHilegaMilega(
  bars: OhlcvBar[],
  options?: { rsiLen?: number; emaLen?: number; wmaLen?: number; prolongedBars?: number }
): HilegaMilegaSnapshot | null {
  const series = evaluateHilegaMilegaSeries(bars, options);
  return series.length > 0 ? series[series.length - 1] : null;
}

const SHORT_TAG_MAP: Partial<Record<HilegaMilegaSignalType, string>> = {
  BOTTOM_REVERSAL_BUY: 'BTM BUY',
  ADD_LONG_20SMA: 'ADD 20',
  EXIT_LONG: 'EXIT L',
  HIGH_BREAKOUT_LONG: 'HI BRK',
  TOP_REVERSAL_SHORT: 'TOP SHT',
  ADD_SHORT_20SMA: 'S-ADD 20',
  EXIT_SHORT: 'EXIT S',
  LOW_BREAKDOWN_SHORT: 'LO BRK',
};

export function evaluateHilegaMilegaMarkers(
  bars: OhlcvBar[],
  options?: { rsiLen?: number; emaLen?: number; wmaLen?: number; prolongedBars?: number }
): HilegaMilegaBarMarker[] {
  const series = evaluateHilegaMilegaSeries(bars, options);
  const markers: HilegaMilegaBarMarker[] = [];

  for (let i = 0; i < series.length; i++) {
    const snap = series[i];
    if (!snap) continue;
    const shortTag = SHORT_TAG_MAP[snap.signal];
    if (!shortTag) continue;
    markers.push({
      barIndex: i,
      time: bars[i].timestamp ?? bars[i].time ?? i,
      signal: snap.signal,
      side: snap.side,
      shortTag,
      price: bars[i].close,
      rsi9: snap.rsi9,
    });
  }

  return markers;
}
