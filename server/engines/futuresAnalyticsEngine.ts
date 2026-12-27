import type { FuturesBarRow, FuturesBuildupTag, FuturesEngineScope, FuturesTradeSignalRow } from '../db/futuresWarehouseDb.ts';
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';
import { computeWeightedDailyCurve, type WeightingMode } from '../../shared/portfolioWeighting.ts';
import { computeDailyCapitalMetrics, computeReturnOnCapitalPct } from '../../shared/capitalMetrics.ts';

export type FuturesBasisRegime = 'DEEP_PREMIUM' | 'FAIR_CARRY' | 'DISCOUNT' | 'UNKNOWN';
export type FuturesDteBucket = 'EXPIRY_WEEK_LE_5D' | 'MID_CYCLE_6_15D' | 'FAR_CYCLE_GT_15D' | 'UNKNOWN';
export type FuturesExitMode = 'WHOLE_LOT_TRAIL' | 'SCALED_THIRDS' | 'HOLD_TO_3R';

export interface FuturesCostConfig {
  brokerageRoundTripInr?: number; // Default ₹40 (₹20 per order)
  sttSellRate?: number; // NSE Futures STT: 0.02% sell-side turnover (0.0002)
  exchangeTxnRate?: number; // NSE Futures txn: 0.00173% (0.0000173)
  sebiRate?: number; // ₹10 / crore (0.000001)
  gstRate?: number; // 18% on brokerage + txn + sebi
  stampDutyBuyRate?: number; // 0.002% buy-side turnover (0.00002)
  slippageBpsPerSide?: number; // Default 2 bps per side
}

export interface FuturesCostBreakdown {
  brokerageInr: number;
  sttInr: number;
  exchangeTxnInr: number;
  sebiInr: number;
  gstInr: number;
  stampDutyInr: number;
  slippageInr: number;
  totalInr: number;
}

const DEFAULT_FUT_COSTS: Required<FuturesCostConfig> = {
  brokerageRoundTripInr: 40,
  sttSellRate: 0.0002,
  exchangeTxnRate: 0.0000173,
  sebiRate: 0.000001,
  gstRate: 0.18,
  stampDutyBuyRate: 0.00002,
  slippageBpsPerSide: 2,
};

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export function classifyBasisRegime(basisPct: number | null | undefined): FuturesBasisRegime {
  if (typeof basisPct !== 'number' || !Number.isFinite(basisPct)) return 'UNKNOWN';
  if (basisPct < -0.05) return 'DISCOUNT';
  if (basisPct > 0.6) return 'DEEP_PREMIUM';
  return 'FAIR_CARRY';
}

export function classifyDteBucket(dte: number | null | undefined): FuturesDteBucket {
  if (typeof dte !== 'number' || !Number.isFinite(dte)) return 'UNKNOWN';
  if (dte <= 5) return 'EXPIRY_WEEK_LE_5D';
  if (dte <= 15) return 'MID_CYCLE_6_15D';
  return 'FAR_CYCLE_GT_15D';
}

export function getSessionWindowLabel(timeIst: string): string {
  const m = timeIst.match(/^(\d{2}):(\d{2})/);
  if (!m) return 'UNKNOWN';
  const hhmm = Number(m[1]) * 100 + Number(m[2]);
  if (hhmm < 1030) return '09:15–10:15';
  if (hhmm < 1230) return '10:30–12:15';
  if (hhmm < 1415) return '12:30–14:00';
  return '14:15–15:30';
}

/**
 * Exact Indian NSE Equity/Index Futures statutory cost & slippage model per lot.
 * Significantly lower than options STT (0.02% futures vs 0.1% option sell premium).
 */
export function computeFuturesRoundTripCostsInr(params: {
  entryPx: number;
  exitPx: number;
  lotSize: number;
  side: 'LONG' | 'SHORT';
  config?: FuturesCostConfig;
}): FuturesCostBreakdown {
  const cfg = { ...DEFAULT_FUT_COSTS, ...(params.config ?? {}) };
  const qty = Math.max(1, params.lotSize);
  const buyTurnover = (params.side === 'LONG' ? params.entryPx : params.exitPx) * qty;
  const sellTurnover = (params.side === 'LONG' ? params.exitPx : params.entryPx) * qty;
  const totalTurnover = buyTurnover + sellTurnover;

  const brokerageInr = cfg.brokerageRoundTripInr;
  const sttInr = sellTurnover * cfg.sttSellRate;
  const exchangeTxnInr = totalTurnover * cfg.exchangeTxnRate;
  const sebiInr = totalTurnover * cfg.sebiRate;
  const gstInr = (brokerageInr + exchangeTxnInr + sebiInr) * cfg.gstRate;
  const stampDutyInr = buyTurnover * cfg.stampDutyBuyRate;
  const slippageInr = totalTurnover * (cfg.slippageBpsPerSide / 10_000);
  const totalInr = brokerageInr + sttInr + exchangeTxnInr + sebiInr + gstInr + stampDutyInr + slippageInr;

  return {
    brokerageInr: round2(brokerageInr),
    sttInr: round2(sttInr),
    exchangeTxnInr: round2(exchangeTxnInr),
    sebiInr: round2(sebiInr),
    gstInr: round2(gstInr),
    stampDutyInr: round2(stampDutyInr),
    slippageInr: round2(slippageInr),
    totalInr: round2(totalInr),
  };
}

export interface EvaluatedFuturesTradeResult {
  entryFutPx: number;
  entrySpotPx: number | null;
  entryBasisPct: number | null;
  entryOi: number | null;
  entryOiChgPct: number | null;
  entryBuildupTag: FuturesBuildupTag | null;
  stopLossFut: number;
  t1FutPx: number;
  t2FutPx: number;
  t3FutPx: number;
  t1HitTimeIst: string | null;
  t2HitTimeIst: string | null;
  t3HitTimeIst: string | null;
  peakFutPx: number;
  peakTimeIst: string | null;
  closingFutPx: number;
  notionalInr: number;
  estMarginInr: number;
  mfeCapturePct: number | null;
  exitDateIst: string;
  exitTimeIst: string;
  exitFutPx: number;
  exitReason: string;
  rawRetPct: number;
  marginRetPct: number;
  rupeePnlPerLot: number;
  chargesSlippageInr: number;
  netPnlPerLotInr: number;
  netMarginRetPct: number;
  mfePct: number;
  maePct: number;
  mfeInrPerLot: number;
  maeInrPerLot: number;
  rMultiple: number;
  hit1r: boolean;
  hit2r: boolean;
  hit3r: boolean;
  dteAtEntry: number | null;
}

/**
 * Strictly evaluates a Futures signal against real Futures OHLCV+OI bars:
 * - Requires an entry bar at/before entryTsMs on the EXACT same IST trading day
 *   (no cross-day or future-bar fallback!).
 * - Intraday trades scan strictly post-entry same-day bars (tsMs > entryTsMs).
 * - Checks Stop-Loss FIRST on each bar (conservative fill assumption), then 1R/2R/3R.
 * - Computes exact INR/lot P&L, Margin RoM %, and NSE statutory costs.
 */
export function evaluateFuturesTradeFromBars(params: {
  bars: FuturesBarRow[];
  timeframe: string;
  side: 'LONG' | 'SHORT';
  entryDateIst: string;
  entryTsMs: number;
  expiryDateIst: string;
  lotSize: number;
  marginPct: number;
  stopLossPct?: number; // % of futures price (default 0.8% intraday / 1.5% 1h / 2.5% 1d)
  targetMode?: 'PERCENT' | 'R_MULTIPLE';
  targetsPct?: [number, number, number];
  /**
   * Exit management rule (default WHOLE_LOT_TRAIL — matches single-lot NSE Futures execution):
   * - WHOLE_LOT_TRAIL: 100% lot, moves SL -> BE after T1 and T1-lock after T2
   * - SCALED_THIRDS: books 1/3 at T1, 1/3 at T2, 1/3 at T3 with BE/T1 trail
   * - HOLD_TO_3R: legacy all-in/all-out hold to 3R or HARD_SL
   */
  exitMode?: FuturesExitMode;
  /** Fee-buffer % added past entry on BE stop after T1 (default 0.10% covers ~0.073% NSE statutory charges). */
  beBufferPct?: number;
  maxTradingDays?: number;
  costConfig?: FuturesCostConfig;
}): EvaluatedFuturesTradeResult | null {
  const {
    bars,
    timeframe,
    side,
    entryDateIst,
    entryTsMs,
    expiryDateIst,
    lotSize,
    marginPct,
    costConfig,
  } = params;
  if (!Array.isArray(bars) || bars.length === 0) return null;

  const isIntraday = timeframe === '5m' || timeframe === '15m';
  const maxDays =
    typeof params.maxTradingDays === 'number' && params.maxTradingDays >= 1
      ? Math.round(params.maxTradingDays)
      : isIntraday
      ? 1
      : timeframe === '1h'
      ? 5
      : 15;
  const exitMode: FuturesExitMode = params.exitMode ?? 'WHOLE_LOT_TRAIL';
  const beBufferPct = Math.max(0, Math.min(0.5, Number.isFinite(params.beBufferPct) ? Number(params.beBufferPct) : 0.1));
  const sorted = [...bars].sort((a, b) => a.tsMs - b.tsMs);

  // Strict same-day entry bar lookup (never fall back to next/prior day!)
  const sameDayEntryCandidates = sorted.filter(
    (b) => b.tradeDateIst === entryDateIst && b.tsMs <= entryTsMs
  );
  if (sameDayEntryCandidates.length === 0) {
    return null;
  }
  const entryBar = sameDayEntryCandidates[sameDayEntryCandidates.length - 1];
  const entryPx = entryBar.close;
  if (!Number.isFinite(entryPx) || entryPx <= 0) return null;

  const defaultSlPct = timeframe === '1d' || timeframe === '1w' ? 2.5 : timeframe === '1h' ? 2.0 : 0.8;
  const slPct = Math.max(0.15, Math.min(10, params.stopLossPct ?? defaultSlPct));
  const dir = side === 'SHORT' ? -1 : 1;
  const slDist = entryPx * (slPct / 100);
  const stopLossFut = round2(entryPx - dir * slDist);
  const defaultTargetsPct: [number, number, number] =
    params.targetsPct
      ? params.targetsPct
      : params.targetMode === 'PERCENT'
      ? timeframe === '1d' || timeframe === '1w'
        ? [2.5, 5.0, 7.5]
        : timeframe === '1h'
        ? [2.0, 4.0, 6.0]
        : [0.5, 1.0, 1.5]
      : [slPct, slPct * 2, slPct * 3];
  const t1FutPx = round2(entryPx * (1 + (dir * defaultTargetsPct[0]) / 100));
  const t2FutPx = round2(entryPx * (1 + (dir * defaultTargetsPct[1]) / 100));
  const t3FutPx = round2(entryPx * (1 + (dir * defaultTargetsPct[2]) / 100));

  const seenDates = new Set<string>([entryDateIst]);
  const postBars: FuturesBarRow[] = [];
  for (const b of sorted) {
    if (b.tsMs <= entryBar.tsMs) continue;
    if (b.tradeDateIst > expiryDateIst) break;
    if (isIntraday) {
      if (b.tradeDateIst !== entryDateIst) continue;
    } else if (!seenDates.has(b.tradeDateIst)) {
      if (seenDates.size >= maxDays) break;
      seenDates.add(b.tradeDateIst);
    }
    postBars.push(b);
  }

  let exitBar = entryBar;
  let exitPx = entryPx;
  let closingFutPx = entryPx;
  let peakFutPx = entryPx;
  let peakTimeIst: string | null = new Date(entryBar.tsMs + IST_OFFSET_MS).toISOString().slice(11, 16);
  let exitReason = postBars.length === 0 ? 'PENDING_NEXT_BAR' : isIntraday ? 'EOD_MARK' : 'MAX_HOLD_MARK';
  let maxFav = 0;
  let maxAdv = 0;
  let hit1r = false;
  let hit2r = false;
  let hit3r = false;
  let t1HitTimeIst: string | null = null;
  let t2HitTimeIst: string | null = null;
  let t3HitTimeIst: string | null = null;
  let activeSlPx = stopLossFut;
  let remainingFrac = 1;
  let weightedRealizedPx = 0;
  let exited = false;

  for (const b of postBars) {
    const bTime = new Date(b.tsMs + IST_OFFSET_MS).toISOString().slice(11, 16);
    closingFutPx = b.close;
    const favPrice = side === 'LONG' ? b.high : b.low;
    const favPx = side === 'LONG' ? b.high - entryPx : entryPx - b.low;
    const advPx = side === 'LONG' ? b.low - entryPx : entryPx - b.high;
    if (favPx > maxFav) {
      maxFav = favPx;
      peakFutPx = favPrice;
      peakTimeIst = bTime;
    }
    if (advPx < maxAdv) maxAdv = advPx;

    if (!exited) {
      exitBar = b;
      // Conservative fill: check active SL FIRST before targets on the same candle
      const slHit = side === 'LONG' ? b.low <= activeSlPx : b.high >= activeSlPx;
      if (slHit) {
        weightedRealizedPx += remainingFrac * activeSlPx;
        remainingFrac = 0;
        exitPx = round2(weightedRealizedPx);
        exitReason =
          exitMode !== 'HOLD_TO_3R' && hit2r
            ? 'T1_LOCK'
            : exitMode !== 'HOLD_TO_3R' && hit1r
            ? 'BE_STOP'
            : 'HARD_SL';
        exited = true;
        continue;
      }

      const t1Ok = side === 'LONG' ? b.high >= t1FutPx : b.low <= t1FutPx;
      const t2Ok = side === 'LONG' ? b.high >= t2FutPx : b.low <= t2FutPx;
      const t3Ok = side === 'LONG' ? b.high >= t3FutPx : b.low <= t3FutPx;
      if (t1Ok && !hit1r) {
        hit1r = true;
        t1HitTimeIst = bTime;
        if (exitMode === 'SCALED_THIRDS') {
          const slice = Math.min(remainingFrac, 1 / 3);
          weightedRealizedPx += slice * t1FutPx;
          remainingFrac -= slice;
        }
        if (exitMode !== 'HOLD_TO_3R') {
          activeSlPx = round2(entryPx * (1 + (dir * beBufferPct) / 100)); // Fee-buffered BE stop after T1
        }
      }
      if (t2Ok && !hit2r) {
        hit2r = true;
        t2HitTimeIst = bTime;
        if (exitMode === 'SCALED_THIRDS') {
          const slice = Math.min(remainingFrac, 1 / 3);
          weightedRealizedPx += slice * t2FutPx;
          remainingFrac -= slice;
        }
        if (exitMode !== 'HOLD_TO_3R') {
          activeSlPx = t1FutPx; // Lock T1 profit after T2
        }
      }
      if (t3Ok && !hit3r) {
        hit3r = true;
        t3HitTimeIst = bTime;
        weightedRealizedPx += remainingFrac * t3FutPx;
        remainingFrac = 0;
        exitPx = round2(weightedRealizedPx);
        exitReason = params.targetMode === 'PERCENT' || params.targetsPct ? 'T3_HIT' : 'T3_3R';
        exited = true;
        continue;
      }
      exitPx = round2(weightedRealizedPx + remainingFrac * b.close);
    }
  }

  const exitTimeIst = new Date(exitBar.tsMs + IST_OFFSET_MS).toISOString().slice(11, 16);
  const rawMovePerUnit = (exitPx - entryPx) * dir;
  const rawRetPct = round2((rawMovePerUnit / entryPx) * 100);
  const effMarginPct = Math.max(5, marginPct);
  const notionalInr = round2(entryPx * lotSize);
  const marginPerLot = round2(notionalInr * (effMarginPct / 100));
  const rupeePnlPerLot = round2(rawMovePerUnit * lotSize);
  const costs = computeFuturesRoundTripCostsInr({
    entryPx,
    exitPx,
    lotSize,
    side,
    config: costConfig,
  });
  const netPnlPerLotInr = round2(rupeePnlPerLot - costs.totalInr);
  const marginRetPct = marginPerLot > 0 ? round2((rupeePnlPerLot / marginPerLot) * 100) : 0;
  const netMarginRetPct = marginPerLot > 0 ? round2((netPnlPerLotInr / marginPerLot) * 100) : 0;
  const mfePct = round2((maxFav / entryPx) * 100);
  const maePct = round2((maxAdv / entryPx) * 100);
  const mfeInrPerLot = round2(maxFav * lotSize);
  const maeInrPerLot = round2(maxAdv * lotSize);
  const mfeCapturePct =
    mfeInrPerLot > 0 ? round2(Math.max(-200, Math.min(100, (netPnlPerLotInr / mfeInrPerLot) * 100))) : null;
  const rMultiple = slDist > 0 ? round2(rawMovePerUnit / slDist) : 0;

  const d0 = Date.parse(`${entryDateIst}T00:00:00Z`);
  const d1 = Date.parse(`${expiryDateIst}T00:00:00Z`);
  const dteAtEntry = Number.isFinite(d0) && Number.isFinite(d1) ? Math.max(0, Math.round((d1 - d0) / 86_400_000)) : null;

  return {
    entryFutPx: round2(entryPx),
    entrySpotPx: entryBar.spotClose,
    entryBasisPct: entryBar.basisPct,
    entryOi: entryBar.oi,
    entryOiChgPct: entryBar.oiChangePct,
    entryBuildupTag: entryBar.buildupTag,
    stopLossFut,
    t1FutPx,
    t2FutPx,
    t3FutPx,
    t1HitTimeIst,
    t2HitTimeIst,
    t3HitTimeIst,
    peakFutPx: round2(peakFutPx),
    peakTimeIst,
    closingFutPx: round2(closingFutPx),
    notionalInr,
    estMarginInr: marginPerLot,
    mfeCapturePct,
    exitDateIst: exitBar.tradeDateIst,
    exitTimeIst,
    exitFutPx: round2(exitPx),
    exitReason,
    rawRetPct,
    marginRetPct,
    rupeePnlPerLot,
    chargesSlippageInr: costs.totalInr,
    netPnlPerLotInr,
    netMarginRetPct,
    mfePct,
    maePct,
    mfeInrPerLot,
    maeInrPerLot,
    rMultiple,
    hit1r,
    hit2r,
    hit3r,
    dteAtEntry,
  };
}

export interface FuturesAttributionRow {
  key: string;
  trades: number;
  wins: number;
  winRatePct: number;
  avgRawRetPct: number;
  avgNetMarginRetPct: number;
  avgNetPnlInr: number;
  totalNetPnlInr: number;
  avgR: number;
  profitFactor: number;
}

export interface FuturesEquityPoint {
  dateIst: string;
  dayWeightPct: number;
  avgDayMarginRetPct: number;
  dailyMarginRetPct: number;
  dailyNetPnlInr: number;
  grossCapitalInr: number | null;
  peakConcurrentCapitalInr: number | null;
  peakConcurrentTrades: number;
  carryInTrades: number;
  cumMarginRetPct: number;
  cumNetPnlInr: number;
  drawdownPct: number;
  tradesCount: number;
}

export interface FuturesJournalSummary {
  totalTrades: number;
  tradingDays: number;
  wins: number;
  losses: number;
  winRatePct: number;
  avgRawRetPct: number;
  avgNetMarginRetPct: number;
  avgNetPnlPerLotInr: number;
  totalNetPnlPerLotInr: number;
  avgDailyGrossCapitalInr: number | null;
  peakDailyGrossCapitalInr: number | null;
  peakDailyGrossDateIst: string | null;
  peakConcurrentCapitalInr: number | null;
  peakConcurrentDateIst: string | null;
  peakConcurrentAtIst: string | null;
  peakConcurrentTrades: number;
  returnOnPeakCapitalPct: number | null;
  returnOnGrossPeakPct: number | null;
  totalChargesInr: number;
  avgRMultiple: number;
  expectancyInr: number;
  profitFactor: number;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  sampleWarning: string | null;
  maxDrawdownPct: number;
  maxDrawdownInr: number;
  weightingMode?: WeightingMode;
  maxTradesInDay?: number;
  slotWeightPct?: number;
  hit1rPct: number;
  hit2rPct: number;
  hit3rPct: number;
  avgMfeInr: number;
  avgMaeInr: number;
}

function computeAttribution(
  rows: FuturesTradeSignalRow[],
  keyFn: (r: FuturesTradeSignalRow) => string
): FuturesAttributionRow[] {
  const buckets = new Map<string, FuturesTradeSignalRow[]>();
  for (const r of rows) {
    const k = keyFn(r) || 'UNKNOWN';
    const list = buckets.get(k) ?? [];
    list.push(r);
    buckets.set(k, list);
  }
  return Array.from(buckets.entries())
    .map(([key, list]) => {
      const n = list.length;
      const wins = list.filter((x) => (x.netPnlPerLotInr ?? 0) > 0).length;
      const grossWin = list.reduce((s, x) => s + Math.max(0, x.netPnlPerLotInr ?? 0), 0);
      const grossLoss = list.reduce((s, x) => s + Math.max(0, -(x.netPnlPerLotInr ?? 0)), 0);
      const totalNet = list.reduce((s, x) => s + (x.netPnlPerLotInr ?? 0), 0);
      const sumRaw = list.reduce((s, x) => s + (x.rawRetPct ?? 0), 0);
      const sumRom = list.reduce((s, x) => s + (x.netMarginRetPct ?? 0), 0);
      const sumR = list.reduce((s, x) => s + (x.rMultiple ?? 0), 0);
      return {
        key,
        trades: n,
        wins,
        winRatePct: round2((wins / n) * 100),
        avgRawRetPct: round2(sumRaw / n),
        avgNetMarginRetPct: round2(sumRom / n),
        avgNetPnlInr: round2(totalNet / n),
        totalNetPnlInr: round2(totalNet),
        avgR: round2(sumR / n),
        profitFactor: grossLoss > 0 ? round2(grossWin / grossLoss) : grossWin > 0 ? 99.9 : 0,
      };
    })
    .sort((a, b) => b.totalNetPnlInr - a.totalNetPnlInr);
}

/**
 * Trade-count-weighted daily compounding summary for Futures Quant Journal (default ÷maxN).
 * Computes Margin RoM %, ₹/lot P&L, PF, Sharpe/Sortino, DD, and separate Futures attributions.
 */
export function computeFuturesJournalSummary(
  trades: FuturesTradeSignalRow[],
  sectorByTicker?: ReadonlyMap<string, string>,
  weighting?: { mode?: WeightingMode; slotPct?: number; riskPct?: number },
  capitalOpts?: { marginPct?: number; isIndexByTicker?: ReadonlyMap<string, boolean> }
): {
  summary: FuturesJournalSummary;
  equityCurve: FuturesEquityPoint[];
  matrices: {
    ENGINE: FuturesAttributionRow[];
    OI_BUILDUP: FuturesAttributionRow[];
    BASIS_REGIME: FuturesAttributionRow[];
    DTE_BUCKET: FuturesAttributionRow[];
    SIDE: FuturesAttributionRow[];
    SESSION: FuturesAttributionRow[];
    SECTOR: FuturesAttributionRow[];
  };
} {
  const wMode: WeightingMode = weighting?.mode ?? 'TRADE_WEIGHTED_DAILY';
  const live = trades.filter(
    (t) =>
      t.priceStatus === 'LIVE' &&
      t.exitReason !== 'PENDING_NEXT_BAR' &&
      t.netPnlPerLotInr !== null
  );
  const n = live.length;
  if (n === 0) {
    return {
      summary: {
        totalTrades: 0,
        tradingDays: 0,
        wins: 0,
        losses: 0,
        winRatePct: 0,
        avgRawRetPct: 0,
        avgNetMarginRetPct: 0,
        avgNetPnlPerLotInr: 0,
        totalNetPnlPerLotInr: 0,
        avgDailyGrossCapitalInr: null,
        peakDailyGrossCapitalInr: null,
        peakDailyGrossDateIst: null,
        peakConcurrentCapitalInr: null,
        peakConcurrentDateIst: null,
        peakConcurrentAtIst: null,
        peakConcurrentTrades: 0,
        returnOnPeakCapitalPct: null,
        returnOnGrossPeakPct: null,
        totalChargesInr: 0,
        avgRMultiple: 0,
        expectancyInr: 0,
        profitFactor: 0,
        sharpeRatio: null,
        sortinoRatio: null,
        sampleWarning: 'NO_LIVE_TRADES',
        maxDrawdownPct: 0,
        maxDrawdownInr: 0,
        weightingMode: wMode,
        maxTradesInDay: 0,
        slotWeightPct: 0,
        hit1rPct: 0,
        hit2rPct: 0,
        hit3rPct: 0,
        avgMfeInr: 0,
        avgMaeInr: 0,
      },
      equityCurve: [],
      matrices: {
        ENGINE: [],
        OI_BUILDUP: [],
        BASIS_REGIME: [],
        DTE_BUCKET: [],
        SIDE: [],
        SESSION: [],
        SECTOR: [],
      },
    };
  }

  const wins = live.filter((t) => (t.netPnlPerLotInr ?? 0) > 0).length;
  const losses = n - wins;
  const grossWin = live.reduce((s, t) => s + Math.max(0, t.netPnlPerLotInr ?? 0), 0);
  const grossLoss = live.reduce((s, t) => s + Math.max(0, -(t.netPnlPerLotInr ?? 0)), 0);
  const totalNet = live.reduce((s, t) => s + (t.netPnlPerLotInr ?? 0), 0);
  const totalCharges = live.reduce((s, t) => s + (t.chargesSlippageInr ?? 0), 0);
  const sumRaw = live.reduce((s, t) => s + (t.rawRetPct ?? 0), 0);
  const sumRom = live.reduce((s, t) => s + (t.netMarginRetPct ?? 0), 0);
  const sumR = live.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
  const sumMfe = live.reduce((s, t) => s + (t.mfeInrPerLot ?? 0), 0);
  const sumMae = live.reduce((s, t) => s + (t.maeInrPerLot ?? 0), 0);

  // Group by trading day & compute trade-count-weighted daily Margin RoM compounding (default ÷maxN)
  const byDay = new Map<string, FuturesTradeSignalRow[]>();
  for (const t of live) {
    const list = byDay.get(t.entryDateIst) ?? [];
    list.push(t);
    byDay.set(t.entryDateIst, list);
  }
  const sortedDays = Array.from(byDay.keys()).sort();
  const capMetrics = computeDailyCapitalMetrics(
    live
      .filter((t) => (t.entryFutPx ?? 0) > 0 && (t.lotSize ?? 0) > 0)
      .map((t) => {
        const isIdx = capitalOpts?.isIndexByTicker?.get(t.ticker) ?? false;
        const marginPct =
          capitalOpts?.marginPct && capitalOpts.marginPct > 0
            ? capitalOpts.marginPct
            : isIdx
            ? 12
            : 20;
        const exitDate = t.exitDateIst || t.entryDateIst;
        const hmMatch = String(t.exitTimeIst ?? '15:30').match(/^(\d{2}):(\d{2})/);
        const hh = hmMatch ? hmMatch[1] : '15';
        const mm = hmMatch ? hmMatch[2] : '30';
        const parsedExit = Date.parse(`${exitDate}T${hh}:${mm}:00+05:30`);
        const exitTsMs =
          Number.isFinite(parsedExit) && parsedExit > t.entryTsMs ? parsedExit : t.entryTsMs + 1;
        return {
          entryDateIst: t.entryDateIst,
          entryTsMs: t.entryTsMs,
          exitTsMs,
          capitalInr: (t.entryFutPx ?? 0) * (t.lotSize ?? 0) * (marginPct / 100),
        };
      })
  );
  const curve = computeWeightedDailyCurve(
    sortedDays.map((day) => {
      const list = byDay.get(day)!;
      return {
        dateIst: day,
        tradeRetsPct: list.map((x) => x.netMarginRetPct ?? 0),
        tradeRMultiples: list.map((x) => x.rMultiple ?? 0),
      };
    }),
    {
      mode: wMode,
      slotPct: weighting?.slotPct,
      riskPct: weighting?.riskPct,
      minDaysForRatios: 10,
    }
  );

  let cumInr = 0;
  let peakInr = 0;
  let maxDdInr = 0;
  const equityCurve: FuturesEquityPoint[] = [];

  for (const wd of curve.days) {
    const list = byDay.get(wd.dateIst)!;
    const dayInr = list.reduce((s, x) => s + (x.netPnlPerLotInr ?? 0), 0);
    cumInr += dayInr;
    if (cumInr > peakInr) peakInr = cumInr;
    const ddInr = peakInr - cumInr;
    if (ddInr > maxDdInr) maxDdInr = ddInr;

    const dayCap = capMetrics.hasData ? capMetrics.byDate.get(wd.dateIst) : undefined;
    equityCurve.push({
      dateIst: wd.dateIst,
      dayWeightPct: wd.dayWeightPct,
      avgDayMarginRetPct: wd.avgTradePct,
      dailyMarginRetPct: wd.weightedDayRetPct,
      dailyNetPnlInr: round2(dayInr),
      grossCapitalInr: capMetrics.hasData ? (dayCap?.grossCapitalInr ?? 0) : null,
      peakConcurrentCapitalInr: capMetrics.hasData ? (dayCap?.peakConcurrentCapitalInr ?? 0) : null,
      peakConcurrentTrades: dayCap?.peakConcurrentTrades ?? 0,
      carryInTrades: dayCap?.carryInTrades ?? 0,
      cumMarginRetPct: wd.cumCompoundedPct,
      cumNetPnlInr: round2(cumInr),
      drawdownPct: round2(-wd.drawdownPct),
      tradesCount: wd.trades,
    });
  }

  const lowSample = sortedDays.length < 10;
  const sharpeRatio = curve.sharpeRatio;
  const sortinoRatio = curve.sortinoRatio;

  return {
    summary: {
      totalTrades: n,
      tradingDays: sortedDays.length,
      wins,
      losses,
      winRatePct: round2((wins / n) * 100),
      avgRawRetPct: round2(sumRaw / n),
      avgNetMarginRetPct: round2(sumRom / n),
      avgNetPnlPerLotInr: round2(totalNet / n),
      totalNetPnlPerLotInr: round2(totalNet),
      avgDailyGrossCapitalInr: capMetrics.avgDailyGrossCapitalInr,
      peakDailyGrossCapitalInr: capMetrics.peakDailyGrossCapitalInr,
      peakDailyGrossDateIst: capMetrics.peakDailyGrossDateIst,
      peakConcurrentCapitalInr: capMetrics.peakConcurrentCapitalInr,
      peakConcurrentDateIst: capMetrics.peakConcurrentDateIst,
      peakConcurrentAtIst: capMetrics.peakConcurrentAtIst,
      peakConcurrentTrades: capMetrics.peakConcurrentTrades,
      returnOnPeakCapitalPct: computeReturnOnCapitalPct(round2(totalNet), capMetrics.peakConcurrentCapitalInr),
      returnOnGrossPeakPct: computeReturnOnCapitalPct(round2(totalNet), capMetrics.peakDailyGrossCapitalInr),
      totalChargesInr: round2(totalCharges),
      avgRMultiple: round2(sumR / n),
      expectancyInr: round2(totalNet / n),
      profitFactor: grossLoss > 0 ? round2(grossWin / grossLoss) : grossWin > 0 ? 99.9 : 0,
      sharpeRatio,
      sortinoRatio,
      sampleWarning: lowSample ? `LOW_SAMPLE_${sortedDays.length}D` : null,
      maxDrawdownPct: curve.maxDrawdownPct,
      maxDrawdownInr: round2(maxDdInr),
      weightingMode: curve.mode,
      maxTradesInDay: curve.maxTradesInDay,
      slotWeightPct: curve.slotWeightPct,
      hit1rPct: round2((live.filter((t) => t.hit1r).length / n) * 100),
      hit2rPct: round2((live.filter((t) => t.hit2r).length / n) * 100),
      hit3rPct: round2((live.filter((t) => t.hit3r).length / n) * 100),
      avgMfeInr: round2(sumMfe / n),
      avgMaeInr: round2(sumMae / n),
    },
    equityCurve,
    matrices: {
      ENGINE: computeAttribution(live, (r) => r.engine),
      OI_BUILDUP: computeAttribution(live, (r) => r.entryBuildupTag ?? 'NEUTRAL'),
      BASIS_REGIME: computeAttribution(live, (r) => classifyBasisRegime(r.entryBasisPct)),
      DTE_BUCKET: computeAttribution(live, (r) => classifyDteBucket(r.dteAtEntry)),
      SIDE: computeAttribution(live, (r) => r.side),
      SESSION: computeAttribution(live, (r) => getSessionWindowLabel(r.entryTimeIst)),
      SECTOR: computeAttribution(live, (r) => sectorByTicker?.get(r.ticker) ?? 'Unclassified'),
    },
  };
}

export interface InstrumentComparisonRow {
  instrument: 'CASH_EQUITY' | 'ATM_OPTIONS' | 'NEAR_FUTURES';
  label: string;
  trades: number;
  winRatePct: number;
  avgNetRetPct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  estCapitalPerTradeInr: number;
  thetaDecayDrag: string;
  bestWhen: string;
}

export function compareCashVsOptionsVsFutures(params: {
  cashRetsPct: number[];
  optionRetsPct: number[];
  futuresMarginRetsPct: number[];
  avgCashNotionalInr: number;
  avgOptionPremiumInr: number;
  avgFuturesMarginInr: number;
}): InstrumentComparisonRow[] {
  const summarize = (rets: number[]) => {
    const n = rets.length;
    if (n === 0) return { trades: 0, wr: 0, avg: 0, pf: 0, dd: 0 };
    const wins = rets.filter((r) => r > 0).length;
    const gw = rets.reduce((s, r) => s + Math.max(0, r), 0);
    const gl = rets.reduce((s, r) => s + Math.max(0, -r), 0);
    const sum = rets.reduce((s, r) => s + r, 0);
    let eq = 100;
    let peak = 100;
    let maxDd = 0;
    // Fixed 10% per-position allocation across all legs (eliminates arbitrary n>20 ? 1000 : 100 jump)
    for (const r of rets) {
      eq *= 1 + Math.max(-95, r) / 1000;
      if (eq > peak) peak = eq;
      const d = ((peak - eq) / peak) * 100;
      if (d > maxDd) maxDd = d;
    }
    return {
      trades: n,
      wr: round2((wins / n) * 100),
      avg: round2(sum / n),
      pf: gl > 0 ? round2(gw / gl) : gw > 0 ? 99.9 : 0,
      dd: round2(maxDd),
    };
  };

  const c = summarize(params.cashRetsPct);
  const o = summarize(params.optionRetsPct);
  const f = summarize(params.futuresMarginRetsPct);

  return [
    {
      instrument: 'CASH_EQUITY',
      label: 'Cash / Equity (1×)',
      trades: c.trades,
      winRatePct: c.wr,
      avgNetRetPct: c.avg,
      profitFactor: c.pf,
      maxDrawdownPct: c.dd,
      estCapitalPerTradeInr: Math.round(params.avgCashNotionalInr),
      thetaDecayDrag: 'None',
      bestWhen: 'Swing / delivery holds & low-beta compounding',
    },
    {
      instrument: 'ATM_OPTIONS',
      label: 'ATM Options (Buyer)',
      trades: o.trades,
      winRatePct: o.wr,
      avgNetRetPct: o.avg,
      profitFactor: o.pf,
      maxDrawdownPct: o.dd,
      estCapitalPerTradeInr: Math.round(params.avgOptionPremiumInr),
      thetaDecayDrag: 'High (IV + Time)',
      bestWhen: 'Cheap IV/VRP ≤ 0 & explosive intraday breakouts',
    },
    {
      instrument: 'NEAR_FUTURES',
      label: 'Near-Month Futures (~5×)',
      trades: f.trades,
      winRatePct: f.wr,
      avgNetRetPct: f.avg,
      profitFactor: f.pf,
      maxDrawdownPct: f.dd,
      estCapitalPerTradeInr: Math.round(params.avgFuturesMarginInr),
      thetaDecayDrag: 'None (Carry only)',
      bestWhen: 'High IV/VRP > 0, steady directional trends & symmetric SL',
    },
  ];
}
