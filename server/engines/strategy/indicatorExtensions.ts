import { extractStockVgmFactors } from '../vgmEngine.ts';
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
import type { IndicatorSnapshot, MarketTick } from '../../../src/types/strategy.ts';
import type { ChartIntelSnapshot } from "../../../src/components/Charts/chartIntelEngine.ts";
import { isNiftyFnoTicker } from '../../../src/data/nseUniverses.ts';
import { getDisplaySector, getStockPiotroskiScore } from '../../../src/utils/stockDisplay.ts';

// =============================================================================
// PURE TECHNICAL HELPERS (CONNORS RSI-2, HULL MA, PARABOLIC SAR, OBV, CPR, TTM)
// =============================================================================

function computeEmaLast(values: number[], period: number): number | null {
  if (values.length < period || period < 1) return null;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return Number(ema.toFixed(2));
}

function computeSmaSeries(values: number[], period: number): Array<number | null> {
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

function computeWmaSeries(values: number[], period: number): Array<number | null> {
  const p = Math.max(1, Math.round(period));
  const out: Array<number | null> = new Array(values.length).fill(null);
  const denom = (p * (p + 1)) / 2;
  for (let i = p - 1; i < values.length; i++) {
    let weighted = 0;
    for (let j = 0; j < p; j++) {
      weighted += values[i - (p - 1) + j] * (j + 1);
    }
    out[i] = weighted / denom;
  }
  return out;
}

export function computeHullMa(
  closes: number[],
  period = 21
): { value: number | null; slope: 'RISING' | 'FALLING' | 'FLAT' } {
  if (closes.length < period + 6) return { value: null, slope: 'FLAT' };
  const half = Math.max(2, Math.floor(period / 2));
  const sqrtP = Math.max(2, Math.round(Math.sqrt(period)));
  const wmaHalf = computeWmaSeries(closes, half);
  const wmaFull = computeWmaSeries(closes, period);
  const raw: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    const a = wmaHalf[i];
    const b = wmaFull[i];
    if (a !== null && b !== null) raw.push(2 * a - b);
  }
  const hmaSeries = computeWmaSeries(raw, sqrtP);
  const cur = hmaSeries[hmaSeries.length - 1] ?? null;
  const prev = hmaSeries[hmaSeries.length - 3] ?? null;
  if (cur === null || prev === null) return { value: cur ? Number(cur.toFixed(2)) : null, slope: 'FLAT' };
  const diffPct = ((cur - prev) / Math.max(0.01, prev)) * 100;
  return {
    value: Number(cur.toFixed(2)),
    slope: diffPct > 0.08 ? 'RISING' : diffPct < -0.08 ? 'FALLING' : 'FLAT',
  };
}

export function computeWilderRsi(closes: number[], period: number): number | null {
  if (closes.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  if (avgGain === 0) return 0;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

export function computeParabolicSar(
  bars: ChartOhlcvBar[],
  step = 0.02,
  maxStep = 0.2
): { direction: 'BULLISH' | 'BEARISH'; flip: 'BULL_FLIP' | 'BEAR_FLIP' | 'NONE' } {
  if (bars.length < 5) return { direction: 'BULLISH', flip: 'NONE' };
  let isUp = bars[1].close >= bars[0].close;
  let sar = isUp ? bars[0].low : bars[0].high;
  let ep = isUp ? bars[1].high : bars[1].low;
  let af = step;
  let prevDir: 'BULLISH' | 'BEARISH' = isUp ? 'BULLISH' : 'BEARISH';
  let curDir: 'BULLISH' | 'BEARISH' = prevDir;

  for (let i = 1; i < bars.length; i++) {
    prevDir = curDir;
    const b = bars[i];
    sar = sar + af * (ep - sar);
    if (isUp) {
      if (b.low < sar) {
        isUp = false;
        sar = ep;
        ep = b.low;
        af = step;
      } else {
        if (b.high > ep) {
          ep = b.high;
          af = Math.min(maxStep, af + step);
        }
        sar = Math.min(sar, bars[i - 1].low, i >= 2 ? bars[i - 2].low : bars[i - 1].low);
      }
    } else {
      if (b.high > sar) {
        isUp = true;
        sar = ep;
        ep = b.high;
        af = step;
      } else {
        if (b.low < ep) {
          ep = b.low;
          af = Math.min(maxStep, af + step);
        }
        sar = Math.max(sar, bars[i - 1].high, i >= 2 ? bars[i - 2].high : bars[i - 1].high);
      }
    }
    curDir = isUp ? 'BULLISH' : 'BEARISH';
  }

  const flip =
    prevDir === 'BEARISH' && curDir === 'BULLISH'
      ? 'BULL_FLIP'
      : prevDir === 'BULLISH' && curDir === 'BEARISH'
      ? 'BEAR_FLIP'
      : 'NONE';
  return { direction: curDir, flip };
}

export function computeObvDiagnostics(bars: ChartOhlcvBar[]): {
  obvSlope3d: number | null;
  obvDivergence: 'BULLISH' | 'BEARISH' | 'NONE';
} {
  if (bars.length < 22) return { obvSlope3d: null, obvDivergence: 'NONE' };
  const obv: number[] = [0];
  for (let i = 1; i < bars.length; i++) {
    const vol = bars[i].volume || 0;
    if (bars[i].close > bars[i - 1].close) obv.push(obv[i - 1] + vol);
    else if (bars[i].close < bars[i - 1].close) obv.push(obv[i - 1] - vol);
    else obv.push(obv[i - 1]);
  }
  const n = obv.length;
  const obvNow = obv[n - 1];
  const obv3 = obv[n - 4];
  const obv15 = obv[n - 15];
  const avgVol =
    bars.slice(-20).reduce((acc, b) => acc + (b.volume || 0), 0) / 20 || 1;
  const obvSlope3d = Number(((obvNow - obv3) / avgVol).toFixed(2));

  const priceNow = bars[n - 1].close;
  const price15 = bars[n - 15].close;
  const priceDeltaPct = ((priceNow - price15) / Math.max(0.01, price15)) * 100;
  const obvDelta = obvNow - obv15;

  let obvDivergence: 'BULLISH' | 'BEARISH' | 'NONE' = 'NONE';
  if (priceDeltaPct > 1.5 && obvDelta < -avgVol * 0.6) {
    obvDivergence = 'BEARISH';
  } else if (priceDeltaPct < -1.5 && obvDelta > avgVol * 0.6) {
    obvDivergence = 'BULLISH';
  }
  return { obvSlope3d, obvDivergence };
}

export function computeTtmSqueeze(bars: ChartOhlcvBar[]): {
  on: boolean;
  fired: 'BULLISH' | 'BEARISH' | 'NONE';
  momentum: number | null;
} {
  const n = bars.length;
  if (n < 25) return { on: false, fired: 'NONE', momentum: null };
  const closes = bars.map((b) => b.close);
  const sma20 = computeSmaSeries(closes, 20);
  const trs: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < n; i++) {
    trs.push(
      Math.max(
        bars[i].high - bars[i].low,
        Math.abs(bars[i].high - bars[i - 1].close),
        Math.abs(bars[i].low - bars[i - 1].close)
      )
    );
  }
  const atr20 = computeSmaSeries(trs, 20);

  const checkSqz = (idx: number): boolean => {
    const mid = sma20[idx];
    const a = atr20[idx];
    if (mid === null || a === null || idx < 19) return false;
    const slice = closes.slice(idx - 19, idx + 1);
    const variance = slice.reduce((acc, v) => acc + (v - mid) ** 2, 0) / 20;
    const std = Math.sqrt(variance);
    const bbUpper = mid + 2 * std;
    const kcUpper = mid + 1.5 * a;
    return bbUpper <= kcUpper;
  };

  const curOn = checkSqz(n - 1);
  const prevOn = checkSqz(n - 2);

  // Momentum oscillator: close - avg(highest20, lowest20, sma20) / 2
  const sliceBars = bars.slice(-20);
  const hh = Math.max(...sliceBars.map((b) => b.high));
  const ll = Math.min(...sliceBars.map((b) => b.low));
  const mid20 = sma20[n - 1] ?? bars[n - 1].close;
  const baseline = ((hh + ll) / 2 + mid20) / 2;
  const mom = Number((bars[n - 1].close - baseline).toFixed(2));

  let fired: 'BULLISH' | 'BEARISH' | 'NONE' = 'NONE';
  if (prevOn && !curOn) {
    fired = mom >= 0 ? 'BULLISH' : 'BEARISH';
  }
  return { on: curOn, fired, momentum: mom };
}

export function computeCprAndPivots(bars: ChartOhlcvBar[]): {
  pivotP: number | null;
  pivotR1: number | null;
  pivotS1: number | null;
  cprWidthPct: number | null;
  isNarrowCpr: boolean;
  cprPosition: 'ABOVE_TC' | 'INSIDE' | 'BELOW_BC';
} {
  if (bars.length < 3) {
    return {
      pivotP: null,
      pivotR1: null,
      pivotS1: null,
      cprWidthPct: null,
      isNarrowCpr: false,
      cprPosition: 'INSIDE',
    };
  }
  const prev = bars[bars.length - 2];
  const cur = bars[bars.length - 1];
  const p = (prev.high + prev.low + prev.close) / 3;
  const bc = (prev.high + prev.low) / 2;
  const tc = 2 * p - bc;
  const top = Math.max(tc, bc);
  const bot = Math.min(tc, bc);
  const widthPct = p > 0 ? ((top - bot) / p) * 100 : 0;
  const r1 = 2 * p - prev.low;
  const s1 = 2 * p - prev.high;
  const cprPosition: 'ABOVE_TC' | 'INSIDE' | 'BELOW_BC' =
    cur.close > top ? 'ABOVE_TC' : cur.close < bot ? 'BELOW_BC' : 'INSIDE';

  return {
    pivotP: Number(p.toFixed(2)),
    pivotR1: Number(r1.toFixed(2)),
    pivotS1: Number(s1.toFixed(2)),
    cprWidthPct: Number(widthPct.toFixed(3)),
    isNarrowCpr: widthPct > 0 && widthPct <= 0.35,
    cprPosition,
  };
}

export function computeAnchoredVwaps(bars: ChartOhlcvBar[]): {
  avwap52wLow: number | null;
  avwap52wHigh: number | null;
} {
  if (bars.length < 10) return { avwap52wLow: null, avwap52wHigh: null };
  let lowIdx = 0;
  let highIdx = 0;
  for (let i = 1; i < bars.length; i++) {
    if (bars[i].low < bars[lowIdx].low) lowIdx = i;
    if (bars[i].high > bars[highIdx].high) highIdx = i;
  }
  const calcFrom = (startIdx: number): number | null => {
    let pv = 0;
    let vol = 0;
    for (let i = startIdx; i < bars.length; i++) {
      const typical = (bars[i].high + bars[i].low + bars[i].close) / 3;
      const v = Math.max(1, bars[i].volume || 1);
      pv += typical * v;
      vol += v;
    }
    return vol > 0 ? Number((pv / vol).toFixed(2)) : null;
  };
  return {
    avwap52wLow: calcFrom(lowIdx),
    avwap52wHigh: calcFrom(highIdx),
  };
}

// =============================================================================
// UNIFIED ADAPTER: EXISTING TERMINAL INTELLIGENCE -> IndicatorSnapshot
// =============================================================================

export interface BuildTerminalSnapshotInput {
  stock: StockRecord;
  tick?: MarketTick;
  bars?: ChartOhlcvBar[];
  chartIntel?: ChartIntelSnapshot | null;
  techScan?: TechnicalScanRecord | null;
  mfOwnership?: StockMfOwnership | null;
  deals?: InstitutionalDeal[];
  disclosures?: Reg30Disclosure[];
  calendars?: CalendarEvent[];
  sectorQuadrantMap?: Map<string, RrgQuadrant>;
  indiaVix?: number | null;
  ivRankOverride?: number | null;
  referenceTimestampIso?: string;
}

export function buildIndicatorSnapshotFromTerminal(
  input: BuildTerminalSnapshotInput
): IndicatorSnapshot {
  const {
    stock,
    tick,
    bars = tick?.bars ?? [],
    chartIntel,
    techScan,
    mfOwnership,
    deals = [],
    disclosures = [],
    calendars = [],
    sectorQuadrantMap,
    indiaVix = tick?.indiaVix ?? null,
    ivRankOverride = null,
    referenceTimestampIso = tick?.timestampIso ?? new Date().toISOString(),
  } = input;

  const ticker = stock.ticker.toUpperCase();
  const closes = bars.map((b) => b.close);
  const close = tick?.close ?? bars[bars.length - 1]?.close ?? stock.cmp;

  const ema5 = computeEmaLast(closes, 5);
  const ema9 = computeEmaLast(closes, 9);
  const ema21 = computeEmaLast(closes, 21);
  const hull = computeHullMa(closes, 21);
  const rsi2 = computeWilderRsi(closes, 2);
  const sar = computeParabolicSar(bars);
  const obv = computeObvDiagnostics(bars);
  const ttm = computeTtmSqueeze(bars);
  const cpr = computeCprAndPivots(bars);
  const avwap = computeAnchoredVwaps(bars);

  // Factors & Forensics from existing vgmEngine + stockDisplay
  const vgm = extractStockVgmFactors(stock);
  const piotroskiFScore = getStockPiotroskiScore(stock);
  const rawBeneishZone =
    stock.forensicProfile?.beneish?.zone ?? stock.beneishRiskFlag ?? 'CLEAN';
  const beneishZone: 'CLEAN' | 'CAUTION' | 'HIGH RISK' =
    rawBeneishZone === 'HIGH RISK'
      ? 'HIGH RISK'
      : rawBeneishZone === 'GREY ZONE' || rawBeneishZone === 'WATCH'
      ? 'CAUTION'
      : 'CLEAN';
  const sector = getDisplaySector(stock);
  const sectorRrgQuadrant = sectorQuadrantMap?.get(sector) ?? null;

  // Institutional Flow & Reg. 30 Catalyst flags (parity with strategyPlaybooks.ts)
  const hasBuyBlockDeal = deals.some(
    (d) => d.ticker.toUpperCase() === ticker && d.side === 'BUY'
  );
  const hasBullishReg30 = disclosures.some(
    (r) => r.ticker.toUpperCase() === ticker && r.impact === 'BEAT / POSITIVE'
  );
  const amfiMomBps = mfOwnership ? mfOwnership.momChangeBps : null;
  const amfiNetBuyers = mfOwnership
    ? mfOwnership.newEntriesCount + mfOwnership.increasedCount >
      mfOwnership.reducedCount + mfOwnership.exitsCount
    : undefined;

  // Days until next scheduled Earnings / Event (from CalendarsView data)
  const refMs = Date.parse(referenceTimestampIso) || Date.now();
  let daysToEarningsOrReg30: number | null = calendars.length > 0 ? 45 : null;
  for (const ev of calendars) {
    if ((ev.ticker || '').toUpperCase() !== ticker) continue;
    const evMs = Date.parse(ev.date);
    if (Number.isFinite(evMs)) {
      const diffDays = Math.ceil((evMs - refMs) / 86_400_000);
      if (diffDays >= 0 && (daysToEarningsOrReg30 === null || diffDays < daysToEarningsOrReg30)) {
        daysToEarningsOrReg30 = diffDays;
      }
    }
  }

  // Realized vol & IV Rank / IV-HV spread
  const hv20Pct = chartIntel?.risk?.annualizedVolPct ?? null;
  const derivedIvPct =
    indiaVix !== null && Number.isFinite(indiaVix)
      ? Number((indiaVix * Math.max(0.85, stock.beta || 1)).toFixed(2))
      : null;
  const ivRank =
    ivRankOverride !== null
      ? ivRankOverride
      : derivedIvPct !== null
      ? Math.max(5, Math.min(98, Math.round(((derivedIvPct - 10) / 28) * 100)))
      : null;
  const ivMinusHvSpread =
    derivedIvPct !== null && hv20Pct !== null
      ? Number((derivedIvPct - hv20Pct).toFixed(2))
      : null;

  const ema20 = techScan?.ema20 ?? chartIntel?.ema20 ?? null;
  const ema50 = techScan?.ema50 ?? chartIntel?.ema50 ?? null;
  const ema200 = techScan?.ema200 ?? chartIntel?.ema200 ?? null;
  const rsiSeries = computeRsiSeries(closes, 14);
  const rsi14 = rsiSeries[rsiSeries.length - 1] ?? techScan?.rsi14 ?? chartIntel?.rsi14 ?? null;
  const rsiPrev14 = rsiSeries.length >= 2 ? rsiSeries[rsiSeries.length - 2] : null;

  const macdData = computeMacdSeries(closes);
  const fibData = computeFibonacciLevels(bars);

  const atr14 = techScan?.atr14 ?? chartIntel?.atr14 ?? null;
  const atrPct = techScan?.atrPct ?? chartIntel?.atrPct ?? null;
  const bbSqueezePercentile = techScan?.bbSqueezePct ?? chartIntel?.bbSqueezePercentile ?? null;
  const volRatio20d = techScan?.volRatio20d ?? chartIntel?.volRatio20d ?? null;

  const pctFrom52wHigh =
    techScan?.pctFrom52wHigh ??
    (stock.high52w > 0 && close > 0
      ? Number((((stock.high52w - close) / stock.high52w) * 100).toFixed(2))
      : null);

  return {
    symbol: ticker,
    timestampIso: referenceTimestampIso,
    close,
    open: tick?.open ?? bars[bars.length - 1]?.open,
    high: tick?.high ?? bars[bars.length - 1]?.high,
    low: tick?.low ?? bars[bars.length - 1]?.low,
    volume: tick?.volume ?? bars[bars.length - 1]?.volume,

    ema5,
    ema9,
    ema20,
    ema21,
    ema50,
    ema200,
    hullMa21: hull.value,
    hullSlope: hull.slope,
    emaStack:
      techScan?.emaStack === 'BULL_STACK' || techScan?.emaStack === 'RECLAIM_20'
        ? 'BULLISH'
        : techScan?.emaStack === 'BEAR_STACK'
        ? 'BEARISH'
        : techScan?.emaStack
        ? 'MIXED'
        : undefined,
    above50Dma: stock.above50Dma,
    above200Dma: stock.above200Dma,
    supertrendDir: techScan?.supertrendDir,
    supertrendFreshFlip: techScan?.supertrendFreshFlip,
    sarDirection: sar.direction,
    sarFlip: sar.flip,
    ichimokuCloud: techScan?.ichimokuCloud,
    adx14: techScan?.adx14 ?? null,
    plusDi14: techScan?.plusDi14 ?? null,
    minusDi14: techScan?.minusDi14 ?? null,
    trendRegime: chartIntel?.trendRegime ?? techScan?.trendRegime,

    rsi2,
    rsi14,
    rsiPrev14,
    rsiDivergence: techScan?.rsiDivergence ?? 'NONE',
    macdLine: macdData.line,
    macdSignal: macdData.signal,
    macdPrevLine: macdData.prevLine,
    macdPrevSignal: macdData.prevSignal,
    macdHist: macdData.hist ?? techScan?.macdHist ?? null,
    macdPrevHist: macdData.prevHist,
    fib0618: fibData.fib0618,
    nearFib0618: fibData.nearFib0618,
    stochK: techScan?.stochK ?? null,
    stochD: techScan?.stochD ?? null,
    cci20: techScan?.cci20 ?? null,
    mfi14: techScan?.mfi14 ?? null,
    cmf20: techScan?.cmf20 ?? null,
    ttmSqueezeOn: ttm.on,
    ttmSqueezeFired: ttm.fired,
    ttmMomentum: ttm.momentum,

    atr14,
    atrPct,
    hv20Pct,
    ivRank,
    ivPercentile: ivRank,
    ivMinusHvSpread,
    bbSqueezePercentile,
    donchian20Breakout: techScan?.donchian20Breakout ?? 'NONE',
    pctFrom52wHigh,

    volRatio20d,
    obvSlope3d: obv.obvSlope3d,
    obvDivergence: obv.obvDivergence,
    vwap20: techScan?.vwap20 ?? null,
    aboveVwap20: techScan?.aboveVwap20,
    avwap52wLow: avwap.avwap52wLow,
    avwap52wHigh: avwap.avwap52wHigh,
    cprWidthPct: cpr.cprWidthPct,
    isNarrowCpr: cpr.isNarrowCpr,
    cprPosition: cpr.cprPosition,
    pivotP: cpr.pivotP,
    pivotR1: chartIntel?.resistances?.[0]?.price ?? cpr.pivotR1,
    pivotS1: chartIntel?.supports?.[0]?.price ?? cpr.pivotS1,
    vpPoc: chartIntel?.volumeProfile?.poc ?? null,
    vpVah: chartIntel?.volumeProfile?.vah ?? null,
    vpVal: chartIntel?.volumeProfile?.val ?? null,

    vScore: vgm.vScore,
    gScore: vgm.gScore,
    mScore: vgm.mScore,
    mLongTermScore: stock.vgmBreakdown?.momentumHorizons?.longTerm.score ?? null,
    mMediumTermScore: stock.vgmBreakdown?.momentumHorizons?.mediumTerm.score ?? null,
    mSwingScore: stock.vgmBreakdown?.momentumHorizons?.swing.score ?? null,
    mIntradayScore: stock.vgmBreakdown?.momentumHorizons?.intraday.score ?? null,
    momentumAlignment: stock.vgmBreakdown?.momentumHorizons?.alignmentTag ?? null,
    compositeVgm: vgm.compositeVgm,
    vgmGrade: vgm.vgmGrade,
    rocePct: stock.rocePct,
    dividendYieldPct: stock.dividendYieldPct,
    beta: stock.beta,
    deliveryPct: stock.deliveryPct,
    beneishZone,
    piotroskiFScore,
    promoterPledgePct: stock.promoterPledgePct,
    dcfUpsidePct: chartIntel?.dcfTargets?.upsidePct ?? null,
    confluenceScore: chartIntel?.confluence?.total ?? null,
    amfiMomBps,
    amfiNetBuyers,
    hasBullishReg30,
    hasBuyBlockDeal,
    daysToEarningsOrReg30,
    sectorRrgQuadrant,
    isFnoEligible: isNiftyFnoTicker(ticker),
    isIndex: false,
  };
}

function computeRsiSeries(values: number[], period: number = 14): Array<number | null> {
  const rsiArr: Array<number | null> = new Array(values.length).fill(null);
  if (values.length <= period) return rsiArr;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  let rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  rsiArr[period] = Number((100 - (100 / (1 + rs))).toFixed(2));

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff >= 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    rsiArr[i] = Number((100 - (100 / (1 + rs))).toFixed(2));
  }
  return rsiArr;
}

function computeEmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length === 0) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || isNaN(v)) {
      out[i] = null;
      continue;
    }
    if (count < period) {
      sum += v;
      count++;
      if (count === period) {
        out[i] = sum / period;
      }
    } else {
      const prev = out[i - 1]!;
      out[i] = (v - prev) * k + prev;
    }
  }
  return out;
}

function computeMacdSeries(closes: number[]): { line: number | null; signal: number | null; prevLine: number | null; prevSignal: number | null; hist: number | null; prevHist: number | null } {
  const ema12 = computeEmaSeries(closes, 12);
  const ema26 = computeEmaSeries(closes, 26);
  const macdLines: Array<number | null> = new Array(closes.length).fill(null);
  for (let i = 0; i < closes.length; i++) {
    if (ema12[i] !== null && ema26[i] !== null) {
      macdLines[i] = ema12[i]! - ema26[i]!;
    }
  }
  const signalLines = computeEmaSeries(macdLines.map(v => v ?? 0), 9);
  const n = closes.length;
  if (n === 0) return { line: null, signal: null, prevLine: null, prevSignal: null, hist: null, prevHist: null };
  const line = macdLines[n - 1] ?? null;
  const prevLine = n >= 2 ? macdLines[n - 2] ?? null : null;
  const signal = signalLines[n - 1] ?? null;
  const prevSignal = n >= 2 ? signalLines[n - 2] ?? null : null;
  const hist = line !== null && signal !== null ? Number((line - signal).toFixed(4)) : null;
  const prevHist = prevLine !== null && prevSignal !== null ? Number((prevLine - prevSignal).toFixed(4)) : null;
  return {
    line: line !== null ? Number(line.toFixed(4)) : null,
    signal: signal !== null ? Number(signal.toFixed(4)) : null,
    prevLine: prevLine !== null ? Number(prevLine.toFixed(4)) : null,
    prevSignal: prevSignal !== null ? Number(prevSignal.toFixed(4)) : null,
    hist,
    prevHist,
  };
}

function computeFibonacciLevels(bars: ChartOhlcvBar[]): { fib0618: number | null; nearFib0618: boolean } {
  if (bars.length < 20) return { fib0618: null, nearFib0618: false };
  const recentBars = bars.slice(-20);
  let high = -Infinity;
  let low = Infinity;
  for (const b of recentBars) {
    if (b.high > high) high = b.high;
    if (b.low < low) low = b.low;
  }
  if (high <= low) return { fib0618: null, nearFib0618: false };
  const fib0618 = Number((high - 0.618 * (high - low)).toFixed(2));
  const currentClose = bars[bars.length - 1].close;
  const nearFib0618 = Math.abs(currentClose - fib0618) / fib0618 <= 0.015;
  return { fib0618, nearFib0618 };
}

