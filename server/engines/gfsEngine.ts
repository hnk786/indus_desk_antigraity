import type { ChartOhlcvBar } from '../../src/types/market.ts';

export interface GfsParams {
  // General
  enableLong: boolean;
  enableShort: boolean;
  rsiLen: number;
  useConfirmed: boolean;
  bodyAtrPct: number;
  maxWait: number;
  swingLen: number;
  tgtLen: number;
  showTable: boolean;
  showStats: boolean;
  showBg: boolean;
  // Long settings
  gfMin: number;
  faMin: number;
  zoneLowL: number;
  zoneHighL: number;
  peakLookback: number;
  peakRSI: number;
  rsiTargetL: number;
  // Short settings
  gfMax: number;
  faMax: number;
  zoneLowS: number;
  zoneHighS: number;
  troughLookback: number;
  troughRSI: number;
  rsiTargetS: number;
}

export const DEFAULT_GFS_PARAMS: GfsParams = {
  enableLong: true,
  enableShort: true,
  rsiLen: 14,
  useConfirmed: true,
  bodyAtrPct: 50,
  maxWait: 5,
  swingLen: 10,
  tgtLen: 30,
  showTable: true,
  showStats: true,
  showBg: true,
  gfMin: 60,
  faMin: 60,
  zoneLowL: 38,
  zoneHighL: 45,
  peakLookback: 30,
  peakRSI: 55,
  rsiTargetL: 60,
  gfMax: 40,
  faMax: 40,
  zoneLowS: 55,
  zoneHighS: 62,
  troughLookback: 30,
  troughRSI: 45,
  rsiTargetS: 40,
};

function numParam(raw: unknown, fallback: number, min: number, max: number, roundInt = false): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(max, Math.max(min, n));
  return roundInt ? Math.round(clamped) : clamped;
}

function boolParam(raw: unknown, fallback: boolean): boolean {
  if (typeof raw === 'boolean') return raw;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return fallback;
}

export function normalizeGfsParams(raw?: Partial<GfsParams> | Record<string, unknown> | null): GfsParams {
  const r = (raw ?? {}) as Record<string, unknown>;
  const zoneLowL = numParam(r.zoneLowL, DEFAULT_GFS_PARAMS.zoneLowL, 5, 90);
  const zoneHighL = Math.max(zoneLowL, numParam(r.zoneHighL, DEFAULT_GFS_PARAMS.zoneHighL, 5, 95));
  const zoneLowS = numParam(r.zoneLowS, DEFAULT_GFS_PARAMS.zoneLowS, 5, 90);
  const zoneHighS = Math.max(zoneLowS, numParam(r.zoneHighS, DEFAULT_GFS_PARAMS.zoneHighS, 5, 95));
  return {
    enableLong: boolParam(r.enableLong, DEFAULT_GFS_PARAMS.enableLong),
    enableShort: boolParam(r.enableShort, DEFAULT_GFS_PARAMS.enableShort),
    rsiLen: numParam(r.rsiLen, DEFAULT_GFS_PARAMS.rsiLen, 2, 50, true),
    useConfirmed: boolParam(r.useConfirmed, DEFAULT_GFS_PARAMS.useConfirmed),
    bodyAtrPct: numParam(r.bodyAtrPct, DEFAULT_GFS_PARAMS.bodyAtrPct, 1, 500),
    maxWait: numParam(r.maxWait, DEFAULT_GFS_PARAMS.maxWait, 1, 30, true),
    swingLen: numParam(r.swingLen, DEFAULT_GFS_PARAMS.swingLen, 2, 60, true),
    tgtLen: numParam(r.tgtLen, DEFAULT_GFS_PARAMS.tgtLen, 5, 150, true),
    showTable: boolParam(r.showTable, DEFAULT_GFS_PARAMS.showTable),
    showStats: boolParam(r.showStats, DEFAULT_GFS_PARAMS.showStats),
    showBg: boolParam(r.showBg, DEFAULT_GFS_PARAMS.showBg),
    gfMin: numParam(r.gfMin, DEFAULT_GFS_PARAMS.gfMin, 10, 90),
    faMin: numParam(r.faMin, DEFAULT_GFS_PARAMS.faMin, 10, 90),
    zoneLowL,
    zoneHighL,
    peakLookback: numParam(r.peakLookback, DEFAULT_GFS_PARAMS.peakLookback, 5, 120, true),
    peakRSI: numParam(r.peakRSI, DEFAULT_GFS_PARAMS.peakRSI, 10, 95),
    rsiTargetL: numParam(r.rsiTargetL, DEFAULT_GFS_PARAMS.rsiTargetL, 20, 95),
    gfMax: numParam(r.gfMax, DEFAULT_GFS_PARAMS.gfMax, 10, 90),
    faMax: numParam(r.faMax, DEFAULT_GFS_PARAMS.faMax, 10, 90),
    zoneLowS,
    zoneHighS,
    troughLookback: numParam(r.troughLookback, DEFAULT_GFS_PARAMS.troughLookback, 5, 120, true),
    troughRSI: numParam(r.troughRSI, DEFAULT_GFS_PARAMS.troughRSI, 5, 90),
    rsiTargetS: numParam(r.rsiTargetS, DEFAULT_GFS_PARAMS.rsiTargetS, 5, 80),
  };
}

export type GfsMarkerKind =
  | 'SIG_LONG'
  | 'SIG_SHORT'
  | 'BUY'
  | 'SELL'
  | 'SL_LONG'
  | 'T1_LONG'
  | 'SL_SHORT'
  | 'T1_SHORT';

export interface GfsChartMarker {
  barIndex: number;
  timestamp: number;
  kind: GfsMarkerKind;
  side: 'LONG' | 'SHORT';
  price: number;
  below: boolean;
  text: string;
  color: string;
  tooltip: string;
}

export interface GfsTradeRecord {
  side: 'LONG' | 'SHORT';
  signalTs: number;
  entryTs: number;
  exitTs: number | null;
  entryPrice: number;
  stopLoss: number;
  target1: number | null;
  exitPrice: number | null;
  outcome: 'WIN' | 'LOSS' | 'OPEN';
  rMultiple: number | null;
}

export interface GfsStatsBucket {
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number | null;
  avgWinR: number | null;
  avgLossR: number | null;
  expectancyR: number | null;
  totalR: number;
  profitFactor: number | null;
  maxDrawdownR: number;
}

export interface GfsStatsSummary {
  long: GfsStatsBucket;
  short: GfsStatsBucket;
  all: GfsStatsBucket;
}

export type GfsSetupStage =
  | 'ACTIVE_LONG'
  | 'ACTIVE_SHORT'
  | 'PENDING_LONG'
  | 'PENDING_SHORT'
  | 'SIG_LONG'
  | 'SIG_SHORT'
  | 'ZONE_WATCH_LONG'
  | 'ZONE_WATCH_SHORT'
  | 'TREND_LONG'
  | 'TREND_SHORT'
  | 'NEUTRAL';

export interface GfsBarPoint {
  timestamp: number;
  rsiM: number | null;
  rsiW: number | null;
  rsiD: number | null;
  atr14: number | null;
  smallBody: boolean;
  longTrend: boolean;
  shortTrend: boolean;
  inZoneL: boolean;
  inZoneS: boolean;
  sigCandleL: boolean;
  sigCandleS: boolean;
  lLineEntry: number | null;
  lLineStop: number | null;
  lLineT1: number | null;
  sLineEntry: number | null;
  sLineStop: number | null;
  sLineT1: number | null;
}

export interface GfsSnapshot {
  asOfTs: number;
  cmp: number;
  rsiM: number | null;
  rsiW: number | null;
  rsiD: number | null;
  rsiMLive: number | null;
  rsiWLive: number | null;
  rsiMClosed: number | null;
  rsiWClosed: number | null;
  atr14: number | null;
  smallBody: boolean;
  bodyPctOfAtr: number | null;
  longTrend: boolean;
  shortTrend: boolean;
  trendBias: 'LONG' | 'SHORT' | 'NEUTRAL';
  inZoneL: boolean;
  inZoneS: boolean;
  setupStage: GfsSetupStage;
  side: 'LONG' | 'SHORT' | 'NEUTRAL';
  pendingLong: boolean;
  pendingShort: boolean;
  inLongTrade: boolean;
  inShortTrade: boolean;
  entryLevel: number | null;
  stopLevel: number | null;
  t1Level: number | null;
  rrRatio: number | null;
  pendingBarsLeft: number | null;
  lastSignalTs: number | null;
  lastEntryTs: number | null;
  reasons: string[];
}

export interface GfsEvaluationResult {
  symbol: string;
  params: GfsParams;
  points: GfsBarPoint[];
  markers: GfsChartMarker[];
  trades: GfsTradeRecord[];
  stats: GfsStatsSummary;
  snapshot: GfsSnapshot | null;
  dailyBarsCount: number;
  weeklyBarsCount: number;
  monthlyBarsCount: number;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function toIstMonthKey(tsMs: number): string {
  const d = new Date(tsMs + IST_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function toIstWeekKey(tsMs: number): string {
  const d = new Date(tsMs + IST_OFFSET_MS);
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = (day + 6) % 7; // Mon->0, Tue->1 ... Sun->6
  const mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon));
  const y = mon.getUTCFullYear();
  const m = String(mon.getUTCMonth() + 1).padStart(2, '0');
  const dt = String(mon.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${dt}`;
}

function calcWilderRsiStateSeries(
  closes: number[],
  len: number
): {
  settledRsi: Array<number | null>;
  avgGainAfter: Array<number | null>;
  avgLossAfter: Array<number | null>;
} {
  const n = Math.max(2, Math.round(len));
  const settledRsi: Array<number | null> = new Array(closes.length).fill(null);
  const avgGainAfter: Array<number | null> = new Array(closes.length).fill(null);
  const avgLossAfter: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= n) {
    return { settledRsi, avgGainAfter, avgLossAfter };
  }

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= n; i++) {
    const chg = closes[i] - closes[i - 1];
    if (chg > 0) gainSum += chg;
    else lossSum += -chg;
  }
  let avgGain = gainSum / n;
  let avgLoss = lossSum / n;
  avgGainAfter[n] = avgGain;
  avgLossAfter[n] = avgLoss;
  settledRsi[n] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = n + 1; i < closes.length; i++) {
    const chg = closes[i] - closes[i - 1];
    const g = chg > 0 ? chg : 0;
    const l = chg < 0 ? -chg : 0;
    avgGain = (avgGain * (n - 1) + g) / n;
    avgLoss = (avgLoss * (n - 1) + l) / n;
    avgGainAfter[i] = avgGain;
    avgLossAfter[i] = avgLoss;
    settledRsi[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }

  return { settledRsi, avgGainAfter, avgLossAfter };
}

function calcTentativeRsi(
  prevClose: number,
  prevAvgGain: number | null,
  prevAvgLoss: number | null,
  currClose: number,
  len: number
): number | null {
  if (prevAvgGain === null || prevAvgLoss === null) return null;
  const n = Math.max(2, Math.round(len));
  const chg = currClose - prevClose;
  const g = chg > 0 ? chg : 0;
  const l = chg < 0 ? -chg : 0;
  const ag = (prevAvgGain * (n - 1) + g) / n;
  const al = (prevAvgLoss * (n - 1) + l) / n;
  if (al === 0) return ag === 0 ? 50 : 100;
  return 100 - 100 / (1 + ag / al);
}

function calcWilderAtr14(bars: ChartOhlcvBar[], len = 14): Array<number | null> {
  const n = Math.max(1, Math.round(len));
  const out: Array<number | null> = new Array(bars.length).fill(null);
  if (bars.length < n) return out;
  const tr: number[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    if (i === 0) {
      tr[i] = Math.max(0, bars[i].high - bars[i].low);
    } else {
      const pc = bars[i - 1].close;
      tr[i] = Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - pc), Math.abs(bars[i].low - pc));
    }
  }
  let sum = 0;
  for (let i = 0; i < n; i++) sum += tr[i];
  let rma = sum / n;
  out[n - 1] = rma;
  for (let i = n; i < bars.length; i++) {
    rma = (rma * (n - 1) + tr[i]) / n;
    out[i] = rma;
  }
  return out;
}

function emptyStatsBucket(): GfsStatsBucket {
  return {
    trades: 0,
    wins: 0,
    losses: 0,
    winRatePct: null,
    avgWinR: null,
    avgLossR: null,
    expectancyR: null,
    totalR: 0,
    profitFactor: null,
    maxDrawdownR: 0,
  };
}

function finalizeBucket(
  trades: number,
  wins: number,
  grossWinR: number,
  grossLossR: number,
  totR: number,
  maxDdR: number
): GfsStatsBucket {
  if (trades === 0) return emptyStatsBucket();
  const losses = trades - wins;
  const winRatePct = (wins / trades) * 100;
  const avgWinR = wins > 0 ? grossWinR / wins : null;
  const avgLossR = losses > 0 ? grossLossR / losses : null;
  const expectancyR = totR / trades;
  const profitFactor = grossLossR > 0 ? grossWinR / grossLossR : grossWinR > 0 ? 99.9 : null;
  return {
    trades,
    wins,
    losses,
    winRatePct,
    avgWinR,
    avgLossR,
    expectancyR,
    totalR: totR,
    profitFactor,
    maxDrawdownR: maxDdR,
  };
}

function normalizeAndSortBars(rawBars: ChartOhlcvBar[]): ChartOhlcvBar[] {
  const clean = rawBars
    .filter(
      (b) =>
        b &&
        Number.isFinite(b.timestamp) &&
        Number.isFinite(b.open) &&
        Number.isFinite(b.high) &&
        Number.isFinite(b.low) &&
        Number.isFinite(b.close) &&
        b.close > 0
    )
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp);

  // Deduplicate identical timestamps keeping latest
  const deduped: ChartOhlcvBar[] = [];
  for (const b of clean) {
    if (deduped.length > 0 && deduped[deduped.length - 1].timestamp === b.timestamp) {
      deduped[deduped.length - 1] = b;
    } else {
      deduped.push(b);
    }
  }
  return deduped;
}

/**
 * Evaluates Grandfather (Monthly) - Father (Weekly) - Son (Daily) RSI Long + Short strategy
 * causally across daily bars, returning per-bar series, chart markers, trade log, R stats, and live snapshot.
 */
export function evaluateGfsOnDailyBars(
  rawDailyBars: ChartOhlcvBar[],
  rawParams?: Partial<GfsParams> | Record<string, unknown> | null,
  options?: { symbol?: string; displayFromTs?: number }
): GfsEvaluationResult {
  const params = normalizeGfsParams(rawParams);
  const symbol = (options?.symbol ?? '').toUpperCase();
  const bars = normalizeAndSortBars(rawDailyBars);

  if (bars.length === 0) {
    return {
      symbol,
      params,
      points: [],
      markers: [],
      trades: [],
      stats: {
        long: emptyStatsBucket(),
        short: emptyStatsBucket(),
        all: emptyStatsBucket(),
      },
      snapshot: null,
      dailyBarsCount: 0,
      weeklyBarsCount: 0,
      monthlyBarsCount: 0,
    };
  }

  // 1. Aggregate Monthly & Weekly closes from daily bars preserving bar-to-HTF bucket mapping
  const monthCloses: number[] = [];
  const barMonthIdx: number[] = new Array(bars.length);
  let lastMonthKey = '';

  const weekCloses: number[] = [];
  const barWeekIdx: number[] = new Array(bars.length);
  let lastWeekKey = '';

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const mk = toIstMonthKey(b.timestamp);
    if (mk !== lastMonthKey) {
      lastMonthKey = mk;
      monthCloses.push(b.close);
    } else {
      monthCloses[monthCloses.length - 1] = b.close;
    }
    barMonthIdx[i] = monthCloses.length - 1;

    const wk = toIstWeekKey(b.timestamp);
    if (wk !== lastWeekKey) {
      lastWeekKey = wk;
      weekCloses.push(b.close);
    } else {
      weekCloses[weekCloses.length - 1] = b.close;
    }
    barWeekIdx[i] = weekCloses.length - 1;
  }

  // 2. Compute Wilder RSI(rsiLen) on Monthly, Weekly, and Daily series
  const dailyCloses = bars.map((b) => b.close);
  const rsiMState = calcWilderRsiStateSeries(monthCloses, params.rsiLen);
  const rsiWState = calcWilderRsiStateSeries(weekCloses, params.rsiLen);
  const rsiDState = calcWilderRsiStateSeries(dailyCloses, params.rsiLen);
  const rsiDSeries = rsiDState.settledRsi;
  const atr14Series = calcWilderAtr14(bars, 14);

  // 3. Causal bar-by-bar state machine (matches Pine v5 script exactly)
  let lHigh: number | null = null;
  let lStop: number | null = null;
  let lT1: number | null = null;
  let lBar = -1;
  let lSignalTs = 0;
  let lInTrade = false;
  let lEntry = 0;
  let lStopPx = 0;
  let lT1Px: number | null = null;
  let lRisk = 0;
  let lOpenTradeIdx = -1;

  let sLow: number | null = null;
  let sStop: number | null = null;
  let sT1: number | null = null;
  let sBar = -1;
  let sSignalTs = 0;
  let sInTrade = false;
  let sEntry = 0;
  let sStopPx = 0;
  let sT1Px: number | null = null;
  let sRisk = 0;
  let sOpenTradeIdx = -1;

  // R-multiple stats accumulators
  let lTrades = 0;
  let lWins = 0;
  let lGW = 0;
  let lGL = 0;
  let lTotR = 0;
  let lEq = 0;
  let lPeak = 0;
  let lDD = 0;

  let sTrades = 0;
  let sWins = 0;
  let sGW = 0;
  let sGL = 0;
  let sTotR = 0;
  let sEq = 0;
  let sPeak = 0;
  let sDD = 0;

  let aEq = 0;
  let aPeak = 0;
  let aDD = 0;

  const allPoints: GfsBarPoint[] = new Array(bars.length);
  const allMarkers: GfsChartMarker[] = [];
  const allTrades: GfsTradeRecord[] = [];

  let lastRsiM: number | null = null;
  let lastRsiW: number | null = null;
  let lastRsiMLive: number | null = null;
  let lastRsiWLive: number | null = null;
  let lastRsiMClosed: number | null = null;
  let lastRsiWClosed: number | null = null;
  let lastSignalTs: number | null = null;
  let lastEntryTs: number | null = null;

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const mIdx = barMonthIdx[i];
    const wIdx = barWeekIdx[i];

    // Confirmed M/W RSI = previous completed bar [1]; Live = forming bar up to daily bar close
    const rsiMClosed = mIdx >= 1 ? rsiMState.settledRsi[mIdx - 1] : null;
    const rsiWClosed = wIdx >= 1 ? rsiWState.settledRsi[wIdx - 1] : null;

    const rsiMLive =
      mIdx >= 1
        ? calcTentativeRsi(
            monthCloses[mIdx - 1],
            rsiMState.avgGainAfter[mIdx - 1],
            rsiMState.avgLossAfter[mIdx - 1],
            b.close,
            params.rsiLen
          )
        : null;
    const rsiWLive =
      wIdx >= 1
        ? calcTentativeRsi(
            weekCloses[wIdx - 1],
            rsiWState.avgGainAfter[wIdx - 1],
            rsiWState.avgLossAfter[wIdx - 1],
            b.close,
            params.rsiLen
          )
        : null;

    const rsiM = params.useConfirmed ? rsiMClosed : rsiMLive;
    const rsiW = params.useConfirmed ? rsiWClosed : rsiWLive;
    const rsiD = rsiDSeries[i];
    const atr14 = atr14Series[i];

    lastRsiM = rsiM;
    lastRsiW = rsiW;
    lastRsiMLive = rsiMLive;
    lastRsiWLive = rsiWLive;
    lastRsiMClosed = rsiMClosed;
    lastRsiWClosed = rsiWClosed;

    const longTrend = rsiM !== null && rsiW !== null && rsiM > params.gfMin && rsiW > params.faMin;
    const shortTrend = rsiM !== null && rsiW !== null && rsiM < params.gfMax && rsiW < params.faMax;

    const body = Math.abs(b.close - b.open);
    const smallBody = atr14 !== null && atr14 > 0 ? body <= (atr14 * params.bodyAtrPct) / 100 : false;

    // ta.highest(rsiD, 3)[1] & ta.lowest(rsiD, 3)[1]
    let rsiHi3: number | null = null;
    let rsiLo3: number | null = null;
    if (i >= 3) {
      const a = rsiDSeries[i - 1];
      const c = rsiDSeries[i - 2];
      const d = rsiDSeries[i - 3];
      if (a !== null && c !== null && d !== null) {
        rsiHi3 = Math.max(a, c, d);
        rsiLo3 = Math.min(a, c, d);
      }
    }

    // ta.highest(rsiD, peakLookback)
    let rsiHiPk: number | null = null;
    if (i >= params.peakLookback - 1) {
      let mx = -Infinity;
      let valid = true;
      for (let j = i - params.peakLookback + 1; j <= i; j++) {
        const v = rsiDSeries[j];
        if (v === null) {
          valid = false;
          break;
        }
        if (v > mx) mx = v;
      }
      if (valid) rsiHiPk = mx;
    }

    // ta.lowest(rsiD, troughLookback)
    let rsiLoTr: number | null = null;
    if (i >= params.troughLookback - 1) {
      let mn = Infinity;
      let valid = true;
      for (let j = i - params.troughLookback + 1; j <= i; j++) {
        const v = rsiDSeries[j];
        if (v === null) {
          valid = false;
          break;
        }
        if (v < mn) mn = v;
      }
      if (valid) rsiLoTr = mn;
    }

    // Swing stop/target levels
    let stopLowNow = b.low;
    let stopHighNow = b.high;
    const stopStart = Math.max(0, i - params.swingLen + 1);
    for (let j = stopStart; j <= i; j++) {
      if (bars[j].low < stopLowNow) stopLowNow = bars[j].low;
      if (bars[j].high > stopHighNow) stopHighNow = bars[j].high;
    }

    let tgtHighNow = b.high;
    let tgtLowNow = b.low;
    const tgtStart = Math.max(0, i - params.tgtLen + 1);
    for (let j = tgtStart; j <= i; j++) {
      if (bars[j].high > tgtHighNow) tgtHighNow = bars[j].high;
      if (bars[j].low < tgtLowNow) tgtLowNow = bars[j].low;
    }

    const inZoneL = rsiD !== null && rsiD >= params.zoneLowL && rsiD <= params.zoneHighL;
    const inZoneS = rsiD !== null && rsiD >= params.zoneLowS && rsiD <= params.zoneHighS;

    const sigCandleL =
      params.enableLong &&
      longTrend &&
      inZoneL &&
      smallBody &&
      rsiHiPk !== null &&
      rsiHiPk >= params.peakRSI &&
      rsiLo3 !== null &&
      rsiD !== null &&
      rsiD >= rsiLo3;

    const sigCandleS =
      params.enableShort &&
      shortTrend &&
      inZoneS &&
      smallBody &&
      rsiLoTr !== null &&
      rsiLoTr <= params.troughRSI &&
      rsiHi3 !== null &&
      rsiD !== null &&
      rsiD <= rsiHi3;

    // ---------------------- LONG state machine ----------------------
    let lEnter = false;
    let lStopHit = false;
    let lT1Hit = false;
    let lExitPx: number | null = null;

    if (lInTrade) {
      if (b.low <= lStopPx) {
        lStopHit = true;
        lInTrade = false;
        lExitPx = Math.min(b.open, lStopPx);
      } else if ((lT1Px !== null && b.high >= lT1Px) || (rsiD !== null && rsiD >= params.rsiTargetL)) {
        lT1Hit = true;
        lInTrade = false;
        lExitPx = lT1Px !== null && b.high >= lT1Px ? Math.max(b.open, lT1Px) : b.close;
      }
    }

    if ((lStopHit || lT1Hit) && lExitPx !== null) {
      const lR = lRisk > 0 ? (lExitPx - lEntry) / lRisk : 0;
      lTrades += 1;
      if (lR > 0) {
        lWins += 1;
        lGW += lR;
      } else {
        lGL += Math.abs(lR);
      }
      lTotR += lR;
      lEq += lR;
      lPeak = Math.max(lPeak, lEq);
      lDD = Math.max(lDD, lPeak - lEq);
      aEq += lR;
      aPeak = Math.max(aPeak, aEq);
      aDD = Math.max(aDD, aPeak - aEq);

      if (lOpenTradeIdx >= 0 && allTrades[lOpenTradeIdx]) {
        allTrades[lOpenTradeIdx] = {
          ...allTrades[lOpenTradeIdx],
          exitTs: b.timestamp,
          exitPrice: lExitPx,
          outcome: lR > 0 ? 'WIN' : 'LOSS',
          rMultiple: lR,
        };
        lOpenTradeIdx = -1;
      }

      if (lStopHit) {
        allMarkers.push({
          barIndex: i,
          timestamp: b.timestamp,
          kind: 'SL_LONG',
          side: 'LONG',
          price: b.low,
          below: true,
          text: `SL ${lR.toFixed(1)}R`,
          color: '#EF4444',
          tooltip: `LONG SL Hit @ ₹${lExitPx.toFixed(2)} (${lR >= 0 ? '+' : ''}${lR.toFixed(2)}R)`,
        });
      } else {
        allMarkers.push({
          barIndex: i,
          timestamp: b.timestamp,
          kind: 'T1_LONG',
          side: 'LONG',
          price: b.high,
          below: false,
          text: `T1 +${lR.toFixed(1)}R`,
          color: '#10B981',
          tooltip: `LONG Target Hit @ ₹${lExitPx.toFixed(2)} (+${lR.toFixed(2)}R)`,
        });
      }
    }

    if (!lInTrade && lHigh !== null && i > lBar) {
      if (i - lBar > params.maxWait || b.low < (lStop ?? -Infinity)) {
        lHigh = null;
        lStop = null;
        lT1 = null;
      } else if (b.high > lHigh) {
        lEnter = true;
        lInTrade = true;
        lEntry = Math.max(b.open, lHigh);
        lStopPx = lStop!;
        lRisk = lEntry - lStopPx;
        lT1Px = lT1;
        lHigh = null;
        lStop = null;
        lT1 = null;
        lastEntryTs = b.timestamp;

        allTrades.push({
          side: 'LONG',
          signalTs: lSignalTs,
          entryTs: b.timestamp,
          exitTs: null,
          entryPrice: lEntry,
          stopLoss: lStopPx,
          target1: lT1Px,
          exitPrice: null,
          outcome: 'OPEN',
          rMultiple: null,
        });
        lOpenTradeIdx = allTrades.length - 1;

        allMarkers.push({
          barIndex: i,
          timestamp: b.timestamp,
          kind: 'BUY',
          side: 'LONG',
          price: b.low,
          below: true,
          text: 'BUY',
          color: '#10B981',
          tooltip: `GFS BUY @ ₹${lEntry.toFixed(2)} · SL ₹${lStopPx.toFixed(2)}${lT1Px ? ` · T1 ₹${lT1Px.toFixed(2)}` : ''}`,
        });
      }
    }

    if (sigCandleL && !lInTrade && !lEnter) {
      lHigh = b.high;
      lStop = stopLowNow;
      lT1 = tgtHighNow > b.high ? tgtHighNow : null;
      lBar = i;
      lSignalTs = b.timestamp;
      lastSignalTs = b.timestamp;

      allMarkers.push({
        barIndex: i,
        timestamp: b.timestamp,
        kind: 'SIG_LONG',
        side: 'LONG',
        price: b.low,
        below: true,
        text: 'SIG▲',
        color: '#22C55E',
        tooltip: `GFS Long Signal · Trigger > ₹${b.high.toFixed(2)} · SL ₹${stopLowNow.toFixed(2)} (M:${rsiM?.toFixed(1)} W:${rsiW?.toFixed(1)} D:${rsiD?.toFixed(1)})`,
      });
    }

    // ---------------------- SHORT state machine ----------------------
    let sEnter = false;
    let sStopHit = false;
    let sT1Hit = false;
    let sExitPx: number | null = null;

    if (sInTrade) {
      if (b.high >= sStopPx) {
        sStopHit = true;
        sInTrade = false;
        sExitPx = Math.max(b.open, sStopPx);
      } else if ((sT1Px !== null && b.low <= sT1Px) || (rsiD !== null && rsiD <= params.rsiTargetS)) {
        sT1Hit = true;
        sInTrade = false;
        sExitPx = sT1Px !== null && b.low <= sT1Px ? Math.min(b.open, sT1Px) : b.close;
      }
    }

    if ((sStopHit || sT1Hit) && sExitPx !== null) {
      const sR = sRisk > 0 ? (sEntry - sExitPx) / sRisk : 0;
      sTrades += 1;
      if (sR > 0) {
        sWins += 1;
        sGW += sR;
      } else {
        sGL += Math.abs(sR);
      }
      sTotR += sR;
      sEq += sR;
      sPeak = Math.max(sPeak, sEq);
      sDD = Math.max(sDD, sPeak - sEq);
      aEq += sR;
      aPeak = Math.max(aPeak, aEq);
      aDD = Math.max(aDD, aPeak - aEq);

      if (sOpenTradeIdx >= 0 && allTrades[sOpenTradeIdx]) {
        allTrades[sOpenTradeIdx] = {
          ...allTrades[sOpenTradeIdx],
          exitTs: b.timestamp,
          exitPrice: sExitPx,
          outcome: sR > 0 ? 'WIN' : 'LOSS',
          rMultiple: sR,
        };
        sOpenTradeIdx = -1;
      }

      if (sStopHit) {
        allMarkers.push({
          barIndex: i,
          timestamp: b.timestamp,
          kind: 'SL_SHORT',
          side: 'SHORT',
          price: b.high,
          below: false,
          text: `SL ${sR.toFixed(1)}R`,
          color: '#EF4444',
          tooltip: `SHORT SL Hit @ ₹${sExitPx.toFixed(2)} (${sR >= 0 ? '+' : ''}${sR.toFixed(2)}R)`,
        });
      } else {
        allMarkers.push({
          barIndex: i,
          timestamp: b.timestamp,
          kind: 'T1_SHORT',
          side: 'SHORT',
          price: b.low,
          below: true,
          text: `T1 +${sR.toFixed(1)}R`,
          color: '#F59E0B',
          tooltip: `SHORT Target Hit @ ₹${sExitPx.toFixed(2)} (+${sR.toFixed(2)}R)`,
        });
      }
    }

    if (!sInTrade && sLow !== null && i > sBar) {
      if (i - sBar > params.maxWait || b.high > (sStop ?? Infinity)) {
        sLow = null;
        sStop = null;
        sT1 = null;
      } else if (b.low < sLow) {
        sEnter = true;
        sInTrade = true;
        sEntry = Math.min(b.open, sLow);
        sStopPx = sStop!;
        sRisk = sStopPx - sEntry;
        sT1Px = sT1;
        sLow = null;
        sStop = null;
        sT1 = null;
        lastEntryTs = b.timestamp;

        allTrades.push({
          side: 'SHORT',
          signalTs: sSignalTs,
          entryTs: b.timestamp,
          exitTs: null,
          entryPrice: sEntry,
          stopLoss: sStopPx,
          target1: sT1Px,
          exitPrice: null,
          outcome: 'OPEN',
          rMultiple: null,
        });
        sOpenTradeIdx = allTrades.length - 1;

        allMarkers.push({
          barIndex: i,
          timestamp: b.timestamp,
          kind: 'SELL',
          side: 'SHORT',
          price: b.high,
          below: false,
          text: 'SELL',
          color: '#EF4444',
          tooltip: `GFS SELL @ ₹${sEntry.toFixed(2)} · SL ₹${sStopPx.toFixed(2)}${sT1Px ? ` · T1 ₹${sT1Px.toFixed(2)}` : ''}`,
        });
      }
    }

    if (sigCandleS && !sInTrade && !sEnter) {
      sLow = b.low;
      sStop = stopHighNow;
      sT1 = tgtLowNow < b.low ? tgtLowNow : null;
      sBar = i;
      sSignalTs = b.timestamp;
      lastSignalTs = b.timestamp;

      allMarkers.push({
        barIndex: i,
        timestamp: b.timestamp,
        kind: 'SIG_SHORT',
        side: 'SHORT',
        price: b.high,
        below: false,
        text: 'SIG▼',
        color: '#FB7185',
        tooltip: `GFS Short Signal · Trigger < ₹${b.low.toFixed(2)} · SL ₹${stopHighNow.toFixed(2)} (M:${rsiM?.toFixed(1)} W:${rsiW?.toFixed(1)} D:${rsiD?.toFixed(1)})`,
      });
    }

    allPoints[i] = {
      timestamp: b.timestamp,
      rsiM,
      rsiW,
      rsiD,
      atr14,
      smallBody,
      longTrend,
      shortTrend,
      inZoneL,
      inZoneS,
      sigCandleL,
      sigCandleS,
      lLineEntry: lInTrade ? lEntry : lHigh,
      lLineStop: lInTrade ? lStopPx : lStop,
      lLineT1: lInTrade ? lT1Px : lT1,
      sLineEntry: sInTrade ? sEntry : sLow,
      sLineStop: sInTrade ? sStopPx : sStop,
      sLineT1: sInTrade ? sT1Px : sT1,
    };
  }

  // 4. Trim display window if requested while preserving full historical stats & state
  const displayFromTs = options?.displayFromTs ?? 0;
  const startIdx =
    displayFromTs > 0
      ? Math.max(0, bars.findIndex((b) => b.timestamp >= displayFromTs))
      : 0;
  const sliceOffset = startIdx >= 0 ? startIdx : 0;

  const visiblePoints = sliceOffset > 0 ? allPoints.slice(sliceOffset) : allPoints;
  const visibleMarkers =
    sliceOffset > 0
      ? allMarkers
          .filter((m) => m.barIndex >= sliceOffset)
          .map((m) => ({ ...m, barIndex: m.barIndex - sliceOffset }))
      : allMarkers;

  // 5. Build latest actionable snapshot
  const lastIdx = bars.length - 1;
  const lastBar = bars[lastIdx];
  const lastPt = allPoints[lastIdx];

  const trendBias: 'LONG' | 'SHORT' | 'NEUTRAL' = lastPt.longTrend
    ? 'LONG'
    : lastPt.shortTrend
    ? 'SHORT'
    : 'NEUTRAL';

  let setupStage: GfsSetupStage = 'NEUTRAL';
  if (lInTrade) setupStage = 'ACTIVE_LONG';
  else if (sInTrade) setupStage = 'ACTIVE_SHORT';
  else if (lastPt.sigCandleL) setupStage = 'SIG_LONG';
  else if (lastPt.sigCandleS) setupStage = 'SIG_SHORT';
  else if (lHigh !== null) setupStage = 'PENDING_LONG';
  else if (sLow !== null) setupStage = 'PENDING_SHORT';
  else if (lastPt.longTrend && lastPt.inZoneL) setupStage = 'ZONE_WATCH_LONG';
  else if (lastPt.shortTrend && lastPt.inZoneS) setupStage = 'ZONE_WATCH_SHORT';
  else if (lastPt.longTrend) setupStage = 'TREND_LONG';
  else if (lastPt.shortTrend) setupStage = 'TREND_SHORT';

  const side: 'LONG' | 'SHORT' | 'NEUTRAL' =
    setupStage.endsWith('_LONG') ? 'LONG' : setupStage.endsWith('_SHORT') ? 'SHORT' : 'NEUTRAL';

  const entryLevel =
    lInTrade || lHigh !== null ? lastPt.lLineEntry : sInTrade || sLow !== null ? lastPt.sLineEntry : null;
  const stopLevel =
    lInTrade || lStop !== null ? lastPt.lLineStop : sInTrade || sStop !== null ? lastPt.sLineStop : null;
  const t1Level =
    lInTrade || lT1 !== null ? lastPt.lLineT1 : sInTrade || sT1 !== null ? lastPt.sLineT1 : null;

  let rrRatio: number | null = null;
  if (entryLevel !== null && stopLevel !== null && t1Level !== null) {
    const risk = Math.abs(entryLevel - stopLevel);
    const reward = Math.abs(t1Level - entryLevel);
    if (risk > 0.001) rrRatio = reward / risk;
  }

  let pendingBarsLeft: number | null = null;
  if (!lInTrade && lHigh !== null && lBar >= 0) {
    pendingBarsLeft = Math.max(0, params.maxWait - (lastIdx - lBar));
  } else if (!sInTrade && sLow !== null && sBar >= 0) {
    pendingBarsLeft = Math.max(0, params.maxWait - (lastIdx - sBar));
  }

  const bodyPctOfAtr =
    lastPt.atr14 && lastPt.atr14 > 0
      ? (Math.abs(lastBar.close - lastBar.open) / lastPt.atr14) * 100
      : null;

  const reasons: string[] = [];
  if (lastRsiM !== null && lastRsiW !== null && lastPt.rsiD !== null) {
    reasons.push(`M:${lastRsiM.toFixed(1)} · W:${lastRsiW.toFixed(1)} · D:${lastPt.rsiD.toFixed(1)}`);
  }
  if (lastPt.longTrend) reasons.push(`Bull M>${params.gfMin} & W>${params.faMin}`);
  if (lastPt.shortTrend) reasons.push(`Bear M<${params.gfMax} & W<${params.faMax}`);
  if (lastPt.longTrend && lastPt.inZoneL) {
    reasons.push(`Pullback Zone [${params.zoneLowL}-${params.zoneHighL}]`);
  }
  if (lastPt.shortTrend && lastPt.inZoneS) {
    reasons.push(`Rally Zone [${params.zoneLowS}-${params.zoneHighS}]`);
  }
  if (lastPt.smallBody) reasons.push(`Small Body (${bodyPctOfAtr?.toFixed(0) ?? '<50'}% ATR)`);
  if (lHigh !== null) reasons.push(`Pending Buy > ₹${lHigh.toFixed(2)} (${pendingBarsLeft ?? 0}b left)`);
  if (sLow !== null) reasons.push(`Pending Sell < ₹${sLow.toFixed(2)} (${pendingBarsLeft ?? 0}b left)`);
  if (lInTrade) reasons.push(`Active Long @ ₹${lEntry.toFixed(2)} · SL ₹${lStopPx.toFixed(2)}`);
  if (sInTrade) reasons.push(`Active Short @ ₹${sEntry.toFixed(2)} · SL ₹${sStopPx.toFixed(2)}`);

  const stats: GfsStatsSummary = {
    long: finalizeBucket(lTrades, lWins, lGW, lGL, lTotR, lDD),
    short: finalizeBucket(sTrades, sWins, sGW, sGL, sTotR, sDD),
    all: finalizeBucket(
      lTrades + sTrades,
      lWins + sWins,
      lGW + sGW,
      lGL + sGL,
      lTotR + sTotR,
      aDD
    ),
  };

  return {
    symbol,
    params,
    points: visiblePoints,
    markers: visibleMarkers,
    trades: allTrades,
    stats,
    snapshot: {
      asOfTs: lastBar.timestamp,
      cmp: lastBar.close,
      rsiM: lastRsiM,
      rsiW: lastRsiW,
      rsiD: lastPt.rsiD,
      rsiMLive: lastRsiMLive,
      rsiWLive: lastRsiWLive,
      rsiMClosed: lastRsiMClosed,
      rsiWClosed: lastRsiWClosed,
      atr14: lastPt.atr14,
      smallBody: lastPt.smallBody,
      bodyPctOfAtr,
      longTrend: lastPt.longTrend,
      shortTrend: lastPt.shortTrend,
      trendBias,
      inZoneL: lastPt.inZoneL,
      inZoneS: lastPt.inZoneS,
      setupStage,
      side,
      pendingLong: lHigh !== null,
      pendingShort: sLow !== null,
      inLongTrade: lInTrade,
      inShortTrade: sInTrade,
      entryLevel,
      stopLevel,
      t1Level,
      rrRatio,
      pendingBarsLeft,
      lastSignalTs,
      lastEntryTs,
      reasons,
    },
    dailyBarsCount: bars.length,
    weeklyBarsCount: weekCloses.length,
    monthlyBarsCount: monthCloses.length,
  };
}
