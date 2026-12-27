/**
 * Pure Chronological Quant Journal Engine for Edge Desk (VectorEdge).
 *
 * Computes fund-grade risk/return metrics, equity & drawdown curves,
 * 15-minute IST Golden-Hour / Chop-Zone heatmaps, 6-dimension attribution matrices,
 * day-by-day drill-down rollups, and deterministic actionable insights strictly
 * from chronological SL-before-T1 option-bar replays (zero peak-touch inflation).
 */
import type {
  ApexQualityGrade,
  ApexQualityTrack,
  ChronoBarInput,
  WeinsteinStageCode,
} from './apexQualityEngine.ts';
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';
import { computeWeightedDailyCurve, type WeightingMode } from '../../shared/portfolioWeighting.ts';
import { computeDailyCapitalMetrics, computeReturnOnCapitalPct } from '../../shared/capitalMetrics.ts';

export type JournalExitReason =
  | 'T3_COMPLETE'
  | 'T2_EXIT'
  | 'T1_EXIT'
  | 'T1_LOCK'
  | 'BE_STOP'
  | 'HARD_SL'
  | 'EOD_MARK'
  | 'MAX_HOLD_MARK'
  | 'OPEN_MARK';

export type JournalExitMode =
  | 'WHOLE_LOT_TRAIL'
  | 'ALL_AT_T1'
  | 'WHOLE_LOT_T2'
  | 'WHOLE_LOT_T3'
  | 'TWO_STEP'
  | 'EVEN_THIRDS'
  | 'FRONT_LOADED';

export const EXIT_MODE_LOT_COUNT: Record<JournalExitMode, number> = {
  WHOLE_LOT_TRAIL: 1,
  ALL_AT_T1: 1,
  WHOLE_LOT_T2: 1,
  WHOLE_LOT_T3: 1,
  TWO_STEP: 2,
  EVEN_THIRDS: 3,
  FRONT_LOADED: 10,
};

export const EXIT_MODE_LABELS: Record<JournalExitMode, string> = {
  WHOLE_LOT_TRAIL: '1L · Trail SL (BE→T1→T3)',
  ALL_AT_T1: '1L · 100% @ T1',
  WHOLE_LOT_T2: '1L · 100% @ T2 (BE @ T1)',
  WHOLE_LOT_T3: '1L · Hold 100% @ T3',
  TWO_STEP: '2L · 50/50 (T1/T2)',
  EVEN_THIRDS: '3L · 1/3 each (T1/T2/T3)',
  FRONT_LOADED: '10L · 50/30/20 (5/3/2)',
};

export function isJournalExitMode(v: string): v is JournalExitMode {
  return v in EXIT_MODE_LOT_COUNT;
}
export type SlotTag = 'GOLDEN_HOUR' | 'CHOP_ZONE' | 'NEUTRAL';

export interface JournalTradeRecord {
  id: string;
  ticker: string;
  sector: string;
  timeframe?: string;
  qualityTrack?: ApexQualityTrack;
  holdDays?: number;
  dteAtEntry?: number | null;
  barResolution?: 'EXACT' | '15M_TO_1H';
  lotSize?: number | null;
  basisPct?: number | null;
  oiBuildup?: string | null;
  netPnlInr?: number | null;
  exitTsMs?: number;
  capitalRequiredInr?: number | null;
  marginPctUsed?: number | null;
  side: 'LONG' | 'SHORT';
  entryDateIst: string;
  entryTimeIst: string;
  entryTsMs: number;
  mins: number;
  stars: number;
  orbConfluence: boolean;
  regimeAligned: boolean | null;
  convictionTier: string;
  grade: ApexQualityGrade;
  apexScore: number;
  rvol: number | null;
  vrpPct: number | null;
  entryPx: number;
  exitPx: number;
  exitReason: JournalExitReason;
  netPct: number;
  mfePct: number;
  maePct: number;
  rMultiple: number;
  win: boolean;
  touch10: boolean;
  touchT1?: boolean;
  slFirst: boolean;
  stage?: WeinsteinStageCode | null;
  extFromEma20Atr?: number | null;
  prior3dOiChgPct?: number | null;
  intraOiBuildup?: string | null;
  intraOiChg3bPct?: number | null;
  isCrownJewel?: boolean;
  isCrownJewelUltra?: boolean;
  crownJewelReasons?: string[];
  crownJewelMissing?: string[];
}

export interface ReplayDetailResult {
  exitPx: number;
  exitTsMs: number;
  exitReason: JournalExitReason;
  realizedNetPct: number;
  mfePct: number;
  maePct: number;
  holdDays: number;
  win: boolean;
  touch10: boolean;
  touchT1: boolean;
  slFirst: boolean;
}

export function replayChronologicalTradeDetail(params: {
  bars: ChronoBarInput[];
  entryTsMs: number;
  entryPx: number;
  slPct: number;
  targets?: [number, number, number];
  split?: [number, number, number];
  costPct?: number;
  /** 'LONG' (default, matches option buyers) or 'SHORT' (for Futures short trades). */
  side?: 'LONG' | 'SHORT';
  /** Executable exit mode; when omitted, defaults to fractional partial booking via `split` (backwards-compatible). */
  exitMode?: JournalExitMode;
  /** Trailing breakeven fee buffer % above/below entry after T1 (clamped <= 80% of T1). */
  beBufferPct?: number;
  /** 1 = strict same IST trading day (15m default); >1 = multi-day swing/positional capped at expiry. */
  maxTradingDays?: number;
  expiryDateIst?: string | null;
}): ReplayDetailResult | null {
  const {
    bars,
    entryTsMs,
    entryPx,
    slPct,
    targets = [10, 20, 30],
    split = [1 / 3, 1 / 3, 1 / 3],
    costPct = 1.2,
    side = 'LONG',
    exitMode,
    beBufferPct = 0,
    maxTradingDays = 1,
    expiryDateIst = null,
  } = params;
  if (!Number.isFinite(entryPx) || entryPx <= 0 || !Array.isArray(bars) || bars.length === 0) {
    return null;
  }

  const effSplit: [number, number, number] =
    exitMode === 'WHOLE_LOT_TRAIL' || exitMode === 'WHOLE_LOT_T3'
      ? [0, 0, 1]
      : exitMode === 'ALL_AT_T1'
      ? [1, 0, 0]
      : exitMode === 'WHOLE_LOT_T2'
      ? [0, 1, 0]
      : exitMode === 'TWO_STEP'
      ? [0.5, 0.5, 0]
      : exitMode === 'FRONT_LOADED'
      ? [0.5, 0.3, 0.2]
      : exitMode === 'EVEN_THIRDS'
      ? [1 / 3, 1 / 3, 1 / 3]
      : split;
  const isWholeLotTrail = exitMode === 'WHOLE_LOT_TRAIL';
  const isWholeLotT2 = exitMode === 'WHOLE_LOT_T2';
  const isWholeLotT3 = exitMode === 'WHOLE_LOT_T3';
  const isAllAtT1 = exitMode === 'ALL_AT_T1' || (!exitMode && effSplit[0] >= 0.999);
  const isTwoStep = exitMode === 'TWO_STEP' || (!exitMode && effSplit[2] <= 0.0001 && effSplit[1] > 0);
  const safeBePct =
    isWholeLotTrail || isWholeLotT2 || exitMode === 'TWO_STEP'
      ? Math.min(Math.max(0, beBufferPct), targets[0] * 0.8)
      : 0;

  const dir = side === 'SHORT' ? -1 : 1;
  const maxDays = Math.max(1, Math.round(maxTradingDays));
  const entryDate = new Date(entryTsMs + IST_OFFSET_MS).toISOString().slice(0, 10);
  const seenDates = new Set<string>([entryDate]);
  let t1 = false;
  let t2 = false;
  const noInitialSl = !(slPct > 0);
  let activeSl = noInitialSl ? Number.NEGATIVE_INFINITY : -Math.abs(slPct);
  let touchT1 = false;
  let found = false;
  let lastClose = entryPx;
  let lastBarTsMs = entryTsMs;
  let maxFavPct = 0;
  let maxAdvPct = 0;
  let hitMaxHold = false;
  let hitExpiry = false;

  for (const b of bars) {
    const rawTs = Number(b.timestamp ?? b.time ?? 0);
    const ts = rawTs > 0 && rawTs < 1e12 ? rawTs * 1000 : rawTs;
    // Strictly after entry bar; intraday (maxDays === 1) stops at end of entry IST session
    if (!(ts > entryTsMs) || !(b.high > 0) || !(b.low > 0)) continue;
    const barDate = new Date(ts + IST_OFFSET_MS).toISOString().slice(0, 10);
    if (expiryDateIst && barDate > expiryDateIst) {
      hitExpiry = true;
      break;
    }
    if (barDate !== entryDate) {
      if (maxDays <= 1) break;
      if (!seenDates.has(barDate)) {
        if (seenDates.size >= maxDays) {
          hitMaxHold = true;
          break;
        }
        seenDates.add(barDate);
      }
    }
    found = true;
    lastBarTsMs = ts;
    lastClose = b.close > 0 ? b.close : lastClose;

    const favPx = dir === 1 ? b.high : b.low;
    const advPx = dir === 1 ? b.low : b.high;
    const hiPct = (((favPx - entryPx) * dir) / entryPx) * 100;
    const loPct = (((advPx - entryPx) * dir) / entryPx) * 100;
    if (hiPct > maxFavPct) maxFavPct = hiPct;
    if (loPct < maxAdvPct) maxAdvPct = loPct;
    if (hiPct >= targets[0]) touchT1 = true;

    // Conservative ordering: check stop-loss before advancing targets
    if (Number.isFinite(activeSl) && loPct <= activeSl) {
      let ret = activeSl;
      let reason: JournalExitReason = 'HARD_SL';
      let isWin = false;
      if (isWholeLotT3) {
        ret = -Math.abs(slPct);
        reason = 'HARD_SL';
        isWin = false;
      } else if (t2) {
        ret = targets[0] * effSplit[0] + targets[1] * effSplit[1] + activeSl * effSplit[2];
        reason = 'T1_LOCK';
        isWin = true;
      } else if (t1) {
        ret = targets[0] * effSplit[0] + activeSl * (effSplit[1] + effSplit[2]);
        reason = 'BE_STOP';
        isWin = true;
      }
      const exitPx = Number((entryPx * (1 + (activeSl * dir) / 100)).toFixed(2));
      return {
        exitPx,
        exitTsMs: ts,
        exitReason: reason,
        realizedNetPct: Number((ret - costPct).toFixed(2)),
        mfePct: Number(maxFavPct.toFixed(2)),
        maePct: Number(maxAdvPct.toFixed(2)),
        holdDays: seenDates.size,
        win: isWin,
        touch10: touchT1,
        touchT1,
        slFirst: !t1,
      };
    }

    if (!t1 && hiPct >= targets[0]) {
      t1 = true;
      if (isAllAtT1) {
        return {
          exitPx: Number((entryPx * (1 + (targets[0] * dir) / 100)).toFixed(2)),
          exitTsMs: ts,
          exitReason: 'T1_EXIT',
          realizedNetPct: Number((targets[0] - costPct).toFixed(2)),
          mfePct: Number(maxFavPct.toFixed(2)),
          maePct: Number(maxAdvPct.toFixed(2)),
          holdDays: seenDates.size,
          win: true,
          touch10: true,
          touchT1: true,
          slFirst: false,
        };
      }
      if (!isWholeLotT3) {
        activeSl = safeBePct;
      }
    }
    if (!t2 && hiPct >= targets[1]) {
      t2 = true;
      if (isWholeLotT2) {
        return {
          exitPx: Number((entryPx * (1 + (targets[1] * dir) / 100)).toFixed(2)),
          exitTsMs: ts,
          exitReason: 'T2_EXIT',
          realizedNetPct: Number((targets[1] - costPct).toFixed(2)),
          mfePct: Number(maxFavPct.toFixed(2)),
          maePct: Number(maxAdvPct.toFixed(2)),
          holdDays: seenDates.size,
          win: true,
          touch10: true,
          touchT1: true,
          slFirst: false,
        };
      }
      if (isTwoStep) {
        const ret = targets[0] * effSplit[0] + targets[1] * effSplit[1];
        const avgPct = targets[0] * 0.5 + targets[1] * 0.5;
        return {
          exitPx: Number((entryPx * (1 + (avgPct * dir) / 100)).toFixed(2)),
          exitTsMs: ts,
          exitReason: 'T2_EXIT',
          realizedNetPct: Number((ret - costPct).toFixed(2)),
          mfePct: Number(maxFavPct.toFixed(2)),
          maePct: Number(maxAdvPct.toFixed(2)),
          holdDays: seenDates.size,
          win: true,
          touch10: true,
          touchT1: true,
          slFirst: false,
        };
      }
      if (!isWholeLotT3) {
        activeSl = targets[0];
      }
    }
    if (hiPct >= targets[2]) {
      const ret = targets[0] * effSplit[0] + targets[1] * effSplit[1] + targets[2] * effSplit[2];
      return {
        exitPx: Number((entryPx * (1 + (targets[2] * dir) / 100)).toFixed(2)),
        exitTsMs: ts,
        exitReason: 'T3_COMPLETE',
        realizedNetPct: Number((ret - costPct).toFixed(2)),
        mfePct: Number(maxFavPct.toFixed(2)),
        maePct: Number(maxAdvPct.toFixed(2)),
        holdDays: seenDates.size,
        win: true,
        touch10: true,
        touchT1: true,
        slFirst: false,
      };
    }
  }

  if (!found) return null;
  const curPct = (((lastClose - entryPx) * dir) / entryPx) * 100;
  let ret = curPct;
  if (t2) ret = targets[0] * effSplit[0] + targets[1] * effSplit[1] + curPct * effSplit[2];
  else if (t1) ret = targets[0] * effSplit[0] + curPct * (effSplit[1] + effSplit[2]);
  const markReason: JournalExitReason =
    maxDays <= 1 ? 'EOD_MARK' : hitMaxHold || hitExpiry ? 'MAX_HOLD_MARK' : 'OPEN_MARK';
  return {
    exitPx: Number(lastClose.toFixed(2)),
    exitTsMs: lastBarTsMs,
    exitReason: markReason,
    realizedNetPct: Number((ret - costPct).toFixed(2)),
    mfePct: Number(maxFavPct.toFixed(2)),
    maePct: Number(maxAdvPct.toFixed(2)),
    holdDays: seenDates.size,
    win: t1,
    touch10: touchT1,
    touchT1,
    slFirst: false,
  };
}

export interface JournalSummaryMetrics {
  totalTrades: number;
  tradingDays: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netWinRatePct: number;
  closedTrades: number;
  openTrades: number;
  closedWinRatePct: number;
  closedT1WinRatePct: number;
  exitBreakdown: Record<JournalExitReason, number>;
  greenMarkMissedT1Count: number;
  lotsPerTrade?: number;
  touch10Pct: number;
  touchT1Pct: number;
  targetLadder: [number, number, number];
  hardSlRatePct: number;
  payoffRatio: number;
  profitFactor: number;
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio: number;
  expectancyPct: number;
  expectancyR: number;
  totalNetPct: number;
  totalNetPnlInr: number | null;
  avgDailyGrossCapitalInr: number | null;
  peakDailyGrossCapitalInr: number | null;
  peakDailyGrossDateIst: string | null;
  peakConcurrentCapitalInr: number | null;
  peakConcurrentDateIst: string | null;
  peakConcurrentAtIst: string | null;
  peakConcurrentTrades: number;
  returnOnPeakCapitalPct: number | null;
  returnOnGrossPeakPct: number | null;
  totalCompoundedPct: number;
  weightingMode?: WeightingMode;
  maxTradesInDay?: number;
  slotWeightPct?: number;
  maxDrawdownPct: number;
  avgMfePct: number;
  avgMaePct: number;
  mfeCapturePct: number;
  maxWinStreak: number;
  maxLossStreak: number;
  crownJewelCount?: number;
  crownJewelUltraCount?: number;
}

export interface EquityPoint {
  dateIst: string;
  trades: number;
  dayWeightPct: number;
  avgTradePct: number;
  dayNetPct: number;
  cumEquityPct: number;
  dayPnlInr: number | null;
  cumulativePnlInr: number | null;
  grossCapitalInr: number | null;
  peakConcurrentCapitalInr: number | null;
  peakConcurrentTrades: number;
  carryInTrades: number;
  drawdownPct: number;
}

export interface TimeOfDaySlotRow {
  slot15mIst: string;
  trades: number;
  winRatePct: number;
  avgNetPct: number;
  profitFactor: number;
  orbConfluencePct: number;
  hardSlRatePct: number;
  tag: SlotTag;
}

export interface AttributionRow {
  bucket: string;
  trades: number;
  wins: number;
  winRatePct: number;
  avgNetPct: number;
  profitFactor: number;
  hardSlRatePct: number;
  avgMfePct: number;
}

export interface JournalDailyRow {
  dateIst: string;
  trades: number;
  wins: number;
  winRatePct: number;
  apexPlusPlusCount: number;
  orbCount: number;
  dayWeightPct: number;
  avgTradePct: number;
  dayNetPct: number;
  cumulativeEquityPct: number;
  dayPnlInr: number | null;
  cumulativePnlInr: number | null;
  grossCapitalInr: number | null;
  peakConcurrentCapitalInr: number | null;
  peakConcurrentTrades: number;
  carryInTrades: number;
  drawdownPct: number;
  tradeDetails: JournalTradeRecord[];
}

export interface JournalInsightCard {
  tone: 'positive' | 'warning' | 'neutral';
  title: string;
  detail: string;
}

function calcProfitFactor(list: JournalTradeRecord[]): number {
  const gw = list.filter((t) => t.netPct > 0).reduce((a, t) => a + t.netPct, 0);
  const gl = list.filter((t) => t.netPct < 0).reduce((a, t) => a + Math.abs(t.netPct), 0);
  return gl > 0 ? Number((gw / gl).toFixed(2)) : gw > 0 ? 99.9 : 0;
}

function calcBucket(bucket: string, list: JournalTradeRecord[]): AttributionRow {
  const n = list.length;
  const wins = list.filter((t) => t.win).length;
  const hardSl = list.filter((t) => t.exitReason === 'HARD_SL').length;
  return {
    bucket,
    trades: n,
    wins,
    winRatePct: n > 0 ? Number(((wins / n) * 100).toFixed(1)) : 0,
    avgNetPct: n > 0 ? Number((list.reduce((a, t) => a + t.netPct, 0) / n).toFixed(2)) : 0,
    profitFactor: calcProfitFactor(list),
    hardSlRatePct: n > 0 ? Number(((hardSl / n) * 100).toFixed(1)) : 0,
    avgMfePct: n > 0 ? Number((list.reduce((a, t) => a + t.mfePct, 0) / n).toFixed(1)) : 0,
  };
}

export function computeJournalSummary(
  trades: JournalTradeRecord[],
  targetLadder: [number, number, number] = [10, 20, 30],
  weighting?: { mode?: WeightingMode; slotPct?: number; riskPct?: number; lotsPerTrade?: number }
): JournalSummaryMetrics {
  const wMode: WeightingMode = weighting?.mode ?? 'TRADE_WEIGHTED_DAILY';
  const n = trades.length;
  if (n === 0) {
    return {
      totalTrades: 0,
      tradingDays: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      netWinRatePct: 0,
      closedTrades: 0,
      openTrades: 0,
      closedWinRatePct: 0,
      closedT1WinRatePct: 0,
      exitBreakdown: {
        T3_COMPLETE: 0,
        T2_EXIT: 0,
        T1_EXIT: 0,
        T1_LOCK: 0,
        BE_STOP: 0,
        HARD_SL: 0,
        EOD_MARK: 0,
        MAX_HOLD_MARK: 0,
        OPEN_MARK: 0,
      },
      greenMarkMissedT1Count: 0,
      lotsPerTrade: weighting?.lotsPerTrade ?? 1,
      touch10Pct: 0,
      touchT1Pct: 0,
      targetLadder,
      hardSlRatePct: 0,
      payoffRatio: 0,
      profitFactor: 0,
      sharpeRatio: 0,
      sortinoRatio: 0,
      calmarRatio: 0,
      expectancyPct: 0,
      expectancyR: 0,
      totalNetPct: 0,
      totalNetPnlInr: null,
      avgDailyGrossCapitalInr: null,
      peakDailyGrossCapitalInr: null,
      peakDailyGrossDateIst: null,
      peakConcurrentCapitalInr: null,
      peakConcurrentDateIst: null,
      peakConcurrentAtIst: null,
      peakConcurrentTrades: 0,
      returnOnPeakCapitalPct: null,
      returnOnGrossPeakPct: null,
      totalCompoundedPct: 0,
      weightingMode: wMode,
      maxTradesInDay: 0,
      slotWeightPct: 0,
      maxDrawdownPct: 0,
      avgMfePct: 0,
      avgMaePct: 0,
      mfeCapturePct: 0,
      maxWinStreak: 0,
      maxLossStreak: 0,
    };
  }

  const sorted = [...trades].sort((a, b) => a.entryTsMs - b.entryTsMs);
  const wins = sorted.filter((t) => t.win).length;
  const losses = n - wins;
  const netWins = sorted.filter((t) => t.netPct > 0).length;
  const exitBreakdown: Record<JournalExitReason, number> = {
    T3_COMPLETE: 0,
    T2_EXIT: 0,
    T1_EXIT: 0,
    T1_LOCK: 0,
    BE_STOP: 0,
    HARD_SL: 0,
    EOD_MARK: 0,
    MAX_HOLD_MARK: 0,
    OPEN_MARK: 0,
  };
  let greenMarkMissedT1Count = 0;
  for (const t of sorted) {
    exitBreakdown[t.exitReason] = (exitBreakdown[t.exitReason] ?? 0) + 1;
    if (
      (t.exitReason === 'EOD_MARK' || t.exitReason === 'MAX_HOLD_MARK' || t.exitReason === 'OPEN_MARK') &&
      t.netPct > 0 &&
      !(t.touchT1 ?? t.touch10)
    ) {
      greenMarkMissedT1Count++;
    }
  }
  const openTrades = exitBreakdown.OPEN_MARK;
  const closedList = sorted.filter((t) => t.exitReason !== 'OPEN_MARK');
  const closedTrades = closedList.length;
  const closedNetWins = closedList.filter((t) => t.netPct > 0).length;
  const closedT1Wins = closedList.filter((t) => t.win).length;
  const touchT1 = sorted.filter((t) => t.touchT1 ?? t.touch10).length;
  const hardSl = sorted.filter((t) => t.exitReason === 'HARD_SL').length;
  const totalNet = sorted.reduce((a, t) => a + t.netPct, 0);
  const expectancyPct = totalNet / n;
  const expectancyR = sorted.reduce((a, t) => a + t.rMultiple, 0) / n;

  const posRets = sorted.filter((t) => t.netPct > 0).map((t) => t.netPct);
  const negRets = sorted.filter((t) => t.netPct < 0).map((t) => Math.abs(t.netPct));
  const avgWin = posRets.length > 0 ? posRets.reduce((a, v) => a + v, 0) / posRets.length : 0;
  const avgLoss = negRets.length > 0 ? negRets.reduce((a, v) => a + v, 0) / negRets.length : 0;
  const payoffRatio = avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : avgWin > 0 ? 99.9 : 0;

  let curW = 0;
  let curL = 0;
  let maxW = 0;
  let maxL = 0;

  const dayGroups = new Map<string, { rets: number[]; rs: number[] }>();
  for (const t of sorted) {
    const grp = dayGroups.get(t.entryDateIst) ?? { rets: [], rs: [] };
    grp.rets.push(t.netPct);
    grp.rs.push(t.rMultiple);
    dayGroups.set(t.entryDateIst, grp);
    if (t.netPct >= 0) {
      curW++;
      curL = 0;
      if (curW > maxW) maxW = curW;
    } else {
      curL++;
      curW = 0;
      if (curL > maxL) maxL = curL;
    }
  }

  // Trade-count-weighted daily compounding (default ÷maxN — eliminates equal-weight sign flips!)
  const curve = computeWeightedDailyCurve(
    Array.from(dayGroups.entries()).map(([dateIst, g]) => ({
      dateIst,
      tradeRetsPct: g.rets,
      tradeRMultiples: g.rs,
    })),
    {
      mode: wMode,
      slotPct: weighting?.slotPct,
      riskPct: weighting?.riskPct,
      minDaysForRatios: 2,
    }
  );
  const tradingDaysCount = curve.days.length;
  const sharpeRatio = curve.sharpeRatio ?? 0;
  const sortinoRatio = curve.sortinoRatio ?? 0;
  const calmarRatio = curve.calmarRatio;
  const avgMfePct = sorted.reduce((a, t) => a + t.mfePct, 0) / n;
  const avgMaePct = sorted.reduce((a, t) => a + t.maePct, 0) / n;
  const mfeCapturePct = avgMfePct > 0 ? Number(Math.max(0, Math.min(100, (expectancyPct / avgMfePct) * 100)).toFixed(1)) : 0;
  const pnlTrades = sorted.filter((t) => typeof t.netPnlInr === 'number' && Number.isFinite(t.netPnlInr));
  const totalNetPnlInr =
    pnlTrades.length > 0 ? Math.round(pnlTrades.reduce((a, t) => a + (t.netPnlInr ?? 0), 0)) : null;
  const capMetrics = computeDailyCapitalMetrics(
    sorted
      .filter((t) => typeof t.capitalRequiredInr === 'number' && Number.isFinite(t.capitalRequiredInr) && t.capitalRequiredInr > 0)
      .map((t) => ({
        entryDateIst: t.entryDateIst,
        entryTsMs: t.entryTsMs,
        exitTsMs: typeof t.exitTsMs === 'number' && t.exitTsMs > t.entryTsMs ? t.exitTsMs : t.entryTsMs + 1,
        capitalInr: t.capitalRequiredInr!,
      }))
  );
  const returnOnPeakCapitalPct = computeReturnOnCapitalPct(totalNetPnlInr, capMetrics.peakConcurrentCapitalInr);
  const returnOnGrossPeakPct = computeReturnOnCapitalPct(totalNetPnlInr, capMetrics.peakDailyGrossCapitalInr);

  return {
    totalTrades: n,
    tradingDays: tradingDaysCount,
    wins,
    losses,
    winRatePct: Number(((wins / n) * 100).toFixed(1)),
    netWinRatePct: Number(((netWins / n) * 100).toFixed(1)),
    closedTrades,
    openTrades,
    closedWinRatePct: closedTrades > 0 ? Number(((closedNetWins / closedTrades) * 100).toFixed(1)) : 0,
    closedT1WinRatePct: closedTrades > 0 ? Number(((closedT1Wins / closedTrades) * 100).toFixed(1)) : 0,
    exitBreakdown,
    greenMarkMissedT1Count,
    lotsPerTrade: weighting?.lotsPerTrade ?? 1,
    touch10Pct: Number(((touchT1 / n) * 100).toFixed(1)),
    touchT1Pct: Number(((touchT1 / n) * 100).toFixed(1)),
    targetLadder,
    hardSlRatePct: Number(((hardSl / n) * 100).toFixed(1)),
    payoffRatio,
    profitFactor: calcProfitFactor(sorted),
    sharpeRatio,
    sortinoRatio,
    calmarRatio,
    expectancyPct: Number(expectancyPct.toFixed(2)),
    expectancyR: Number(expectancyR.toFixed(2)),
    totalNetPct: curve.totalAdditivePct,
    totalNetPnlInr,
    avgDailyGrossCapitalInr: capMetrics.avgDailyGrossCapitalInr,
    peakDailyGrossCapitalInr: capMetrics.peakDailyGrossCapitalInr,
    peakDailyGrossDateIst: capMetrics.peakDailyGrossDateIst,
    peakConcurrentCapitalInr: capMetrics.peakConcurrentCapitalInr,
    peakConcurrentDateIst: capMetrics.peakConcurrentDateIst,
    peakConcurrentAtIst: capMetrics.peakConcurrentAtIst,
    peakConcurrentTrades: capMetrics.peakConcurrentTrades,
    returnOnPeakCapitalPct,
    returnOnGrossPeakPct,
    totalCompoundedPct: curve.totalCompoundedPct,
    weightingMode: curve.mode,
    maxTradesInDay: curve.maxTradesInDay,
    slotWeightPct: curve.slotWeightPct,
    maxDrawdownPct: curve.maxDrawdownPct,
    avgMfePct: Number(avgMfePct.toFixed(1)),
    avgMaePct: Number(avgMaePct.toFixed(1)),
    mfeCapturePct,
    maxWinStreak: maxW,
    maxLossStreak: maxL,
    crownJewelCount: sorted.filter((t) => t.isCrownJewel).length,
    crownJewelUltraCount: sorted.filter((t) => t.isCrownJewelUltra).length,
  };
}

export function computeTimeOfDayHeatmap(trades: JournalTradeRecord[]): TimeOfDaySlotRow[] {
  const bySlot = new Map<string, JournalTradeRecord[]>();
  for (const t of trades) {
    const slot = String(t.entryTimeIst || '09:30').slice(0, 5);
    const list = bySlot.get(slot) ?? [];
    list.push(t);
    bySlot.set(slot, list);
  }
  return Array.from(bySlot.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([slot, list]) => {
      const n = list.length;
      const wins = list.filter((t) => t.win).length;
      const wr = (wins / n) * 100;
      const avgNet = list.reduce((a, t) => a + t.netPct, 0) / n;
      const orbPct = (list.filter((t) => t.orbConfluence).length / n) * 100;
      const hardSlPct = (list.filter((t) => t.exitReason === 'HARD_SL').length / n) * 100;
      const tag: SlotTag =
        wr >= 60 && avgNet > 0 ? 'GOLDEN_HOUR' : wr < 40 || avgNet < 0 ? 'CHOP_ZONE' : 'NEUTRAL';
      return {
        slot15mIst: slot,
        trades: n,
        winRatePct: Number(wr.toFixed(1)),
        avgNetPct: Number(avgNet.toFixed(2)),
        profitFactor: calcProfitFactor(list),
        orbConfluencePct: Number(orbPct.toFixed(0)),
        hardSlRatePct: Number(hardSlPct.toFixed(0)),
        tag,
      };
    });
}

export function computeAttributionMatrices(trades: JournalTradeRecord[]): {
  GRADE: AttributionRow[];
  CONFLUENCE: AttributionRow[];
  STARS: AttributionRow[];
  SECTOR: AttributionRow[];
  SIDE: AttributionRow[];
  SESSION: AttributionRow[];
  DTE: AttributionRow[];
} {
  const gradeOrder: ApexQualityGrade[] = ['A++', 'A+', 'A', 'B', 'AVOID'];
  const GRADE = gradeOrder
    .map((g) => calcBucket(g, trades.filter((t) => t.grade === g)))
    .filter((r) => r.trades > 0);

  const hasSwing = trades.some((t) => t.qualityTrack && t.qualityTrack !== 'INTRADAY');
  const CONFLUENCE = [
    calcBucket(
      hasSwing ? 'Swing ORB ✓ + Regime' : 'ORB ✓ + Regime Aligned',
      trades.filter((t) => t.orbConfluence && t.regimeAligned === true)
    ),
    calcBucket(
      hasSwing ? 'Swing ORB ✓ Only' : 'ORB ✓ Only (Unaligned)',
      trades.filter((t) => t.orbConfluence && t.regimeAligned !== true)
    ),
    calcBucket(
      hasSwing ? 'Solo Swing + Regime' : 'Solo Momentum (Aligned)',
      trades.filter((t) => !t.orbConfluence && t.regimeAligned === true)
    ),
    calcBucket(
      hasSwing ? 'Solo Swing (Other)' : 'Solo Momentum Flow',
      trades.filter((t) => !t.orbConfluence && t.regimeAligned !== true)
    ),
  ].filter((r) => r.trades > 0);

  const STARS = [
    calcBucket('7★', trades.filter((t) => t.stars >= 7)),
    calcBucket('6★', trades.filter((t) => t.stars === 6)),
    calcBucket('5★', trades.filter((t) => t.stars === 5)),
    calcBucket('≤4★', trades.filter((t) => t.stars <= 4)),
  ].filter((r) => r.trades > 0);

  const sectorMap = new Map<string, JournalTradeRecord[]>();
  for (const t of trades) {
    const s = t.sector || 'Unclassified';
    const arr = sectorMap.get(s) ?? [];
    arr.push(t);
    sectorMap.set(s, arr);
  }
  const SECTOR = Array.from(sectorMap.entries())
    .map(([s, list]) => calcBucket(s, list))
    .sort((a, b) => b.avgNetPct - a.avgNetPct);

  const SIDE = [
    calcBucket('LONG / CE', trades.filter((t) => t.side === 'LONG')),
    calcBucket('SHORT / PE', trades.filter((t) => t.side === 'SHORT')),
  ].filter((r) => r.trades > 0);

  const SESSION = [
    calcBucket('09:30–10:30 (Morning)', trades.filter((t) => t.mins < 10 * 60 + 30)),
    calcBucket('10:30–12:00 (Mid AM)', trades.filter((t) => t.mins >= 10 * 60 + 30 && t.mins < 12 * 60)),
    calcBucket('12:00–13:30 (Lunch)', trades.filter((t) => t.mins >= 12 * 60 && t.mins < 13 * 60 + 30)),
    calcBucket('13:30+ (BTST Watch)', trades.filter((t) => t.mins >= 13 * 60 + 30)),
  ].filter((r) => r.trades > 0);

  const DTE = [
    calcBucket('< 7 DTE (Gamma/Theta)', trades.filter((t) => t.dteAtEntry !== null && t.dteAtEntry !== undefined && t.dteAtEntry < 7)),
    calcBucket('7–14 DTE (Sweet Spot)', trades.filter((t) => t.dteAtEntry !== null && t.dteAtEntry !== undefined && t.dteAtEntry >= 7 && t.dteAtEntry <= 14)),
    calcBucket('> 14 DTE (Swing Runway)', trades.filter((t) => t.dteAtEntry !== null && t.dteAtEntry !== undefined && t.dteAtEntry > 14)),
  ].filter((r) => r.trades > 0);

  return { GRADE, CONFLUENCE, STARS, SECTOR, SIDE, SESSION, DTE };
}

export function computeDailyRollup(
  trades: JournalTradeRecord[],
  weighting?: { mode?: WeightingMode; slotPct?: number; riskPct?: number }
): {
  daily: JournalDailyRow[];
  equityCurve: EquityPoint[];
} {
  const byDay = new Map<string, JournalTradeRecord[]>();
  for (const t of trades) {
    const list = byDay.get(t.entryDateIst) ?? [];
    list.push(t);
    byDay.set(t.entryDateIst, list);
  }

  const datesAsc = Array.from(byDay.keys()).sort((a, b) => a.localeCompare(b));
  const curve = computeWeightedDailyCurve(
    datesAsc.map((d) => {
      const list = (byDay.get(d) ?? []).sort((a, b) => a.entryTsMs - b.entryTsMs);
      return {
        dateIst: d,
        tradeRetsPct: list.map((t) => t.netPct),
        tradeRMultiples: list.map((t) => t.rMultiple),
      };
    }),
    {
      mode: weighting?.mode ?? 'TRADE_WEIGHTED_DAILY',
      slotPct: weighting?.slotPct,
      riskPct: weighting?.riskPct,
      minDaysForRatios: 2,
    }
  );

  const ascRows: JournalDailyRow[] = [];
  const equityCurve: EquityPoint[] = [];
  const hasAnyPnl = trades.some((t) => typeof t.netPnlInr === 'number' && Number.isFinite(t.netPnlInr));
  const capMetrics = computeDailyCapitalMetrics(
    trades
      .filter((t) => typeof t.capitalRequiredInr === 'number' && Number.isFinite(t.capitalRequiredInr) && t.capitalRequiredInr > 0)
      .map((t) => ({
        entryDateIst: t.entryDateIst,
        entryTsMs: t.entryTsMs,
        exitTsMs: typeof t.exitTsMs === 'number' && t.exitTsMs > t.entryTsMs ? t.exitTsMs : t.entryTsMs + 1,
        capitalInr: t.capitalRequiredInr!,
      }))
  );
  let cumPnlInr = 0;

  for (const wd of curve.days) {
    const list = (byDay.get(wd.dateIst) ?? []).sort((a, b) => a.entryTsMs - b.entryTsMs);
    const wins = list.filter((t) => t.win).length;
    const dayPnlInr = hasAnyPnl
      ? Math.round(list.reduce((a, t) => a + (typeof t.netPnlInr === 'number' && Number.isFinite(t.netPnlInr) ? t.netPnlInr : 0), 0))
      : null;
    if (dayPnlInr !== null) cumPnlInr += dayPnlInr;
    const cumulativePnlInr = hasAnyPnl ? cumPnlInr : null;
    const dayCap = capMetrics.hasData ? capMetrics.byDate.get(wd.dateIst) : undefined;
    ascRows.push({
      dateIst: wd.dateIst,
      trades: wd.trades,
      wins,
      winRatePct: list.length > 0 ? Number(((wins / list.length) * 100).toFixed(1)) : 0,
      apexPlusPlusCount: list.filter((t) => t.grade === 'A++').length,
      orbCount: list.filter((t) => t.orbConfluence).length,
      dayWeightPct: wd.dayWeightPct,
      avgTradePct: wd.avgTradePct,
      dayNetPct: wd.weightedDayRetPct,
      cumulativeEquityPct: wd.cumCompoundedPct,
      dayPnlInr,
      cumulativePnlInr,
      grossCapitalInr: capMetrics.hasData ? (dayCap?.grossCapitalInr ?? 0) : null,
      peakConcurrentCapitalInr: capMetrics.hasData ? (dayCap?.peakConcurrentCapitalInr ?? 0) : null,
      peakConcurrentTrades: dayCap?.peakConcurrentTrades ?? 0,
      carryInTrades: dayCap?.carryInTrades ?? 0,
      drawdownPct: wd.drawdownPct,
      tradeDetails: list,
    });
    equityCurve.push({
      dateIst: wd.dateIst,
      trades: wd.trades,
      dayWeightPct: wd.dayWeightPct,
      avgTradePct: wd.avgTradePct,
      dayNetPct: wd.weightedDayRetPct,
      cumEquityPct: wd.cumCompoundedPct,
      dayPnlInr,
      cumulativePnlInr,
      grossCapitalInr: capMetrics.hasData ? (dayCap?.grossCapitalInr ?? 0) : null,
      peakConcurrentCapitalInr: capMetrics.hasData ? (dayCap?.peakConcurrentCapitalInr ?? 0) : null,
      peakConcurrentTrades: dayCap?.peakConcurrentTrades ?? 0,
      carryInTrades: dayCap?.carryInTrades ?? 0,
      drawdownPct: wd.drawdownPct,
    });
  }

  return { daily: [...ascRows].reverse(), equityCurve };
}

export function generateJournalInsights(params: {
  summary: JournalSummaryMetrics;
  timeOfDay: TimeOfDaySlotRow[];
  matrices: ReturnType<typeof computeAttributionMatrices>;
  timeframe?: string;
}): JournalInsightCard[] {
  const out: JournalInsightCard[] = [];
  const { summary, timeOfDay, matrices, timeframe = '15m' } = params;
  if (summary.totalTrades === 0) return out;
  const t1 = summary.targetLadder?.[0] ?? 10;

  const validSlots = timeframe === '1d' ? [] : timeOfDay.filter((s) => s.trades >= 5);
  if (validSlots.length > 0) {
    const best = [...validSlots].sort((a, b) => b.avgNetPct - a.avgNetPct)[0];
    const worst = [...validSlots].sort((a, b) => a.avgNetPct - b.avgNetPct)[0];
    if (best.avgNetPct > 0) {
      out.push({
        tone: 'positive',
        title: `Golden Slot: ${best.slot15mIst} IST`,
        detail: `${best.winRatePct}% real WR, ${best.avgNetPct > 0 ? '+' : ''}${best.avgNetPct}% avg net (PF ${best.profitFactor}, n=${best.trades}).`,
      });
    }
    if (worst.avgNetPct < 0) {
      out.push({
        tone: 'warning',
        title: `Chop Window: ${worst.slot15mIst} IST`,
        detail: `${worst.winRatePct}% WR, ${worst.avgNetPct}% avg net with ${worst.hardSlRatePct}% hard-SL rate (n=${worst.trades}).`,
      });
    }
  }

  const app = matrices.GRADE.find((r) => r.bucket === 'A++');
  const avoid = matrices.GRADE.find((r) => r.bucket === 'AVOID');
  if (app && avoid) {
    const lift = Number((app.avgNetPct - avoid.avgNetPct).toFixed(2));
    out.push({
      tone: lift >= 0 ? 'positive' : 'neutral',
      title: `Apex A++ Lift vs AVOID: ${lift >= 0 ? '+' : ''}${lift}%`,
      detail: `A++: ${app.winRatePct}% WR, ${app.avgNetPct >= 0 ? '+' : ''}${app.avgNetPct}% (n=${app.trades}) vs AVOID: ${avoid.winRatePct}% WR, ${avoid.avgNetPct >= 0 ? '+' : ''}${avoid.avgNetPct}% (n=${avoid.trades}).`,
    });
  }

  const validSectors = matrices.SECTOR.filter((s) => s.trades >= 5);
  if (validSectors.length >= 2) {
    const topSec = validSectors[0];
    out.push({
      tone: topSec.avgNetPct >= 0 ? 'positive' : 'neutral',
      title: `Top Sector: ${topSec.bucket}`,
      detail: `${topSec.winRatePct}% WR, ${topSec.avgNetPct >= 0 ? '+' : ''}${topSec.avgNetPct}% avg net (PF ${topSec.profitFactor}, n=${topSec.trades}).`,
    });
  }

  const touchPct = summary.touchT1Pct ?? summary.touch10Pct;
  if (touchPct - summary.winRatePct >= 8) {
    out.push({
      tone: 'warning',
      title: `Touch +${t1}% Illusion Gap: ${(touchPct - summary.winRatePct).toFixed(1)} pts`,
      detail: `${touchPct}% touched +${t1}% eventually, but only ${summary.winRatePct}% hit T1 strictly before SL. Rely on chronological WR.`,
    });
  }

  if (summary.mfeCapturePct > 0) {
    out.push({
      tone: summary.mfeCapturePct < 25 ? 'warning' : 'neutral',
      title: `MFE Capture: ${summary.mfeCapturePct}%`,
      detail: `Avg peak +${summary.avgMfePct}% vs net ${summary.expectancyPct >= 0 ? '+' : ''}${summary.expectancyPct}%. Adjust exit split or SL width to retain more upside.`,
    });
  }

  const openSharePct = summary.totalTrades > 0 ? (summary.openTrades / summary.totalTrades) * 100 : 0;
  if (openSharePct >= 20) {
    out.unshift({
      tone: 'warning',
      title: `${openSharePct.toFixed(1)}% Still Open (OPEN_MARK)`,
      detail: `${summary.openTrades}/${summary.totalTrades} trades haven't reached T1, SL, expiry, or max hold yet. Closed-only Net WR: ${summary.closedWinRatePct}% (vs all ${summary.netWinRatePct}%).`,
    });
  } else if (summary.greenMarkMissedT1Count >= 5 && summary.netWinRatePct - summary.winRatePct >= 5) {
    out.unshift({
      tone: 'neutral',
      title: `Green Below T1: +${(summary.netWinRatePct - summary.winRatePct).toFixed(1)} pts WR Gap`,
      detail: `${summary.greenMarkMissedT1Count} profitable EOD/mark trades never touched +${t1}%, so T1-Hit WR (${summary.winRatePct}%) trails Net Profit WR (${summary.netWinRatePct}%).`,
    });
  }

  return out.slice(0, 6);
}
