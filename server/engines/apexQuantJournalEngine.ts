/**
 * Pure Chronological Quant Journal Engine for Edge Desk (VectorEdge).
 *
 * Computes fund-grade risk/return metrics, equity & drawdown curves,
 * 15-minute IST Golden-Hour / Chop-Zone heatmaps, 6-dimension attribution matrices,
 * day-by-day drill-down rollups, and deterministic actionable insights strictly
 * from chronological SL-before-T1 option-bar replays (zero peak-touch inflation).
 */
import type { ApexQualityGrade, ChronoBarInput } from './apexQualityEngine.ts';
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';

export type JournalExitReason = 'T3_COMPLETE' | 'T1_LOCK' | 'BE_STOP' | 'HARD_SL' | 'EOD_MARK';
export type SlotTag = 'GOLDEN_HOUR' | 'CHOP_ZONE' | 'NEUTRAL';

export interface JournalTradeRecord {
  id: string;
  ticker: string;
  sector: string;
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
  slFirst: boolean;
}

export interface ReplayDetailResult {
  exitPx: number;
  exitReason: JournalExitReason;
  realizedNetPct: number;
  mfePct: number;
  maePct: number;
  win: boolean;
  touch10: boolean;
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
}): ReplayDetailResult | null {
  const {
    bars,
    entryTsMs,
    entryPx,
    slPct,
    targets = [10, 20, 30],
    split = [1 / 3, 1 / 3, 1 / 3],
    costPct = 1.2,
  } = params;
  if (!Number.isFinite(entryPx) || entryPx <= 0 || !Array.isArray(bars) || bars.length === 0) {
    return null;
  }

  const entryDate = new Date(entryTsMs + IST_OFFSET_MS).toISOString().slice(0, 10);
  let t1 = false;
  let t2 = false;
  let activeSl = -Math.abs(slPct);
  let touch10 = false;
  let found = false;
  let lastClose = entryPx;
  let maxHigh = entryPx;
  let minLow = entryPx;

  for (const b of bars) {
    const rawTs = Number(b.timestamp ?? b.time ?? 0);
    const ts = rawTs > 0 && rawTs < 1e12 ? rawTs * 1000 : rawTs;
    // Match evaluateChronologicalFirstHit(): strictly after entry bar, same IST session only (no multi-day theta leak)
    if (!(ts > entryTsMs) || !(b.high > 0) || !(b.low > 0)) continue;
    const barDate = new Date(ts + IST_OFFSET_MS).toISOString().slice(0, 10);
    if (barDate !== entryDate) break;
    found = true;
    lastClose = b.close > 0 ? b.close : lastClose;
    if (b.high > maxHigh) maxHigh = b.high;
    if (b.low < minLow) minLow = b.low;

    const hiPct = ((b.high - entryPx) / entryPx) * 100;
    const loPct = ((b.low - entryPx) / entryPx) * 100;
    if (hiPct >= targets[0]) touch10 = true;

    // Conservative intraday ordering: check stop-loss before advancing targets
    if (loPct <= activeSl) {
      let ret = activeSl;
      let reason: JournalExitReason = 'HARD_SL';
      if (t2) {
        ret = targets[0] * split[0] + targets[1] * split[1] + activeSl * split[2];
        reason = 'T1_LOCK';
      } else if (t1) {
        ret = targets[0] * split[0] + activeSl * (split[1] + split[2]);
        reason = 'BE_STOP';
      }
      const exitPx = Number((entryPx * (1 + activeSl / 100)).toFixed(2));
      return {
        exitPx,
        exitReason: reason,
        realizedNetPct: Number((ret - costPct).toFixed(2)),
        mfePct: Number((((maxHigh - entryPx) / entryPx) * 100).toFixed(2)),
        maePct: Number((((minLow - entryPx) / entryPx) * 100).toFixed(2)),
        win: t1,
        touch10,
        slFirst: !t1,
      };
    }

    if (!t1 && hiPct >= targets[0]) {
      t1 = true;
      activeSl = 0;
    }
    if (!t2 && hiPct >= targets[1]) {
      t2 = true;
      activeSl = targets[0];
    }
    if (hiPct >= targets[2]) {
      const ret = targets[0] * split[0] + targets[1] * split[1] + targets[2] * split[2];
      return {
        exitPx: Number((entryPx * (1 + targets[2] / 100)).toFixed(2)),
        exitReason: 'T3_COMPLETE',
        realizedNetPct: Number((ret - costPct).toFixed(2)),
        mfePct: Number((((maxHigh - entryPx) / entryPx) * 100).toFixed(2)),
        maePct: Number((((minLow - entryPx) / entryPx) * 100).toFixed(2)),
        win: true,
        touch10: true,
        slFirst: false,
      };
    }
  }

  if (!found) return null;
  const curPct = ((lastClose - entryPx) / entryPx) * 100;
  let ret = curPct;
  if (t2) ret = targets[0] * split[0] + targets[1] * split[1] + curPct * split[2];
  else if (t1) ret = targets[0] * split[0] + curPct * (split[1] + split[2]);
  return {
    exitPx: Number(lastClose.toFixed(2)),
    exitReason: 'EOD_MARK',
    realizedNetPct: Number((ret - costPct).toFixed(2)),
    mfePct: Number((((maxHigh - entryPx) / entryPx) * 100).toFixed(2)),
    maePct: Number((((minLow - entryPx) / entryPx) * 100).toFixed(2)),
    win: t1,
    touch10,
    slFirst: false,
  };
}

export interface JournalSummaryMetrics {
  totalTrades: number;
  tradingDays: number;
  wins: number;
  losses: number;
  winRatePct: number;
  touch10Pct: number;
  hardSlRatePct: number;
  payoffRatio: number;
  profitFactor: number;
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio: number;
  expectancyPct: number;
  expectancyR: number;
  totalNetPct: number;
  totalCompoundedPct: number;
  maxDrawdownPct: number;
  avgMfePct: number;
  avgMaePct: number;
  mfeCapturePct: number;
  maxWinStreak: number;
  maxLossStreak: number;
}

export interface EquityPoint {
  dateIst: string;
  trades: number;
  dayNetPct: number;
  cumEquityPct: number;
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
  dayNetPct: number;
  cumulativeEquityPct: number;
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

export function computeJournalSummary(trades: JournalTradeRecord[]): JournalSummaryMetrics {
  const n = trades.length;
  if (n === 0) {
    return {
      totalTrades: 0,
      tradingDays: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      touch10Pct: 0,
      hardSlRatePct: 0,
      payoffRatio: 0,
      profitFactor: 0,
      sharpeRatio: 0,
      sortinoRatio: 0,
      calmarRatio: 0,
      expectancyPct: 0,
      expectancyR: 0,
      totalNetPct: 0,
      totalCompoundedPct: 0,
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
  const touch10 = sorted.filter((t) => t.touch10).length;
  const hardSl = sorted.filter((t) => t.exitReason === 'HARD_SL').length;
  const totalNet = sorted.reduce((a, t) => a + t.netPct, 0);
  const expectancyPct = totalNet / n;
  const expectancyR = sorted.reduce((a, t) => a + t.rMultiple, 0) / n;

  const posRets = sorted.filter((t) => t.netPct > 0).map((t) => t.netPct);
  const negRets = sorted.filter((t) => t.netPct < 0).map((t) => Math.abs(t.netPct));
  const avgWin = posRets.length > 0 ? posRets.reduce((a, v) => a + v, 0) / posRets.length : 0;
  const avgLoss = negRets.length > 0 ? negRets.reduce((a, v) => a + v, 0) / negRets.length : 0;
  const payoffRatio = avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : avgWin > 0 ? 99.9 : 0;

  let eq = 0;
  let peak = 0;
  let maxDd = 0;
  let comp = 1;
  let curW = 0;
  let curL = 0;
  let maxW = 0;
  let maxL = 0;

  const dayGroups = new Map<string, number[]>();
  for (const t of sorted) {
    const arr = dayGroups.get(t.entryDateIst) ?? [];
    arr.push(t.netPct);
    dayGroups.set(t.entryDateIst, arr);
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

  // Equal-weight daily basket return (prevents summing 200+ parallel intraday trades into bogus 10,000% DD)
  const dailyEntries = Array.from(dayGroups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  const dailyRets: number[] = [];
  for (const [, rets] of dailyEntries) {
    const dayAvg = rets.reduce((a, v) => a + v, 0) / Math.max(1, rets.length);
    dailyRets.push(dayAvg);
    eq += dayAvg;
    if (eq > peak) peak = eq;
    const dd = peak - eq;
    if (dd > maxDd) maxDd = dd;
    comp *= Math.max(0.5, 1 + dayAvg / 100);
  }
  const tradingDaysCount = dailyEntries.length;
  const dMean = dailyRets.reduce((a, v) => a + v, 0) / Math.max(1, dailyRets.length);
  const dVar =
    dailyRets.length > 1
      ? dailyRets.reduce((a, v) => a + (v - dMean) ** 2, 0) / (dailyRets.length - 1)
      : 0;
  const dStd = Math.sqrt(dVar);
  const sharpeRatio = dStd > 0 ? Number(((dMean / dStd) * Math.sqrt(252)).toFixed(2)) : 0;

  const downRets = dailyRets.filter((v) => v < 0);
  const downDev =
    downRets.length > 0
      ? Math.sqrt(downRets.reduce((a, v) => a + v * v, 0) / downRets.length)
      : 0;
  const sortinoRatio = downDev > 0 ? Number(((dMean / downDev) * Math.sqrt(252)).toFixed(2)) : 0;

  const calmarRatio = maxDd > 0 ? Number((eq / maxDd).toFixed(2)) : eq > 0 ? 99.9 : 0;
  const avgMfePct = sorted.reduce((a, t) => a + t.mfePct, 0) / n;
  const avgMaePct = sorted.reduce((a, t) => a + t.maePct, 0) / n;
  const mfeCapturePct = avgMfePct > 0 ? Number(Math.max(0, Math.min(100, (expectancyPct / avgMfePct) * 100)).toFixed(1)) : 0;

  return {
    totalTrades: n,
    tradingDays: tradingDaysCount,
    wins,
    losses,
    winRatePct: Number(((wins / n) * 100).toFixed(1)),
    touch10Pct: Number(((touch10 / n) * 100).toFixed(1)),
    hardSlRatePct: Number(((hardSl / n) * 100).toFixed(1)),
    payoffRatio,
    profitFactor: calcProfitFactor(sorted),
    sharpeRatio,
    sortinoRatio,
    calmarRatio,
    expectancyPct: Number(expectancyPct.toFixed(2)),
    expectancyR: Number(expectancyR.toFixed(2)),
    totalNetPct: Number(eq.toFixed(2)),
    totalCompoundedPct: Number(((comp - 1) * 100).toFixed(2)),
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    avgMfePct: Number(avgMfePct.toFixed(1)),
    avgMaePct: Number(avgMaePct.toFixed(1)),
    mfeCapturePct,
    maxWinStreak: maxW,
    maxLossStreak: maxL,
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
} {
  const gradeOrder: ApexQualityGrade[] = ['A++', 'A+', 'A', 'B', 'AVOID'];
  const GRADE = gradeOrder
    .map((g) => calcBucket(g, trades.filter((t) => t.grade === g)))
    .filter((r) => r.trades > 0);

  const CONFLUENCE = [
    calcBucket('ORB ✓ + Regime Aligned', trades.filter((t) => t.orbConfluence && t.regimeAligned === true)),
    calcBucket('ORB ✓ Only (Unaligned)', trades.filter((t) => t.orbConfluence && t.regimeAligned !== true)),
    calcBucket('Solo Momentum Flow', trades.filter((t) => !t.orbConfluence)),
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

  return { GRADE, CONFLUENCE, STARS, SECTOR, SIDE, SESSION };
}

export function computeDailyRollup(trades: JournalTradeRecord[]): {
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
  let cum = 0;
  let peak = 0;
  const ascRows: JournalDailyRow[] = [];
  const equityCurve: EquityPoint[] = [];

  for (const d of datesAsc) {
    const list = (byDay.get(d) ?? []).sort((a, b) => a.entryTsMs - b.entryTsMs);
    const dayNet = list.reduce((a, t) => a + t.netPct, 0) / Math.max(1, list.length);
    cum += dayNet;
    if (cum > peak) peak = cum;
    const dd = peak - cum;
    const wins = list.filter((t) => t.win).length;

    ascRows.push({
      dateIst: d,
      trades: list.length,
      wins,
      winRatePct: list.length > 0 ? Number(((wins / list.length) * 100).toFixed(1)) : 0,
      apexPlusPlusCount: list.filter((t) => t.grade === 'A++').length,
      orbCount: list.filter((t) => t.orbConfluence).length,
      dayNetPct: Number(dayNet.toFixed(2)),
      cumulativeEquityPct: Number(cum.toFixed(2)),
      drawdownPct: Number(dd.toFixed(2)),
      tradeDetails: list,
    });
    equityCurve.push({
      dateIst: d,
      trades: list.length,
      dayNetPct: Number(dayNet.toFixed(2)),
      cumEquityPct: Number(cum.toFixed(2)),
      drawdownPct: Number(dd.toFixed(2)),
    });
  }

  return { daily: [...ascRows].reverse(), equityCurve };
}

export function generateJournalInsights(params: {
  summary: JournalSummaryMetrics;
  timeOfDay: TimeOfDaySlotRow[];
  matrices: ReturnType<typeof computeAttributionMatrices>;
}): JournalInsightCard[] {
  const out: JournalInsightCard[] = [];
  const { summary, timeOfDay, matrices } = params;
  if (summary.totalTrades === 0) return out;

  const validSlots = timeOfDay.filter((s) => s.trades >= 5);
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

  if (summary.touch10Pct - summary.winRatePct >= 8) {
    out.push({
      tone: 'warning',
      title: `Touch Illusion Gap: ${(summary.touch10Pct - summary.winRatePct).toFixed(1)} pts`,
      detail: `${summary.touch10Pct}% touched +10% eventually, but only ${summary.winRatePct}% hit T1 strictly before SL. Rely on chronological WR.`,
    });
  }

  if (summary.mfeCapturePct > 0) {
    out.push({
      tone: summary.mfeCapturePct < 25 ? 'warning' : 'neutral',
      title: `MFE Capture: ${summary.mfeCapturePct}%`,
      detail: `Avg peak +${summary.avgMfePct}% vs net ${summary.expectancyPct >= 0 ? '+' : ''}${summary.expectancyPct}%. Adjust exit split or SL width to retain more upside.`,
    });
  }

  return out.slice(0, 6);
}
