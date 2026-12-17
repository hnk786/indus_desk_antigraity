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
  | 'BUY_ENTRY'
  | 'ADD_STRENGTH'
  | 'PULLBACK_20EMA'
  | 'ADV_HIGH_BREAK'
  | 'SQUEEZE_IGNITION_BUY'
  | 'BOTTOM_REVERSAL_BUY'
  | 'SELL_ENTRY'
  | 'SHORT_ADD_STRENGTH'
  | 'SHORT_PULLBACK_20EMA'
  | 'ADV_LOW_BREAK'
  | 'SQUEEZE_IGNITION_SELL'
  | 'BEAR_DIVERGENCE_TOP'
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
  volRatio20: number;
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

function evaluateBarAtIndex(params: {
  bars: OhlcvBar[];
  i: number;
  rsiSeries: Array<number | null>;
  ema3Series: Array<number | null>;
  wma21Series: Array<number | null>;
  ema20Series: Array<number | null>;
  bb: ReturnType<typeof computeBollingerBands>;
}): HilegaMilegaSnapshot | null {
  const { bars, i, rsiSeries, ema3Series, wma21Series, ema20Series, bb } = params;
  if (i < 2) return null;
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

  // Rolling 20-bar volume ratio
  const volStart = Math.max(0, i - 19);
  let volSum = 0;
  let volCnt = 0;
  for (let vIdx = volStart; vIdx < i; vIdx++) {
    const v = bars[vIdx].volume ?? 0;
    if (v > 0) {
      volSum += v;
      volCnt++;
    }
  }
  const avgVol20 = volCnt > 0 ? volSum / volCnt : 0;
  const curVol = bars[i].volume ?? 0;
  const volRatio20 = avgVol20 > 0 && curVol > 0 ? Number((curVol / avgVol20).toFixed(2)) : 1.0;

  // Bollinger Band squeeze: width in bottom 20% of recent 60 bars or < 2.2%
  const recentWidths = bb.widthPct
    .slice(Math.max(0, i - 59), i + 1)
    .filter((w): w is number => w !== null && Number.isFinite(w))
    .sort((a, b) => a - b);
  const p20Width = recentWidths.length >= 10 ? recentWidths[Math.floor(recentWidths.length * 0.2)] : 2.5;
  const squeezeThreshold = Math.max(2.0, p20Width);
  const bbSqueeze =
    bbWidthPct <= squeezeThreshold && Math.abs(bars[i].close - bbMid) / bbMid < 0.012;

  // Was the market squeezed over the previous 3-5 bars before expanding on bar i?
  let wasSqueezedRecently = false;
  if (i >= 5) {
    let sqCount = 0;
    for (let k = i - 5; k < i; k++) {
      const w = bb.widthPct[k];
      if (w !== null && w <= squeezeThreshold) sqCount++;
    }
    wasSqueezedRecently = sqCount >= 3;
  }

  const cur = bars[i];
  const prevBar = bars[prev];
  const isGreenCandle = cur.close > cur.open;
  const isRedCandle = cur.close < cur.open;
  const isFollowThroughGreen = isGreenCandle && cur.close > prevBar.close;
  const isFollowThroughRed = isRedCandle && cur.close < prevBar.close;
  const distToEma20Pct = ema20 > 0 ? ((cur.close - ema20) / ema20) * 100 : 0;
  const barRange = Math.max(0.0001, cur.high - cur.low);
  const upperWickPct = (cur.high - Math.max(cur.open, cur.close)) / barRange;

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

  // Advanced High-Break: WMA(21) hooks back up inside RSI>50 band without RSI dipping <50
  const prev2Wma = i >= 2 ? wma21Series[i - 2] : null;
  const advHighBreak =
    rsiStayedAbove50 &&
    rsi9 > 55 &&
    ema3 > 50 &&
    wma21 > prevWma21 &&
    prev2Wma !== null &&
    prevWma21 <= prev2Wma &&
    wma21 >= 50;

  // Bottom Exhaustion Hook: RSI visited 10-22 in last 3 bars and EMA(3) hooks up across RSI or >24
  let visitedBottom = false;
  for (let k = Math.max(0, i - 3); k <= prev; k++) {
    const rk = rsiSeries[k];
    if (rk !== null && rk <= 22) {
      visitedBottom = true;
      break;
    }
  }
  const bottomHookBuy =
    visitedBottom &&
    isGreenCandle &&
    ema3 > prevEma3 &&
    ((prevEma3 <= prevRsi && ema3 > rsi9) || (prevRsi <= 22 && rsi9 > 24));

  // Regular Bearish Divergence at Top (80-95): price makes higher/equal high vs 5-15 bars ago while RSI makes lower high & EMA3 < WMA21
  let bearDivTop = false;
  if (i >= 12 && (rsi9 >= 72 || prevRsi >= 78)) {
    let priorMaxClose = -Infinity;
    let priorMaxRsi = -Infinity;
    for (let k = i - 12; k <= i - 4; k++) {
      if (bars[k].high > priorMaxClose) priorMaxClose = bars[k].high;
      const rk = rsiSeries[k];
      if (rk !== null && rk > priorMaxRsi) priorMaxRsi = rk;
    }
    if (
      cur.high >= priorMaxClose * 0.998 &&
      priorMaxRsi >= 78 &&
      rsi9 < priorMaxRsi - 4 &&
      prevEma3 >= prevWma21 &&
      ema3 < wma21
    ) {
      bearDivTop = true;
    }
  }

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
  } else if (bearDivTop) {
    signal = 'BEAR_DIVERGENCE_TOP';
    side = 'SHORT';
    headline = 'Top Bearish Divergence: Higher price high vs lower RSI(9) + EMA3 < WMA21';
    reasons.push('Bearish RSI divergence from 80+ zone', 'EMA(3) crossed below WMA(21)');
    score = 87;
  } else if (bearTrapDetected) {
    signal = 'ADV_LOW_BREAK';
    side = 'SHORT';
    headline = 'Advanced Trap: RSI crossed >50 and immediately reversed <50 — Low break likely';
    reasons.push('False 50-cross trap', `RSI(9) ${rsi9.toFixed(1)} < 50`, 'Bearish momentum');
    score = 84;
  } else if (
    wasSqueezedRecently &&
    !bbSqueeze &&
    cur.close > bbUpper &&
    rsi9 > 55 &&
    ema3 > 50 &&
    volRatio20 >= 1.4
  ) {
    signal = 'SQUEEZE_IGNITION_BUY';
    side = 'LONG';
    headline = `BB Squeeze Ignition Long (${volRatio20.toFixed(1)}x Vol · Close > BB Upper)`;
    reasons.push('Bollinger Squeeze expansion', `RSI(9) ${rsi9.toFixed(1)} > 55`, `Vol ${volRatio20.toFixed(1)}x`);
    score = 92;
  } else if (
    wasSqueezedRecently &&
    !bbSqueeze &&
    cur.close < bbLower &&
    rsi9 < 45 &&
    ema3 < 45 &&
    volRatio20 >= 1.4
  ) {
    signal = 'SQUEEZE_IGNITION_SELL';
    side = 'SHORT';
    headline = `BB Squeeze Ignition Short (${volRatio20.toFixed(1)}x Vol · Close < BB Lower)`;
    reasons.push('Downward BB Squeeze break', `RSI(9) ${rsi9.toFixed(1)} < 45`, `Vol ${volRatio20.toFixed(1)}x`);
    score = 90;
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
  } else if (bottomHookBuy) {
    signal = 'BOTTOM_REVERSAL_BUY';
    side = 'LONG';
    headline = `Bottom Reversal Hook: RSI(9) bounced from 10–22 oversold + green confirmation`;
    reasons.push('10–22 bottom exhaustion hook', `EMA(3) ${ema3.toFixed(1)} turning up`);
    score = 80;
  } else if (rsi9 >= 10 && rsi9 <= 22) {
    signal = 'BOTTOM_ZONE';
    side = 'LONG';
    headline = `Bottom Alert: RSI(9) at ${rsi9.toFixed(1)} (10–20 oversold reversal watch)`;
    reasons.push('Oversold 10–20 bottom zone', 'Watch for EMA(3) hook upward');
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
  } else if (rsi9 < 50 && ema3 < 50 && prevWma21 >= 50 && wma21 < 50) {
    signal = 'SHORT_ADD_STRENGTH';
    side = 'SHORT';
    headline = 'Short Add: Red WMA(21) Strength broke below 50';
    reasons.push('RSI(9) < 50 & EMA(3) < 50', 'WMA(21) Strength < 50');
    score = 85;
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
  } else if (
    rsi9 < 50 &&
    ema3 < 50 &&
    distToEma20Pct <= 0.4 &&
    distToEma20Pct >= -1.2 &&
    (isRedCandle || upperWickPct >= 0.45) &&
    !bbSqueeze
  ) {
    signal = 'SHORT_PULLBACK_20EMA';
    side = 'SHORT';
    headline = `20 EMA Rejection Short (${distToEma20Pct.toFixed(2)}% below 20 EMA)`;
    reasons.push('Rejected at 20 EMA resistance', 'RSI(9) < 50 & EMA(3) < 50');
    score = 83;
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
  } else if (rsi9 < 50 && ema3 < 50 && isFollowThroughRed && cur.close < ema20 && !bbSqueeze) {
    signal = 'SELL_ENTRY';
    side = 'SHORT';
    headline = 'Sell / Short Signal: RSI(9) & EMA(3) < 50 with red follow-through below 20 EMA';
    reasons.push(`RSI(9) ${rsi9.toFixed(1)} < 50`, `EMA(3) ${ema3.toFixed(1)} < 50`, 'Close < 20 EMA');
    score = wma21 < 50 ? 84 : 77;
  } else if (rsi9 > 50 && ema3 > 50) {
    side = 'LONG';
    reasons.push(`RSI(9) ${rsi9.toFixed(1)} > 50`, `EMA(3) ${ema3.toFixed(1)} > 50`);
    score = 62;
  } else if (rsi9 < 50 && ema3 < 50) {
    side = 'SHORT';
    reasons.push(`RSI(9) ${rsi9.toFixed(1)} < 50`, `EMA(3) ${ema3.toFixed(1)} < 50`);
    score = 35;
  }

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
    volRatio20,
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

  return evaluateBarAtIndex({
    bars,
    i: bars.length - 1,
    rsiSeries,
    ema3Series,
    wma21Series,
    ema20Series,
    bb,
  });
}

const SHORT_TAG_MAP: Partial<Record<HilegaMilegaSignalType, string>> = {
  BUY_ENTRY: 'BUY',
  ADD_STRENGTH: 'ADD+',
  PULLBACK_20EMA: 'PB20',
  ADV_HIGH_BREAK: 'HI↑',
  SQUEEZE_IGNITION_BUY: 'SQZ↑',
  BOTTOM_REVERSAL_BUY: 'BOT↑',
  SELL_ENTRY: 'SELL',
  SHORT_ADD_STRENGTH: 'S-ADD',
  SHORT_PULLBACK_20EMA: 'REJ20',
  ADV_LOW_BREAK: 'TRAP↓',
  SQUEEZE_IGNITION_SELL: 'SQZ↓',
  BEAR_DIVERGENCE_TOP: 'DIV↓',
  TOP_ZONE: 'TOP!',
  BOTTOM_ZONE: 'BOT!',
  FULL_EXIT: 'EXIT',
};

/**
 * Computes deduplicated historical signal markers for chart rendering.
 */
export function evaluateHilegaMilegaMarkers(
  bars: OhlcvBar[],
  options?: { rsiLen?: number; emaLen?: number; wmaLen?: number }
): HilegaMilegaBarMarker[] {
  if (!bars || bars.length < 35) return [];
  const rsiLen = options?.rsiLen ?? 9;
  const emaLen = options?.emaLen ?? 3;
  const wmaLen = options?.wmaLen ?? 21;

  const closes = bars.map((b) => b.close);
  const rsiSeries = computeWilderRsi(closes, rsiLen);
  const ema3Series = computeEmaSeries(rsiSeries, emaLen);
  const wma21Series = computeWmaSeries(rsiSeries, wmaLen);
  const ema20Series = computeEmaSeries(closes, 20);
  const bb = computeBollingerBands(closes, 20, 2);

  const markers: HilegaMilegaBarMarker[] = [];
  let prevSig: HilegaMilegaSignalType = 'NEUTRAL';

  for (let i = 34; i < bars.length; i++) {
    const snap = evaluateBarAtIndex({
      bars,
      i,
      rsiSeries,
      ema3Series,
      wma21Series,
      ema20Series,
      bb,
    });
    if (!snap) continue;
    const tag = SHORT_TAG_MAP[snap.signal];
    if (tag && snap.signal !== prevSig) {
      markers.push({
        barIndex: i,
        time: bars[i].timestamp ?? bars[i].time ?? i,
        signal: snap.signal,
        side: snap.side,
        shortTag: tag,
        price: bars[i].close,
        rsi9: snap.rsi9,
      });
    }
    prevSig = snap.signal;
  }

  return markers;
}
