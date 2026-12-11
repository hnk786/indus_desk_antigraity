import type { ChartOhlcvBar } from '../../src/types/market.ts';

export type CandlestickBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export type CandlestickPatternId =
  | 'HAMMER'
  | 'INVERTED_HAMMER'
  | 'BULL_ENGULF'
  | 'MORNING_STAR'
  | 'PIERCING_LINE'
  | 'BULL_HARAMI'
  | 'BULL_MARUBOZU'
  | 'THREE_WHITE_SOLDIERS'
  | 'SHOOTING_STAR'
  | 'HANGING_MAN'
  | 'BEAR_ENGULF'
  | 'EVENING_STAR'
  | 'DARK_CLOUD_COVER'
  | 'BEAR_HARAMI'
  | 'BEAR_MARUBOZU'
  | 'THREE_BLACK_CROWS'
  | 'DOJI'
  | 'DRAGONFLY_DOJI'
  | 'GRAVESTONE_DOJI'
  | 'SPINNING_TOP'
  | 'INSIDE_BAR';

export interface CandlestickPatternMeta {
  id: CandlestickPatternId;
  label: string;
  shortLabel: string;
  bias: CandlestickBias;
  candlesCount: 1 | 2 | 3;
}

export const CANDLESTICK_PATTERN_CATALOG: CandlestickPatternMeta[] = [
  { id: 'HAMMER', label: 'Hammer', shortLabel: 'Hammer', bias: 'BULLISH', candlesCount: 1 },
  { id: 'INVERTED_HAMMER', label: 'Inverted Hammer', shortLabel: 'Inv Hammer', bias: 'BULLISH', candlesCount: 1 },
  { id: 'BULL_ENGULF', label: 'Bullish Engulfing', shortLabel: 'Bull Engulf', bias: 'BULLISH', candlesCount: 2 },
  { id: 'MORNING_STAR', label: 'Morning Star', shortLabel: 'Morning Star', bias: 'BULLISH', candlesCount: 3 },
  { id: 'PIERCING_LINE', label: 'Piercing Line', shortLabel: 'Piercing', bias: 'BULLISH', candlesCount: 2 },
  { id: 'BULL_HARAMI', label: 'Bullish Harami', shortLabel: 'Bull Harami', bias: 'BULLISH', candlesCount: 2 },
  { id: 'BULL_MARUBOZU', label: 'Bullish Marubozu', shortLabel: 'Bull Maru', bias: 'BULLISH', candlesCount: 1 },
  { id: 'THREE_WHITE_SOLDIERS', label: 'Three White Soldiers', shortLabel: '3 White Sold', bias: 'BULLISH', candlesCount: 3 },
  { id: 'SHOOTING_STAR', label: 'Shooting Star', shortLabel: 'Shoot Star', bias: 'BEARISH', candlesCount: 1 },
  { id: 'HANGING_MAN', label: 'Hanging Man', shortLabel: 'Hanging Man', bias: 'BEARISH', candlesCount: 1 },
  { id: 'BEAR_ENGULF', label: 'Bearish Engulfing', shortLabel: 'Bear Engulf', bias: 'BEARISH', candlesCount: 2 },
  { id: 'EVENING_STAR', label: 'Evening Star', shortLabel: 'Evening Star', bias: 'BEARISH', candlesCount: 3 },
  { id: 'DARK_CLOUD_COVER', label: 'Dark Cloud Cover', shortLabel: 'Dark Cloud', bias: 'BEARISH', candlesCount: 2 },
  { id: 'BEAR_HARAMI', label: 'Bearish Harami', shortLabel: 'Bear Harami', bias: 'BEARISH', candlesCount: 2 },
  { id: 'BEAR_MARUBOZU', label: 'Bearish Marubozu', shortLabel: 'Bear Maru', bias: 'BEARISH', candlesCount: 1 },
  { id: 'THREE_BLACK_CROWS', label: 'Three Black Crows', shortLabel: '3 Black Crows', bias: 'BEARISH', candlesCount: 3 },
  { id: 'DRAGONFLY_DOJI', label: 'Dragonfly Doji', shortLabel: 'Dragonfly', bias: 'BULLISH', candlesCount: 1 },
  { id: 'GRAVESTONE_DOJI', label: 'Gravestone Doji', shortLabel: 'Gravestone', bias: 'BEARISH', candlesCount: 1 },
  { id: 'DOJI', label: 'Classic Doji', shortLabel: 'Doji', bias: 'NEUTRAL', candlesCount: 1 },
  { id: 'SPINNING_TOP', label: 'Spinning Top', shortLabel: 'Spin Top', bias: 'NEUTRAL', candlesCount: 1 },
  { id: 'INSIDE_BAR', label: 'Inside Bar Coil', shortLabel: 'Inside Bar', bias: 'NEUTRAL', candlesCount: 2 },
];

export const CANDLESTICK_META_BY_ID: Record<CandlestickPatternId, CandlestickPatternMeta> =
  Object.fromEntries(CANDLESTICK_PATTERN_CATALOG.map((m) => [m.id, m])) as Record<
    CandlestickPatternId,
    CandlestickPatternMeta
  >;

export interface CandlestickPatternHit {
  id: CandlestickPatternId;
  label: string;
  bias: CandlestickBias;
  barIndex: number;
  timestamp: number;
  daysAgo: number;
  triggerPrice: number;
  stopPrice: number;
  strength: number;
  volRatio: number | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function bodySize(b: ChartOhlcvBar): number {
  return Math.abs(b.close - b.open);
}

function fullRange(b: ChartOhlcvBar): number {
  return Math.max(0.0001, b.high - b.low);
}

function upperWick(b: ChartOhlcvBar): number {
  return Math.max(0, b.high - Math.max(b.open, b.close));
}

function lowerWick(b: ChartOhlcvBar): number {
  return Math.max(0, Math.min(b.open, b.close) - b.low);
}

function isBull(b: ChartOhlcvBar): boolean {
  return b.close > b.open;
}

function isBear(b: ChartOhlcvBar): boolean {
  return b.close < b.open;
}

function avgVolumeBefore(bars: ChartOhlcvBar[], idx: number, lookback = 20): number {
  const start = Math.max(0, idx - lookback);
  let sum = 0;
  let cnt = 0;
  for (let i = start; i < idx; i++) {
    if (bars[i].volume > 0) {
      sum += bars[i].volume;
      cnt++;
    }
  }
  return cnt > 0 ? sum / cnt : 0;
}

function computeAvgAtr(bars: ChartOhlcvBar[], idx: number, period = 14): number {
  const start = Math.max(1, idx - period + 1);
  let sum = 0;
  let cnt = 0;
  for (let i = start; i <= idx; i++) {
    const cur = bars[i];
    const prev = bars[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    sum += tr;
    cnt++;
  }
  return cnt > 0 ? Math.max(0.0001, sum / cnt) : fullRange(bars[idx]);
}

function getPriorTrendContext(bars: ChartOhlcvBar[], idx: number): 'DOWNTREND' | 'UPTREND' | 'SIDEWAYS' {
  if (idx < 5) return 'SIDEWAYS';
  const cur = bars[idx - 1].close;
  const past5 = bars[idx - 5].close;
  const past10 = idx >= 10 ? bars[idx - 10].close : past5;
  const chg5 = past5 > 0 ? ((cur - past5) / past5) * 100 : 0;
  const chg10 = past10 > 0 ? ((cur - past10) / past10) * 100 : 0;
  if (chg5 <= -1.2 || chg10 <= -2.2) return 'DOWNTREND';
  if (chg5 >= 1.2 || chg10 >= 2.2) return 'UPTREND';
  return 'SIDEWAYS';
}

function scoreStrength(base: number, volRatio: number | null, trendAligned: boolean): number {
  let s = base;
  if (trendAligned) s += 10;
  if (volRatio !== null) {
    if (volRatio >= 1.8) s += 12;
    else if (volRatio >= 1.3) s += 6;
    else if (volRatio < 0.7) s -= 6;
  }
  return Math.max(35, Math.min(98, Math.round(s)));
}

/**
 * Evaluates candlestick formations at bar index `i` using OHLC + prior trend context.
 */
export function evaluateCandlesticksAtBar(
  bars: ChartOhlcvBar[],
  i: number
): CandlestickPatternHit[] {
  if (i < 2 || i >= bars.length) return [];
  const total = bars.length;
  const daysAgo = total - 1 - i;

  const c = bars[i];
  const p1 = bars[i - 1];
  const p2 = bars[i - 2];

  const rangeC = fullRange(c);
  const bodyC = bodySize(c);
  const uwC = upperWick(c);
  const lwC = lowerWick(c);
  const bodyRatioC = bodyC / rangeC;
  const atr = computeAvgAtr(bars, i, 14);
  const avgVol = avgVolumeBefore(bars, i, 20);
  const volRatio = avgVol > 0 && c.volume > 0 ? round2(c.volume / avgVol) : null;
  const trend = getPriorTrendContext(bars, i);

  const rangeP1 = fullRange(p1);
  const bodyP1 = bodySize(p1);
  const bodyP2 = bodySize(p2);

  const hits: CandlestickPatternHit[] = [];
  const pushHit = (
    id: CandlestickPatternId,
    baseStrength: number,
    triggerPrice: number,
    stopPrice: number,
    trendAligned: boolean
  ) => {
    const meta = CANDLESTICK_META_BY_ID[id];
    hits.push({
      id,
      label: meta.label,
      bias: meta.bias,
      barIndex: i,
      timestamp: c.timestamp,
      daysAgo,
      triggerPrice: round2(triggerPrice),
      stopPrice: round2(stopPrice),
      strength: scoreStrength(baseStrength, volRatio, trendAligned),
      volRatio,
    });
  };

  // --- Single-candle patterns ---
  // Dragonfly / Gravestone / Classic Doji
  if (bodyRatioC <= 0.12 && rangeC >= atr * 0.35) {
    if (lwC >= rangeC * 0.62 && uwC <= rangeC * 0.15) {
      pushHit('DRAGONFLY_DOJI', 68, c.high, c.low, trend === 'DOWNTREND');
    } else if (uwC >= rangeC * 0.62 && lwC <= rangeC * 0.15) {
      pushHit('GRAVESTONE_DOJI', 68, c.low, c.high, trend === 'UPTREND');
    } else {
      pushHit('DOJI', 56, c.high, c.low, trend !== 'SIDEWAYS');
    }
  } else if (bodyRatioC <= 0.28 && uwC >= rangeC * 0.25 && lwC >= rangeC * 0.25 && rangeC >= atr * 0.4) {
    pushHit('SPINNING_TOP', 52, c.high, c.low, false);
  }

  // Hammer / Hanging Man (small upper wick, long lower wick >= 2x body, meaningful range)
  if (
    bodyRatioC > 0.08 &&
    bodyRatioC <= 0.38 &&
    lwC >= bodyC * 2.0 &&
    uwC <= Math.max(bodyC * 0.55, rangeC * 0.14) &&
    rangeC >= atr * 0.55
  ) {
    if (trend === 'DOWNTREND') {
      pushHit('HAMMER', 74, c.high, c.low, true);
    } else if (trend === 'UPTREND') {
      pushHit('HANGING_MAN', 66, c.low, c.high, true);
    }
  }

  // Inverted Hammer / Shooting Star (long upper wick >= 2x body, tiny lower wick)
  if (
    bodyRatioC > 0.08 &&
    bodyRatioC <= 0.38 &&
    uwC >= bodyC * 2.0 &&
    lwC <= Math.max(bodyC * 0.55, rangeC * 0.14) &&
    rangeC >= atr * 0.55
  ) {
    if (trend === 'UPTREND') {
      pushHit('SHOOTING_STAR', 74, c.low, c.high, true);
    } else if (trend === 'DOWNTREND') {
      pushHit('INVERTED_HAMMER', 66, c.high, c.low, true);
    }
  }

  // Bullish / Bearish Marubozu (strong directional expansion candle, >= 1.15 ATR, body >= 82% of range)
  if (bodyRatioC >= 0.82 && rangeC >= atr * 1.15) {
    if (isBull(c)) {
      pushHit('BULL_MARUBOZU', 72, c.high, c.low, trend !== 'DOWNTREND' || (volRatio ?? 1) >= 1.2);
    } else if (isBear(c)) {
      pushHit('BEAR_MARUBOZU', 72, c.low, c.high, trend !== 'UPTREND' || (volRatio ?? 1) >= 1.2);
    }
  }

  // --- Two-candle patterns ---
  // Bullish / Bearish Engulfing
  if (
    isBear(p1) &&
    isBull(c) &&
    c.open <= p1.close &&
    c.close >= p1.open &&
    bodyC > bodyP1 * 1.05 &&
    bodyRatioC >= 0.45
  ) {
    pushHit('BULL_ENGULF', 78, c.high, Math.min(c.low, p1.low), trend === 'DOWNTREND');
  } else if (
    isBull(p1) &&
    isBear(c) &&
    c.open >= p1.close &&
    c.close <= p1.open &&
    bodyC > bodyP1 * 1.05 &&
    bodyRatioC >= 0.45
  ) {
    pushHit('BEAR_ENGULF', 78, c.low, Math.max(c.high, p1.high), trend === 'UPTREND');
  }

  // Piercing Line & Dark Cloud Cover
  const p1Mid = (p1.open + p1.close) / 2;
  if (
    trend === 'DOWNTREND' &&
    isBear(p1) &&
    bodyP1 >= atr * 0.5 &&
    isBull(c) &&
    c.open < p1.close &&
    c.close > p1Mid &&
    c.close < p1.open
  ) {
    pushHit('PIERCING_LINE', 73, c.high, Math.min(c.low, p1.low), true);
  }
  if (
    trend === 'UPTREND' &&
    isBull(p1) &&
    bodyP1 >= atr * 0.5 &&
    isBear(c) &&
    c.open > p1.close &&
    c.close < p1Mid &&
    c.close > p1.open
  ) {
    pushHit('DARK_CLOUD_COVER', 73, c.low, Math.max(c.high, p1.high), true);
  }

  // Bullish / Bearish Harami
  if (
    trend === 'DOWNTREND' &&
    isBear(p1) &&
    bodyP1 >= atr * 0.6 &&
    isBull(c) &&
    c.open >= p1.close &&
    c.close <= p1.open &&
    bodyC <= bodyP1 * 0.6
  ) {
    pushHit('BULL_HARAMI', 67, Math.max(c.high, p1.high), Math.min(c.low, p1.low), true);
  } else if (
    trend === 'UPTREND' &&
    isBull(p1) &&
    bodyP1 >= atr * 0.6 &&
    isBear(c) &&
    c.open <= p1.close &&
    c.close >= p1.open &&
    bodyC <= bodyP1 * 0.6
  ) {
    pushHit('BEAR_HARAMI', 67, Math.min(c.low, p1.low), Math.max(c.high, p1.high), true);
  }

  // Inside Bar Compression
  if (c.high <= p1.high && c.low >= p1.low && rangeC <= rangeP1 * 0.72) {
    pushHit('INSIDE_BAR', 64, p1.high, p1.low, rangeP1 >= atr * 0.6);
  }

  // --- Three-candle patterns ---
  const p2Mid = (p2.open + p2.close) / 2;
  const smallStarP1 = bodyP1 <= Math.max(fullRange(p1) * 0.4, bodyP2 * 0.45);

  // Morning Star
  if (
    isBear(p2) &&
    bodyP2 >= atr * 0.55 &&
    smallStarP1 &&
    Math.max(p1.open, p1.close) <= p2.close + bodyP2 * 0.25 &&
    isBull(c) &&
    bodyC >= atr * 0.45 &&
    c.close >= p2Mid
  ) {
    const low3 = Math.min(p2.low, p1.low, c.low);
    pushHit('MORNING_STAR', 83, c.high, low3, getPriorTrendContext(bars, i - 1) === 'DOWNTREND' || trend === 'DOWNTREND');
  }

  // Evening Star
  if (
    isBull(p2) &&
    bodyP2 >= atr * 0.55 &&
    smallStarP1 &&
    Math.min(p1.open, p1.close) >= p2.close - bodyP2 * 0.25 &&
    isBear(c) &&
    bodyC >= atr * 0.45 &&
    c.close <= p2Mid
  ) {
    const high3 = Math.max(p2.high, p1.high, c.high);
    pushHit('EVENING_STAR', 83, c.low, high3, getPriorTrendContext(bars, i - 1) === 'UPTREND' || trend === 'UPTREND');
  }

  // Three White Soldiers
  if (
    isBull(p2) &&
    isBull(p1) &&
    isBull(c) &&
    p1.close > p2.close &&
    c.close > p1.close &&
    p1.open >= p2.open &&
    p1.open <= p2.close &&
    c.open >= p1.open &&
    c.open <= p1.close &&
    bodyP2 >= atr * 0.4 &&
    bodyP1 >= atr * 0.4 &&
    bodyC >= atr * 0.4 &&
    uwC <= rangeC * 0.3
  ) {
    pushHit('THREE_WHITE_SOLDIERS', 80, c.high, p2.low, trend !== 'UPTREND');
  }

  // Three Black Crows
  if (
    isBear(p2) &&
    isBear(p1) &&
    isBear(c) &&
    p1.close < p2.close &&
    c.close < p1.close &&
    p1.open <= p2.open &&
    p1.open >= p2.close &&
    c.open <= p1.open &&
    c.open >= p1.close &&
    bodyP2 >= atr * 0.4 &&
    bodyP1 >= atr * 0.4 &&
    bodyC >= atr * 0.4 &&
    lwC <= rangeC * 0.3
  ) {
    pushHit('THREE_BLACK_CROWS', 80, c.low, p2.high, trend !== 'DOWNTREND');
  }

  return hits;
}

/**
 * Scans the most recent `lookbackBars` sessions (default 3 bars) and returns
 * deduplicated candlestick hits prioritizing the freshest signal first.
 */
export function detectRecentCandlestickPatterns(
  bars: ChartOhlcvBar[],
  lookbackBars = 3
): CandlestickPatternHit[] {
  if (bars.length < 6) return [];
  const startIdx = Math.max(2, bars.length - Math.max(1, lookbackBars));
  const bestById = new Map<CandlestickPatternId, CandlestickPatternHit>();

  for (let i = bars.length - 1; i >= startIdx; i--) {
    const barHits = evaluateCandlesticksAtBar(bars, i);
    for (const h of barHits) {
      if (!bestById.has(h.id)) {
        bestById.set(h.id, h);
      }
    }
  }

  return Array.from(bestById.values()).sort(
    (a, b) => a.daysAgo - b.daysAgo || b.strength - a.strength
  );
}

/**
 * Scans up to `scanWindowBars` recent bars for charting historical candlestick tags on Vela.
 */
export function detectChartCandlestickMarkers(
  bars: ChartOhlcvBar[],
  scanWindowBars = 60,
  filterIds?: CandlestickPatternId[]
): CandlestickPatternHit[] {
  if (bars.length < 6) return [];
  const filterSet = filterIds && filterIds.length > 0 ? new Set(filterIds) : null;
  const startIdx = Math.max(2, bars.length - Math.max(10, scanWindowBars));
  const out: CandlestickPatternHit[] = [];

  for (let i = startIdx; i < bars.length; i++) {
    const barHits = evaluateCandlesticksAtBar(bars, i);
    for (const h of barHits) {
      if (filterSet && !filterSet.has(h.id)) continue;
      out.push(h);
    }
  }
  return out;
}
