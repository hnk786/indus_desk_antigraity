/**
 * Pure TypeScript Chartink-Style Rule Evaluator & Zero-Lookahead Backtester.
 * Operates directly on local OHLCV bar arrays (0 external API calls).
 */
import type {
  ChartinkBacktestParams,
  ChartinkBacktestResult,
  ChartinkBacktestTrade,
  ChartinkClause,
  ChartinkGroup,
  OperandSpec,
  RuleTimeframe,
} from '../../shared/chartinkRuleTypes.ts';

export interface SimpleOhlcvBar {
  tsMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type MultiTfBars = Partial<Record<RuleTimeframe, SimpleOhlcvBar[]>>;

function computeSmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function computeEmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeWmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < values.length; i++) {
    let weighted = 0;
    for (let j = 0; j < period; j++) {
      weighted += values[i - period + 1 + j] * (j + 1);
    }
    out[i] = weighted / denom;
  }
  return out;
}

function computeHmaSeries(values: number[], period: number): Array<number | null> {
  const p = Math.max(2, Math.round(period));
  const half = Math.max(1, Math.floor(p / 2));
  const sqrtP = Math.max(1, Math.round(Math.sqrt(p)));
  const wHalf = computeWmaSeries(values, half);
  const wFull = computeWmaSeries(values, p);
  const diff: number[] = [];
  const startIdx = values.findIndex((_, i) => wHalf[i] !== null && wFull[i] !== null);
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (startIdx < 0) return out;
  for (let i = startIdx; i < values.length; i++) {
    diff.push(2 * (wHalf[i] as number) - (wFull[i] as number));
  }
  const hmaSlice = computeWmaSeries(diff, sqrtP);
  for (let i = 0; i < hmaSlice.length; i++) {
    out[startIdx + i] = hmaSlice[i];
  }
  return out;
}

export function computeRsiSeries(closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period || period <= 0) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const chg = closes[i] - closes[i - 1];
    if (chg >= 0) gainSum += chg;
    else lossSum -= chg;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const chg = closes[i] - closes[i - 1];
    const gain = chg >= 0 ? chg : 0;
    const loss = chg < 0 ? -chg : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeAtrSeries(bars: SimpleOhlcvBar[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length < period + 1) return out;
  const tr: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < bars.length; i++) {
    const h = bars[i].high;
    const l = bars[i].low;
    const pc = bars[i - 1].close;
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  let atr = sum / period;
  out[period] = atr;
  for (let i = period + 1; i < bars.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = atr;
  }
  return out;
}

function computeAdxSeries(bars: SimpleOhlcvBar[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length < period * 2 + 1) return out;
  const plusDm: number[] = [0];
  const minusDm: number[] = [0];
  const tr: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < bars.length; i++) {
    const up = bars[i].high - bars[i - 1].high;
    const down = bars[i - 1].low - bars[i].low;
    plusDm.push(up > down && up > 0 ? up : 0);
    minusDm.push(down > up && down > 0 ? down : 0);
    tr.push(
      Math.max(
        bars[i].high - bars[i].low,
        Math.abs(bars[i].high - bars[i - 1].close),
        Math.abs(bars[i].low - bars[i - 1].close)
      )
    );
  }
  let sTr = 0;
  let sPlus = 0;
  let sMinus = 0;
  for (let i = 1; i <= period; i++) {
    sTr += tr[i];
    sPlus += plusDm[i];
    sMinus += minusDm[i];
  }
  const dxArr: Array<number | null> = new Array(bars.length).fill(null);
  const pDi0 = sTr > 0 ? (100 * sPlus) / sTr : 0;
  const mDi0 = sTr > 0 ? (100 * sMinus) / sTr : 0;
  dxArr[period] = pDi0 + mDi0 > 0 ? (100 * Math.abs(pDi0 - mDi0)) / (pDi0 + mDi0) : 0;
  for (let i = period + 1; i < bars.length; i++) {
    sTr = sTr - sTr / period + tr[i];
    sPlus = sPlus - sPlus / period + plusDm[i];
    sMinus = sMinus - sMinus / period + minusDm[i];
    const pDi = sTr > 0 ? (100 * sPlus) / sTr : 0;
    const mDi = sTr > 0 ? (100 * sMinus) / sTr : 0;
    dxArr[i] = pDi + mDi > 0 ? (100 * Math.abs(pDi - mDi)) / (pDi + mDi) : 0;
  }
  let dxSum = 0;
  for (let i = period; i < period * 2; i++) dxSum += dxArr[i] ?? 0;
  let adx = dxSum / period;
  out[period * 2 - 1] = adx;
  for (let i = period * 2; i < bars.length; i++) {
    adx = (adx * (period - 1) + (dxArr[i] ?? 0)) / period;
    out[i] = adx;
  }
  return out;
}

function computeMacdSeries(closes: number[]): {
  line: Array<number | null>;
  signal: Array<number | null>;
  hist: Array<number | null>;
} {
  const ema12 = computeEmaSeries(closes, 12);
  const ema26 = computeEmaSeries(closes, 26);
  const line: Array<number | null> = new Array(closes.length).fill(null);
  const validLine: number[] = [];
  let start = -1;
  for (let i = 0; i < closes.length; i++) {
    if (ema12[i] !== null && ema26[i] !== null) {
      if (start < 0) start = i;
      const v = (ema12[i] as number) - (ema26[i] as number);
      line[i] = v;
      validLine.push(v);
    }
  }
  const signal: Array<number | null> = new Array(closes.length).fill(null);
  const hist: Array<number | null> = new Array(closes.length).fill(null);
  if (start >= 0 && validLine.length >= 9) {
    const sigSlice = computeEmaSeries(validLine, 9);
    for (let i = 0; i < sigSlice.length; i++) {
      const s = sigSlice[i];
      if (s !== null) {
        signal[start + i] = s;
        hist[start + i] = (line[start + i] as number) - s;
      }
    }
  }
  return { line, signal, hist };
}

function computeBollingerSeries(
  closes: number[],
  period = 20,
  mult = 2
): {
  upper: Array<number | null>;
  lower: Array<number | null>;
  width: Array<number | null>;
} {
  const sma = computeSmaSeries(closes, period);
  const upper: Array<number | null> = new Array(closes.length).fill(null);
  const lower: Array<number | null> = new Array(closes.length).fill(null);
  const width: Array<number | null> = new Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    const mid = sma[i];
    if (mid === null) continue;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - mid;
      sq += d * d;
    }
    const sd = Math.sqrt(sq / period);
    upper[i] = mid + mult * sd;
    lower[i] = mid - mult * sd;
    width[i] = mid > 0 ? ((upper[i]! - lower[i]!) / mid) * 100 : null;
  }
  return { upper, lower, width };
}

function computeSuperTrendSeries(
  bars: SimpleOhlcvBar[],
  period = 10,
  multiplier = 3
): Array<number | null> {
  const atr = computeAtrSeries(bars, period);
  const out: Array<number | null> = new Array(bars.length).fill(null);
  let upperBand = 0;
  let lowerBand = 0;
  let trend: 1 | -1 = 1;
  let started = false;

  for (let i = 0; i < bars.length; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (bars[i].high + bars[i].low) / 2;
    const basicUpper = hl2 + multiplier * a;
    const basicLower = hl2 - multiplier * a;
    if (!started) {
      upperBand = basicUpper;
      lowerBand = basicLower;
      trend = bars[i].close >= hl2 ? 1 : -1;
      out[i] = trend === 1 ? lowerBand : upperBand;
      started = true;
      continue;
    }
    const prevClose = bars[i - 1].close;
    upperBand = basicUpper < upperBand || prevClose > upperBand ? basicUpper : upperBand;
    lowerBand = basicLower > lowerBand || prevClose < lowerBand ? basicLower : lowerBand;
    if (trend === -1 && bars[i].close > upperBand) trend = 1;
    else if (trend === 1 && bars[i].close < lowerBand) trend = -1;
    out[i] = trend === 1 ? lowerBand : upperBand;
  }
  return out;
}

function computeRollingVwap(bars: SimpleOhlcvBar[], window = 20): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  for (let i = 0; i < bars.length; i++) {
    const start = Math.max(0, i - window + 1);
    let pv = 0;
    let vol = 0;
    for (let j = start; j <= i; j++) {
      const tp = (bars[j].high + bars[j].low + bars[j].close) / 3;
      const v = Math.max(0, bars[j].volume);
      pv += tp * v;
      vol += v;
    }
    out[i] = vol > 0 ? pv / vol : bars[i].close;
  }
  return out;
}

function computeRollingExtreme(
  values: number[],
  period: number,
  mode: 'max' | 'min'
): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  for (let i = period - 1; i < values.length; i++) {
    let ext = values[i - period + 1];
    for (let j = i - period + 2; j <= i; j++) {
      ext = mode === 'max' ? Math.max(ext, values[j]) : Math.min(ext, values[j]);
    }
    out[i] = ext;
  }
  return out;
}

function computeCciSeries(bars: SimpleOhlcvBar[], period = 20): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length < period || period <= 0) return out;
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  const sma = computeSmaSeries(tp, period);
  for (let i = period - 1; i < bars.length; i++) {
    const m = sma[i];
    if (m === null) continue;
    let mad = 0;
    for (let j = i - period + 1; j <= i; j++) mad += Math.abs(tp[j] - m);
    mad /= period;
    out[i] = mad > 0 ? (tp[i] - m) / (0.015 * mad) : 0;
  }
  return out;
}

function computeMfiSeries(bars: SimpleOhlcvBar[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length <= period || period <= 0) return out;
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  const pos: number[] = [0];
  const neg: number[] = [0];
  for (let i = 1; i < bars.length; i++) {
    const mf = tp[i] * Math.max(0, bars[i].volume);
    pos.push(tp[i] > tp[i - 1] ? mf : 0);
    neg.push(tp[i] < tp[i - 1] ? mf : 0);
  }
  for (let i = period; i < bars.length; i++) {
    let sp = 0;
    let sn = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sp += pos[j];
      sn += neg[j];
    }
    out[i] = sn === 0 ? 100 : 100 - 100 / (1 + sp / sn);
  }
  return out;
}

function computeStochSeries(bars: SimpleOhlcvBar[], period = 14): {
  k: Array<number | null>;
  d: Array<number | null>;
} {
  const k: Array<number | null> = new Array(bars.length).fill(null);
  for (let i = period - 1; i < bars.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (bars[j].high > hi) hi = bars[j].high;
      if (bars[j].low < lo) lo = bars[j].low;
    }
    k[i] = hi > lo ? ((bars[i].close - lo) / (hi - lo)) * 100 : 50;
  }
  const d: Array<number | null> = new Array(bars.length).fill(null);
  for (let i = period + 1; i < bars.length; i++) {
    const a = k[i];
    const b = k[i - 1];
    const c = k[i - 2];
    if (a !== null && b !== null && c !== null) d[i] = (a + b + c) / 3;
  }
  return { k, d };
}

function computeDiSeries(bars: SimpleOhlcvBar[], period = 14): {
  plusDi: Array<number | null>;
  minusDi: Array<number | null>;
} {
  const plusDi: Array<number | null> = new Array(bars.length).fill(null);
  const minusDi: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length < period + 1) return { plusDi, minusDi };
  const plusDm: number[] = [0];
  const minusDm: number[] = [0];
  const tr: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < bars.length; i++) {
    const up = bars[i].high - bars[i - 1].high;
    const down = bars[i - 1].low - bars[i].low;
    plusDm.push(up > down && up > 0 ? up : 0);
    minusDm.push(down > up && down > 0 ? down : 0);
    tr.push(
      Math.max(
        bars[i].high - bars[i].low,
        Math.abs(bars[i].high - bars[i - 1].close),
        Math.abs(bars[i].low - bars[i - 1].close)
      )
    );
  }
  let sTr = 0;
  let sP = 0;
  let sM = 0;
  for (let i = 1; i <= period; i++) {
    sTr += tr[i];
    sP += plusDm[i];
    sM += minusDm[i];
  }
  plusDi[period] = sTr > 0 ? (100 * sP) / sTr : 0;
  minusDi[period] = sTr > 0 ? (100 * sM) / sTr : 0;
  for (let i = period + 1; i < bars.length; i++) {
    sTr = sTr - sTr / period + tr[i];
    sP = sP - sP / period + plusDm[i];
    sM = sM - sM / period + minusDm[i];
    plusDi[i] = sTr > 0 ? (100 * sP) / sTr : 0;
    minusDi[i] = sTr > 0 ? (100 * sM) / sTr : 0;
  }
  return { plusDi, minusDi };
}

function computeObvSeries(bars: SimpleOhlcvBar[]): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length === 0) return out;
  let obv = 0;
  out[0] = 0;
  for (let i = 1; i < bars.length; i++) {
    if (bars[i].close > bars[i - 1].close) obv += bars[i].volume;
    else if (bars[i].close < bars[i - 1].close) obv -= bars[i].volume;
    out[i] = obv;
  }
  return out;
}

class SeriesCache {
  private map = new Map<string, Array<number | null>>();
  constructor(private barsByTf: MultiTfBars) {}

  get(spec: OperandSpec): Array<number | null> {
    const bars = this.barsByTf[spec.timeframe] ?? [];
    const period = Math.max(1, Math.min(300, Math.round(spec.period ?? 14)));
    const key = `${spec.timeframe}|${spec.kind}|${period}`;
    const hit = this.map.get(key);
    if (hit) return hit;

    const closes = bars.map((b) => b.close);
    const vols = bars.map((b) => b.volume);
    let series: Array<number | null>;

    switch (spec.kind) {
      case 'close':
        series = closes;
        break;
      case 'open':
        series = bars.map((b) => b.open);
        break;
      case 'high':
        series = bars.map((b) => b.high);
        break;
      case 'low':
        series = bars.map((b) => b.low);
        break;
      case 'volume':
        series = vols;
        break;
      case 'sma_vol':
        series = computeSmaSeries(vols, period);
        break;
      case 'ema_vol':
        series = computeEmaSeries(vols, period);
        break;
      case 'obv':
        series = computeObvSeries(bars);
        break;
      case 'pct_change':
        series = closes.map((c, i) =>
          i >= period && closes[i - period] > 0 ? ((c - closes[i - period]) / closes[i - period]) * 100 : null
        );
        break;
      case 'body_pct':
        series = bars.map((b) => (b.open > 0 ? ((b.close - b.open) / b.open) * 100 : null));
        break;
      case 'range_pct':
        series = bars.map((b) => (b.low > 0 ? ((b.high - b.low) / b.low) * 100 : null));
        break;
      case 'dist_from_high_pct': {
        const hi = computeRollingExtreme(bars.map((b) => b.high), period, 'max');
        series = closes.map((c, i) => (hi[i] && hi[i]! > 0 ? ((hi[i]! - c) / hi[i]!) * 100 : null));
        break;
      }
      case 'cci':
        series = computeCciSeries(bars, period);
        break;
      case 'mfi':
        series = computeMfiSeries(bars, period);
        break;
      case 'stoch_k':
        series = computeStochSeries(bars, period).k;
        break;
      case 'stoch_d':
        series = computeStochSeries(bars, period).d;
        break;
      case 'plus_di':
        series = computeDiSeries(bars, period).plusDi;
        break;
      case 'minus_di':
        series = computeDiSeries(bars, period).minusDi;
        break;
      case 'sma':
        series = computeSmaSeries(closes, period);
        break;
      case 'ema':
        series = computeEmaSeries(closes, period);
        break;
      case 'wma':
        series = computeWmaSeries(closes, period);
        break;
      case 'hma':
        series = computeHmaSeries(closes, period);
        break;
      case 'rsi':
        series = computeRsiSeries(closes, period);
        break;
      case 'adx':
        series = computeAdxSeries(bars, period);
        break;
      case 'atr':
        series = computeAtrSeries(bars, period);
        break;
      case 'roc':
        series = closes.map((c, i) =>
          i >= period && closes[i - period] > 0 ? ((c - closes[i - period]) / closes[i - period]) * 100 : null
        );
        break;
      case 'macd_line':
        series = computeMacdSeries(closes).line;
        break;
      case 'macd_signal':
        series = computeMacdSeries(closes).signal;
        break;
      case 'macd_hist':
        series = computeMacdSeries(closes).hist;
        break;
      case 'bb_upper':
        series = computeBollingerSeries(closes, period, 2).upper;
        break;
      case 'bb_lower':
        series = computeBollingerSeries(closes, period, 2).lower;
        break;
      case 'bb_width':
        series = computeBollingerSeries(closes, period, 2).width;
        break;
      case 'supertrend':
        series = computeSuperTrendSeries(bars, period, 3);
        break;
      case 'vwap':
        series = computeRollingVwap(bars, 20);
        break;
      case 'max_high':
        series = computeRollingExtreme(bars.map((b) => b.high), period, 'max');
        break;
      case 'min_low':
        series = computeRollingExtreme(bars.map((b) => b.low), period, 'min');
        break;
      case 'number':
      default:
        series = [];
        break;
    }

    this.map.set(key, series);
    return series;
  }
}

function evalOperandAt(
  spec: OperandSpec,
  cache: SeriesCache,
  barsByTf: MultiTfBars,
  extraShift: number,
  fixedIndexByTf?: Partial<Record<RuleTimeframe, number>>
): number | null {
  if (spec.kind === 'number') {
    return Number.isFinite(spec.value) ? Number(spec.value) : 0;
  }
  const bars = barsByTf[spec.timeframe];
  if (!bars || bars.length === 0) return null;
  const baseIdx = fixedIndexByTf?.[spec.timeframe] ?? bars.length - 1;
  const idx = baseIdx - Math.max(0, Math.round(spec.offset)) - extraShift;
  if (idx < 0 || idx >= bars.length) return null;
  const series = cache.get(spec);
  const raw = series[idx];
  if (raw === null || raw === undefined || !Number.isFinite(raw)) return null;
  const mult = spec.mult && Number.isFinite(spec.mult) ? spec.mult : 1;
  const addOffset = spec.addOffset && Number.isFinite(spec.addOffset) ? spec.addOffset : 0;
  return raw * mult + addOffset;
}

function evalClause(
  clause: ChartinkClause,
  cache: SeriesCache,
  barsByTf: MultiTfBars,
  fixedIndexByTf?: Partial<Record<RuleTimeframe, number>>
): boolean {
  if (clause.disabled) return true;
  const l0 = evalOperandAt(clause.left, cache, barsByTf, 0, fixedIndexByTf);
  if (l0 === null) return false;

  if (clause.op === 'between' || clause.op === 'not_between') {
    const a = Number.isFinite(clause.rangeMin) ? Number(clause.rangeMin) : 0;
    const b = Number.isFinite(clause.rangeMax) ? Number(clause.rangeMax) : 100;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const inside = l0 >= lo && l0 <= hi;
    return clause.op === 'between' ? inside : !inside;
  }

  const r0 = evalOperandAt(clause.right, cache, barsByTf, 0, fixedIndexByTf);
  if (r0 === null) return false;

  switch (clause.op) {
    case 'gt':
      return l0 > r0;
    case 'gte':
      return l0 >= r0;
    case 'lt':
      return l0 < r0;
    case 'lte':
      return l0 <= r0;
    case 'eq':
      return Math.abs(l0 - r0) < 0.0001;
    case 'neq':
      return Math.abs(l0 - r0) >= 0.0001;
    case 'cross_above': {
      const l1 = evalOperandAt(clause.left, cache, barsByTf, 1, fixedIndexByTf);
      const r1 = evalOperandAt(clause.right, cache, barsByTf, 1, fixedIndexByTf);
      if (l1 === null || r1 === null) return false;
      return l1 <= r1 && l0 > r0;
    }
    case 'cross_below': {
      const l1 = evalOperandAt(clause.left, cache, barsByTf, 1, fixedIndexByTf);
      const r1 = evalOperandAt(clause.right, cache, barsByTf, 1, fixedIndexByTf);
      if (l1 === null || r1 === null) return false;
      return l1 >= r1 && l0 < r0;
    }
    case 'cross_above_within': {
      const n = Math.max(1, Math.min(10, Math.round(clause.withinBars ?? 3)));
      for (let s = 0; s < n; s++) {
        const lc = evalOperandAt(clause.left, cache, barsByTf, s, fixedIndexByTf);
        const rc = evalOperandAt(clause.right, cache, barsByTf, s, fixedIndexByTf);
        const lp = evalOperandAt(clause.left, cache, barsByTf, s + 1, fixedIndexByTf);
        const rp = evalOperandAt(clause.right, cache, barsByTf, s + 1, fixedIndexByTf);
        if (lc !== null && rc !== null && lp !== null && rp !== null && lp <= rp && lc > rc) {
          return true;
        }
      }
      return false;
    }
    case 'cross_below_within': {
      const n = Math.max(1, Math.min(10, Math.round(clause.withinBars ?? 3)));
      for (let s = 0; s < n; s++) {
        const lc = evalOperandAt(clause.left, cache, barsByTf, s, fixedIndexByTf);
        const rc = evalOperandAt(clause.right, cache, barsByTf, s, fixedIndexByTf);
        const lp = evalOperandAt(clause.left, cache, barsByTf, s + 1, fixedIndexByTf);
        const rp = evalOperandAt(clause.right, cache, barsByTf, s + 1, fixedIndexByTf);
        if (lc !== null && rc !== null && lp !== null && rp !== null && lp >= rp && lc < rc) {
          return true;
        }
      }
      return false;
    }
    default:
      return false;
  }
}

function evalGroupInternal(
  group: ChartinkGroup,
  cache: SeriesCache,
  barsByTf: MultiTfBars,
  fixedIndexByTf?: Partial<Record<RuleTimeframe, number>>,
  funnelCounts?: Record<string, number>
): boolean {
  if (group.disabled) return true;
  const active = group.children.filter((c) => !c.disabled);
  if (!active.length) return false;

  if (group.mode === 'ALL') {
    let allOk = true;
    for (const ch of active) {
      const ok =
        ch.type === 'clause'
          ? evalClause(ch, cache, barsByTf, fixedIndexByTf)
          : evalGroupInternal(ch, cache, barsByTf, fixedIndexByTf, funnelCounts);
      if (ok && funnelCounts && ch.type === 'clause') {
        funnelCounts[ch.id] = (funnelCounts[ch.id] ?? 0) + 1;
      }
      if (!ok) {
        allOk = false;
        if (!funnelCounts) return false;
      }
    }
    return allOk;
  }

  let anyOk = false;
  for (const ch of active) {
    const ok =
      ch.type === 'clause'
        ? evalClause(ch, cache, barsByTf, fixedIndexByTf)
        : evalGroupInternal(ch, cache, barsByTf, fixedIndexByTf, funnelCounts);
    if (ok && funnelCounts && ch.type === 'clause') {
      funnelCounts[ch.id] = (funnelCounts[ch.id] ?? 0) + 1;
    }
    if (ok) {
      anyOk = true;
      if (!funnelCounts) break;
    }
  }
  return group.mode === 'NONE' ? !anyOk : anyOk;
}

export function collectTimeframesFromGroup(group: ChartinkGroup, set = new Set<RuleTimeframe>()): Set<RuleTimeframe> {
  for (const ch of group.children) {
    if (ch.type === 'clause') {
      if (ch.left.kind !== 'number') set.add(ch.left.timeframe);
      if (ch.right.kind !== 'number') set.add(ch.right.timeframe);
    } else {
      collectTimeframesFromGroup(ch, set);
    }
  }
  return set;
}

export function evaluateChartinkGroup(
  group: ChartinkGroup,
  barsByTf: MultiTfBars,
  funnelCounts?: Record<string, number>
): {
  passed: boolean;
  rsi14: number | null;
  volRatio20: number | null;
} {
  const cache = new SeriesCache(barsByTf);
  const passed = evalGroupInternal(group, cache, barsByTf, undefined, funnelCounts);
  const primaryTf: RuleTimeframe = barsByTf['1d']?.length
    ? '1d'
    : barsByTf['15m']?.length
    ? '15m'
    : (Object.keys(barsByTf)[0] as RuleTimeframe) || '1d';
  const pBars = barsByTf[primaryTf] ?? [];
  let rsi14: number | null = null;
  let volRatio20: number | null = null;
  if (pBars.length >= 15) {
    const rsiSeries = cache.get({ kind: 'rsi', timeframe: primaryTf, offset: 0, period: 14 });
    const v = rsiSeries[pBars.length - 1];
    rsi14 = v !== null && Number.isFinite(v) ? Number(v.toFixed(1)) : null;
  }
  if (pBars.length >= 20) {
    const avgVolSeries = cache.get({ kind: 'sma_vol', timeframe: primaryTf, offset: 0, period: 20 });
    const avgVol = avgVolSeries[pBars.length - 1];
    const lastVol = pBars[pBars.length - 1].volume;
    if (avgVol && avgVol > 0) volRatio20 = Number((lastVol / avgVol).toFixed(2));
  }
  return { passed, rsi14, volRatio20 };
}

/**
 * Zero-lookahead historical backtest on a single primary timeframe:
 * signal evaluated on bar `i` close -> entry at bar `i+1` open -> Target/SL/MaxHold check.
 */
export function backtestChartinkRule(params: {
  group: ChartinkGroup;
  barsBySymbol: Record<string, SimpleOhlcvBar[]>;
  bt: ChartinkBacktestParams;
}): ChartinkBacktestResult {
  const t0 = Date.now();
  const { group, barsBySymbol, bt } = params;
  const tf = bt.timeframe;
  const dir = bt.direction === 'SHORT' ? -1 : 1;
  const targetPct = Math.max(0.5, Math.min(100, bt.targetPct));
  const slPct = Math.max(0.5, Math.min(50, bt.slPct));
  const maxHold = Math.max(1, Math.min(120, Math.round(bt.maxHoldBars)));
  const costPct = Math.max(0, Math.min(3, bt.costPct));
  const lookback = Math.max(30, Math.min(500, Math.round(bt.lookbackBars)));

  const trades: ChartinkBacktestTrade[] = [];
  const symbols = Object.keys(barsBySymbol);

  for (const sym of symbols) {
    const bars = barsBySymbol[sym];
    if (!bars || bars.length < 60) continue;
    const barsByTf: MultiTfBars = { [tf]: bars };
    const cache = new SeriesCache(barsByTf);
    const startIdx = Math.max(52, bars.length - lookback);
    let busyUntilIdx = -1;

    for (let i = startIdx; i < bars.length - 1; i++) {
      if (i <= busyUntilIdx) continue;
      const fixedIdx: Partial<Record<RuleTimeframe, number>> = { [tf]: i };
      if (!evalGroupInternal(group, cache, barsByTf, fixedIdx)) continue;

      const entryIdx = i + 1;
      const entryPx = bars[entryIdx].open > 0 ? bars[entryIdx].open : bars[entryIdx].close;
      if (!(entryPx > 0)) continue;

      const lastIdx = Math.min(bars.length - 1, entryIdx + maxHold - 1);
      let exitIdx = lastIdx;
      let exitPx = bars[lastIdx].close;
      let reason: 'TARGET' | 'SL' | 'MAX_HOLD' = 'MAX_HOLD';

      for (let j = entryIdx; j <= lastIdx; j++) {
        const favPx = dir === 1 ? bars[j].high : bars[j].low;
        const advPx = dir === 1 ? bars[j].low : bars[j].high;
        const hiPct = (((favPx - entryPx) * dir) / entryPx) * 100;
        const loPct = (((advPx - entryPx) * dir) / entryPx) * 100;
        if (loPct <= -slPct) {
          exitIdx = j;
          exitPx = entryPx * (1 - (slPct * dir) / 100);
          reason = 'SL';
          break;
        }
        if (hiPct >= targetPct) {
          exitIdx = j;
          exitPx = entryPx * (1 + (targetPct * dir) / 100);
          reason = 'TARGET';
          break;
        }
      }

      const rawRet = (((exitPx - entryPx) * dir) / entryPx) * 100;
      const netPct = rawRet - costPct;
      trades.push({
        symbol: sym,
        entryTimeIso: new Date(bars[entryIdx].tsMs).toISOString().slice(0, 10),
        exitTimeIso: new Date(bars[exitIdx].tsMs).toISOString().slice(0, 10),
        entryPrice: Number(entryPx.toFixed(2)),
        exitPrice: Number(exitPx.toFixed(2)),
        returnPct: Number(rawRet.toFixed(2)),
        netPct: Number(netPct.toFixed(2)),
        exitReason: reason,
        barsHeld: exitIdx - entryIdx + 1,
      });
      busyUntilIdx = exitIdx;
    }
  }

  trades.sort((a, b) => a.exitTimeIso.localeCompare(b.exitTimeIso));
  const n = trades.length;
  const wins = trades.filter((t) => t.netPct > 0).length;
  const losses = n - wins;
  const sumWin = trades.filter((t) => t.netPct > 0).reduce((a, t) => a + t.netPct, 0);
  const sumLoss = Math.abs(trades.filter((t) => t.netPct <= 0).reduce((a, t) => a + t.netPct, 0));
  const totalReturnPct = Number(trades.reduce((a, t) => a + t.netPct, 0).toFixed(2));

  // Equal-risk 10% slot equity curve
  let equity = 100;
  let peak = 100;
  let maxDd = 0;
  const equityCurve: Array<{ idx: number; label: string; equityPct: number }> = [];
  for (let i = 0; i < trades.length; i++) {
    equity *= 1 + (trades[i].netPct * 0.1) / 100;
    if (equity > peak) peak = equity;
    const dd = ((peak - equity) / peak) * 100;
    if (dd > maxDd) maxDd = dd;
    if (i % Math.max(1, Math.floor(trades.length / 80)) === 0 || i === trades.length - 1) {
      equityCurve.push({
        idx: i + 1,
        label: trades[i].exitTimeIso,
        equityPct: Number((equity - 100).toFixed(2)),
      });
    }
  }

  return {
    ok: true,
    elapsedMs: Date.now() - t0,
    symbolsTested: symbols.length,
    totalTrades: n,
    wins,
    losses,
    winRatePct: n > 0 ? Number(((wins / n) * 100).toFixed(1)) : 0,
    profitFactor: sumLoss > 0 ? Number((sumWin / sumLoss).toFixed(2)) : sumWin > 0 ? 9.99 : 0,
    avgReturnPct: n > 0 ? Number((totalReturnPct / n).toFixed(2)) : 0,
    totalReturnPct,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    equityCurve,
    trades: trades.slice(-200).reverse(),
  };
}
