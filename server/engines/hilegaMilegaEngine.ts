export interface OhlcvBar {
  time?: number;
  timestamp?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export type HilegaSensitivityMode =
  | 'STATE_MACHINE'
  | 'BALANCED_EARLY'
  | 'AGGRESSIVE_EARLY'
  | 'CLASSIC_50';

export type HilegaMilegaSignalType =
  | 'BOTTOM_REVERSAL_BUY'
  | 'ADD_LONG_20SMA'
  | 'EXIT_LONG'
  | 'HIGH_BREAKOUT_LONG'
  | 'TOP_REVERSAL_SHORT'
  | 'ADD_SHORT_20SMA'
  | 'EXIT_SHORT'
  | 'LOW_BREAKDOWN_SHORT'
  | 'EARLY_BULL_DIV'
  | 'EARLY_BUY_TURN'
  | 'EARLY_WMA_HOOK'
  | 'BUY_ENTRY'
  | 'ADD_STRENGTH'
  | 'PULLBACK_20EMA'
  | 'ADV_HIGH_BREAK'
  | 'EARLY_BEAR_DIV'
  | 'EARLY_TRIM'
  | 'EARLY_FULL_EXIT'
  | 'EARLY_SHORT'
  | 'ADV_LOW_BREAK'
  | 'TOP_ZONE'
  | 'BOTTOM_ZONE'
  | 'FULL_EXIT'
  | 'SQUEEZE_SKIP'
  | 'NEUTRAL';

export type HilegaEarlyAction =
  | 'ENTER_LONG'
  | 'ADD_LONG'
  | 'TRIM_EXIT'
  | 'FULL_EXIT'
  | 'ENTER_SHORT'
  | 'WATCH'
  | 'SKIP';

export type TopBottomStage = 'NONE' | 'WATCH' | 'ARMED' | 'CONFIRMED';
export type TopBottomKind = 'TOP' | 'BOTTOM' | 'NONE';

export interface TopBottomAssessment {
  kind: TopBottomKind;
  stage: TopBottomStage;
  topScore: number;
  bottomScore: number;
  bbPercentB: number;
  rsiPctRank: number;
  factors: string[];
}

export interface HilegaMilegaSnapshot {
  rsi9: number;
  ema3: number;
  wma21: number;
  spread: number;
  wmaSlope: number;
  ema8: number;
  ema20: number;
  atr14: number;
  bbUpper: number;
  bbMid: number;
  bbLower: number;
  bbWidthPct: number;
  bbSqueeze: boolean;
  distToEma8Pct: number;
  distToEma20Pct: number;
  distToBbMidPct?: number;
  nearBbMid?: boolean;
  volRatio: number | null;
  topScore?: number;
  bottomScore?: number;
  tbStage?: TopBottomStage;
  tbKind?: TopBottomKind;
  tbFactors?: string[];
  bbPercentB?: number;
  rsiPctRank?: number;
  mode: HilegaSensitivityMode;
  signal: HilegaMilegaSignalType;
  earlyAction: HilegaEarlyAction;
  side: 'LONG' | 'SHORT' | 'NEUTRAL';
  headline: string;
  reasons: string[];
  entryPrice: number;
  stopLoss: number;
  partialExitHint: string;
  score: number; // 0-100 conviction score
}

export interface HilegaMilegaBarPoint {
  index: number;
  time?: number;
  close: number;
  rsi9: number | null;
  ema3: number | null;
  wma21: number | null;
  spread: number | null;
  ema8: number | null;
  ema20: number | null;
  atr14: number | null;
  bbUpper: number | null;
  bbMid: number | null;
  bbLower: number | null;
  bbWidthPct: number | null;
  bbSqueeze: boolean;
  signal: HilegaMilegaSignalType;
  earlyAction: HilegaEarlyAction;
  side: 'LONG' | 'SHORT' | 'NEUTRAL';
  score: number;
  topScore?: number;
  bottomScore?: number;
  tbStage?: TopBottomStage;
  tbKind?: TopBottomKind;
  tbFactors?: string[];
  snapshot: HilegaMilegaSnapshot | null;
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

export interface HilegaMilegaOptions {
  rsiLen?: number;
  emaLen?: number;
  wmaLen?: number;
  fastEmaLen?: number;
  prolongedBars?: number;
  mode?: HilegaSensitivityMode;
}

export function normalizeHilegaMode(raw: unknown): HilegaSensitivityMode {
  if (
    raw === 'STATE_MACHINE' ||
    raw === 'AGGRESSIVE_EARLY' ||
    raw === 'CLASSIC_50' ||
    raw === 'BALANCED_EARLY'
  ) {
    return raw;
  }
  return 'BALANCED_EARLY';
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

export function computeSmaSeries(values: number[], length: number): Array<number | null> {
  const n = values.length;
  const out: Array<number | null> = new Array(n).fill(null);
  const p = Math.max(1, Math.round(length));
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i];
    if (i >= p) sum -= values[i - p];
    if (i >= p - 1) out[i] = sum / p;
  }
  return out;
}

export function computeAtrSeries(bars: OhlcvBar[], length = 14): Array<number | null> {
  const n = bars.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (n < length) return out;
  const tr: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (i === 0) {
      tr[i] = b.high - b.low;
    } else {
      const pc = bars[i - 1].close;
      tr[i] = Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    }
  }
  let sum = 0;
  for (let i = 0; i < length; i++) sum += tr[i];
  let rma = sum / length;
  out[length - 1] = rma;
  for (let i = length; i < n; i++) {
    rma = (rma * (length - 1) + tr[i]) / length;
    out[i] = rma;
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
 * Non-repainting confirmed divergence detector:
 * compares a completed local RSI(9) inflection at bar `i - 1` against a prior
 * confirmed RSI pivot inside [i - 24, i - 4].
 */
function detectRecentRsiDivergence(
  bars: OhlcvBar[],
  rsiSeries: Array<number | null>,
  i: number
): { bullDiv: boolean; bearDiv: boolean; detail: string | null } {
  if (i < 10) return { bullDiv: false, bearDiv: false, detail: null };
  const rCur = rsiSeries[i];
  const r1 = rsiSeries[i - 1];
  const r2 = rsiSeries[i - 2];
  if (rCur === null || r1 === null || r2 === null) {
    return { bullDiv: false, bearDiv: false, detail: null };
  }

  const start = Math.max(2, i - 24);
  const end = i - 4;

  // Bullish divergence: RSI just formed a higher trough at i-1 (<48) while price made equal/lower low
  if (rCur > r1 && r1 <= r2 && r1 < 48) {
    const curLow = Math.min(bars[i].low, bars[i - 1].low, bars[i - 2].low);
    for (let k = end; k >= start; k--) {
      const rk = rsiSeries[k];
      const rkPrev = rsiSeries[k - 1];
      const rkNext = rsiSeries[k + 1];
      if (rk === null || rkPrev === null || rkNext === null) continue;
      if (rk <= rkPrev && rk <= rkNext && rk < 45) {
        const priorLow = Math.min(bars[k - 1].low, bars[k].low, bars[k + 1].low);
        if (curLow <= priorLow * 1.006 && r1 > rk + 2.5) {
          return {
            bullDiv: true,
            bearDiv: false,
            detail: `Bullish RSI div (${rk.toFixed(1)} → ${r1.toFixed(1)} on lower/equal price low)`,
          };
        }
      }
    }
  }

  // Bearish divergence: RSI just formed a lower peak at i-1 (>=60) while price made equal/higher high
  if (rCur < r1 && r1 >= r2 && r1 >= 60) {
    const curHigh = Math.max(bars[i].high, bars[i - 1].high, bars[i - 2].high);
    for (let k = end; k >= start; k--) {
      const rk = rsiSeries[k];
      const rkPrev = rsiSeries[k - 1];
      const rkNext = rsiSeries[k + 1];
      if (rk === null || rkPrev === null || rkNext === null) continue;
      if (rk >= rkPrev && rk >= rkNext && rk >= 65) {
        const priorHigh = Math.max(bars[k - 1].high, bars[k].high, bars[k + 1].high);
        if (curHigh >= priorHigh * 0.994 && r1 < rk - 2.5) {
          return {
            bullDiv: false,
            bearDiv: true,
            detail: `Bearish RSI div (${rk.toFixed(1)} → ${r1.toFixed(1)} on higher/equal price high)`,
          };
        }
      }
    }
  }

  return { bullDiv: false, bearDiv: false, detail: null };
}

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)));
}

function computeRsiPercentileRank(
  rsiSeries: Array<number | null>,
  i: number,
  lookback = 100
): number {
  const cur = rsiSeries[i];
  if (cur === null || !Number.isFinite(cur)) return 50;
  let total = 0;
  let leq = 0;
  const start = Math.max(0, i - lookback + 1);
  for (let k = start; k <= i; k++) {
    const v = rsiSeries[k];
    if (v === null || !Number.isFinite(v)) continue;
    total++;
    if (v <= cur) leq++;
  }
  if (total < 10) return 50;
  return Number(((leq / total) * 100).toFixed(1));
}

function detectFractalDivergence(
  bars: OhlcvBar[],
  rsiSeries: Array<number | null>,
  ema3Series: Array<number | null>,
  i: number
): {
  bullDiv: boolean;
  bearDiv: boolean;
  bullCount: number;
  bearCount: number;
  bullDetail: string | null;
  bearDetail: string | null;
} {
  const empty = {
    bullDiv: false,
    bearDiv: false,
    bullCount: 0,
    bearCount: 0,
    bullDetail: null,
    bearDetail: null,
  };
  if (i < 12) return empty;
  const eCur = ema3Series[i];
  const ePrev = ema3Series[i - 1];
  if (eCur === null || ePrev === null) return empty;

  let bearCount = 0;
  let bearDetail: string | null = null;
  let bullCount = 0;
  let bullDetail: string | null = null;

  const p = i - 2;
  const rp = rsiSeries[p];
  const rpM2 = rsiSeries[p - 2];
  const rpM1 = rsiSeries[p - 1];
  const rpP1 = rsiSeries[p + 1];
  const rpP2 = rsiSeries[p + 2];

  if (rp !== null && rpM2 !== null && rpM1 !== null && rpP1 !== null && rpP2 !== null) {
    // Bearish 5-bar fractal peak confirmed by EMA(3) hooking down
    if (
      eCur < ePrev &&
      rp >= 58 &&
      rp >= rpM2 &&
      rp >= rpM1 &&
      rp >= rpP1 &&
      rp >= rpP2
    ) {
      const pHigh = Math.max(bars[p - 1].high, bars[p].high, bars[p + 1].high);
      for (let k = Math.max(2, i - 35); k <= i - 6; k++) {
        const rk = rsiSeries[k];
        const rkM2 = rsiSeries[k - 2];
        const rkM1 = rsiSeries[k - 1];
        const rkP1 = rsiSeries[k + 1];
        const rkP2 = rsiSeries[k + 2];
        if (rk === null || rkM2 === null || rkM1 === null || rkP1 === null || rkP2 === null) continue;
        if (rk >= 62 && rk >= rkM2 && rk >= rkM1 && rk >= rkP1 && rk >= rkP2) {
          const kHigh = Math.max(bars[k - 1].high, bars[k].high, bars[k + 1].high);
          if (pHigh >= kHigh * 0.996 && rp < rk - 2.5) {
            bearCount++;
            if (!bearDetail) {
              bearDetail = `Fractal Bear Div (${rk.toFixed(1)} → ${rp.toFixed(1)}, EMA3↓)`;
            }
          }
        }
      }
    }

    // Bullish 5-bar fractal trough confirmed by EMA(3) hooking up
    if (
      eCur > ePrev &&
      rp <= 46 &&
      rp <= rpM2 &&
      rp <= rpM1 &&
      rp <= rpP1 &&
      rp <= rpP2
    ) {
      const pLow = Math.min(bars[p - 1].low, bars[p].low, bars[p + 1].low);
      for (let k = Math.max(2, i - 35); k <= i - 6; k++) {
        const rk = rsiSeries[k];
        const rkM2 = rsiSeries[k - 2];
        const rkM1 = rsiSeries[k - 1];
        const rkP1 = rsiSeries[k + 1];
        const rkP2 = rsiSeries[k + 2];
        if (rk === null || rkM2 === null || rkM1 === null || rkP1 === null || rkP2 === null) continue;
        if (rk <= 42 && rk <= rkM2 && rk <= rkM1 && rk <= rkP1 && rk <= rkP2) {
          const kLow = Math.min(bars[k - 1].low, bars[k].low, bars[k + 1].low);
          if (pLow <= kLow * 1.004 && rp > rk + 2.5) {
            bullCount++;
            if (!bullDetail) {
              bullDetail = `Fractal Bull Div (${rk.toFixed(1)} → ${rp.toFixed(1)}, EMA3↑)`;
            }
          }
        }
      }
    }
  }

  // Fallback to 3-bar pivot divergence confirmed by EMA(3) turn for sharp V-reversals
  if (bearCount === 0 || bullCount === 0) {
    const simple = detectRecentRsiDivergence(bars, rsiSeries, i);
    if (bearCount === 0 && simple.bearDiv && eCur < ePrev) {
      bearCount = 1;
      bearDetail = simple.detail;
    }
    if (bullCount === 0 && simple.bullDiv && eCur > ePrev) {
      bullCount = 1;
      bullDetail = simple.detail;
    }
  }

  return {
    bullDiv: bullCount > 0,
    bearDiv: bearCount > 0,
    bullCount,
    bearCount,
    bullDetail,
    bearDetail,
  };
}

/**
 * 6-Factor Top/Bottom Confluence Assessment (strictly causal, zero lookahead).
 */
function evaluateTopBottomConfluence(params: {
  bars: OhlcvBar[];
  i: number;
  rsiSeries: Array<number | null>;
  ema3Series: Array<number | null>;
  ema8Series: Array<number | null>;
  ema20Series: Array<number | null>;
  bbUpperSeries: Array<number | null>;
  bbLowerSeries: Array<number | null>;
  volRatio: number | null;
}): TopBottomAssessment {
  const {
    bars,
    i,
    rsiSeries,
    ema3Series,
    ema8Series,
    ema20Series,
    bbUpperSeries,
    bbLowerSeries,
    volRatio,
  } = params;

  const cur = bars[i];
  const prev = bars[i - 1];
  const rsi9 = rsiSeries[i] ?? 50;
  const ema3 = ema3Series[i] ?? 50;
  const prevEma3 = ema3Series[i - 1] ?? 50;
  const ema8 = ema8Series[i] ?? cur.close;
  const prevEma8 = ema8Series[i - 1] ?? prev.close;
  const bbUpper = bbUpperSeries[i] ?? cur.high;
  const bbLower = bbLowerSeries[i] ?? cur.low;
  const bbSpan = Math.max(1e-6, bbUpper - bbLower);
  const bbPercentB = Number(((cur.close - bbLower) / bbSpan).toFixed(2));
  const rsiPctRank = computeRsiPercentileRank(rsiSeries, i, 100);

  const range = cur.high - cur.low;
  const bodyTop = Math.max(cur.open, cur.close);
  const bodyBot = Math.min(cur.open, cur.close);
  const upperWickRatio = range > 0 ? (cur.high - bodyTop) / range : 0;
  const lowerWickRatio = range > 0 ? (bodyBot - cur.low) / range : 0;
  const clv = range > 0 ? (cur.close - cur.low) / range : cur.close >= cur.open ? 1 : 0;

  const bearEngulf =
    cur.close < cur.open &&
    prev.close > prev.open &&
    cur.close <= prev.open &&
    cur.open >= prev.close;
  const bullEngulf =
    cur.close > cur.open &&
    prev.close < prev.open &&
    cur.close >= prev.open &&
    cur.open <= prev.close;

  const div = detectFractalDivergence(bars, rsiSeries, ema3Series, i);

  // Recent BB excursion re-entry check (bars i-3..i-1)
  let priorAboveUpperBb = false;
  let priorBelowLowerBb = false;
  for (let k = Math.max(0, i - 3); k < i; k++) {
    const bu = bbUpperSeries[k];
    const bl = bbLowerSeries[k];
    if (bu !== null && (bars[k].high >= bu || bars[k].close >= bu)) priorAboveUpperBb = true;
    if (bl !== null && (bars[k].low <= bl || bars[k].close <= bl)) priorBelowLowerBb = true;
  }
  const topBbReentry = priorAboveUpperBb && cur.close < bbUpper;
  const botBbReentry = priorBelowLowerBb && cur.close > bbLower;

  // Prior 3-bar swing low/high for micro-structure CHoCH
  let swingLow3 = Infinity;
  let swingHigh3 = -Infinity;
  for (let k = Math.max(0, i - 3); k < i; k++) {
    if (bars[k].low < swingLow3) swingLow3 = bars[k].low;
    if (bars[k].high > swingHigh3) swingHigh3 = bars[k].high;
  }
  let priorHigh10 = -Infinity;
  for (let k = Math.max(0, i - 10); k < i; k++) {
    if (bars[k].high > priorHigh10) priorHigh10 = bars[k].high;
  }

  let topScore = 0;
  let botScore = 0;
  const topFactors: string[] = [];
  const botFactors: string[] = [];

  // 1. Adaptive Oscillator Stretch (max 20) — check recent 4-bar extreme so sharp reversal candles don't erase the stretched peak/trough
  let recentHighRsi = rsi9;
  let recentLowRsi = rsi9;
  let recentHighPctRank = rsiPctRank;
  let recentLowPctRank = rsiPctRank;
  for (let k = Math.max(0, i - 3); k < i; k++) {
    const rk = rsiSeries[k];
    if (rk === null || !Number.isFinite(rk)) continue;
    const pk = computeRsiPercentileRank(rsiSeries, k, 100);
    if (rk > recentHighRsi) recentHighRsi = rk;
    if (rk < recentLowRsi) recentLowRsi = rk;
    if (pk > recentHighPctRank) recentHighPctRank = pk;
    if (pk < recentLowPctRank) recentLowPctRank = pk;
  }

  let topStretch = 0;
  if (recentHighPctRank >= 90) {
    topStretch = 16;
    topFactors.push(`RSI 90%+ pct (${recentHighPctRank.toFixed(0)}%)`);
  } else if (recentHighPctRank >= 82) {
    topStretch = 10;
    topFactors.push(`RSI high pct (${recentHighPctRank.toFixed(0)}%)`);
  }
  if (recentHighRsi >= 80) {
    topStretch = Math.min(20, topStretch + 4);
    if (topStretch === 4) topFactors.push(`RSI >= 80 (${recentHighRsi.toFixed(1)})`);
  }
  topScore += topStretch;

  let botStretch = 0;
  if (recentLowPctRank <= 10) {
    botStretch = 16;
    botFactors.push(`RSI <=10% pct (${recentLowPctRank.toFixed(0)}%)`);
  } else if (recentLowPctRank <= 18) {
    botStretch = 10;
    botFactors.push(`RSI low pct (${recentLowPctRank.toFixed(0)}%)`);
  }
  if (recentLowRsi <= 20) {
    botStretch = Math.min(20, botStretch + 4);
    if (botStretch === 4) botFactors.push(`RSI <= 20 (${recentLowRsi.toFixed(1)})`);
  }
  botScore += botStretch;

  // 2. Fractal Divergence (max 25)
  if (div.bearDiv) {
    topScore += div.bearCount >= 2 ? 25 : 20;
    topFactors.push(div.bearCount >= 2 ? `Triple Bear Div` : (div.bearDetail ?? 'Bear Div'));
  }
  if (div.bullDiv) {
    botScore += div.bullCount >= 2 ? 25 : 20;
    botFactors.push(div.bullCount >= 2 ? `Triple Bull Div` : (div.bullDetail ?? 'Bull Div'));
  }

  // 3. Bollinger Band %B Re-Entry (max 15)
  if (topBbReentry) {
    topScore += 15;
    topFactors.push(`Upper BB re-entry (%B ${bbPercentB.toFixed(2)})`);
  } else if (cur.high >= bbUpper || bbPercentB >= 1.0) {
    topScore += 8;
    topFactors.push(`Upper BB stretch (%B ${bbPercentB.toFixed(2)})`);
  }

  if (botBbReentry) {
    botScore += 15;
    botFactors.push(`Lower BB reclaim (%B ${bbPercentB.toFixed(2)})`);
  } else if (cur.low <= bbLower || bbPercentB <= 0.0) {
    botScore += 8;
    botFactors.push(`Lower BB stretch (%B ${bbPercentB.toFixed(2)})`);
  }

  // 4. Exhaustion Candle / Wick / CLV (max 15)
  const topCandleBearish = upperWickRatio >= 0.45 || bearEngulf || (cur.close < cur.open && clv <= 0.30);
  if (upperWickRatio >= 0.45 || bearEngulf) {
    topScore += 15;
    topFactors.push(bearEngulf ? 'Bearish engulfing' : `Upper wick ${(upperWickRatio * 100).toFixed(0)}%`);
  } else if (cur.close < cur.open && clv <= 0.30) {
    topScore += 10;
    topFactors.push(`Weak close (CLV ${(clv * 100).toFixed(0)}%)`);
  }

  const botCandleBullish = lowerWickRatio >= 0.45 || bullEngulf || (cur.close > cur.open && clv >= 0.70);
  if (lowerWickRatio >= 0.45 || bullEngulf) {
    botScore += 15;
    botFactors.push(bullEngulf ? 'Bullish engulfing' : `Lower wick ${(lowerWickRatio * 100).toFixed(0)}%`);
  } else if (cur.close > cur.open && clv >= 0.70) {
    botScore += 10;
    botFactors.push(`Strong close (CLV ${(clv * 100).toFixed(0)}%)`);
  }

  // 5. Volume Climax / Dry-Up (max 10)
  if (volRatio !== null) {
    if (volRatio >= 1.8 && topCandleBearish) {
      topScore += 10;
      topFactors.push(`Buying climax ${volRatio.toFixed(1)}x vol`);
    } else if (cur.high > priorHigh10 && volRatio < 0.75) {
      topScore += 8;
      topFactors.push(`Low-vol high (${volRatio.toFixed(2)}x)`);
    }
    if (volRatio >= 1.8 && botCandleBullish) {
      botScore += 10;
      botFactors.push(`Capitulation ${volRatio.toFixed(1)}x vol`);
    }
  }

  // 6. Micro-Structure Shift / CHoCH (max 15)
  const topChoch = Number.isFinite(swingLow3) && cur.close < swingLow3;
  const botChoch = Number.isFinite(swingHigh3) && cur.close > swingHigh3;
  if (topChoch) {
    topScore += 15;
    topFactors.push('Broke 3-bar swing low');
  } else if (prev.close >= prevEma8 && cur.close < ema8) {
    topScore += 10;
    topFactors.push('Lost 8 EMA');
  }
  if (botChoch) {
    botScore += 15;
    botFactors.push('Broke 3-bar swing high');
  } else if (prev.close <= prevEma8 && cur.close > ema8) {
    botScore += 10;
    botFactors.push('Reclaimed 8 EMA');
  }

  // Trend-Riding Protection Filter: avoid calling premature tops/bottoms on persistent 8 EMA trends
  let ridingAboveEma8 = i >= 5;
  let ridingBelowEma8 = i >= 5;
  for (let k = Math.max(0, i - 4); k <= i; k++) {
    const e8k = ema8Series[k];
    if (e8k === null) {
      ridingAboveEma8 = false;
      ridingBelowEma8 = false;
      break;
    }
    if (bars[k].close <= e8k) ridingAboveEma8 = false;
    if (bars[k].close >= e8k) ridingBelowEma8 = false;
  }
  const e20Now = ema20Series[i];
  const e20Prev5 = i >= 5 ? ema20Series[i - 5] : null;
  const steepUp = e20Now !== null && e20Prev5 !== null && e20Now > e20Prev5 * 1.005;
  const steepDown = e20Now !== null && e20Prev5 !== null && e20Now < e20Prev5 * 0.995;

  if (ridingAboveEma8 && steepUp && !div.bearDiv && !topBbReentry && topScore > 50) {
    topScore = 50;
    topFactors.push('Trend-riding >8 EMA (capped at WATCH)');
  }
  if (ridingBelowEma8 && steepDown && !div.bullDiv && !botBbReentry && botScore > 50) {
    botScore = 50;
    botFactors.push('Downtrend <8 EMA (capped at WATCH)');
  }

  const finalTop = clampScore(topScore);
  const finalBot = clampScore(botScore);

  let kind: TopBottomKind = 'NONE';
  let activeScore = 0;
  let factors: string[] = [];
  if (finalTop >= 35 || finalBot >= 35) {
    if (finalTop > finalBot) {
      kind = 'TOP';
      activeScore = finalTop;
      factors = topFactors;
    } else if (finalBot > finalTop) {
      kind = 'BOTTOM';
      activeScore = finalBot;
      factors = botFactors;
    }
  }

  const topTurnConfirmed = ema3 < prevEma3 || topChoch;
  const botTurnConfirmed = ema3 > prevEma3 || botChoch;

  let stage: TopBottomStage = 'NONE';
  if (kind === 'TOP') {
    if (activeScore >= 75 && topTurnConfirmed) stage = 'CONFIRMED';
    else if (activeScore >= 55) stage = 'ARMED';
    else if (activeScore >= 35) stage = 'WATCH';
  } else if (kind === 'BOTTOM') {
    if (activeScore >= 75 && botTurnConfirmed) stage = 'CONFIRMED';
    else if (activeScore >= 55) stage = 'ARMED';
    else if (activeScore >= 35) stage = 'WATCH';
  }

  return {
    kind,
    stage,
    topScore: finalTop,
    bottomScore: finalBot,
    bbPercentB,
    rsiPctRank,
    factors,
  };
}

interface StateMachineTracker {
  below50Streak: number;
  above50Streak: number;
  prolongedBearReady: boolean;
  prolongedBullReady: boolean;
  bottomArmed: boolean;
  topArmed: boolean;
}

/**
 * Classifies one bar under the Pine-faithful Hilega-Milega state machine.
 */
function classifyStateMachineBar(params: {
  cur: OhlcvBar;
  rsi9: number;
  ema3: number;
  wma21: number;
  prevRsi: number;
  prevEma3: number;
  prevWma21: number;
  bbMid: number;
  bbWidthPct: number;
  bbSqueeze: boolean;
  distToBbMidPct: number;
  nearBbMid: boolean;
  prolongedBars: number;
  state: StateMachineTracker;
}): {
  signal: HilegaMilegaSignalType;
  earlyAction: HilegaEarlyAction;
  side: 'LONG' | 'SHORT' | 'NEUTRAL';
  headline: string;
  reasons: string[];
  score: number;
  partialExitHint: string;
} {
  const {
    rsi9,
    ema3,
    wma21,
    prevRsi,
    prevEma3,
    prevWma21,
    bbWidthPct,
    bbSqueeze,
    distToBbMidPct,
    nearBbMid,
    prolongedBars,
    state,
  } = params;

  if (rsi9 < 50 && ema3 < 50 && wma21 < 50) {
    state.below50Streak++;
    state.above50Streak = 0;
    if (state.below50Streak >= prolongedBars) {
      state.prolongedBearReady = true;
      state.prolongedBullReady = false;
    }
  } else if (rsi9 > 50 && ema3 > 50 && wma21 > 50) {
    state.above50Streak++;
    state.below50Streak = 0;
    if (state.above50Streak >= prolongedBars) {
      state.prolongedBullReady = true;
      state.prolongedBearReady = false;
    }
  } else {
    state.below50Streak = 0;
    state.above50Streak = 0;
  }

  const bothCrossedAbove50 = rsi9 > 50 && ema3 > 50 && (prevRsi <= 50 || prevEma3 <= 50);
  const isBottomBuy = state.prolongedBearReady && bothCrossedAbove50;

  const bothCrossedBelow50 = rsi9 < 50 && ema3 < 50 && (prevRsi >= 50 || prevEma3 >= 50);
  const isTopShort = state.prolongedBullReady && bothCrossedBelow50;

  const isAddLong = state.bottomArmed && prevWma21 <= 50 && wma21 > 50 && rsi9 > 50 && ema3 > 50;
  const isAddShort = state.topArmed && prevWma21 >= 50 && wma21 < 50 && rsi9 < 50 && ema3 < 50;

  const bothCrossUnderWma =
    rsi9 < wma21 && ema3 < wma21 && (prevRsi >= prevWma21 || prevEma3 >= prevWma21);
  const bothCrossAboveWma =
    rsi9 > wma21 && ema3 > wma21 && (prevRsi <= prevWma21 || prevEma3 <= prevWma21);

  const isExitLong = bothCrossUnderWma && (rsi9 > 50 || ema3 > 50 || wma21 > 50);
  const isExitShort = bothCrossAboveWma && (rsi9 < 50 || ema3 < 50 || wma21 < 50);
  const isHighBreakoutLong = bothCrossAboveWma && rsi9 > 50 && ema3 > 50 && wma21 > 50;
  const isLowBreakdownShort = bothCrossUnderWma && rsi9 < 50 && ema3 < 50 && wma21 < 50;

  let signal: HilegaMilegaSignalType = 'NEUTRAL';
  let earlyAction: HilegaEarlyAction = 'WATCH';
  let side: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
  let headline = 'Neutral — awaiting Hilega-Milega crossover';
  const reasons: string[] = [];
  let score = 45;

  if (isBottomBuy) {
    signal = 'BOTTOM_REVERSAL_BUY';
    earlyAction = 'ENTER_LONG';
    side = 'LONG';
    headline = 'Bottom Buy: RSI(9) & EMA(3) crossed >50 after prolonged sell-off';
    reasons.push('Prolonged <50 sell-off', 'RSI & EMA crossed >50');
    score = 90;
    state.prolongedBearReady = false;
    state.bottomArmed = true;
    state.topArmed = false;
  } else if (isTopShort) {
    signal = 'TOP_REVERSAL_SHORT';
    earlyAction = 'ENTER_SHORT';
    side = 'SHORT';
    headline = 'Top Short: RSI(9) & EMA(3) crossed <50 after prolonged rally';
    reasons.push('Prolonged >50 rally', 'RSI & EMA crossed <50');
    score = 90;
    state.prolongedBullReady = false;
    state.topArmed = true;
    state.bottomArmed = false;
  } else if (isAddLong) {
    signal = 'ADD_LONG_20SMA';
    earlyAction = 'ADD_LONG';
    side = 'LONG';
    headline = nearBbMid
      ? `Add Long @ 20 SMA (${distToBbMidPct >= 0 ? '+' : ''}${distToBbMidPct.toFixed(2)}%): WMA(21) crossed >50`
      : `Add Long Signal: WMA(21) crossed >50 (20 SMA dist ${distToBbMidPct >= 0 ? '+' : ''}${distToBbMidPct.toFixed(2)}%)`;
    reasons.push('WMA(21) > 50 post-bottom', nearBbMid ? 'Near 20 SMA / BB Mid' : 'Watch pullback to 20 SMA');
    score = nearBbMid ? 92 : 82;
    state.bottomArmed = false;
  } else if (isAddShort) {
    signal = 'ADD_SHORT_20SMA';
    earlyAction = 'ENTER_SHORT';
    side = 'SHORT';
    headline = nearBbMid
      ? `Add Short @ 20 SMA (${distToBbMidPct.toFixed(2)}%): WMA(21) crossed <50`
      : `Add Short Signal: WMA(21) crossed <50 (20 SMA dist ${distToBbMidPct.toFixed(2)}%)`;
    reasons.push('WMA(21) < 50 post-top', nearBbMid ? 'Near 20 SMA / BB Mid' : 'Watch bounce to 20 SMA');
    score = nearBbMid ? 90 : 80;
    state.topArmed = false;
  } else if (isHighBreakoutLong) {
    signal = 'HIGH_BREAKOUT_LONG';
    earlyAction = 'ADD_LONG';
    side = 'LONG';
    headline = 'High Breakout LONG: RSI(9) & EMA(3) crossed above WMA(21), all lines >50';
    reasons.push('RSI & EMA crossed above WMA', 'All 3 lines > 50');
    score = 88;
    state.topArmed = false;
  } else if (isLowBreakdownShort) {
    signal = 'LOW_BREAKDOWN_SHORT';
    earlyAction = 'ENTER_SHORT';
    side = 'SHORT';
    headline = 'Low Breakdown SHORT: RSI(9) & EMA(3) crossed below WMA(21), all lines <50';
    reasons.push('RSI & EMA crossed below WMA', 'All 3 lines < 50');
    score = 88;
    state.bottomArmed = false;
  } else if (isExitLong) {
    signal = 'EXIT_LONG';
    earlyAction = 'FULL_EXIT';
    side = 'SHORT';
    headline = 'Exit Long: Both RSI(9) & EMA(3) crossed under WMA(21) above 50';
    reasons.push('RSI & EMA < WMA(21)', 'Momentum rollover above 50');
    score = 84;
    state.bottomArmed = false;
  } else if (isExitShort) {
    signal = 'EXIT_SHORT';
    earlyAction = 'TRIM_EXIT';
    side = 'LONG';
    headline = 'Exit Short: Both RSI(9) & EMA(3) crossed above WMA(21) below 50';
    reasons.push('RSI & EMA > WMA(21)', 'Short-covering bounce below 50');
    score = 84;
    state.topArmed = false;
  } else if (bbSqueeze && rsi9 >= 42 && rsi9 <= 58) {
    signal = 'SQUEEZE_SKIP';
    earlyAction = 'SKIP';
    side = 'NEUTRAL';
    headline = `BB Squeeze (${bbWidthPct.toFixed(2)}% width) — Skip sideways chop`;
    reasons.push('Bollinger Bands squeezed', 'RSI near 50');
    score = 20;
  } else if (rsi9 >= 80) {
    signal = 'TOP_ZONE';
    earlyAction = 'TRIM_EXIT';
    side = 'NEUTRAL';
    headline = `Top Zone Alert: RSI(9) at ${rsi9.toFixed(1)} (80–95 exhaustion)`;
    reasons.push('Overbought 80–95 zone', 'Watch RSI & EMA cross under WMA');
    score = 70;
  } else if (rsi9 <= 20) {
    signal = 'BOTTOM_ZONE';
    earlyAction = 'WATCH';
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

  const partialExitHint =
    signal === 'EXIT_LONG'
      ? 'Exit Long — RSI & EMA crossed under WMA above 50'
      : signal === 'EXIT_SHORT'
        ? 'Exit Short — RSI & EMA crossed above WMA below 50'
        : 'Exit when RSI & EMA both cross WMA on opposite side';

  return { signal, earlyAction, side, headline, reasons, score, partialExitHint };
}

/**
 * Evaluates all Hilega-Milega v2 & State-Machine rules bar-by-bar so the Screener,
 * NIFTY/SENSEX Desk, Backtester, and Vela Chart indicator share one engine.
 */
export function evaluateHilegaMilegaSeries(
  bars: OhlcvBar[],
  options?: HilegaMilegaOptions
): HilegaMilegaBarPoint[] {
  if (!bars || bars.length === 0) return [];

  const rsiLen = Math.max(1, Math.round(options?.rsiLen ?? 9));
  const emaLen = Math.max(1, Math.round(options?.emaLen ?? 3));
  const wmaLen = Math.max(1, Math.round(options?.wmaLen ?? 21));
  const fastEmaLen = Math.max(2, Math.round(options?.fastEmaLen ?? 8));
  const prolongedBars = Math.max(4, Math.round(options?.prolongedBars ?? 8));
  const mode = normalizeHilegaMode(options?.mode);

  const closes = bars.map((b) => b.close);
  const volumes = bars.map((b) => (typeof b.volume === 'number' && Number.isFinite(b.volume) ? b.volume : 0));

  const rsiSeries = computeWilderRsi(closes, rsiLen);
  const ema3Series = computeEmaSeries(rsiSeries, emaLen);
  const wma21Series = computeWmaSeries(rsiSeries, wmaLen);
  const ema8Series = computeEmaSeries(closes, fastEmaLen);
  const ema20Series = computeEmaSeries(closes, 20);
  const atr14Series = computeAtrSeries(bars, 14);
  const bb = computeBollingerBands(closes, 20, 2);
  const volSma20Series = computeSmaSeries(volumes, 20);

  const points: HilegaMilegaBarPoint[] = new Array(bars.length);
  const smState: StateMachineTracker = {
    below50Streak: 0,
    above50Streak: 0,
    prolongedBearReady: false,
    prolongedBullReady: false,
    bottomArmed: false,
    topArmed: false,
  };

  for (let i = 0; i < bars.length; i++) {
    const cur = bars[i];
    const rsi9 = rsiSeries[i];
    const ema3 = ema3Series[i];
    const wma21 = wma21Series[i];
    const ema8 = ema8Series[i];
    const ema20 = ema20Series[i];
    const atr14 = atr14Series[i];
    const bbUpper = bb.upper[i];
    const bbMid = bb.mid[i];
    const bbLower = bb.lower[i];
    const bbWidthPct = bb.widthPct[i];

    const spread = ema3 !== null && wma21 !== null ? ema3 - wma21 : null;

    // Bollinger Band squeeze: width in bottom 20% of recent 60 bars or < 2.0%, near BB mid
    let bbSqueeze = false;
    if (bbWidthPct !== null && bbMid !== null && bbMid > 0) {
      const recentWidths = bb.widthPct
        .slice(Math.max(0, i - 59), i + 1)
        .filter((w): w is number => w !== null && Number.isFinite(w))
        .sort((a, b) => a - b);
      const p20Width = recentWidths.length >= 10 ? recentWidths[Math.floor(recentWidths.length * 0.2)] : 2.5;
      bbSqueeze =
        bbWidthPct <= Math.max(2.0, p20Width) &&
        Math.abs(cur.close - bbMid) / bbMid < 0.012;
    }

    const prev = i - 1;
    const prevRsi = prev >= 0 ? rsiSeries[prev] : null;
    const prevEma3 = prev >= 0 ? ema3Series[prev] : null;
    const prevWma21 = prev >= 0 ? wma21Series[prev] : null;
    const prevEma8 = prev >= 0 ? ema8Series[prev] : null;
    const prev2Wma = i >= 2 ? wma21Series[i - 2] : null;

    if (
      i < 1 ||
      rsi9 === null ||
      ema3 === null ||
      wma21 === null ||
      ema8 === null ||
      ema20 === null ||
      atr14 === null ||
      bbUpper === null ||
      bbMid === null ||
      bbLower === null ||
      bbWidthPct === null ||
      prevRsi === null ||
      prevEma3 === null ||
      prevWma21 === null ||
      prevEma8 === null
    ) {
      points[i] = {
        index: i,
        time: cur.time ?? cur.timestamp,
        close: cur.close,
        rsi9,
        ema3,
        wma21,
        spread,
        ema8,
        ema20,
        atr14,
        bbUpper,
        bbMid,
        bbLower,
        bbWidthPct,
        bbSqueeze,
        signal: 'NEUTRAL',
        earlyAction: 'WATCH',
        side: 'NEUTRAL',
        score: 0,
        snapshot: null,
      };
      continue;
    }

    const prevBar = bars[prev];
    const barRange = cur.high - cur.low;
    const clv = barRange > 0 ? (cur.close - cur.low) / barRange : cur.close >= cur.open ? 1 : 0;
    const isGreenCandle = cur.close > cur.open;
    const isRedCandle = cur.close < cur.open;
    const isFollowThroughGreen = isGreenCandle && cur.close > prevBar.close;
    const isBullishTurnCandle = cur.close > prevBar.high || (isGreenCandle && clv >= 0.55);
    const isBearishTurnCandle = cur.close < prevBar.low || (isRedCandle && clv <= 0.45);

    const distToEma8Pct = ema8 > 0 ? ((cur.close - ema8) / ema8) * 100 : 0;
    const distToEma20Pct = ema20 > 0 ? ((cur.close - ema20) / ema20) * 100 : 0;
    const distToBbMidPct = bbMid > 0 ? ((cur.close - bbMid) / bbMid) * 100 : 0;
    const nearBbMid = Math.abs(distToBbMidPct) <= 2.5 || (cur.low <= bbMid && cur.high >= bbMid);
    const volSma20 = volSma20Series[i];
    const curVol = volumes[i];
    const volRatio =
      volSma20 !== null && volSma20 > 0 && curVol > 0 ? Number((curVol / volSma20).toFixed(2)) : null;
    const volBoost = volRatio !== null && volRatio >= 1.2 ? 5 : 0;

    const wmaSlope = wma21 - prevWma21;

    let signal: HilegaMilegaSignalType = 'NEUTRAL';
    let earlyAction: HilegaEarlyAction = 'WATCH';
    let side: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
    let headline = 'Neutral — awaiting Hilega-Milega alignment';
    let reasons: string[] = [];
    let score = 45;
    let partialExitHint = 'Trail SL on 8/20 EMA; trim on EMA(3) < WMA(21) rollover';

    if (mode === 'STATE_MACHINE') {
      const smRes = classifyStateMachineBar({
        cur,
        rsi9,
        ema3,
        wma21,
        prevRsi,
        prevEma3,
        prevWma21,
        bbMid,
        bbWidthPct,
        bbSqueeze,
        distToBbMidPct,
        nearBbMid,
        prolongedBars,
        state: smState,
      });
      signal = smRes.signal;
      earlyAction = smRes.earlyAction;
      side = smRes.side;
      headline = smRes.headline;
      reasons = smRes.reasons;
      score = smRes.score;
      partialExitHint = smRes.partialExitHint;
    } else {
      const ema3CrossedAboveWma = prevEma3 <= prevWma21 && ema3 > wma21;
      const ema3CrossedBelowWma = prevEma3 >= prevWma21 && ema3 < wma21;
      const wmaHookUp = prev2Wma !== null && wma21 > prevWma21 && prevWma21 <= prev2Wma;

      let recentOversold = false;
      let recentOverbought = false;
      let recentBullSpreadCross = ema3CrossedAboveWma;
      let recentBearSpreadCross = ema3CrossedBelowWma;
      for (let k = Math.max(0, i - 10); k < i; k++) {
        const rk = rsiSeries[k];
        if (rk !== null && rk < 38) recentOversold = true;
        if (rk !== null && rk > 70) recentOverbought = true;
        if (k >= Math.max(1, i - 3)) {
          const ek = ema3Series[k];
          const ekPrev = ema3Series[k - 1];
          const wk = wma21Series[k];
          const wkPrev = wma21Series[k - 1];
          if (ek !== null && ekPrev !== null && wk !== null && wkPrev !== null) {
            if (ekPrev <= wkPrev && ek > wk) recentBullSpreadCross = true;
            if (ekPrev >= wkPrev && ek < wk) recentBearSpreadCross = true;
          }
        }
      }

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

      // Classic Advanced High-Break: WMA(21) hooks up inside >50 band without RSI dropping <50
      const advHighBreak =
        rsiStayedAbove50 &&
        rsi9 > 55 &&
        ema3 > 50 &&
        wmaHookUp &&
        wma21 >= 50;

      const div = detectRecentRsiDivergence(bars, rsiSeries, i);
      const earlyMode = mode !== 'CLASSIC_50';
      const isAgg = mode === 'AGGRESSIVE_EARLY';

      const earlyTrimExhaustion =
        earlyMode &&
        recentOverbought &&
        prevEma3 >= 70 &&
        ema3 < rsi9 &&
        ema3 < prevEma3 &&
        (isAgg || isBearishTurnCandle);
      const earlyTrimWmaCross =
        earlyMode &&
        ema3CrossedBelowWma &&
        prevWma21 >= 52 &&
        (isAgg || isBearishTurnCandle || cur.close < ema8);
      const earlyFullExitCond =
        earlyMode &&
        rsi9 < 55 &&
        ema3 < wma21 &&
        cur.close < ema8 &&
        (prevBar.close >= prevEma8 || prevEma3 >= prevWma21 || prevRsi >= 55);
      const earlyShortCond =
        earlyMode &&
        ema3 < wma21 &&
        rsi9 < 52 &&
        !bbSqueeze &&
        (isAgg
          ? ema3CrossedBelowWma
          : recentBearSpreadCross &&
            cur.close < ema8 &&
            (ema3CrossedBelowWma || prevBar.close >= prevEma8));

      const earlyBullDivCond =
        earlyMode &&
        div.bullDiv &&
        !bbSqueeze &&
        (isAgg || isBullishTurnCandle);
      const earlyBuyTurnCond =
        earlyMode &&
        ema3 > wma21 &&
        wma21 < 50 &&
        recentOversold &&
        !bbSqueeze &&
        (isAgg
          ? ema3CrossedAboveWma && ema3 > prevEma3
          : (recentBullSpreadCross &&
              cur.close > ema8 &&
              (ema3CrossedAboveWma || prevBar.close <= prevEma8)) ||
            (ema3CrossedAboveWma && isBullishTurnCandle && rsi9 > 35));
      const earlyWmaHookCond =
        earlyMode &&
        wmaHookUp &&
        wma21 < 50 &&
        ema3 > wma21 &&
        rsi9 >= 44 &&
        !bbSqueeze &&
        (isAgg || cur.close > ema8);

      partialExitHint =
        earlyTrimExhaustion || earlyTrimWmaCross || div.bearDiv
          ? 'Early rollover detected — trim 50% & trail remaining on 8 EMA'
          : wma21 < prevWma21 && prevWma21 >= 68
            ? 'Red WMA leaving upper zone — book partial profits'
            : rsi9 >= 80
              ? 'RSI in Top Zone (80–95) — tighten trailing stop to 8 EMA'
              : 'Trail SL on 8/20 EMA; trim on EMA(3) < WMA(21) rollover';

      if (bbSqueeze && rsi9 >= 42 && rsi9 <= 58) {
        signal = 'SQUEEZE_SKIP';
        earlyAction = 'SKIP';
        side = 'NEUTRAL';
        headline = `BB Squeeze (${bbWidthPct.toFixed(2)}% width) — Skip sideways chop`;
        reasons.push('Bollinger Bands squeezed', 'RSI near 50 equilibrium');
        score = 20;
      } else if (bearTrapDetected) {
        signal = 'ADV_LOW_BREAK';
        earlyAction = 'ENTER_SHORT';
        side = 'SHORT';
        headline = 'Bear Trap: RSI crossed >50 and immediately reversed <50 — Low break likely';
        reasons.push('False 50-cross trap', `RSI(9) ${rsi9.toFixed(1)} < 50`, 'Bearish momentum');
        score = clampScore(82 + volBoost);
      } else if (rsi9 < 50 && cur.close < ema20 && (prevRsi >= 50 || prevBar.close >= ema20)) {
        signal = 'FULL_EXIT';
        earlyAction = 'FULL_EXIT';
        side = 'SHORT';
        headline = 'Full Exit: RSI < 50 & Close below 20 EMA';
        reasons.push(`RSI(9) ${rsi9.toFixed(1)} < 50`, `Close ₹${cur.close.toFixed(2)} < 20 EMA ₹${ema20.toFixed(2)}`);
        score = clampScore(80 + volBoost);
      } else if (earlyFullExitCond) {
        signal = 'EARLY_FULL_EXIT';
        earlyAction = 'FULL_EXIT';
        side = 'SHORT';
        headline = `Early Full Exit: Close < ${fastEmaLen} EMA & EMA(3) < WMA(21) ahead of 20 EMA break`;
        reasons.push(
          `Close ₹${cur.close.toFixed(2)} < ${fastEmaLen} EMA ₹${ema8.toFixed(2)}`,
          `EMA(3) ${ema3.toFixed(1)} < WMA(21) ${wma21.toFixed(1)}`,
          `RSI(9) ${rsi9.toFixed(1)} < 55`
        );
        score = clampScore(85 + volBoost);
      } else if (earlyMode && div.bearDiv && (isAgg || isBearishTurnCandle || cur.close < ema8)) {
        signal = 'EARLY_BEAR_DIV';
        earlyAction = 'TRIM_EXIT';
        side = 'SHORT';
        headline = 'Early Top Warning: Bearish RSI(9) divergence — trim / tighten SL before 50 break';
        reasons.push(div.detail ?? 'Bearish RSI(9) divergence', `EMA(3) ${ema3.toFixed(1)} hooking down`);
        score = clampScore(86 + volBoost);
      } else if (earlyTrimExhaustion || earlyTrimWmaCross) {
        signal = 'EARLY_TRIM';
        earlyAction = 'TRIM_EXIT';
        side = 'NEUTRAL';
        headline = earlyTrimWmaCross
          ? `Early Trim: EMA(3) crossed below WMA(21) at ${wma21.toFixed(1)} (before 50 break)`
          : `Early Trim: RSI exhausted (>70) & EMA(3) hooked below RSI(9)`;
        reasons.push(
          earlyTrimWmaCross
            ? `EMA(3) ${ema3.toFixed(1)} < WMA(21) ${wma21.toFixed(1)}`
            : `EMA(3) ${ema3.toFixed(1)} < RSI(9) ${rsi9.toFixed(1)}`,
          'Lock gains ahead of lagging 20 EMA exit'
        );
        score = clampScore(84 + volBoost);
      } else if (earlyShortCond) {
        signal = 'EARLY_SHORT';
        earlyAction = 'ENTER_SHORT';
        side = 'SHORT';
        headline = `Early Short: EMA(3) < WMA(21) + Close < ${fastEmaLen} EMA`;
        reasons.push(
          `EMA(3) ${ema3.toFixed(1)} crossed < WMA(21) ${wma21.toFixed(1)}`,
          `Close < ${fastEmaLen} EMA ₹${ema8.toFixed(2)}`
        );
        score = clampScore(81 + volBoost);
      } else if (earlyBullDivCond) {
        signal = 'EARLY_BULL_DIV';
        earlyAction = 'ENTER_LONG';
        side = 'LONG';
        headline = 'Early Bottom Entry: Bullish RSI(9) divergence with upward hook';
        reasons.push(div.detail ?? 'Bullish RSI(9) divergence', `RSI(9) ${rsi9.toFixed(1)} turning up`);
        score = clampScore(89 + volBoost);
      } else if (earlyBuyTurnCond) {
        signal = 'EARLY_BUY_TURN';
        earlyAction = 'ENTER_LONG';
        side = 'LONG';
        headline = `Early Entry: EMA(3) crossed > WMA(21) (${wma21.toFixed(1)}) ahead of 50 line`;
        reasons.push(
          `EMA(3) ${ema3.toFixed(1)} > WMA(21) ${wma21.toFixed(1)}`,
          isAgg ? 'Aggressive early oscillator turn' : `Confirmed > ${fastEmaLen} EMA / turn candle`,
          'Leading entry before WMA > 50'
        );
        score = clampScore((cur.close > ema8 ? 88 : 82) + volBoost);
      } else if (earlyWmaHookCond) {
        signal = 'EARLY_WMA_HOOK';
        earlyAction = 'ENTER_LONG';
        side = 'LONG';
        headline = `Early Momentum Hook: WMA(21) hooked up (${wma21.toFixed(1)}) with EMA(3) leading`;
        reasons.push(
          `WMA(21) slope +${wmaSlope.toFixed(2)}`,
          `EMA(3) ${ema3.toFixed(1)} > WMA(21) ${wma21.toFixed(1)}`,
          `Close ₹${cur.close.toFixed(2)} vs ${fastEmaLen} EMA ₹${ema8.toFixed(2)}`
        );
        score = clampScore(84 + volBoost);
      } else if (rsi9 >= 80) {
        signal = 'TOP_ZONE';
        earlyAction = 'TRIM_EXIT';
        side = 'NEUTRAL';
        headline = `Top Alert: RSI(9) at ${rsi9.toFixed(1)} (80–95+ exhaustion zone)`;
        reasons.push('Overbought 80–95+ zone', partialExitHint);
        score = 72;
      } else if (rsi9 >= 10 && rsi9 <= 22) {
        signal = 'BOTTOM_ZONE';
        earlyAction = 'WATCH';
        side = 'LONG';
        headline = `Bottom Alert: RSI(9) at ${rsi9.toFixed(1)} (10–20 oversold reversal watch)`;
        reasons.push('Oversold 10–20 bottom zone', 'Watch for EMA(3) > WMA(21) or Bull Div');
        score = 74;
      } else if (advHighBreak) {
        signal = 'ADV_HIGH_BREAK';
        earlyAction = 'ADD_LONG';
        side = 'LONG';
        headline = 'Advanced Signal: Red WMA re-entered RSI >50 band — Previous high likely to break';
        reasons.push('RSI held >50', 'Red WMA hooked back up inside band', 'Breakout continuation');
        score = clampScore(87 + volBoost);
      } else if (rsi9 > 50 && ema3 > 50 && prevWma21 <= 50 && wma21 > 50) {
        signal = 'ADD_STRENGTH';
        earlyAction = 'ADD_LONG';
        side = 'LONG';
        headline = 'Add / Pyramid Signal: Red WMA(21) Strength crossed above 50';
        reasons.push('RSI(9) > 50 & EMA(3) > 50', 'WMA(21) Strength confirmed > 50');
        score = clampScore(86 + volBoost);
      } else if (
        rsi9 > 50 &&
        ema3 > 50 &&
        distToEma20Pct >= -0.4 &&
        distToEma20Pct <= 1.2 &&
        isGreenCandle &&
        !bbSqueeze
      ) {
        signal = 'PULLBACK_20EMA';
        earlyAction = 'ENTER_LONG';
        side = 'LONG';
        headline = `20 EMA Pullback Entry (+${distToEma20Pct.toFixed(2)}% above 20 EMA)`;
        reasons.push('Near 20 EMA support', 'RSI(9) > 50 & EMA(3) > 50', 'BB mid confirmation');
        score = clampScore(85 + volBoost);
      } else if (rsi9 > 50 && ema3 > 50 && isFollowThroughGreen && !bbSqueeze) {
        signal = 'BUY_ENTRY';
        earlyAction = 'ENTER_LONG';
        side = 'LONG';
        headline = 'Buy Signal: RSI(9) & Green EMA(3) > 50 with green follow-through';
        reasons.push(
          `RSI(9) ${rsi9.toFixed(1)} > 50`,
          `EMA(3) ${ema3.toFixed(1)} > 50`,
          wma21 > 50 ? 'WMA(21) Strength > 50' : 'Awaiting WMA(21) > 50 to add'
        );
        score = clampScore((wma21 > 50 ? 84 : 78) + volBoost);
      } else if (rsi9 > 50 && ema3 > 50) {
        side = 'LONG';
        earlyAction = 'WATCH';
        reasons.push(`RSI(9) ${rsi9.toFixed(1)} > 50`, `EMA(3) ${ema3.toFixed(1)} > 50`);
        score = 62;
      } else if (rsi9 < 50 && ema3 < 50) {
        side = 'SHORT';
        earlyAction = 'WATCH';
        reasons.push(`RSI(9) ${rsi9.toFixed(1)} < 50`, `EMA(3) ${ema3.toFixed(1)} < 50`);
        score = 35;
      }
    }

    if (mode !== 'STATE_MACHINE' && volRatio !== null && volRatio >= 1.2 && signal !== 'NEUTRAL' && signal !== 'SQUEEZE_SKIP') {
      reasons.push(`Volume surge ${volRatio.toFixed(2)}x 20-SMA`);
    }

    // Structural stop-loss guaranteed on the protective side of entryPrice
    let stopLoss: number;
    if (mode === 'STATE_MACHINE') {
      stopLoss =
        side === 'SHORT'
          ? Number(Math.max(cur.high, bbMid).toFixed(2))
          : Number(Math.min(cur.low, bbMid).toFixed(2));
    } else if (side === 'SHORT') {
      const candidateHigh = Math.max(cur.high, prevBar.high) + 0.25 * atr14;
      const baseShortSl = ema20 > cur.close ? Math.max(cur.high, ema20) : candidateHigh;
      stopLoss = Number(Math.max(baseShortSl, cur.close * 1.003).toFixed(2));
    } else {
      const swingLow = Math.min(cur.low, prevBar.low) - 0.25 * atr14;
      const isEarlyLong =
        signal === 'EARLY_BULL_DIV' ||
        signal === 'EARLY_BUY_TURN' ||
        signal === 'EARLY_WMA_HOOK';
      const baseLongSl = isEarlyLong
        ? swingLow
        : ema20 < cur.close
          ? Math.min(cur.low, ema20)
          : swingLow;
      stopLoss = Number(Math.max(0.05, Math.min(baseLongSl, cur.close * 0.997)).toFixed(2));
    }

    const tb = evaluateTopBottomConfluence({
      bars,
      i,
      rsiSeries,
      ema3Series,
      ema8Series,
      ema20Series,
      bbUpperSeries: bb.upper,
      bbLowerSeries: bb.lower,
      volRatio,
    });

    const snapshot: HilegaMilegaSnapshot = {
      rsi9: Number(rsi9.toFixed(2)),
      ema3: Number(ema3.toFixed(2)),
      wma21: Number(wma21.toFixed(2)),
      spread: Number((ema3 - wma21).toFixed(2)),
      wmaSlope: Number(wmaSlope.toFixed(2)),
      ema8: Number(ema8.toFixed(2)),
      ema20: Number(ema20.toFixed(2)),
      atr14: Number(atr14.toFixed(2)),
      bbUpper: Number(bbUpper.toFixed(2)),
      bbMid: Number(bbMid.toFixed(2)),
      bbLower: Number(bbLower.toFixed(2)),
      bbWidthPct: Number(bbWidthPct.toFixed(2)),
      bbSqueeze,
      distToEma8Pct: Number(distToEma8Pct.toFixed(2)),
      distToEma20Pct: Number(distToEma20Pct.toFixed(2)),
      distToBbMidPct: Number(distToBbMidPct.toFixed(2)),
      nearBbMid,
      volRatio,
      topScore: tb.topScore,
      bottomScore: tb.bottomScore,
      tbStage: tb.stage,
      tbKind: tb.kind,
      tbFactors: tb.factors,
      bbPercentB: tb.bbPercentB,
      rsiPctRank: tb.rsiPctRank,
      mode,
      signal,
      earlyAction,
      side,
      headline,
      reasons,
      entryPrice: Number(cur.close.toFixed(2)),
      stopLoss,
      partialExitHint,
      score,
    };

    points[i] = {
      index: i,
      time: cur.time ?? cur.timestamp,
      close: cur.close,
      rsi9,
      ema3,
      wma21,
      spread,
      ema8,
      ema20,
      atr14,
      bbUpper,
      bbMid,
      bbLower,
      bbWidthPct,
      bbSqueeze,
      signal,
      earlyAction,
      side,
      score,
      topScore: tb.topScore,
      bottomScore: tb.bottomScore,
      tbStage: tb.stage,
      tbKind: tb.kind,
      tbFactors: tb.factors,
      snapshot,
    };
  }

  return points;
}

/**
 * Evaluates the latest bar's Hilega-Milega snapshot on OHLCV bars.
 */
export function evaluateHilegaMilega(
  bars: OhlcvBar[],
  options?: HilegaMilegaOptions
): HilegaMilegaSnapshot | null {
  if (!bars || bars.length < 35) return null;
  const series = evaluateHilegaMilegaSeries(bars, options);
  return series[series.length - 1]?.snapshot ?? null;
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
  EARLY_BULL_DIV: 'DIV+',
  EARLY_BUY_TURN: 'EB',
  EARLY_WMA_HOOK: 'HK',
  BUY_ENTRY: 'BUY',
  PULLBACK_20EMA: 'PB20',
  ADD_STRENGTH: 'ADD',
  ADV_HIGH_BREAK: 'HB',
  EARLY_BEAR_DIV: 'DIV-',
  EARLY_TRIM: 'TRIM',
  EARLY_FULL_EXIT: 'EXIT!',
  FULL_EXIT: 'EXIT',
  EARLY_SHORT: 'SHRT',
  ADV_LOW_BREAK: 'TRAP',
};

/**
 * Extracts discrete signal markers for chart labels (defaults to STATE_MACHINE for Pine fidelity).
 */
export function evaluateHilegaMilegaMarkers(
  bars: OhlcvBar[],
  options?: HilegaMilegaOptions
): HilegaMilegaBarMarker[] {
  if (!bars || bars.length < 35) return [];
  const effectiveOpts: HilegaMilegaOptions = {
    ...options,
    mode: options?.mode ?? 'STATE_MACHINE',
  };
  const series = evaluateHilegaMilegaSeries(bars, effectiveOpts);
  const markers: HilegaMilegaBarMarker[] = [];

  for (let i = 0; i < series.length; i++) {
    const snap = series[i]?.snapshot;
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
