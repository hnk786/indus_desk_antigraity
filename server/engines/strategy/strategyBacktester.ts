import { isIndexTicker, isNiftyFnoTicker } from '../../../src/data/nseUniverses.ts';
import type {
  CalendarEvent,
  ChartOhlcvBar,
  InstitutionalDeal,
  Reg30Disclosure,
  RrgQuadrant,
  StockMfOwnership,
  StockRecord,
  TechnicalScanRecord,
} from '../../../src/types/market.ts';
import type {
  ExitReasonCode,
  IndicatorSnapshot,
  MarketTick,
  NiftyRegimeGate,
  Position,
  PositionLegState,
  Signal,
  StrategyConfig,
  StrategyEquityPoint,
  StrategyPerformanceSummary,
  StrategyRegime,
  StrategySegment,
  StrategyTradeRecord,
  TradeLedgerMode,
} from '../../../src/types/strategy.ts';
import {
  buildIndicatorSnapshotFromTerminal,
  computeCprAndPivots,
  computeHullMa,
  computeObvDiagnostics,
  computeParabolicSar,
  computeTtmSqueeze,
  computeWilderRsi,
} from './indicatorExtensions.ts';
import { evaluatePositionExit } from './riskExitEngine.ts';
import { evaluateStrategy } from './strategyEvaluator.ts';

// =============================================================================
// FAST O(N) ROLLING INDICATOR BUILDER (COMPUTED ONCE PER SYMBOL ACROSS STRATEGIES)
// =============================================================================

function rollingEma(values: number[], period: number): Array<number | null> {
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

function rollingSma(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function rollingAtrAdx(
  bars: ChartOhlcvBar[],
  period = 14
): {
  atr: Array<number | null>;
  adx: Array<number | null>;
  plusDi: Array<number | null>;
  minusDi: Array<number | null>;
} {
  const n = bars.length;
  const atr: Array<number | null> = new Array(n).fill(null);
  const adx: Array<number | null> = new Array(n).fill(null);
  const plusDi: Array<number | null> = new Array(n).fill(null);
  const minusDi: Array<number | null> = new Array(n).fill(null);
  if (n <= period + 2) return { atr, adx, plusDi, minusDi };

  const tr: number[] = new Array(n).fill(0);
  const pdm: number[] = new Array(n).fill(0);
  const mdm: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const h = bars[i].high;
    const l = bars[i].low;
    const pc = bars[i - 1].close;
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    const up = h - bars[i - 1].high;
    const dn = bars[i - 1].low - l;
    pdm[i] = up > dn && up > 0 ? up : 0;
    mdm[i] = dn > up && dn > 0 ? dn : 0;
  }

  let sTr = 0;
  let sPdm = 0;
  let sMdm = 0;
  for (let i = 1; i <= period; i++) {
    sTr += tr[i];
    sPdm += pdm[i];
    sMdm += mdm[i];
  }

  const dx: number[] = new Array(n).fill(0);
  for (let i = period; i < n; i++) {
    if (i > period) {
      sTr = sTr - sTr / period + tr[i];
      sPdm = sPdm - sPdm / period + pdm[i];
      sMdm = sMdm - sMdm / period + mdm[i];
    }
    const a = sTr / period;
    atr[i] = a;
    const pdi = a > 0 ? (sPdm / sTr) * 100 : 0;
    const mdi = a > 0 ? (sMdm / sTr) * 100 : 0;
    plusDi[i] = pdi;
    minusDi[i] = mdi;
    const denom = pdi + mdi;
    dx[i] = denom > 0 ? (Math.abs(pdi - mdi) / denom) * 100 : 0;
  }

  let adxVal = 0;
  for (let i = period; i < period * 2 && i < n; i++) adxVal += dx[i];
  if (period * 2 < n) {
    adxVal /= period;
    adx[period * 2 - 1] = adxVal;
    for (let i = period * 2; i < n; i++) {
      adxVal = (adxVal * (period - 1) + dx[i]) / period;
      adx[i] = adxVal;
    }
  }
  return { atr, adx, plusDi, minusDi };
}

function rollingSupertrend(
  bars: ChartOhlcvBar[],
  atr: Array<number | null>,
  mult = 3
): Array<'BULLISH' | 'BEARISH'> {
  const n = bars.length;
  const out: Array<'BULLISH' | 'BEARISH'> = new Array(n).fill('BULLISH');
  let upper = 0;
  let lower = 0;
  let dir: 'BULLISH' | 'BEARISH' = 'BULLISH';

  for (let i = 0; i < n; i++) {
    const a = atr[i];
    if (a === null) {
      out[i] = i > 0 && bars[i].close < bars[0].close ? 'BEARISH' : 'BULLISH';
      continue;
    }
    const hl2 = (bars[i].high + bars[i].low) / 2;
    const basicUpper = hl2 + mult * a;
    const basicLower = hl2 - mult * a;

    upper =
      i === 0 || basicUpper < upper || bars[i - 1].close > upper ? basicUpper : upper;
    lower =
      i === 0 || basicLower > lower || bars[i - 1].close < lower ? basicLower : lower;

    if (dir === 'BULLISH' && bars[i].close < lower) dir = 'BEARISH';
    else if (dir === 'BEARISH' && bars[i].close > upper) dir = 'BULLISH';
    out[i] = dir;
  }
  return out;
}

export function buildSyntheticStockFallback(symbol: string, lastClose: number): StockRecord {
  const upper = symbol.toUpperCase();
  return {
    ticker: upper,
    docId: `idx_${upper}`,
    name: upper,
    macroSector: 'Index',
    sector: 'Index',
    industry: 'Index',
    basicIndustry: 'Index',
    cmp: lastClose,
    change1dPct: 0,
    change1mPct: 0,
    change3mPct: 0,
    change6mPct: 0,
    high52w: lastClose * 1.05,
    low52w: lastClose * 0.85,
    marketCapCr: 0,
    trailingPe: 22,
    fwdPe: 20,
    pbRatio: 3.5,
    evEbitda: 14,
    earningsYieldPct: 4.5,
    opmPct: 20,
    roePct: 16,
    rocePct: 18,
    epsGrowthPct: 12,
    revGrowthPct: 12,
    revenueCagr3yPct: 12,
    revenueCagr5yPct: 12,
    patCagr3yPct: 12,
    epsRevisionTrendPct: 0,
    deliveryPct: 55,
    dma50: lastClose * 0.98,
    dma200: lastClose * 0.94,
    above50Dma: true,
    above200Dma: true,
    vGrade: 'C',
    gGrade: 'C',
    mGrade: 'C',
    vgmGrade: 'C',
    vgmScore: 55,
    vgmBreakdown: {
      valuePercentile: 55,
      growthPercentile: 55,
      momentumPercentile: 55,
      rawWeightedScore: 55,
      compositeScore: 55,
      vGrade: 'C',
      gGrade: 'C',
      mGrade: 'C',
      vgmGrade: 'C',
      sectorPeerCount: 1,
      valueMetrics: [],
      growthMetrics: [],
      momentumMetrics: [],
    },
    promoterHoldingPct: 0,
    promoterPledgePct: 0,
    fiiHoldingPct: 0,
    diiHoldingPct: 0,
    mfHoldingPct: 0,
    beta: 1.0,
    dividendYieldPct: 1.2,
    forensicFlags: [],
    thesisSummary: 'THEORETICAL_FALLBACK_NO_FUNDAMENTALS',
    priceHistory: [],
    priceHistory12m: [],
    forensics: {
      piotroskiScore: 7,
      beneishMScore: -2.4,
      beneishFlag: 'CLEAN',
      debtToEquity: 0.2,
      interestCoverage: 8,
      cfoToEbitdaPct: 85,
      receivableDays: 30,
      receivableDaysYoyDelta: 0,
      contingentLiabPctNetWorth: 2,
      flags: [],
    },
  };
}

export interface NiftyDateRegime {
  above50Dma: boolean;
  above200Dma: boolean;
}

export function computeIndexRegimeByDate(
  bars: ChartOhlcvBar[]
): Map<string, NiftyDateRegime> {
  const map = new Map<string, NiftyDateRegime>();
  if (bars.length < 30) return map;
  const closes = bars.map((b) => b.close);
  const sma50 = rollingSma(closes, 50);
  const sma200 = rollingSma(closes, 200);
  const ema50 = rollingEma(closes, 50);
  const ema200 = rollingEma(closes, 200);

  for (let i = 0; i < bars.length; i++) {
    const dateKey = new Date(bars[i].timestamp).toISOString().slice(0, 10);
    const ref50 = sma50[i] ?? ema50[i] ?? closes[0];
    const ref200 = sma200[i] ?? ema200[i] ?? ref50;
    map.set(dateKey, {
      above50Dma: bars[i].close >= ref50,
      above200Dma: bars[i].close >= ref200,
    });
  }
  return map;
}

export function computeIndexClosesByDate(bars: ChartOhlcvBar[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const b of bars) {
    map.set(new Date(b.timestamp).toISOString().slice(0, 10), b.close);
  }
  return map;
}

export interface RollingBarSnapshotFrame {
  barIndex: number;
  bar: ChartOhlcvBar;
  tick: MarketTick;
  snapshot: IndicatorSnapshot;
}

export function buildRollingSnapshotsForBars(input: {
  symbol: string;
  bars: ChartOhlcvBar[];
  stock: StockRecord | null;
  techScan?: TechnicalScanRecord | null;
  mfOwnership?: StockMfOwnership | null;
  deals?: InstitutionalDeal[];
  disclosures?: Reg30Disclosure[];
  calendars?: CalendarEvent[];
  sectorQuadrantMap?: Map<string, RrgQuadrant>;
  indiaVix?: number | null;
  startBarOffset?: number;
  niftyClosesByDate?: Map<string, number>;
}): {
  frames: RollingBarSnapshotFrame[];
  fullTerminalSnap: IndicatorSnapshot | null;
} {
  const {
    symbol,
    bars,
    stock,
    techScan = null,
    mfOwnership = null,
    deals = [],
    disclosures = [],
    calendars = [],
    sectorQuadrantMap,
    indiaVix = 14.5,
    startBarOffset,
    niftyClosesByDate,
  } = input;

  if (bars.length < 25) {
    return { frames: [], fullTerminalSnap: null };
  }

  const upper = symbol.toUpperCase();
  const baseStock = stock ?? buildSyntheticStockFallback(upper, bars[bars.length - 1].close);
  const n = bars.length;
  const closes = bars.map((b) => b.close);
  const vols = bars.map((b) => b.volume || 1);

  const ema5 = rollingEma(closes, 5);
  const ema9 = rollingEma(closes, 9);
  const ema20 = rollingEma(closes, 20);
  const ema21 = rollingEma(closes, 21);
  const ema50 = rollingEma(closes, 50);
  const ema200 = rollingEma(closes, 200);
  const sma50 = rollingSma(closes, 50);
  const sma200 = rollingSma(closes, 200);
  const ema12 = rollingEma(closes, 12);
  const ema26 = rollingEma(closes, 26);
  const macdLine = ema12.map((v, idx) =>
    v !== null && ema26[idx] !== null ? v - (ema26[idx] as number) : null
  );
  const validMacd = macdLine.map((v) => v ?? 0);
  const macdSignal = rollingEma(validMacd, 9);
  const macdHistSeries: Array<number | null> = macdLine.map((v, idx) =>
    v !== null && macdSignal[idx] !== null ? Number((v - (macdSignal[idx] as number)).toFixed(3)) : null
  );
  const volSma20 = rollingSma(vols, 20);
  const { atr, adx, plusDi, minusDi } = rollingAtrAdx(bars, 14);
  const stDirs = rollingSupertrend(bars, atr, 3);

  // Prefix sums for O(1) anchored VWAP from rolling 52W low/high
  const prefPV = new Float64Array(n);
  const prefV = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const typ = (bars[i].high + bars[i].low + bars[i].close) / 3;
    const vol = Math.max(1, bars[i].volume || 1);
    prefPV[i] = (i > 0 ? prefPV[i - 1] : 0) + typ * vol;
    prefV[i] = (i > 0 ? prefV[i - 1] : 0) + vol;
  }

  // Rolling 20D/60D log-return realized volatility & synthetic time-varying IV/VRP proxy
  const logRet = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    logRet[i] = Math.log(Math.max(0.01, closes[i]) / Math.max(0.01, closes[i - 1]));
  }
  const hv20Series: number[] = new Array(n).fill(18);
  const hv60Series: number[] = new Array(n).fill(18);
  for (let i = 1; i < n; i++) {
    const w20 = Math.min(20, i);
    let m20 = 0;
    for (let k = i - w20 + 1; k <= i; k++) m20 += logRet[k];
    m20 /= w20;
    let v20 = 0;
    for (let k = i - w20 + 1; k <= i; k++) v20 += (logRet[k] - m20) ** 2;
    hv20Series[i] = Math.max(8, Math.sqrt(v20 / Math.max(1, w20 - 1)) * Math.sqrt(252) * 100);

    const w60 = Math.min(60, i);
    let m60 = 0;
    for (let k = i - w60 + 1; k <= i; k++) m60 += logRet[k];
    m60 /= w60;
    let v60 = 0;
    for (let k = i - w60 + 1; k <= i; k++) v60 += (logRet[k] - m60) ** 2;
    hv60Series[i] = Math.max(8, Math.sqrt(v60 / Math.max(1, w60 - 1)) * Math.sqrt(252) * 100);
  }

  // Precompute rolling Stoch %K, %D (3-bar SMA), CCI20, Wilder RSI14, and BB width%
  const stochKSeries: number[] = new Array(n).fill(50);
  const stochDSeries: number[] = new Array(n).fill(50);
  const cci20Series: number[] = new Array(n).fill(0);
  const rsi14Series: Array<number | null> = new Array(n).fill(null);
  const prevBbWidthPct: number[] = new Array(n).fill(99);

  // Rolling Wilder RSI14 in O(N)
  if (n > 14) {
    let g = 0;
    let l = 0;
    for (let k = 1; k <= 14; k++) {
      const diff = closes[k] - closes[k - 1];
      if (diff >= 0) g += diff;
      else l -= diff;
    }
    let avgG = g / 14;
    let avgL = l / 14;
    rsi14Series[14] = avgL === 0 ? 100 : Number((100 - 100 / (1 + avgG / avgL)).toFixed(2));
    for (let k = 15; k < n; k++) {
      const diff = closes[k] - closes[k - 1];
      avgG = (avgG * 13 + (diff > 0 ? diff : 0)) / 14;
      avgL = (avgL * 13 + (diff < 0 ? -diff : 0)) / 14;
      rsi14Series[k] = avgL === 0 ? 100 : avgG === 0 ? 0 : Number((100 - 100 / (1 + avgG / avgL)).toFixed(2));
    }
  }

  for (let i = 0; i < n; i++) {
    const stStart = Math.max(0, i - 13);
    let stHi = -Infinity;
    let stLo = Infinity;
    for (let k = stStart; k <= i; k++) {
      if (bars[k].high > stHi) stHi = bars[k].high;
      if (bars[k].low < stLo) stLo = bars[k].low;
    }
    stochKSeries[i] = stHi > stLo ? ((bars[i].close - stLo) / (stHi - stLo)) * 100 : 50;
    const d0 = stochKSeries[i];
    const d1 = stochKSeries[Math.max(0, i - 1)];
    const d2 = stochKSeries[Math.max(0, i - 2)];
    stochDSeries[i] = (d0 + d1 + d2) / 3;

    if (i >= 19) {
      let cSum = 0;
      for (let k = i - 19; k <= i; k++) cSum += closes[k];
      const cMean = cSum / 20;
      let cVar = 0;
      for (let k = i - 19; k <= i; k++) cVar += (closes[k] - cMean) ** 2;
      const std = Math.sqrt(cVar / 20);
      prevBbWidthPct[i] = cMean > 0 ? ((4 * std) / cMean) * 100 : 99;

      let typMean = 0;
      for (let k = i - 19; k <= i; k++) {
        typMean += (bars[k].high + bars[k].low + bars[k].close) / 3;
      }
      typMean /= 20;
      let mDev = 0;
      for (let k = i - 19; k <= i; k++) {
        const typ = (bars[k].high + bars[k].low + bars[k].close) / 3;
        mDev += Math.abs(typ - typMean);
      }
      mDev /= 20;
      const curTyp = (bars[i].high + bars[i].low + bars[i].close) / 3;
      cci20Series[i] = mDev > 0 ? (curTyp - typMean) / (0.015 * mDev) : 0;
    }
  }

  // Rolling Ichimoku 9 / 26 / 52 Span series
  const spanASeries: number[] = new Array(n).fill(closes[0]);
  const spanBSeries: number[] = new Array(n).fill(closes[0]);
  const tenkanSeries: number[] = new Array(n).fill(closes[0]);
  const kijunSeries: number[] = new Array(n).fill(closes[0]);
  for (let i = 0; i < n; i++) {
    const hLo9 = (p: number) => {
      let hi = -Infinity;
      let lo = Infinity;
      for (let k = Math.max(0, i - p + 1); k <= i; k++) {
        if (bars[k].high > hi) hi = bars[k].high;
        if (bars[k].low < lo) lo = bars[k].low;
      }
      return (hi + lo) / 2;
    };
    tenkanSeries[i] = hLo9(9);
    kijunSeries[i] = hLo9(26);
    spanASeries[i] = (tenkanSeries[i] + kijunSeries[i]) / 2;
    spanBSeries[i] = hLo9(52);
  }

  // Relative strength spread vs Nifty 50 (if benchmark dates provided) or self Z-score fallback
  const relSpreadSeries: number[] = new Array(n).fill(0);
  if (niftyClosesByDate && niftyClosesByDate.size > 0) {
    for (let i = 20; i < n; i++) {
      const dNow = new Date(bars[i].timestamp).toISOString().slice(0, 10);
      const dPrev = new Date(bars[i - 20].timestamp).toISOString().slice(0, 10);
      const nNow = niftyClosesByDate.get(dNow);
      const nPrev = niftyClosesByDate.get(dPrev);
      if (nNow && nPrev && nPrev > 0 && closes[i - 20] > 0) {
        const sRet = (closes[i] - closes[i - 20]) / closes[i - 20];
        const nRet = (nNow - nPrev) / nPrev;
        relSpreadSeries[i] = sRet - nRet;
      }
    }
  }

  const latestBar = bars[n - 1];
  const latestTick: MarketTick = {
    symbol: upper,
    timestampIso: new Date(latestBar.timestamp).toISOString(),
    open: latestBar.open,
    high: latestBar.high,
    low: latestBar.low,
    close: latestBar.close,
    volume: latestBar.volume,
    indiaVix: indiaVix ?? 14.5,
  };

  const fullTerminalSnap = buildIndicatorSnapshotFromTerminal({
    stock: baseStock,
    tick: latestTick,
    bars,
    techScan,
    mfOwnership,
    deals,
    disclosures,
    calendars,
    sectorQuadrantMap,
    indiaVix: indiaVix ?? 14.5,
    referenceTimestampIso: latestTick.timestampIso,
  });

  if (isIndexTicker(upper)) {
    fullTerminalSnap.isIndex = true;
    fullTerminalSnap.isFnoEligible = true;
  } else {
    fullTerminalSnap.isFnoEligible = isNiftyFnoTicker(upper);
  }

  const startIdx = Math.max(25, startBarOffset ?? 25);
  const frames: RollingBarSnapshotFrame[] = [];

  for (let i = startIdx; i < n; i++) {
    const b = bars[i];
    const barIso = new Date(b.timestamp).toISOString();
    const barDate = barIso.slice(0, 10);
    const closeSlice = closes.slice(Math.max(0, i - 60), i + 1);
    const barSlice = bars.slice(Math.max(0, i - 60), i + 1);

    const hull = computeHullMa(closeSlice, 21);
    const rsi2 = computeWilderRsi(closeSlice, 2);
    const rsi14 = rsi14Series[i];
    const sar = computeParabolicSar(barSlice);
    const obv = computeObvDiagnostics(barSlice);
    const ttm = computeTtmSqueeze(barSlice);
    const cpr = computeCprAndPivots(barSlice);

    let pv = 0;
    let pvVol = 0;
    let cmfSum = 0;
    let hi20 = -Infinity;
    let lo20 = Infinity;
    for (let k = Math.max(0, i - 19); k <= i; k++) {
      const bk = bars[k];
      const typ = (bk.high + bk.low + bk.close) / 3;
      const vk = Math.max(1, bk.volume || 1);
      pv += typ * vk;
      pvVol += vk;
      const hl = Math.max(0.01, bk.high - bk.low);
      const mfm = (bk.close - bk.low - (bk.high - bk.close)) / hl;
      cmfSum += mfm * vk;
      if (k < i) {
        if (bk.high > hi20) hi20 = bk.high;
        if (bk.low < lo20) lo20 = bk.low;
      }
    }
    const vwap20 = pvVol > 0 ? pv / pvVol : b.close;
    const cmf20 = pvVol > 0 ? cmfSum / pvVol : 0;
    const donchian20Breakout =
      b.close > hi20 ? 'HIGH_BREAK' : b.close < lo20 ? 'LOW_BREAK' : 'NONE';

    const wWindow = prevBbWidthPct.slice(Math.max(20, i - 59), i + 1);
    const curWidth = prevBbWidthPct[i];
    const bbSqueezePercentile =
      wWindow.length > 0
        ? Math.round((wWindow.filter((w) => w <= curWidth).length / wWindow.length) * 100)
        : 50;

    const stochK = stochKSeries[i];
    const stochD = stochDSeries[i];
    const cci20 = cci20Series[i];
    const prevCci20 = i > 0 ? cci20Series[i - 1] : cci20;

    let posMf = 0;
    let negMf = 0;
    for (let k = Math.max(1, i - 13); k <= i; k++) {
      const typNow = (bars[k].high + bars[k].low + bars[k].close) / 3;
      const typPrev = (bars[k - 1].high + bars[k - 1].low + bars[k - 1].close) / 3;
      const mf = typNow * Math.max(1, bars[k].volume || 1);
      if (typNow >= typPrev) posMf += mf;
      else negMf += mf;
    }
    const mfi14 = negMf === 0 ? 100 : 100 - 100 / (1 + posMf / negMf);

    const prevSt = i > 0 ? stDirs[i - 1] : stDirs[i];
    const curSt = stDirs[i];
    const supertrendFreshFlip =
      prevSt === 'BEARISH' && curSt === 'BULLISH'
        ? 'BULL_FLIP'
        : prevSt === 'BULLISH' && curSt === 'BEARISH'
        ? 'BEAR_FLIP'
        : 'NONE';

    const curE20 = ema20[i];
    const curE50 = ema50[i] ?? sma50[i];
    const curE200 = ema200[i] ?? sma200[i] ?? curE50;
    const emaStack: IndicatorSnapshot['emaStack'] =
      curE20 && curE50 && curE200
        ? b.close > curE20 && curE20 > curE50 && curE50 > curE200
          ? 'BULLISH'
          : b.close < curE20 && curE20 < curE50
          ? 'BEARISH'
          : 'MIXED'
        : 'MIXED';

    const macdHist = macdHistSeries[i];
    const macdPrevHist = i > 0 ? macdHistSeries[i - 1] : null;
    const a14 = atr[i];

    // True rolling 252-bar (52W) High, Anchored VWAPs via O(1) prefix sums
    const look52Start = Math.max(0, i - 251);
    let hi252 = -Infinity;
    let hiIdx252 = i;
    let loIdx252 = i;
    let lo252 = Infinity;
    for (let k = look52Start; k <= i; k++) {
      if (bars[k].high > hi252) {
        hi252 = bars[k].high;
        hiIdx252 = k;
      }
      if (bars[k].low < lo252) {
        lo252 = bars[k].low;
        loIdx252 = k;
      }
    }
    const pctFrom52wHigh =
      hi252 > 0 ? Number((((hi252 - b.close) / hi252) * 100).toFixed(2)) : 0;
    const lowDenom = prefV[i] - (loIdx252 > 0 ? prefV[loIdx252 - 1] : 0);
    const avwap52wLow =
      lowDenom > 0
        ? Number(((prefPV[i] - (loIdx252 > 0 ? prefPV[loIdx252 - 1] : 0)) / lowDenom).toFixed(2))
        : b.close;
    const highDenom = prefV[i] - (hiIdx252 > 0 ? prefV[hiIdx252 - 1] : 0);
    const avwap52wHigh =
      highDenom > 0
        ? Number(((prefPV[i] - (hiIdx252 > 0 ? prefPV[hiIdx252 - 1] : 0)) / highDenom).toFixed(2))
        : b.close;

    // Rolling Ichimoku cloud & Tenkan/Kijun
    const cloudIdx = Math.max(0, i - 26);
    const spanA = spanASeries[cloudIdx];
    const spanB = spanBSeries[cloudIdx];
    const cloudTop = Math.max(spanA, spanB);
    const cloudBot = Math.min(spanA, spanB);
    const ichimokuCloud: IndicatorSnapshot['ichimokuCloud'] =
      b.close > cloudTop ? 'ABOVE_CLOUD' : b.close < cloudBot ? 'BELOW_CLOUD' : 'IN_CLOUD';
    const tenkanAboveKijun = tenkanSeries[i] > kijunSeries[i];

    // Rolling 60-bar Volume Profile (POC, VAH, VAL, nearSupport, nearResistance)
    let vpMin = Infinity;
    let vpMax = -Infinity;
    for (const sb of barSlice) {
      if (sb.low < vpMin) vpMin = sb.low;
      if (sb.high > vpMax) vpMax = sb.high;
    }
    let vpPoc = b.close;
    let vpVah = b.high;
    let vpVal = b.low;
    if (vpMax > vpMin) {
      const bins = 12;
      const binSize = (vpMax - vpMin) / bins;
      const binVol = new Float64Array(bins);
      let totalVpVol = 0;
      for (const sb of barSlice) {
        const mid = (sb.high + sb.low + sb.close) / 3;
        const bIdx = Math.min(bins - 1, Math.max(0, Math.floor((mid - vpMin) / binSize)));
        const v = Math.max(1, sb.volume || 1);
        binVol[bIdx] += v;
        totalVpVol += v;
      }
      let pocIdx = 0;
      for (let bi = 1; bi < bins; bi++) {
        if (binVol[bi] > binVol[pocIdx]) pocIdx = bi;
      }
      vpPoc = Number((vpMin + (pocIdx + 0.5) * binSize).toFixed(2));
      let loBi = pocIdx;
      let hiBi = pocIdx;
      let accVol = binVol[pocIdx];
      while (accVol < totalVpVol * 0.7 && (loBi > 0 || hiBi < bins - 1)) {
        const upVol = hiBi < bins - 1 ? binVol[hiBi + 1] : -1;
        const dnVol = loBi > 0 ? binVol[loBi - 1] : -1;
        if (upVol >= dnVol && hiBi < bins - 1) {
          hiBi++;
          accVol += binVol[hiBi];
        } else if (loBi > 0) {
          loBi--;
          accVol += binVol[loBi];
        } else break;
      }
      vpVal = Number((vpMin + loBi * binSize).toFixed(2));
      vpVah = Number((vpMin + (hiBi + 1) * binSize).toFixed(2));
    }
    const nearSupport =
      b.low <= Math.max(lo20, vpVal) * 1.015 || b.close <= vpVal * 1.02;
    const nearResistance =
      b.high >= Math.min(hi20, vpVah) * 0.985 || b.close >= vpVah * 0.98;

    // Rolling HV20%, IV Rank / IV-HV Spread (time-varying empirical volatility risk premium)
    const hv20Pct = Number(hv20Series[i].toFixed(2));
    const hvWin = hv20Series.slice(look52Start, i + 1);
    const hvBelow = hvWin.filter((x) => x <= hv20Series[i]).length;
    const hvRankPct = Math.round((hvBelow / Math.max(1, hvWin.length)) * 100);
    const downStress = curE20 && b.close < curE20 ? 2.4 : 0.8;
    const impliedVol = Number(
      (hv20Series[i] * 0.65 + hv60Series[i] * 0.35 + downStress + (indiaVix ?? 14.5) * 0.1).toFixed(2)
    );
    const ivRank = Math.max(5, Math.min(96, Math.round(hvRankPct * 0.75 + (b.close < (curE20 ?? b.close) ? 18 : 6))));
    const ivMinusHvSpread = Number((impliedVol - hv20Pct).toFixed(2));

    // Rolling RSI Divergence (last 5 bars vs prior 10 bars)
    let rsiDivergence: IndicatorSnapshot['rsiDivergence'] = 'NONE';
    if (i >= 18 && rsi14 !== null) {
      let recHi = -Infinity;
      let recLo = Infinity;
      let recRsiHi = -Infinity;
      let recRsiLo = Infinity;
      let prevHi = -Infinity;
      let prevLo = Infinity;
      let prevRsiHi = -Infinity;
      let prevRsiLo = Infinity;
      for (let k = i - 4; k <= i; k++) {
        if (bars[k].high > recHi) recHi = bars[k].high;
        if (bars[k].low < recLo) recLo = bars[k].low;
        const rk = rsi14Series[k];
        if (rk !== null) {
          if (rk > recRsiHi) recRsiHi = rk;
          if (rk < recRsiLo) recRsiLo = rk;
        }
      }
      for (let k = i - 14; k <= i - 5; k++) {
        if (bars[k].high > prevHi) prevHi = bars[k].high;
        if (bars[k].low < prevLo) prevLo = bars[k].low;
        const rk = rsi14Series[k];
        if (rk !== null) {
          if (rk > prevRsiHi) prevRsiHi = rk;
          if (rk < prevRsiLo) prevRsiLo = rk;
        }
      }
      if (recHi > prevHi * 1.002 && recRsiHi < prevRsiHi - 2.5) {
        rsiDivergence = 'BEARISH';
      } else if (recLo < prevLo * 0.998 && recRsiLo > prevRsiLo + 2.5) {
        rsiDivergence = 'BULLISH';
      }
    }

    // Rolling Relative Spread Z-score (stock 20D return vs Nifty 20D return, fallback self mean-rev)
    let pairSpreadZScore = 0;
    if (i >= 60) {
      const series = niftyClosesByDate && niftyClosesByDate.size > 0
        ? relSpreadSeries.slice(i - 59, i + 1)
        : closes.slice(i - 59, i + 1);
      const mean = series.reduce((a, v) => a + v, 0) / series.length;
      const sd = Math.sqrt(series.reduce((a, v) => a + (v - mean) ** 2, 0) / series.length);
      const cur = niftyClosesByDate && niftyClosesByDate.size > 0 ? relSpreadSeries[i] : b.close;
      if (sd > 1e-6) {
        // Positive Z means quality stock lagged benchmark (buy strong vs weak) or overextended
        pairSpreadZScore = Number((Math.abs(mean - cur) / sd).toFixed(2));
      }
    }

    // Rolling bar-by-bar technical confluence (blended with VGM if present)
    let techConfluence = 45;
    if (curE50 && b.close > curE50) techConfluence += 12;
    if (curE200 && b.close > curE200) techConfluence += 10;
    if (curE20 && b.close > curE20) techConfluence += 8;
    if ((rsi14 ?? 50) >= 52 && (rsi14 ?? 50) <= 72) techConfluence += 8;
    if ((macdHist ?? 0) > 0) techConfluence += 7;
    if (obv.obvSlope3d !== null && obv.obvSlope3d > 0.3) techConfluence += 6;
    if ((adx[i] ?? 0) >= 22) techConfluence += 4;
    const vgmBoost = fullTerminalSnap.compositeVgm ? Math.round((fullTerminalSnap.compositeVgm - 50) * 0.25) : 0;
    const confluenceScore = Math.max(10, Math.min(99, techConfluence + vgmBoost));

    // Rolling bar-by-bar 4-Horizon Momentum scores (no lookahead)
    const ret5 = i >= 5 && closes[i - 5] > 0 ? ((b.close - closes[i - 5]) / closes[i - 5]) * 100 : 0;
    const ret10 = i >= 10 && closes[i - 10] > 0 ? ((b.close - closes[i - 10]) / closes[i - 10]) * 100 : ret5;
    const ret20 = i >= 20 && closes[i - 20] > 0 ? ((b.close - closes[i - 20]) / closes[i - 20]) * 100 : ret10;
    const ret60 = i >= 60 && closes[i - 60] > 0 ? ((b.close - closes[i - 60]) / closes[i - 60]) * 100 : ret20;
    const ret126 = i >= 126 && closes[i - 126] > 0 ? ((b.close - closes[i - 126]) / closes[i - 126]) * 100 : ret60;
    const pos52w = hi252 > lo252 ? ((b.close - lo252) / (hi252 - lo252)) * 100 : 50;
    const d200Ext = curE200 && curE200 > 0 ? ((b.close - curE200) / curE200) * 100 : 0;
    const d50Ext = curE50 && curE50 > 0 ? ((b.close - curE50) / curE50) * 100 : 0;
    const e20Ext = curE20 && curE20 > 0 ? ((b.close - curE20) / curE20) * 100 : 0;
    const rollLt = Math.max(0, Math.min(100, Math.round(50 + ret126 * 0.9 + d200Ext * 0.7 + (pos52w - 50) * 0.45)));
    const rollMt = Math.max(0, Math.min(100, Math.round(50 + ret60 * 1.1 + ret20 * 1.2 + d50Ext * 0.9)));
    const rsiRollAdj = rsi14 !== null ? (rsi14 <= 70 ? (rsi14 - 50) * 0.9 : (70 - 50) * 0.9 - (rsi14 - 70) * 0.8) : 0;
    const rollSw = Math.max(0, Math.min(100, Math.round(50 + ret10 * 2.1 + ret5 * 2.2 + e20Ext * 1.6 + rsiRollAdj)));
    const barRange = b.high > b.low ? ((b.close - b.low) / (b.high - b.low)) * 100 : 50;
    const openDrive = b.open > 0 ? ((b.close - b.open) / b.open) * 100 : 0;
    const rollId = Math.max(0, Math.min(100, Math.round(barRange * 0.55 + (50 + openDrive * 12) * 0.45)));
    const rollAlign: IndicatorSnapshot['momentumAlignment'] =
      rollLt >= 70 && rollMt >= 70 && rollSw >= 70
        ? 'ALL_HORIZON_LEADER'
        : rollLt >= 65 && rollMt >= 60 && rollSw < 45
        ? 'PULLBACK_IN_UPTREND'
        : rollLt < 45 && (rollSw >= 65 || (rollMt >= 60 && rollSw >= 55))
        ? 'EARLY_TURNAROUND'
        : rollSw >= 80 && rollLt >= 60 && ((rsi14 ?? 50) >= 75 || rollId >= 85)
        ? 'OVEREXTENDED_CLIMAX'
        : rollLt < 35 && rollMt < 35 && rollSw < 40
        ? 'DOWNTREND_WEAKNESS'
        : 'MIXED_DRIFT';

    const snapshot: IndicatorSnapshot = {
      ...fullTerminalSnap,
      timestampIso: barIso,
      close: b.close,
      open: b.open,
      high: b.high,
      low: b.low,
      volume: b.volume,
      ema5: ema5[i] !== null ? Number((ema5[i] as number).toFixed(2)) : fullTerminalSnap.ema5,
      ema9: ema9[i] !== null ? Number((ema9[i] as number).toFixed(2)) : fullTerminalSnap.ema9,
      ema20: curE20 !== null ? Number(curE20.toFixed(2)) : fullTerminalSnap.ema20,
      ema21: ema21[i] !== null ? Number((ema21[i] as number).toFixed(2)) : fullTerminalSnap.ema21,
      ema50: curE50 !== null ? Number(curE50.toFixed(2)) : fullTerminalSnap.ema50,
      ema200: curE200 !== null ? Number(curE200.toFixed(2)) : fullTerminalSnap.ema200,
      hullMa21: hull.value,
      hullSlope: hull.slope,
      emaStack,
      above50Dma: curE50 !== null ? b.close > curE50 : fullTerminalSnap.above50Dma,
      above200Dma: curE200 !== null ? b.close > curE200 : fullTerminalSnap.above200Dma,
      supertrendDir: curSt,
      supertrendFreshFlip,
      sarDirection: sar.direction,
      sarFlip: sar.flip,
      tenkanAboveKijun,
      ichimokuCloud,
      adx14: adx[i] !== null ? Number((adx[i] as number).toFixed(2)) : fullTerminalSnap.adx14,
      plusDi14: plusDi[i] !== null ? Number((plusDi[i] as number).toFixed(2)) : fullTerminalSnap.plusDi14,
      minusDi14: minusDi[i] !== null ? Number((minusDi[i] as number).toFixed(2)) : fullTerminalSnap.minusDi14,
      rsi2,
      rsi14: rsi14 ?? fullTerminalSnap.rsi14,
      rsiDivergence,
      macdHist,
      macdPrevHist,
      stochK: Number(stochK.toFixed(2)),
      stochD: Number(stochD.toFixed(2)),
      cci20: Number(cci20.toFixed(2)),
      prevCci20: Number(prevCci20.toFixed(2)),
      mfi14: Number(mfi14.toFixed(2)),
      cmf20: Number(cmf20.toFixed(3)),
      ttmSqueezeOn: ttm.on,
      ttmSqueezeFired: ttm.fired,
      ttmMomentum: ttm.momentum,
      atr14: a14 !== null ? Number(a14.toFixed(2)) : fullTerminalSnap.atr14,
      atrPct:
        a14 !== null && b.close > 0 ? Number(((a14 / b.close) * 100).toFixed(2)) : fullTerminalSnap.atrPct,
      hv20Pct,
      ivRank,
      ivPercentile: ivRank,
      ivMinusHvSpread,
      bbSqueezePercentile,
      donchian20Breakout,
      orbBreakout: donchian20Breakout,
      pctFrom52wHigh,
      volRatio20d:
        volSma20[i] && (volSma20[i] as number) > 0
          ? Number(((b.volume || 1) / (volSma20[i] as number)).toFixed(2))
          : fullTerminalSnap.volRatio20d,
      obvSlope3d: obv.obvSlope3d,
      obvDivergence: obv.obvDivergence,
      vwap20: Number(vwap20.toFixed(2)),
      aboveVwap20: b.close > vwap20,
      avwap52wLow,
      avwap52wHigh,
      cprWidthPct: cpr.cprWidthPct,
      isNarrowCpr: cpr.isNarrowCpr,
      cprPosition: cpr.cprPosition,
      pivotP: cpr.pivotP,
      pivotR1: cpr.pivotR1,
      pivotS1: cpr.pivotS1,
      vpPoc,
      vpVah,
      vpVal,
      nearSupport,
      nearResistance,
      confluenceScore,
      mLongTermScore: rollLt,
      mMediumTermScore: rollMt,
      mSwingScore: rollSw,
      mIntradayScore: rollId,
      momentumAlignment: rollAlign,
      pairSpreadZScore,
      pairWeakestPeer: fullTerminalSnap.pairWeakestPeer ?? (barDate ? 'NIFTY 50' : 'NIFTY 50'),
      daysToEarningsOrReg30: fullTerminalSnap.daysToEarningsOrReg30 ?? 30,
    };

    frames.push({
      barIndex: i,
      bar: b,
      tick: {
        symbol: upper,
        timestampIso: barIso,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
        indiaVix: indiaVix ?? 14.5,
      },
      snapshot,
    });
  }

  return { frames, fullTerminalSnap };
}

// =============================================================================
// REALISTIC NSE TRANSACTION CHARGES + R:R + BAR-BY-BAR TRADE SIMULATOR
// =============================================================================

/**
 * Estimates total round-trip NSE brokerage, STT, exchange fees, stamp duty & GST in INR.
 * Equity CNC ~0.12% one-way / ~0.24% round-trip; Equity Intraday & F&O ~0.06% round-trip.
 */
export function computeTransactionChargesInr(
  segment: StrategySegment,
  product: StrategyConfig['product'],
  allocatedCapitalInr: number
): number {
  const rate =
    segment === 'FNO'
      ? 0.00065 // F&O brokerage + STT on sell side + exchange txn + SEBI + GST
      : product === 'MIS'
      ? 0.00075
      : 0.0022; // CNC STT 0.1% each side + stamp + exchange + GST
  return Number(Math.max(20, allocatedCapitalInr * rate).toFixed(2));
}

function isCreditLikeStrategy(strategy: StrategyConfig): boolean {
  return (
    Boolean(strategy.riskRules.isCreditStrategy) ||
    (strategy.regime === 'NON_DIRECTIONAL' && strategy.instrumentType === 'OPT')
  );
}

function adaptStrategyForDailyBars(strategy: StrategyConfig): StrategyConfig {
  if (strategy.exitRules.maxHoldingDays > 1 && !strategy.exitRules.intradaySquareOffIst) {
    return strategy;
  }
  return {
    ...strategy,
    exitRules: {
      ...strategy.exitRules,
      intradaySquareOffIst: undefined,
      maxHoldingDays: strategy.exitRules.maxHoldingDays === 1 ? 4 : strategy.exitRules.maxHoldingDays,
    },
  };
}

function resolveBacktestSpotLevels(
  strategy: StrategyConfig,
  signal: Signal,
  snapshot: IndicatorSnapshot
): {
  stopLossPrice: number;
  targetPrice: number;
  plannedRiskReward: number;
  optionLeverage: number;
} {
  const entry = signal.entryPrice;
  const creditLike = isCreditLikeStrategy(strategy);
  const isOptDebit =
    strategy.instrumentType === 'OPT' &&
    !creditLike &&
    strategy.regime !== 'NON_DIRECTIONAL';

  // For single-leg option buys, translate premium % riskRules (e.g. 30% SL / 55% Target)
  // into realistic underlying spot moves via ~4.0x option delta leverage so spot bars exit cleanly.
  const optionLeverage = isOptDebit ? 4.0 : 1;

  if (creditLike) {
    const atr = snapshot.atr14 && snapshot.atr14 > 0 ? snapshot.atr14 : entry * 0.018;
    // Directional credit spreads put short strike ~1.8 ATR away; Iron Condors/Strangles ~2.1 ATR wings
    const wingMult = strategy.regime === 'NON_DIRECTIONAL' ? 2.1 : 1.8;
    const wingSpan = Math.max(atr * wingMult, entry * 0.032);
    const stopLossPrice = Number((entry - wingSpan).toFixed(2));
    const targetPrice = Number((entry + wingSpan).toFixed(2));
    const rr = strategy.riskRules.targetPct / Math.max(0.5, strategy.riskRules.stopLossPct);
    return {
      stopLossPrice,
      targetPrice,
      plannedRiskReward: Number(rr.toFixed(2)),
      optionLeverage: 1,
    };
  }

  let sl = signal.suggestedStopLoss;
  let tgt = signal.suggestedTarget;

  if (isOptDebit) {
    const spotSlPct = Math.min(0.11, strategy.riskRules.stopLossPct / 100 / optionLeverage);
    const spotTgtPct = Math.min(0.22, strategy.riskRules.targetPct / 100 / optionLeverage);
    if (strategy.regime === 'BEARISH') {
      sl = Number((entry * (1 + spotSlPct)).toFixed(2));
      tgt = Number((entry * (1 - spotTgtPct)).toFixed(2));
    } else {
      sl = Number((entry * (1 - spotSlPct)).toFixed(2));
      tgt = Number((entry * (1 + spotTgtPct)).toFixed(2));
    }
  }

  const riskDist = Math.abs(entry - sl);
  const rewardDist = Math.abs(tgt - entry);
  const rr =
    riskDist > 0.01
      ? rewardDist / riskDist
      : strategy.riskRules.targetPct / Math.max(0.5, strategy.riskRules.stopLossPct);

  return {
    stopLossPrice: sl,
    targetPrice: tgt,
    plannedRiskReward: Number(rr.toFixed(2)),
    optionLeverage,
  };
}

interface ActiveSimTrade {
  tradeId: string;
  signal: Signal;
  entryFrameIdx: number;
  entryTimeIso: string;
  entryTimestampMs: number;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  plannedRiskReward: number;
  optionLeverage: number;
  allocatedCapitalInr: number;
  initialRiskInr: number;
  position: Position;
  mfePct: number;
  maePct: number;
  isCreditLike: boolean;
  accruedCreditPct: number;
  entryNiftyAbove50Dma?: boolean;
  entryNiftyAbove200Dma?: boolean;
}

export function simulateStrategiesOnSymbolBars(input: {
  strategies: StrategyConfig[];
  symbol: string;
  bars: ChartOhlcvBar[];
  stock: StockRecord | null;
  techScan?: TechnicalScanRecord | null;
  mfOwnership?: StockMfOwnership | null;
  deals?: InstitutionalDeal[];
  disclosures?: Reg30Disclosure[];
  calendars?: CalendarEvent[];
  sectorQuadrantMap?: Map<string, RrgQuadrant>;
  indiaVix?: number | null;
  capitalPerTradeInr?: number;
  mode?: TradeLedgerMode;
  startBarOffset?: number;
  maxTradesPerStrategy?: number;
  closeOpenTradesAtEnd?: boolean;
  niftyRegimeByDate?: Map<string, NiftyDateRegime>;
  niftyClosesByDate?: Map<string, number>;
}): {
  tradesByStrategy: Map<string, StrategyTradeRecord[]>;
  latestSignalByStrategy: Map<string, Signal | null>;
} {
  const {
    strategies,
    symbol,
    bars,
    stock,
    techScan = null,
    mfOwnership = null,
    deals = [],
    disclosures = [],
    calendars = [],
    sectorQuadrantMap,
    indiaVix = 14.5,
    capitalPerTradeInr = 100_000,
    mode = 'BACKTEST',
    startBarOffset,
    maxTradesPerStrategy = 80,
    closeOpenTradesAtEnd = false,
    niftyRegimeByDate,
    niftyClosesByDate,
  } = input;

  const tradesByStrategy = new Map<string, StrategyTradeRecord[]>();
  const latestSignalByStrategy = new Map<string, Signal | null>();
  for (const s of strategies) {
    tradesByStrategy.set(s.id, []);
    latestSignalByStrategy.set(s.id, null);
  }

  const { frames } = buildRollingSnapshotsForBars({
    symbol,
    bars,
    stock,
    techScan,
    mfOwnership,
    deals,
    disclosures,
    calendars,
    sectorQuadrantMap,
    indiaVix,
    startBarOffset,
    niftyClosesByDate,
  });

  if (frames.length === 0) {
    return { tradesByStrategy, latestSignalByStrategy };
  }

  const upper = symbol.toUpperCase();

  for (const strategy of strategies) {
    const simStrategy = adaptStrategyForDailyBars(strategy);
    const recorded: StrategyTradeRecord[] = [];
    let openSim: ActiveSimTrade | null = null;
    let lastExitIdx = -10;

    for (let fIdx = 0; fIdx < frames.length; fIdx++) {
      const frame = frames[fIdx];
      const { bar, tick, snapshot } = frame;

      // 1. Check active trade exits FIRST on each bar (intrabar SL-before-Target tiebreaker)
      if (openSim) {
        const entry = openSim.entryPrice;
        let exitReason: ExitReasonCode | null = null;
        let exitDetail = '';
        let exitSpotPrice = bar.close;
        let returnPct = 0;

        if (openSim.isCreditLike) {
          const lowWing = Math.min(openSim.stopLossPrice, openSim.targetPrice);
          const highWing = Math.max(openSim.stopLossPrice, openSim.targetPrice);
          const breached =
            simStrategy.regime === 'BULLISH'
              ? bar.low <= lowWing
              : simStrategy.regime === 'BEARISH'
              ? bar.high >= highWing
              : bar.low <= lowWing || bar.high >= highWing;
          const daysHeld = Math.max(
            1,
            Math.round((bar.timestamp - openSim.entryTimestampMs) / 86_400_000)
          );
          const dailyTheta =
            simStrategy.riskRules.targetPct / Math.max(5, simStrategy.exitRules.maxHoldingDays * 0.85);
          // NSE spread/condor net credit is ~8.5% of blocked ₹1L margin
          const CREDIT_MARGIN_SCALE = 0.085;

          if (breached) {
            exitReason = 'STOP_LOSS_HIT';
            exitSpotPrice =
              simStrategy.regime === 'BULLISH'
                ? lowWing
                : simStrategy.regime === 'BEARISH'
                ? highWing
                : bar.low <= lowWing
                ? lowWing
                : highWing;
            returnPct = Number((-simStrategy.riskRules.stopLossPct * CREDIT_MARGIN_SCALE).toFixed(2));
            exitDetail = `Spread wing [${lowWing.toFixed(1)}..${highWing.toFixed(1)}] breached at ₹${exitSpotPrice.toFixed(1)}`;
          } else {
            openSim.accruedCreditPct = Math.min(
              simStrategy.riskRules.targetPct,
              daysHeld * dailyTheta
            );
            const creditCapturedPct = openSim.accruedCreditPct;
            returnPct = Number((creditCapturedPct * CREDIT_MARGIN_SCALE).toFixed(2));
            if (creditCapturedPct >= simStrategy.riskRules.targetPct) {
              exitReason = 'PROFIT_TARGET_HIT';
              exitSpotPrice = bar.close;
              exitDetail = `Credit/range target captured (${creditCapturedPct.toFixed(1)}% of credit >= ${simStrategy.riskRules.targetPct}%)`;
            } else if (daysHeld >= simStrategy.exitRules.maxHoldingDays) {
              exitReason = 'MAX_HOLDING_DAYS_EXCEEDED';
              exitSpotPrice = bar.close;
              exitDetail = `Max hold ${simStrategy.exitRules.maxHoldingDays}d reached (+${creditCapturedPct.toFixed(1)}% of credit)`;
            }
          }

          openSim.mfePct = Math.max(openSim.mfePct, returnPct);
          openSim.maePct = Math.min(openSim.maePct, returnPct);
          openSim.position.highWaterMarkPnlPct = Math.max(
            openSim.position.highWaterMarkPnlPct,
            returnPct
          );
        } else {
          // Directional BULLISH, BEARISH, or Equity Range/Defensive LONG trades
          const isLong = simStrategy.regime !== 'BEARISH';
          const favPct = isLong
            ? ((bar.high - entry) / entry) * 100 * openSim.optionLeverage
            : ((entry - bar.low) / entry) * 100 * openSim.optionLeverage;
          const advPct = isLong
            ? ((bar.low - entry) / entry) * 100 * openSim.optionLeverage
            : ((entry - bar.high) / entry) * 100 * openSim.optionLeverage;
          openSim.mfePct = Math.max(openSim.mfePct, favPct);
          openSim.maePct = Math.min(openSim.maePct, advPct);

          // Conservative intrabar tiebreaker: SL checked BEFORE Target
          const slTouched = isLong
            ? bar.low <= openSim.stopLossPrice
            : bar.high >= openSim.stopLossPrice;
          const tgtTouched = isLong
            ? bar.high >= openSim.targetPrice
            : bar.low <= openSim.targetPrice;

          if (slTouched) {
            exitReason = 'STOP_LOSS_HIT';
            exitSpotPrice = isLong
              ? Math.min(bar.open, openSim.stopLossPrice)
              : Math.max(bar.open, openSim.stopLossPrice);
            exitDetail = `Intrabar SL ₹${openSim.stopLossPrice.toFixed(1)} hit (exit ₹${exitSpotPrice.toFixed(1)})`;
          } else if (tgtTouched) {
            exitReason = 'PROFIT_TARGET_HIT';
            exitSpotPrice = isLong
              ? Math.max(bar.open, openSim.targetPrice)
              : Math.min(bar.open, openSim.targetPrice);
            exitDetail = `Target ₹${openSim.targetPrice.toFixed(1)} hit (exit ₹${exitSpotPrice.toFixed(1)})`;
          } else {
            const moveFactor = (bar.close - entry) / entry;
            const spotLegPrice = Number(
              Math.max(
                0.05,
                entry * (1 + moveFactor * openSim.optionLeverage)
              ).toFixed(2)
            );
            const syntheticPos: Position = {
              ...openSim.position,
              legs: [
                {
                  legId: 'sim_leg',
                  symbol: upper,
                  side: isLong ? 'BUY' : 'SELL',
                  instrument: 'EQ',
                  quantity: Math.max(1, Math.round(openSim.allocatedCapitalInr / entry)),
                  entryPrice: entry,
                  currentPrice: spotLegPrice,
                },
              ],
            };
            const exitCheck = evaluatePositionExit({
              position: syntheticPos,
              strategy: simStrategy,
              tick,
              snapshot,
              accountEquityInr: 1_000_000,
            });
            openSim.position.highWaterMarkPnlPct = exitCheck.updatedHighWaterMarkPnlPct;
            if (exitCheck.shouldExit) {
              exitReason = exitCheck.reason;
              exitDetail = exitCheck.detail;
              exitSpotPrice = bar.close;
            }
          }

          if (exitReason) {
            const rawMovePct = isLong
              ? ((exitSpotPrice - entry) / entry) * 100
              : ((entry - exitSpotPrice) / entry) * 100;
            returnPct = Number(
              Math.max(-95, Math.min(simStrategy.riskRules.targetPct * 1.5, rawMovePct * openSim.optionLeverage)).toFixed(2)
            );
          } else {
            const curMovePct = isLong
              ? ((bar.close - entry) / entry) * 100
              : ((entry - bar.close) / entry) * 100;
            returnPct = Number((curMovePct * openSim.optionLeverage).toFixed(2));
          }
        }

        const isLastFrame = fIdx === frames.length - 1;
        if (exitReason || (isLastFrame && closeOpenTradesAtEnd)) {
          const finalReason: ExitReasonCode = exitReason ?? 'MAX_HOLDING_DAYS_EXCEEDED';
          const finalDetail = exitReason
            ? exitDetail
            : 'Marked closed at end of backtest lookback window';
          const grossPnlInr = Number(((openSim.allocatedCapitalInr * returnPct) / 100).toFixed(2));
          const chargesInr = computeTransactionChargesInr(
            strategy.segment,
            strategy.product,
            openSim.allocatedCapitalInr
          );
          const netPnlInr = Number((grossPnlInr - chargesInr).toFixed(2));
          const netPnlPct = Number(
            ((netPnlInr / Math.max(1, openSim.allocatedCapitalInr)) * 100).toFixed(2)
          );
          const realizedR = Number(
            (netPnlInr / Math.max(1, openSim.initialRiskInr)).toFixed(2)
          );
          const holdingBars = Math.max(1, fIdx - openSim.entryFrameIdx);
          const holdingDays = Math.max(
            1,
            Math.round((bar.timestamp - openSim.entryTimestampMs) / 86_400_000)
          );

          recorded.push({
            tradeId: openSim.tradeId,
            mode,
            strategyId: strategy.id,
            strategyName: strategy.name,
            segment: strategy.segment,
            regime: strategy.regime,
            instrumentType: strategy.instrumentType,
            symbol: upper,
            direction: openSim.signal.direction,
            lots: openSim.signal.legs[0]?.lots ?? 1,
            lotSize: openSim.signal.legs[0]?.lotSize ?? 1,
            quantity: Math.max(1, Math.round(openSim.allocatedCapitalInr / entry)),
            allocatedCapitalInr: openSim.allocatedCapitalInr,
            isCreditStrategy: openSim.isCreditLike,
            entryTimeIso: openSim.entryTimeIso,
            entryTimestampMs: openSim.entryTimestampMs,
            entryPrice: entry,
            stopLossPrice: openSim.stopLossPrice,
            targetPrice: openSim.targetPrice,
            initialRiskInr: openSim.initialRiskInr,
            plannedRiskReward: openSim.plannedRiskReward,
            exitTimeIso: new Date(bar.timestamp).toISOString(),
            exitTimestampMs: bar.timestamp,
            exitPrice: Number(exitSpotPrice.toFixed(2)),
            exitReason: finalReason,
            exitDetail: finalDetail,
            status: 'CLOSED',
            currentPrice: Number(exitSpotPrice.toFixed(2)),
            highWaterMarkPnlPct: openSim.position.highWaterMarkPnlPct,
            mfePct: Number(openSim.mfePct.toFixed(2)),
            maePct: Number(openSim.maePct.toFixed(2)),
            holdingBars,
            holdingDays,
            grossPnlInr,
            estimatedChargesInr: chargesInr,
            netPnlInr,
            netPnlPct,
            realizedRMultiple: realizedR,
            resolvedLegs: openSim.position.legs,
            matchedReasons: openSim.signal.matchedReasons,
            confidenceScore: openSim.signal.confidenceScore,
            entryNiftyAbove50Dma: openSim.entryNiftyAbove50Dma,
            entryNiftyAbove200Dma: openSim.entryNiftyAbove200Dma,
          });
          openSim = null;
          lastExitIdx = fIdx;
          if (recorded.length >= maxTradesPerStrategy) break;
        } else if (isLastFrame) {
          const grossPnlInr = Number(((openSim.allocatedCapitalInr * returnPct) / 100).toFixed(2));
          const estHalfCharge = Number(
            (
              computeTransactionChargesInr(
                strategy.segment,
                strategy.product,
                openSim.allocatedCapitalInr
              ) * 0.5
            ).toFixed(2)
          );
          const netPnlInr = Number((grossPnlInr - estHalfCharge).toFixed(2));
          const netPnlPct = Number(
            ((netPnlInr / Math.max(1, openSim.allocatedCapitalInr)) * 100).toFixed(2)
          );
          const realizedR = Number(
            (netPnlInr / Math.max(1, openSim.initialRiskInr)).toFixed(2)
          );
          const holdingBars = Math.max(1, fIdx - openSim.entryFrameIdx);
          const holdingDays = Math.max(
            0,
            Math.round((bar.timestamp - openSim.entryTimestampMs) / 86_400_000)
          );

          recorded.push({
            tradeId: openSim.tradeId,
            mode,
            strategyId: strategy.id,
            strategyName: strategy.name,
            segment: strategy.segment,
            regime: strategy.regime,
            instrumentType: strategy.instrumentType,
            symbol: upper,
            direction: openSim.signal.direction,
            lots: openSim.signal.legs[0]?.lots ?? 1,
            lotSize: openSim.signal.legs[0]?.lotSize ?? 1,
            quantity: Math.max(1, Math.round(openSim.allocatedCapitalInr / entry)),
            allocatedCapitalInr: openSim.allocatedCapitalInr,
            isCreditStrategy: openSim.isCreditLike,
            entryTimeIso: openSim.entryTimeIso,
            entryTimestampMs: openSim.entryTimestampMs,
            entryPrice: entry,
            stopLossPrice: openSim.stopLossPrice,
            targetPrice: openSim.targetPrice,
            initialRiskInr: openSim.initialRiskInr,
            plannedRiskReward: openSim.plannedRiskReward,
            exitReason: 'OPEN',
            exitDetail: 'Position still active on latest bar',
            status: 'OPEN',
            currentPrice: Number(bar.close.toFixed(2)),
            highWaterMarkPnlPct: openSim.position.highWaterMarkPnlPct,
            mfePct: Number(openSim.mfePct.toFixed(2)),
            maePct: Number(openSim.maePct.toFixed(2)),
            holdingBars,
            holdingDays,
            grossPnlInr,
            estimatedChargesInr: estHalfCharge,
            netPnlInr,
            netPnlPct,
            realizedRMultiple: realizedR,
            resolvedLegs: openSim.position.legs,
            matchedReasons: openSim.signal.matchedReasons,
            confidenceScore: openSim.signal.confidenceScore,
            entryNiftyAbove50Dma: openSim.entryNiftyAbove50Dma,
            entryNiftyAbove200Dma: openSim.entryNiftyAbove200Dma,
          });
          openSim = null;
        }
      }

      // 2. If no active trade (and >= 2 bars cooldown after last exit), check entry trigger
      if (!openSim && fIdx - lastExitIdx >= 2) {
        const res = evaluateStrategy(strategy, tick, snapshot, 1_000_000);
        if (fIdx === frames.length - 1) {
          latestSignalByStrategy.set(strategy.id, res.matched ? res.signal : null);
        }
        if (res.matched && res.signal) {
          const sig = res.signal;
          const levels = resolveBacktestSpotLevels(strategy, sig, snapshot);
          const riskPct = Math.max(0.5, strategy.riskRules.stopLossPct);
          const initialRiskInr = Number(((capitalPerTradeInr * riskPct) / 100).toFixed(2));
          const entryDateKey = new Date(bar.timestamp).toISOString().slice(0, 10);
          const idxRegime = niftyRegimeByDate?.get(entryDateKey);

          const legs: PositionLegState[] = sig.legs.map((l) => ({
            legId: l.legId,
            symbol: l.symbol,
            side: l.side,
            instrument: l.instrument,
            quantity: l.quantity,
            entryPrice: l.estimatedPrice,
            currentPrice: l.estimatedPrice,
            strike: l.strike,
            expiryDate: l.expiryDate,
          }));

          const pos: Position = {
            positionId: `sim_${strategy.id}_${upper}_${bar.timestamp}`,
            strategyId: strategy.id,
            symbol: upper,
            segment: strategy.segment,
            regime: strategy.regime,
            openedAtIso: new Date(bar.timestamp).toISOString(),
            allocatedCapital: capitalPerTradeInr,
            legs,
            highWaterMarkPnlPct: 0,
            stopLossPrice: levels.stopLossPrice,
            targetPrice: levels.targetPrice,
            status: 'OPEN',
          };

          openSim = {
            tradeId: `${mode.toLowerCase()}_${strategy.id}_${upper}_${bar.timestamp}`,
            signal: {
              ...sig,
              suggestedStopLoss: levels.stopLossPrice,
              suggestedTarget: levels.targetPrice,
            },
            entryFrameIdx: fIdx,
            entryTimeIso: new Date(bar.timestamp).toISOString(),
            entryTimestampMs: bar.timestamp,
            entryPrice: Number(sig.entryPrice.toFixed(2)),
            stopLossPrice: levels.stopLossPrice,
            targetPrice: levels.targetPrice,
            plannedRiskReward: levels.plannedRiskReward,
            optionLeverage: levels.optionLeverage,
            allocatedCapitalInr: capitalPerTradeInr,
            initialRiskInr,
            position: pos,
            mfePct: 0,
            maePct: 0,
            isCreditLike: isCreditLikeStrategy(strategy),
            accruedCreditPct: 0,
            entryNiftyAbove50Dma: idxRegime?.above50Dma,
            entryNiftyAbove200Dma: idxRegime?.above200Dma,
          };

          if (fIdx === frames.length - 1) {
            recorded.push({
              tradeId: openSim.tradeId,
              mode,
              strategyId: strategy.id,
              strategyName: strategy.name,
              segment: strategy.segment,
              regime: strategy.regime,
              instrumentType: strategy.instrumentType,
              symbol: upper,
              direction: sig.direction,
              lots: sig.legs[0]?.lots ?? 1,
              lotSize: sig.legs[0]?.lotSize ?? 1,
              quantity: Math.max(1, Math.round(capitalPerTradeInr / Math.max(0.01, sig.entryPrice))),
              allocatedCapitalInr: capitalPerTradeInr,
              isCreditStrategy: openSim.isCreditLike,
              entryTimeIso: openSim.entryTimeIso,
              entryTimestampMs: openSim.entryTimestampMs,
              entryPrice: openSim.entryPrice,
              stopLossPrice: openSim.stopLossPrice,
              targetPrice: openSim.targetPrice,
              initialRiskInr,
              plannedRiskReward: openSim.plannedRiskReward,
              exitReason: 'OPEN',
              exitDetail: 'Fresh trigger on latest bar',
              status: 'OPEN',
              currentPrice: openSim.entryPrice,
              highWaterMarkPnlPct: 0,
              mfePct: 0,
              maePct: 0,
              holdingBars: 0,
              holdingDays: 0,
              grossPnlInr: 0,
              estimatedChargesInr: 0,
              netPnlInr: 0,
              netPnlPct: 0,
              realizedRMultiple: 0,
              resolvedLegs: legs,
              matchedReasons: sig.matchedReasons,
              confidenceScore: sig.confidenceScore,
              entryNiftyAbove50Dma: idxRegime?.above50Dma,
              entryNiftyAbove200Dma: idxRegime?.above200Dma,
            });
            openSim = null;
          }
        }
      }
    }

    tradesByStrategy.set(strategy.id, recorded);
  }

  return { tradesByStrategy, latestSignalByStrategy };
}

// =============================================================================
// PORTFOLIO SLOT ALLOCATOR + NIFTY 50 REGIME FILTER
// =============================================================================

export interface PortfolioAllocationOptions {
  regime?: StrategyRegime;
  maxConcurrentPositions?: number | null; // null/undefined/<=0 = Uncapped (Raw Edge)
  niftyRegimeGate?: NiftyRegimeGate;
}

export function computePeakConcurrentPositions(trades: StrategyTradeRecord[]): number {
  if (trades.length === 0) return 0;
  const events: Array<{ ts: number; delta: number }> = [];
  for (const t of trades) {
    events.push({ ts: t.entryTimestampMs, delta: 1 });
    events.push({
      ts: t.exitTimestampMs ?? Number.MAX_SAFE_INTEGER,
      delta: -1,
    });
  }
  // Exits (-1) processed before same-timestamp entries (+1)
  events.sort((a, b) => (a.ts !== b.ts ? a.ts - b.ts : a.delta - b.delta));
  let cur = 0;
  let peak = 0;
  for (const ev of events) {
    cur += ev.delta;
    if (cur > peak) peak = cur;
  }
  return peak;
}

export function filterAndAllocatePortfolioTrades(
  trades: StrategyTradeRecord[],
  options: PortfolioAllocationOptions = {}
): {
  allocatedTrades: StrategyTradeRecord[];
  rawSignalCount: number;
  gatedSignalCount: number;
  peakConcurrent: number;
} {
  const { maxConcurrentPositions = null, niftyRegimeGate = 'OFF' } = options;
  const rawSignalCount = trades.length;

  // 1. Apply Nifty 50 Regime Filter when requested
  const gated = trades.filter((t) => {
    if (niftyRegimeGate === 'OFF') return true;
    const stratRegime = options.regime ?? t.regime;
    if (stratRegime === 'NON_DIRECTIONAL') return true;

    const flag =
      niftyRegimeGate === 'NIFTY_200DMA'
        ? t.entryNiftyAbove200Dma
        : t.entryNiftyAbove50Dma;
    // Fail-open when Nifty benchmark tag is absent (e.g. unit test without index series)
    if (flag === undefined) return true;
    if (stratRegime === 'BULLISH') return flag === true;
    return flag === false;
  });

  const gatedSignalCount = gated.length;
  if (!maxConcurrentPositions || maxConcurrentPositions <= 0) {
    return {
      allocatedTrades: gated,
      rawSignalCount,
      gatedSignalCount,
      peakConcurrent: computePeakConcurrentPositions(gated),
    };
  }

  // 2. Chronological slot allocator prioritizing highest signal confidence on ties
  const sorted = [...gated].sort((a, b) => {
    if (a.entryTimestampMs !== b.entryTimestampMs) {
      return a.entryTimestampMs - b.entryTimestampMs;
    }
    const confDiff = (b.confidenceScore ?? 60) - (a.confidenceScore ?? 60);
    if (confDiff !== 0) return confDiff;
    return a.symbol.localeCompare(b.symbol);
  });

  const activeExits: number[] = [];
  const allocatedTrades: StrategyTradeRecord[] = [];

  for (const t of sorted) {
    for (let i = activeExits.length - 1; i >= 0; i--) {
      if (activeExits[i] <= t.entryTimestampMs) {
        activeExits.splice(i, 1);
      }
    }
    if (activeExits.length < maxConcurrentPositions) {
      activeExits.push(t.exitTimestampMs ?? Number.MAX_SAFE_INTEGER);
      allocatedTrades.push(t);
    }
  }

  return {
    allocatedTrades,
    rawSignalCount,
    gatedSignalCount,
    peakConcurrent: computePeakConcurrentPositions(allocatedTrades),
  };
}

// =============================================================================
// STRATEGY PERFORMANCE AGGREGATOR (WIN RATE, TARGET/SL HITS, R:R, SHARPE & SORTINO)
// =============================================================================

export function aggregateStrategyPerformance(
  strategy: StrategyConfig,
  trades: StrategyTradeRecord[],
  startingCapitalInr = 1_000_000
): {
  summary: StrategyPerformanceSummary;
  equityCurve: StrategyEquityPoint[];
} {
  const closed = trades.filter((t) => t.status === 'CLOSED');
  const open = trades.filter((t) => t.status === 'OPEN');

  const targetHits = closed.filter((t) => t.exitReason === 'PROFIT_TARGET_HIT').length;
  const stopLossHits = closed.filter(
    (t) =>
      t.exitReason === 'STOP_LOSS_HIT' || t.exitReason === 'MAX_DAILY_LOSS_CIRCUIT_BREAKER'
  ).length;
  const trailingStopHits = closed.filter((t) => t.exitReason === 'TRAILING_STOP_HIT').length;
  const indicatorOrTimeExits = closed.filter(
    (t) =>
      t.exitReason === 'INDICATOR_EXIT_TRIGGERED' ||
      t.exitReason === 'INTRADAY_SQUAREOFF' ||
      t.exitReason === 'EXPIRY_SQUAREOFF' ||
      t.exitReason === 'MAX_HOLDING_DAYS_EXCEEDED'
  ).length;

  const winners = closed.filter((t) => t.netPnlInr > 0);
  const losers = closed.filter((t) => t.netPnlInr <= 0);

  const closedCount = closed.length;
  const winRatePct = closedCount > 0 ? (winners.length / closedCount) * 100 : 0;
  const targetHitRatePct = closedCount > 0 ? (targetHits / closedCount) * 100 : 0;
  const stopLossHitRatePct = closedCount > 0 ? (stopLossHits / closedCount) * 100 : 0;

  const avgWinPct =
    winners.length > 0
      ? winners.reduce((acc, t) => acc + t.netPnlPct, 0) / winners.length
      : 0;
  const avgLossPct =
    losers.length > 0
      ? losers.reduce((acc, t) => acc + t.netPnlPct, 0) / losers.length
      : 0;

  const grossProfitInr = winners.reduce((acc, t) => acc + t.netPnlInr, 0);
  const grossLossAbsInr = Math.abs(losers.reduce((acc, t) => acc + t.netPnlInr, 0));
  const profitFactor =
    grossLossAbsInr > 0
      ? grossProfitInr / grossLossAbsInr
      : grossProfitInr > 0
      ? 9.99
      : 0;

  const grossPnlInr = trades.reduce((acc, t) => acc + t.grossPnlInr, 0);
  const totalChargesInr = trades.reduce((acc, t) => acc + t.estimatedChargesInr, 0);
  const netPnlInr = trades.reduce((acc, t) => acc + t.netPnlInr, 0);

  const avgPlannedRiskReward =
    trades.length > 0
      ? trades.reduce((acc, t) => acc + t.plannedRiskReward, 0) / trades.length
      : strategy.riskRules.targetPct / Math.max(0.5, strategy.riskRules.stopLossPct);
  const avgRealizedRMultiple =
    closedCount > 0
      ? closed.reduce((acc, t) => acc + t.realizedRMultiple, 0) / closedCount
      : 0;

  const expectancyInr = closedCount > 0 ? closed.reduce((a, t) => a + t.netPnlInr, 0) / closedCount : 0;
  const expectancyPct = closedCount > 0 ? closed.reduce((a, t) => a + t.netPnlPct, 0) / closedCount : 0;
  const avgHoldingDays =
    closedCount > 0 ? closed.reduce((a, t) => a + t.holdingDays, 0) / closedCount : 0;

  const bestTradePct =
    trades.length > 0 ? Math.max(...trades.map((t) => t.netPnlPct)) : 0;
  const worstTradePct =
    trades.length > 0 ? Math.min(...trades.map((t) => t.netPnlPct)) : 0;

  // Build chronological equity curve by exit date (fallback entry date for open trades)
  const ordered = [...trades].sort(
    (a, b) =>
      (a.exitTimestampMs ?? a.entryTimestampMs) -
      (b.exitTimestampMs ?? b.entryTimestampMs)
  );

  const byDate = new Map<string, { ts: number; pnl: number; count: number }>();
  for (const t of ordered) {
    const ts = t.exitTimestampMs ?? t.entryTimestampMs;
    const dateKey = new Date(ts).toISOString().slice(0, 10);
    const cur = byDate.get(dateKey) ?? { ts, pnl: 0, count: 0 };
    cur.pnl += t.netPnlInr;
    cur.count += 1;
    byDate.set(dateKey, cur);
  }

  let equity = startingCapitalInr;
  let peakEquity = startingCapitalInr;
  let maxDd = 0;
  const dailyReturns: number[] = [];
  const equityCurve: StrategyEquityPoint[] = [];

  for (const [dateKey, bucket] of Array.from(byDate.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    const prevEq = equity;
    equity += bucket.pnl;
    if (prevEq > 0) dailyReturns.push(bucket.pnl / prevEq);
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
    const cumPnl = equity - startingCapitalInr;
    equityCurve.push({
      dateKey,
      timestampMs: bucket.ts,
      equityInr: Math.round(equity),
      cumulativePnlInr: Math.round(cumPnl),
      cumulativeReturnPct: Number(((cumPnl / Math.max(1, startingCapitalInr)) * 100).toFixed(2)),
      drawdownPct: Number((-dd).toFixed(2)),
      tradeCount: bucket.count,
    });
  }

  // Annualized Sharpe & Sortino Ratio of strategy overlay alpha (idle margin sits in T-bill collateral,
  // so strategy trade P&L IS the excess return over risk-free cash).
  // Downside deviation divides squared negative returns across ALL periods N (true Sortino semivariance).
  let sharpeRatio = 0;
  let sortinoRatio = 0;
  if (dailyReturns.length >= 2) {
    const firstTs = equityCurve[0]?.timestampMs ?? 0;
    const lastTs = equityCurve[equityCurve.length - 1]?.timestampMs ?? firstTs;
    const spanYears = Math.max(0.25, (lastTs - firstTs) / (365.25 * 86_400_000));
    const observedPeriodsPerYear = Math.min(
      252,
      Math.max(12, Math.round(dailyReturns.length / spanYears))
    );
    const excess = dailyReturns;
    const mean = excess.reduce((a, b) => a + b, 0) / excess.length;
    const variance =
      excess.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, excess.length - 1);
    const std = Math.sqrt(variance);

    const downSumSq = excess.reduce((acc, r) => acc + (r < 0 ? r * r : 0), 0);
    const downVar = downSumSq / excess.length;
    const downStd = Math.sqrt(downVar);

    sharpeRatio = std > 1e-6 ? (mean / std) * Math.sqrt(observedPeriodsPerYear) : 0;
    sortinoRatio =
      downStd > 1e-6
        ? (mean / downStd) * Math.sqrt(observedPeriodsPerYear)
        : mean > 0
        ? 10
        : 0;
  }

  return {
    summary: {
      strategyId: strategy.id,
      strategyName: strategy.name,
      shortName: strategy.shortName,
      segment: strategy.segment,
      regime: strategy.regime,
      timeframe: strategy.timeframe,
      totalTrades: trades.length,
      openTrades: open.length,
      closedTrades: closedCount,
      targetHits,
      stopLossHits,
      trailingStopHits,
      indicatorOrTimeExits,
      targetHitRatePct: Number(targetHitRatePct.toFixed(1)),
      stopLossHitRatePct: Number(stopLossHitRatePct.toFixed(1)),
      winRatePct: Number(winRatePct.toFixed(1)),
      avgWinPct: Number(avgWinPct.toFixed(2)),
      avgLossPct: Number(avgLossPct.toFixed(2)),
      avgPlannedRiskReward: Number(avgPlannedRiskReward.toFixed(2)),
      avgRealizedRMultiple: Number(avgRealizedRMultiple.toFixed(2)),
      profitFactor: Number(Math.min(9.99, profitFactor).toFixed(2)),
      expectancyInr: Math.round(expectancyInr),
      expectancyPct: Number(expectancyPct.toFixed(2)),
      grossPnlInr: Math.round(grossPnlInr),
      totalChargesInr: Math.round(totalChargesInr),
      netPnlInr: Math.round(netPnlInr),
      netReturnOnCapitalPct: Number(
        ((netPnlInr / Math.max(1, startingCapitalInr)) * 100).toFixed(2)
      ),
      sharpeRatio: Number(Math.max(-5, Math.min(8, sharpeRatio)).toFixed(2)),
      sortinoRatio: Number(Math.max(-5, Math.min(10, sortinoRatio)).toFixed(2)),
      maxDrawdownPct: Number(maxDd.toFixed(2)),
      avgHoldingDays: Number(avgHoldingDays.toFixed(1)),
      bestTradePct: Number(bestTradePct.toFixed(2)),
      worstTradePct: Number(worstTradePct.toFixed(2)),
      pricingBasis:
        strategy.instrumentType === 'OPT' ? 'THEORETICAL_BSM_PROXY' : 'ACTUAL_SPOT_OR_FUT',
    },
    equityCurve,
  };
}
