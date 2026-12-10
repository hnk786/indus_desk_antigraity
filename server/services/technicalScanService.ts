import fs from 'node:fs';
import path from 'node:path';
import type {
  ChartOhlcvBar,
  TechEmaStack,
  TechIchimokuState,
  TechMacdState,
  TechRating,
  TechnicalScanRecord,
} from '../../src/types/market.ts';
import {
  detectStructuralChartPatterns,
  summarizeStructuralPatterns,
} from '../../src/utils/chartPatternEngine.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const TECH_CACHE_FILE = path.join(CACHE_DIR, 'tech-scan-v1.json');
const TECH_TTL_MS = 20 * 60 * 1000; // 20 minutes
const MAX_CONCURRENCY = 12;

interface CachedTechRecord {
  fetchedAt: number;
  record: TechnicalScanRecord;
}

const techCache = new Map<string, CachedTechRecord>();
let diskHydrated = false;
let niftyReturnCache: {
  fetchedAt: number;
  ret1m: number | null;
  ret3m: number | null;
} | null = null;

function hydrateDiskCache() {
  if (diskHydrated) return;
  diskHydrated = true;
  try {
    if (fs.existsSync(TECH_CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TECH_CACHE_FILE, 'utf8')) as Record<
        string,
        CachedTechRecord
      >;
      if (parsed && typeof parsed === 'object') {
        const now = Date.now();
        for (const [k, v] of Object.entries(parsed)) {
          if (
            v &&
            v.record &&
            Array.isArray(v.record.structuralPatterns) &&
            now - v.fetchedAt < TECH_TTL_MS * 3
          ) {
            techCache.set(k.toUpperCase(), v);
          }
        }
      }
    }
  } catch {
    // ignore corrupt disk cache
  }
}

function flushDiskCache() {
  try {
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
    const obj: Record<string, CachedTechRecord> = {};
    for (const [k, v] of techCache.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(TECH_CACHE_FILE, JSON.stringify(obj), 'utf8');
  } catch {
    // non-fatal
  }
}

async function fetchDailyBarsYahoo(yahooSymbol: string): Promise<ChartOhlcvBar[]> {
  interface YahooChartPayload {
    chart?: {
      result?: Array<{
        timestamp?: number[];
        indicators?: {
          quote?: Array<{
            open?: Array<number | null>;
            high?: Array<number | null>;
            low?: Array<number | null>;
            close?: Array<number | null>;
            volume?: Array<number | null>;
          }>;
        };
      }>;
    };
  }
  let payload: YahooChartPayload | null = null;

  for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
    const url = `https://${host}/v8/finance/chart/${encodeURIComponent(
      yahooSymbol
    )}?interval=1d&range=1y&includePrePost=false`;
    try {
      const resp = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(9000),
      });
      if (resp.status === 429 || resp.status >= 500) continue;
      if (!resp.ok) return [];
      payload = (await resp.json()) as YahooChartPayload;
      break;
    } catch {
      // try backup host
    }
  }
  if (!payload) return [];

  const res = payload.chart?.result?.[0];
  if (!res || !Array.isArray(res.timestamp) || res.timestamp.length < 30) return [];
  const q = res.indicators?.quote?.[0];
  const opens = q?.open ?? [];
  const highs = q?.high ?? [];
  const lows = q?.low ?? [];
  const closes = q?.close ?? [];
  const vols = q?.volume ?? [];

  const bars: ChartOhlcvBar[] = [];
  for (let i = 0; i < res.timestamp.length; i++) {
    const c = closes[i];
    if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
    const o = typeof opens[i] === 'number' && opens[i]! > 0 ? opens[i]! : c;
    const h = typeof highs[i] === 'number' && highs[i]! > 0 ? highs[i]! : Math.max(o, c);
    const l = typeof lows[i] === 'number' && lows[i]! > 0 ? lows[i]! : Math.min(o, c);
    const v = typeof vols[i] === 'number' && vols[i]! >= 0 ? vols[i]! : 0;
    bars.push({
      timestamp: res.timestamp[i] * 1000,
      open: o,
      high: Math.max(h, o, c),
      low: Math.min(l, o, c),
      close: c,
      volume: v,
    });
  }
  return bars;
}

async function getNiftyPeriodReturns(): Promise<{ ret1m: number | null; ret3m: number | null }> {
  if (niftyReturnCache && Date.now() - niftyReturnCache.fetchedAt < TECH_TTL_MS) {
    return { ret1m: niftyReturnCache.ret1m, ret3m: niftyReturnCache.ret3m };
  }
  try {
    const bars = await fetchDailyBarsYahoo('^NSEI');
    if (bars.length < 25) return { ret1m: null, ret3m: null };
    const last = bars[bars.length - 1].close;
    const prev1m = bars[Math.max(0, bars.length - 22)].close;
    const prev3m = bars[Math.max(0, bars.length - 64)].close;
    const ret1m = prev1m > 0 ? ((last - prev1m) / prev1m) * 100 : null;
    const ret3m = prev3m > 0 ? ((last - prev3m) / prev3m) * 100 : null;
    niftyReturnCache = { fetchedAt: Date.now(), ret1m, ret3m };
    return { ret1m, ret3m };
  } catch {
    return { ret1m: null, ret3m: null };
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function calcEma(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcRsiSeries(closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gains += d;
    else losses -= d;
  }
  let avgG = gains / period;
  let avgL = losses / period;
  out[period] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (period - 1) + (d > 0 ? d : 0)) / period;
    avgL = (avgL * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  }
  return out;
}

function calcAtrSeries(bars: ChartOhlcvBar[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length <= period) return out;
  const tr: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < bars.length; i++) {
    const cur = bars[i];
    const prev = bars[i - 1];
    tr.push(
      Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prev.close),
        Math.abs(cur.low - prev.close)
      )
    );
  }
  let atr = tr.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
  out[period] = atr;
  for (let i = period + 1; i < bars.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = atr;
  }
  return out;
}

function calcAdx(bars: ChartOhlcvBar[], period = 14) {
  if (bars.length < period * 2 + 2) {
    return { adx: null, plusDi: null, minusDi: null };
  }
  const trs: number[] = [];
  const plusDms: number[] = [];
  const minusDms: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const cur = bars[i];
    const prev = bars[i - 1];
    trs.push(
      Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prev.close),
        Math.abs(cur.low - prev.close)
      )
    );
    const up = cur.high - prev.high;
    const down = prev.low - cur.low;
    plusDms.push(up > down && up > 0 ? up : 0);
    minusDms.push(down > up && down > 0 ? down : 0);
  }
  let smTr = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let smPlus = plusDms.slice(0, period).reduce((a, b) => a + b, 0);
  let smMinus = minusDms.slice(0, period).reduce((a, b) => a + b, 0);
  const dxList: number[] = [];
  let lastPlusDi = 0;
  let lastMinusDi = 0;

  for (let i = period; i < trs.length; i++) {
    smTr = smTr - smTr / period + trs[i];
    smPlus = smPlus - smPlus / period + plusDms[i];
    smMinus = smMinus - smMinus / period + minusDms[i];
    const pDi = smTr > 0 ? (100 * smPlus) / smTr : 0;
    const mDi = smTr > 0 ? (100 * smMinus) / smTr : 0;
    lastPlusDi = pDi;
    lastMinusDi = mDi;
    const denom = pDi + mDi;
    dxList.push(denom > 0 ? (100 * Math.abs(pDi - mDi)) / denom : 0);
  }
  if (dxList.length < period) return { adx: null, plusDi: null, minusDi: null };
  let adx = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < dxList.length; i++) {
    adx = (adx * (period - 1) + dxList[i]) / period;
  }
  return { adx: round2(adx), plusDi: round2(lastPlusDi), minusDi: round2(lastMinusDi) };
}

function calcSupertrend(bars: ChartOhlcvBar[], period = 10, mult = 3) {
  const atr = calcAtrSeries(bars, period);
  if (bars.length < period + 5) {
    return { dir: 'BULLISH' as const, freshFlip: 'NONE' as const };
  }
  const upperBand: number[] = new Array(bars.length).fill(0);
  const lowerBand: number[] = new Array(bars.length).fill(0);
  const dir: Array<'BULLISH' | 'BEARISH'> = new Array(bars.length).fill('BULLISH');

  for (let i = period; i < bars.length; i++) {
    const a = atr[i] ?? 0;
    const hl2 = (bars[i].high + bars[i].low) / 2;
    const basicUpper = hl2 + mult * a;
    const basicLower = hl2 - mult * a;
    if (i === period) {
      upperBand[i] = basicUpper;
      lowerBand[i] = basicLower;
      dir[i] = bars[i].close >= hl2 ? 'BULLISH' : 'BEARISH';
      continue;
    }
    upperBand[i] =
      basicUpper < upperBand[i - 1] || bars[i - 1].close > upperBand[i - 1]
        ? basicUpper
        : upperBand[i - 1];
    lowerBand[i] =
      basicLower > lowerBand[i - 1] || bars[i - 1].close < lowerBand[i - 1]
        ? basicLower
        : lowerBand[i - 1];

    if (dir[i - 1] === 'BULLISH') {
      dir[i] = bars[i].close < lowerBand[i] ? 'BEARISH' : 'BULLISH';
    } else {
      dir[i] = bars[i].close > upperBand[i] ? 'BULLISH' : 'BEARISH';
    }
  }

  const last = dir[bars.length - 1];
  let freshFlip: 'BULL_FLIP' | 'BEAR_FLIP' | 'NONE' = 'NONE';
  // Detect flip within last 3 bars
  for (let i = Math.max(period + 1, bars.length - 3); i < bars.length; i++) {
    if (dir[i] !== dir[i - 1]) {
      freshFlip = dir[i] === 'BULLISH' ? 'BULL_FLIP' : 'BEAR_FLIP';
    }
  }
  return { dir: last, freshFlip };
}

function calcStochastic(bars: ChartOhlcvBar[], kPeriod = 14, dPeriod = 3) {
  if (bars.length < kPeriod + dPeriod) return { k: null, d: null };
  const ks: number[] = [];
  for (let i = kPeriod - 1; i < bars.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (bars[j].high > hh) hh = bars[j].high;
      if (bars[j].low < ll) ll = bars[j].low;
    }
    ks.push(hh > ll ? ((bars[i].close - ll) / (hh - ll)) * 100 : 50);
  }
  const k = ks[ks.length - 1];
  const dSlice = ks.slice(-dPeriod);
  const d = dSlice.reduce((a, b) => a + b, 0) / dSlice.length;
  return { k: round2(k), d: round2(d) };
}

function calcCci20(bars: ChartOhlcvBar[]): number | null {
  const period = 20;
  if (bars.length < period) return null;
  const slice = bars.slice(-period);
  const tps = slice.map((b) => (b.high + b.low + b.close) / 3);
  const sma = tps.reduce((a, b) => a + b, 0) / period;
  const mad = tps.reduce((a, b) => a + Math.abs(b - sma), 0) / period;
  if (mad === 0) return 0;
  return round2((tps[tps.length - 1] - sma) / (0.015 * mad));
}

function calcWilliamsR14(bars: ChartOhlcvBar[]): number | null {
  const period = 14;
  if (bars.length < period) return null;
  const slice = bars.slice(-period);
  const hh = Math.max(...slice.map((b) => b.high));
  const ll = Math.min(...slice.map((b) => b.low));
  if (hh === ll) return -50;
  return round2(((hh - slice[slice.length - 1].close) / (hh - ll)) * -100);
}

function calcMfi14(bars: ChartOhlcvBar[]): number | null {
  const period = 14;
  if (bars.length <= period) return null;
  let posFlow = 0;
  let negFlow = 0;
  for (let i = bars.length - period; i < bars.length; i++) {
    const curTp = (bars[i].high + bars[i].low + bars[i].close) / 3;
    const prevTp = (bars[i - 1].high + bars[i - 1].low + bars[i - 1].close) / 3;
    const mf = curTp * bars[i].volume;
    if (curTp >= prevTp) posFlow += mf;
    else negFlow += mf;
  }
  if (posFlow + negFlow === 0) return null;
  if (negFlow === 0) return 100;
  const ratio = posFlow / negFlow;
  return round2(100 - 100 / (1 + ratio));
}

function calcCmf20(bars: ChartOhlcvBar[]): number | null {
  const period = 20;
  if (bars.length < period) return null;
  const slice = bars.slice(-period);
  let mfvSum = 0;
  let volSum = 0;
  for (const b of slice) {
    const range = b.high - b.low;
    const mult = range > 0 ? (b.close - b.low - (b.high - b.close)) / range : 0;
    mfvSum += mult * b.volume;
    volSum += b.volume;
  }
  if (volSum <= 0) return null;
  return round2(mfvSum / volSum);
}

function calcIchimokuState(bars: ChartOhlcvBar[]): TechIchimokuState {
  if (bars.length < 55) return 'IN_CLOUD';
  const highLowMid = (slice: ChartOhlcvBar[]) =>
    (Math.max(...slice.map((b) => b.high)) + Math.min(...slice.map((b) => b.low))) / 2;
  const tenkan = highLowMid(bars.slice(-9));
  const kijun = highLowMid(bars.slice(-26));
  const spanA = (tenkan + kijun) / 2;
  const spanB = highLowMid(bars.slice(-52));
  const top = Math.max(spanA, spanB);
  const bot = Math.min(spanA, spanB);
  const cmp = bars[bars.length - 1].close;
  if (cmp > top) return 'ABOVE_CLOUD';
  if (cmp < bot) return 'BELOW_CLOUD';
  return 'IN_CLOUD';
}

export function computeTechnicalRecordFromBars(
  ticker: string,
  bars: ChartOhlcvBar[],
  niftyRet: { ret1m: number | null; ret3m: number | null }
): TechnicalScanRecord | null {
  if (bars.length < 30) return null;
  const closes = bars.map((b) => b.close);
  const lastIdx = bars.length - 1;
  const lastBar = bars[lastIdx];
  const prevBar = bars[lastIdx - 1];
  const cmp = lastBar.close;

  const ema20Arr = calcEma(closes, 20);
  const ema50Arr = calcEma(closes, 50);
  const ema200Arr = calcEma(closes, 200);
  const ema12Arr = calcEma(closes, 12);
  const ema26Arr = calcEma(closes, 26);
  const rsiArr = calcRsiSeries(closes, 14);
  const atrArr = calcAtrSeries(bars, 14);

  const ema20 = ema20Arr[lastIdx] !== null ? round2(ema20Arr[lastIdx]!) : null;
  const ema50 = ema50Arr[lastIdx] !== null ? round2(ema50Arr[lastIdx]!) : null;
  const ema200 = ema200Arr[lastIdx] !== null ? round2(ema200Arr[lastIdx]!) : null;
  const sma20 = round2(closes.slice(-20).reduce((a, b) => a + b, 0) / 20);
  const rsi14 = rsiArr[lastIdx] !== null ? round2(rsiArr[lastIdx]!) : null;
  const atr14 = atrArr[lastIdx] !== null ? round2(atrArr[lastIdx]!) : null;
  const atrPct = atr14 !== null && cmp > 0 ? round2((atr14 / cmp) * 100) : null;

  // MACD (12, 26, 9)
  const macdLine: number[] = [];
  for (let i = 0; i < bars.length; i++) {
    if (ema12Arr[i] !== null && ema26Arr[i] !== null) {
      macdLine.push(ema12Arr[i]! - ema26Arr[i]!);
    }
  }
  const macdSigArr = calcEma(macdLine, 9);
  const macd = macdLine.length > 0 ? round2(macdLine[macdLine.length - 1]) : null;
  const macdSignal =
    macdSigArr.length > 0 && macdSigArr[macdSigArr.length - 1] !== null
      ? round2(macdSigArr[macdSigArr.length - 1]!)
      : null;
  const macdHist =
    macd !== null && macdSignal !== null ? round2(macd - macdSignal) : null;

  let macdState: TechMacdState = 'BELOW_ZERO';
  if (macdLine.length >= 4 && macdSigArr.length >= 4) {
    const n = macdLine.length - 1;
    const h0 = macdLine[n] - (macdSigArr[n] ?? macdLine[n]);
    const h1 = macdLine[n - 1] - (macdSigArr[n - 1] ?? macdLine[n - 1]);
    const h3 = macdLine[n - 3] - (macdSigArr[n - 3] ?? macdLine[n - 3]);
    if (h0 > 0 && h3 <= 0) macdState = 'BULL_CROSS';
    else if (h0 < 0 && h3 >= 0) macdState = 'BEAR_CROSS';
    else if (macd !== null && macd > 0 && h0 >= 0) macdState = 'ABOVE_ZERO';
    else if (h0 > h1) macdState = 'RISING';
    else macdState = 'BELOW_ZERO';
  }

  // RSI Divergence (simple 15-bar price vs RSI swing check)
  let rsiDivergence: 'BULLISH' | 'BEARISH' | 'NONE' = 'NONE';
  if (bars.length >= 30 && rsi14 !== null) {
    const recentSlice = bars.slice(-15);
    const priorSlice = bars.slice(-30, -15);
    const recentLow = Math.min(...recentSlice.map((b) => b.low));
    const priorLow = Math.min(...priorSlice.map((b) => b.low));
    const recentRsiMin = Math.min(
      ...(rsiArr.slice(-15).filter((x): x is number => x !== null))
    );
    const priorRsiMin = Math.min(
      ...(rsiArr.slice(-30, -15).filter((x): x is number => x !== null))
    );
    if (recentLow < priorLow * 0.995 && recentRsiMin > priorRsiMin + 3 && rsi14 < 50) {
      rsiDivergence = 'BULLISH';
    } else {
      const recentHigh = Math.max(...recentSlice.map((b) => b.high));
      const priorHigh = Math.max(...priorSlice.map((b) => b.high));
      const recentRsiMax = Math.max(
        ...(rsiArr.slice(-15).filter((x): x is number => x !== null))
      );
      const priorRsiMax = Math.max(
        ...(rsiArr.slice(-30, -15).filter((x): x is number => x !== null))
      );
      if (recentHigh > priorHigh * 1.005 && recentRsiMax < priorRsiMax - 3 && rsi14 > 55) {
        rsiDivergence = 'BEARISH';
      }
    }
  }

  const { k: stochK, d: stochD } = calcStochastic(bars);
  const cci20 = calcCci20(bars);
  const williamsR = calcWilliamsR14(bars);
  const mfi14 = calcMfi14(bars);
  const cmf20 = calcCmf20(bars);
  const { adx: adx14, plusDi: plusDi14, minusDi: minusDi14 } = calcAdx(bars, 14);
  const { dir: supertrendDir, freshFlip: supertrendFreshFlip } = calcSupertrend(bars, 10, 3);
  const ichimokuCloud = calcIchimokuState(bars);

  // Rolling 20-day VWAP
  const last20 = bars.slice(-20);
  let pvSum = 0;
  let vSum20 = 0;
  for (const b of last20) {
    const tp = (b.high + b.low + b.close) / 3;
    pvSum += tp * b.volume;
    vSum20 += b.volume;
  }
  const vwap20 = vSum20 > 0 ? round2(pvSum / vSum20) : null;
  const aboveVwap20 = vwap20 !== null ? cmp >= vwap20 : false;

  // Bollinger Band Width & Squeeze Percentile
  let bbWidthPct: number | null = null;
  let bbSqueezePct: number | null = null;
  if (closes.length >= 35) {
    const widths: number[] = [];
    for (let i = 19; i < closes.length; i++) {
      const slice = closes.slice(i - 19, i + 1);
      const mean = slice.reduce((a, b) => a + b, 0) / 20;
      if (mean <= 0) continue;
      const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / 20;
      widths.push((4 * Math.sqrt(variance)) / mean);
    }
    if (widths.length >= 10) {
      const curW = widths[widths.length - 1];
      bbWidthPct = round2(curW * 100);
      bbSqueezePct = Math.round((widths.filter((w) => w <= curW).length / widths.length) * 100);
    }
  }

  // Volume Ratio vs 20D Avg
  const prev20Vols = bars.slice(-21, -1).map((b) => b.volume);
  const avgVol20 =
    prev20Vols.length > 0 ? prev20Vols.reduce((a, b) => a + b, 0) / prev20Vols.length : 0;
  const volRatio20d = avgVol20 > 0 ? round2(lastBar.volume / avgVol20) : null;

  // 20D & 52W High/Low Donchian Breakouts
  const prev20Bars = bars.slice(-21, -1);
  const high20d = Math.max(...prev20Bars.map((b) => b.high));
  const low20d = Math.min(...prev20Bars.map((b) => b.low));
  const high52w = Math.max(...bars.map((b) => b.high));
  const pctFrom20dHigh = high20d > 0 ? round2(((cmp - high20d) / high20d) * 100) : 0;
  const pctFrom52wHigh = high52w > 0 ? round2(((high52w - cmp) / high52w) * 100) : 0;
  const donchian20Breakout: 'HIGH_BREAK' | 'LOW_BREAK' | 'NONE' =
    cmp > high20d ? 'HIGH_BREAK' : cmp < low20d ? 'LOW_BREAK' : 'NONE';

  // EMA Stack & Golden Cross
  const goldenCross = Boolean(ema50 !== null && ema200 !== null && ema50 > ema200);
  let freshGoldenCross = false;
  if (goldenCross && lastIdx >= 10 && ema50Arr[lastIdx - 10] !== null && ema200Arr[lastIdx - 10] !== null) {
    freshGoldenCross = ema50Arr[lastIdx - 10]! <= ema200Arr[lastIdx - 10]!;
  }

  let emaStack: TechEmaStack = 'MIXED';
  if (ema20 !== null && ema50 !== null && ema200 !== null) {
    if (cmp > ema20 && ema20 > ema50 && ema50 > ema200) emaStack = 'BULL_STACK';
    else if (cmp < ema20 && ema20 < ema50 && ema50 < ema200) emaStack = 'BEAR_STACK';
    else if (cmp > ema20 && prevBar.close <= (ema20Arr[lastIdx - 1] ?? ema20)) emaStack = 'RECLAIM_20';
    else if (cmp > ema200) emaStack = 'ABOVE_200';
  } else if (ema20 !== null && ema50 !== null) {
    if (cmp > ema20 && ema20 > ema50) emaStack = 'BULL_STACK';
    else if (cmp < ema20 && ema20 < ema50) emaStack = 'BEAR_STACK';
  }

  // Trend Regime
  let trendRegime: TechnicalScanRecord['trendRegime'] = 'BASE / SQUEEZE';
  if (emaStack === 'BULL_STACK' && pctFrom52wHigh <= 10) trendRegime = 'STAGE 2 UPTREND';
  else if (bbSqueezePct !== null && bbSqueezePct <= 25 && (ema200 === null || cmp >= ema200))
    trendRegime = 'BREAKOUT WATCH';
  else if (ema200 !== null && cmp > ema200 && ema20 !== null && cmp < ema20)
    trendRegime = 'PULLBACK IN UPTREND';
  else if (emaStack === 'BEAR_STACK' || (ema200 !== null && cmp < ema200 && ema50 !== null && cmp < ema50))
    trendRegime = 'DISTRIBUTION / DOWNTREND';

  // Pattern Detection
  const patterns: string[] = [];
  if (bbSqueezePct !== null && bbSqueezePct <= 22) patterns.push('BB_SQUEEZE');
  if (donchian20Breakout === 'HIGH_BREAK') patterns.push('DONCHIAN_20H');
  if (pctFrom52wHigh <= 5) patterns.push('NEAR_52W_HIGH');
  if (volRatio20d !== null && volRatio20d >= 1.6 && lastBar.close > prevBar.close) {
    patterns.push('VOL_SPIKE');
  }
  // Pocket Pivot: Up day volume > highest down-day volume of prior 10 sessions
  const prior10 = bars.slice(-11, -1);
  const maxDownVol = Math.max(
    0,
    ...prior10.filter((b) => b.close < b.open).map((b) => b.volume)
  );
  if (
    lastBar.close > prevBar.close &&
    lastBar.volume > maxDownVol &&
    maxDownVol > 0 &&
    (ema50 === null || cmp >= ema50 * 0.98)
  ) {
    patterns.push('POCKET_PIVOT');
  }
  // NR7: Narrowest daily range of last 7 sessions
  const last7Ranges = bars.slice(-7).map((b) => b.high - b.low);
  if (last7Ranges.length === 7 && last7Ranges[6] <= Math.min(...last7Ranges.slice(0, 6))) {
    patterns.push('NR7');
  }
  // Bullish / Bearish Engulfing
  if (
    prevBar.close < prevBar.open &&
    lastBar.close > lastBar.open &&
    lastBar.open <= prevBar.close &&
    lastBar.close >= prevBar.open
  ) {
    patterns.push('BULL_ENGULF');
  } else if (
    prevBar.close > prevBar.open &&
    lastBar.close < lastBar.open &&
    lastBar.open >= prevBar.close &&
    lastBar.close <= prevBar.open
  ) {
    patterns.push('BEAR_ENGULF');
  }
  // Volume Dry-Up Pullback
  if (
    ema200 !== null &&
    cmp > ema200 &&
    lastBar.close < prevBar.close &&
    volRatio20d !== null &&
    volRatio20d <= 0.65
  ) {
    patterns.push('VOL_DRY_PULLBACK');
  }
  if (supertrendFreshFlip === 'BULL_FLIP') patterns.push('FRESH_SUPERTREND');
  if (macdState === 'BULL_CROSS') patterns.push('MACD_BULL_CROSS');
  if (rsiDivergence === 'BULLISH') patterns.push('RSI_BULL_DIV');
  if (rsiDivergence === 'BEARISH') patterns.push('RSI_BEAR_DIV');
  if (freshGoldenCross) patterns.push('GOLDEN_CROSS');

  // Relative Alpha vs Nifty 50 (1M & 3M)
  const stockRet1m =
    bars.length >= 22 && bars[bars.length - 22].close > 0
      ? ((cmp - bars[bars.length - 22].close) / bars[bars.length - 22].close) * 100
      : null;
  const stockRet3m =
    bars.length >= 64 && bars[bars.length - 64].close > 0
      ? ((cmp - bars[bars.length - 64].close) / bars[bars.length - 64].close) * 100
      : null;
  const alpha1mVsNifty =
    stockRet1m !== null && niftyRet.ret1m !== null ? round2(stockRet1m - niftyRet.ret1m) : null;
  const alpha3mVsNifty =
    stockRet3m !== null && niftyRet.ret3m !== null ? round2(stockRet3m - niftyRet.ret3m) : null;

  // TradingView-Style Composite Technical Rating (-100 to +100)
  let maVotes = 0;
  let maTotal = 0;
  const voteMa = (cond: boolean | null) => {
    if (cond === null) return;
    maTotal++;
    maVotes += cond ? 1 : -1;
  };
  voteMa(cmp >= sma20);
  voteMa(ema20 !== null ? cmp >= ema20 : null);
  voteMa(ema50 !== null ? cmp >= ema50 : null);
  voteMa(ema200 !== null ? cmp >= ema200 : null);
  voteMa(vwap20 !== null ? aboveVwap20 : null);
  voteMa(supertrendDir === 'BULLISH');
  voteMa(ichimokuCloud === 'ABOVE_CLOUD' ? true : ichimokuCloud === 'BELOW_CLOUD' ? false : null);
  const maScore = maTotal > 0 ? Math.round((maVotes / maTotal) * 100) : 0;

  let oscVotes = 0;
  let oscTotal = 0;
  if (rsi14 !== null) {
    oscTotal++;
    if (rsi14 >= 52 && rsi14 <= 72) oscVotes += 1;
    else if (rsi14 < 32) oscVotes += 1; // oversold bounce signal
    else if (rsi14 > 78 || (rsi14 < 45 && rsi14 >= 32)) oscVotes -= 1;
  }
  if (macdHist !== null) {
    oscTotal++;
    oscVotes += macdHist > 0 ? 1 : -1;
  }
  if (stochK !== null && stochD !== null) {
    oscTotal++;
    if (stochK > stochD && stochK < 80) oscVotes += 1;
    else if (stochK < stochD && stochK > 20) oscVotes -= 1;
  }
  if (cci20 !== null) {
    oscTotal++;
    if (cci20 > 50 && cci20 < 200) oscVotes += 1;
    else if (cci20 < -100) oscVotes -= 1;
  }
  if (cmf20 !== null) {
    oscTotal++;
    oscVotes += cmf20 > 0.03 ? 1 : cmf20 < -0.03 ? -1 : 0;
  }
  if (adx14 !== null && plusDi14 !== null && minusDi14 !== null && adx14 >= 18) {
    oscTotal++;
    oscVotes += plusDi14 > minusDi14 ? 1 : -1;
  }
  const oscScore = oscTotal > 0 ? Math.round((oscVotes / oscTotal) * 100) : 0;
  const techScore = Math.round(maScore * 0.6 + oscScore * 0.4);

  const techRating: TechRating =
    techScore >= 55
      ? 'STRONG BUY'
      : techScore >= 18
      ? 'BUY'
      : techScore <= -55
      ? 'STRONG SELL'
      : techScore <= -18
      ? 'SELL'
      : 'NEUTRAL';

  const structuralPatterns = summarizeStructuralPatterns(detectStructuralChartPatterns(bars));
  for (const sp of structuralPatterns) {
    if (!patterns.includes(sp.patternType)) {
      patterns.push(sp.patternType);
    }
  }

  return {
    ticker: ticker.toUpperCase(),
    lastClose: round2(cmp),
    techRating,
    techScore,
    maScore,
    oscScore,
    rsi14,
    rsiDivergence,
    macd,
    macdSignal,
    macdHist,
    macdState,
    stochK,
    stochD,
    cci20,
    williamsR,
    mfi14,
    cmf20,
    ema20,
    ema50,
    ema200,
    sma20,
    emaStack,
    goldenCross,
    freshGoldenCross,
    adx14,
    plusDi14,
    minusDi14,
    supertrendDir,
    supertrendFreshFlip,
    ichimokuCloud,
    vwap20,
    aboveVwap20,
    atr14,
    atrPct,
    bbWidthPct,
    bbSqueezePct,
    volRatio20d,
    pctFrom20dHigh,
    pctFrom52wHigh,
    donchian20Breakout,
    trendRegime,
    alpha1mVsNifty,
    alpha3mVsNifty,
    patterns,
    structuralPatterns,
    updatedAtIso: new Date().toISOString(),
  };
}

export async function runTechnicalScanBatch(
  tickers: string[],
  forceRefresh = false
): Promise<{
  records: Record<string, TechnicalScanRecord>;
  scannedCount: number;
  cachedCount: number;
}> {
  hydrateDiskCache();
  const unique = Array.from(
    new Set(
      tickers
        .map((t) => t.trim().toUpperCase())
        .filter((t) => t.length > 0 && t.length <= 24)
    )
  ).slice(0, 260);

  const records: Record<string, TechnicalScanRecord> = {};
  const toFetch: string[] = [];
  const now = Date.now();
  let cachedCount = 0;

  for (const sym of unique) {
    const hit = techCache.get(sym);
    if (!forceRefresh && hit && now - hit.fetchedAt < TECH_TTL_MS) {
      records[sym] = hit.record;
      cachedCount++;
    } else {
      toFetch.push(sym);
    }
  }

  if (toFetch.length > 0) {
    const niftyRet = await getNiftyPeriodReturns();
    let idx = 0;
    const workers = Array.from(
      { length: Math.min(MAX_CONCURRENCY, toFetch.length) },
      async () => {
        while (idx < toFetch.length) {
          const sym = toFetch[idx++];
          try {
            const bars = await fetchDailyBarsYahoo(`${sym}.NS`);
            const rec = computeTechnicalRecordFromBars(sym, bars, niftyRet);
            if (rec) {
              records[sym] = rec;
              techCache.set(sym, { fetchedAt: Date.now(), record: rec });
            }
          } catch {
            // skip transient failure for individual ticker
          }
        }
      }
    );
    await Promise.all(workers);
    flushDiskCache();
  }

  return {
    records,
    scannedCount: Object.keys(records).length,
    cachedCount,
  };
}
