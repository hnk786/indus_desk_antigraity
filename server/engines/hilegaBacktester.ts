import {
  evaluateHilegaMilegaSeries,
  normalizeHilegaMode,
  type HilegaMilegaSignalType,
  type HilegaSensitivityMode,
  type OhlcvBar,
} from './hilegaMilegaEngine.ts';
import {
  evaluateHm7StarSetup,
  type Hm7StarResult,
  type HmGateMode,
  type HmTradingStyle,
} from './hilegaStarEngine.ts';
import { computeTransactionChargesInr } from './strategy/strategyBacktester.ts';
import type { ChartOhlcvBar } from '../../src/types/market.ts';

export type HmStarTier = 7 | 6 | 5 | 4;

export interface HmBacktestStockInput {
  ticker: string;
  sector?: string | null;
  mainBars: ChartOhlcvBar[];
  htfBars?: ChartOhlcvBar[];
  deliveryPct?: number | null;
  high52w?: number | null;
  low52w?: number | null;
  epsGrowthPct?: number | null;
  change1mPct?: number | null;
}

export type HmBacktestExitReason =
  | 'HM_EXIT_SIGNAL'
  | 'STOP_LOSS_HIT'
  | 'TARGET_2R_HIT'
  | 'OPPOSITE_SIGNAL'
  | 'MAX_HOLD_EXIT'
  | 'EOD_MARK';

export interface HmBacktestTradeRecord {
  id: string;
  ticker: string;
  sector: string;
  style: HmTradingStyle;
  mode: HilegaSensitivityMode;
  gateMode: HmGateMode;
  side: 'LONG' | 'SHORT';
  entrySignal: HilegaMilegaSignalType;
  stars: number;
  maxStars: number;
  missingStars: string[];
  entryIndex: number;
  exitIndex: number;
  entryTimestampMs: number;
  exitTimestampMs: number;
  entryDateIst: string;
  entryTimeIst: string;
  exitDateIst: string;
  exitTimeIst: string;
  barsHeld: number;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  targetPrice: number;
  exitReason: HmBacktestExitReason;
  allocatedCapitalInr: number;
  quantity: number;
  grossPnlInr: number;
  chargesInr: number;
  netPnlInr: number;
  netPnlPct: number;
  rMultiple: number;
  mfePct: number;
  maePct: number;
  isWin: boolean;
}

export interface HmCohortMetrics {
  label: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  grossPnlInr: number;
  totalChargesInr: number;
  netPnlInr: number;
  avgNetPct: number;
  expectancyInr: number;
  avgRMultiple: number;
  maxDrawdownInr: number;
  maxDrawdownPct: number;
}

export interface HmStarAttributionRow {
  starKey: string;
  label: string;
  tradesWithout: number;
  winRateWithoutPct: number;
  avgNetPctWithout: number;
  netPnlWithoutInr: number;
  tradesWith: number;
  winRateWithPct: number;
  avgNetPctWith: number;
  edgeDeltaPct: number;
}

export interface HmSignalTypeRow {
  signal: HilegaMilegaSignalType;
  side: 'LONG' | 'SHORT';
  trades: number;
  winRatePct: number;
  profitFactor: number;
  avgNetPct: number;
  avgRMultiple: number;
  netPnlInr: number;
}

export interface HmSectorBreakdownRow {
  sector: string;
  trades: number;
  longTrades: number;
  shortTrades: number;
  winRatePct: number;
  profitFactor: number;
  netPnlInr: number;
  avgRMultiple: number;
}

export interface HmEquityPoint {
  tradeNum: number;
  dateIst: string;
  cumulativePnlInr: number;
  equityInr: number;
  drawdownPct: number;
}

export interface HmTierBacktestResult {
  minStars: HmStarTier;
  summary: HmCohortMetrics & {
    longTrades: number;
    shortTrades: number;
    avgMfePct: number;
    avgMaePct: number;
    sharpeRatio: number;
    exitBreakdown: Record<HmBacktestExitReason, number>;
  };
  equityCurve: HmEquityPoint[];
  bySignalType: HmSignalTypeRow[];
  bySector: HmSectorBreakdownRow[];
  starAttribution: HmStarAttributionRow[];
  trades: HmBacktestTradeRecord[];
}

export interface HmModeComparisonRow {
  mode: HilegaSensitivityMode;
  trades: number;
  winRatePct: number;
  profitFactor: number;
  netPnlInr: number;
  avgNetPct: number;
  avgRMultiple: number;
  maxDrawdownPct: number;
}

export interface HmMultiTierBacktestResult {
  generatedAtIso: string;
  style: HmTradingStyle;
  mode: HilegaSensitivityMode;
  gateMode: HmGateMode;
  directionMode: 'BOTH' | 'LONG_ONLY';
  symbolsTested: number;
  symbolsWithTrades: number;
  capitalPerTradeInr: number;
  maxHoldBars: number;
  targetRMultiple: number;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  tiers: Record<HmStarTier, HmTierBacktestResult>;
  modeComparison: HmModeComparisonRow[];
}

const IST_OFFSET_MS = 330 * 60_000;

const ENTRY_LONG_SIGNALS = new Set<HilegaMilegaSignalType>([
  'BOTTOM_REVERSAL_BUY',
  'ADD_LONG_20SMA',
  'HIGH_BREAKOUT_LONG',
  'EARLY_BULL_DIV',
  'EARLY_BUY_TURN',
  'EARLY_WMA_HOOK',
  'BUY_ENTRY',
  'ADD_STRENGTH',
  'PULLBACK_20EMA',
  'ADV_HIGH_BREAK',
]);

const ENTRY_SHORT_SIGNALS = new Set<HilegaMilegaSignalType>([
  'TOP_REVERSAL_SHORT',
  'ADD_SHORT_20SMA',
  'LOW_BREAKDOWN_SHORT',
  'EARLY_BEAR_DIV',
  'EARLY_SHORT',
  'ADV_LOW_BREAK',
]);

const EXIT_LONG_SIGNALS = new Set<HilegaMilegaSignalType>([
  'EXIT_LONG',
  'EARLY_FULL_EXIT',
  'FULL_EXIT',
  'TOP_REVERSAL_SHORT',
  'EARLY_SHORT',
]);

const EXIT_SHORT_SIGNALS = new Set<HilegaMilegaSignalType>([
  'EXIT_SHORT',
  'BOTTOM_REVERSAL_BUY',
  'EARLY_BUY_TURN',
  'BUY_ENTRY',
]);

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round1(n: number): number {
  return Number(n.toFixed(1));
}

function toIstDateAndTime(epochRaw: number): {
  epochMs: number;
  dateIst: string;
  timeIst: string;
} {
  const epochMs = epochRaw > 1e12 ? epochRaw : epochRaw * 1000;
  const ist = new Date(epochMs + IST_OFFSET_MS);
  const dateIst = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(
    2,
    '0'
  )}-${String(ist.getUTCDate()).padStart(2, '0')}`;
  const timeIst = `${String(ist.getUTCHours()).padStart(2, '0')}:${String(
    ist.getUTCMinutes()
  ).padStart(2, '0')}`;
  return { epochMs, dateIst, timeIst };
}

function toHmBars(bars: ChartOhlcvBar[]): OhlcvBar[] {
  return bars.map((b) => ({
    time: Math.floor((b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000) / 1000),
    timestamp: b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume,
  }));
}

function defaultMaxHoldBars(style: HmTradingStyle): number {
  switch (style) {
    case 'INTRADAY':
      return 18;
    case 'SWING':
      return 12;
    case 'POSITIONAL':
      return 16;
    case 'INVESTMENT':
      return 12;
  }
}

function summarizeCohort(
  label: string,
  trades: HmBacktestTradeRecord[],
  baseEquityInr: number
): HmCohortMetrics {
  const sorted = [...trades].sort((a, b) => a.exitTimestampMs - b.exitTimestampMs);
  const count = sorted.length;
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLossAbs = 0;
  let totalGross = 0;
  let totalCharges = 0;
  let totalNet = 0;
  let sumR = 0;
  let sumPct = 0;
  let peakEq = baseEquityInr;
  let curEq = baseEquityInr;
  let maxDdInr = 0;
  let maxDdPct = 0;

  for (const t of sorted) {
    totalGross += t.grossPnlInr;
    totalCharges += t.chargesInr;
    totalNet += t.netPnlInr;
    sumR += t.rMultiple;
    sumPct += t.netPnlPct;

    if (t.netPnlInr > 0) {
      wins++;
      grossWin += t.netPnlInr;
    } else {
      losses++;
      grossLossAbs += Math.abs(t.netPnlInr);
    }

    curEq += t.netPnlInr;
    if (curEq > peakEq) peakEq = curEq;
    const ddInr = peakEq - curEq;
    const ddPct = peakEq > 0 ? (ddInr / peakEq) * 100 : 0;
    if (ddInr > maxDdInr) maxDdInr = ddInr;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
  }

  const pf = grossLossAbs > 0 ? grossWin / grossLossAbs : grossWin > 0 ? 99.9 : 0;

  return {
    label,
    trades: count,
    wins,
    losses,
    winRatePct: count > 0 ? round1((wins / count) * 100) : 0,
    profitFactor: round2(pf),
    grossPnlInr: Math.round(totalGross),
    totalChargesInr: Math.round(totalCharges),
    netPnlInr: Math.round(totalNet),
    avgNetPct: count > 0 ? round2(sumPct / count) : 0,
    expectancyInr: count > 0 ? Math.round(totalNet / count) : 0,
    avgRMultiple: count > 0 ? round2(sumR / count) : 0,
    maxDrawdownInr: Math.round(maxDdInr),
    maxDrawdownPct: round2(maxDdPct),
  };
}

function buildEquityCurve(
  trades: HmBacktestTradeRecord[],
  baseEquityInr: number
): HmEquityPoint[] {
  const sorted = [...trades].sort((a, b) => a.exitTimestampMs - b.exitTimestampMs);
  let cur = baseEquityInr;
  let peak = baseEquityInr;
  let cumPnl = 0;
  return sorted.map((t, idx) => {
    cumPnl += t.netPnlInr;
    cur += t.netPnlInr;
    if (cur > peak) peak = cur;
    const ddPct = peak > 0 ? ((peak - cur) / peak) * 100 : 0;
    return {
      tradeNum: idx + 1,
      dateIst: t.exitDateIst,
      cumulativePnlInr: Math.round(cumPnl),
      equityInr: Math.round(cur),
      drawdownPct: round2(ddPct),
    };
  });
}

function computeStarAttribution(
  trades: HmBacktestTradeRecord[]
): HmStarAttributionRow[] {
  const canonicalStars = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'];

  const rows: HmStarAttributionRow[] = [];
  for (const key of canonicalStars) {
    const prefix = `${key}:`;
    const without = trades.filter((t) =>
      t.missingStars.some((m) => m.startsWith(prefix) || m === key)
    );
    const withStar = trades.filter(
      (t) => !t.missingStars.some((m) => m.startsWith(prefix) || m === key)
    );
    if (without.length === 0 && withStar.length === 0) continue;

    const wOut = without.filter((t) => t.isWin).length;
    const wIn = withStar.filter((t) => t.isWin).length;
    const avgOut =
      without.length > 0
        ? without.reduce((a, t) => a + t.netPnlPct, 0) / without.length
        : 0;
    const avgIn =
      withStar.length > 0
        ? withStar.reduce((a, t) => a + t.netPnlPct, 0) / withStar.length
        : 0;
    const pnlOut = without.reduce((a, t) => a + t.netPnlInr, 0);

    const sampleLabel =
      without
        .find((t) => t.missingStars.some((m) => m.startsWith(prefix) || m === key))
        ?.missingStars.find((m) => m.startsWith(prefix) || m === key) ?? key;

    rows.push({
      starKey: key,
      label: sampleLabel,
      tradesWithout: without.length,
      winRateWithoutPct: without.length > 0 ? round1((wOut / without.length) * 100) : 0,
      avgNetPctWithout: round2(avgOut),
      netPnlWithoutInr: Math.round(pnlOut),
      tradesWith: withStar.length,
      winRateWithPct: withStar.length > 0 ? round1((wIn / withStar.length) * 100) : 0,
      avgNetPctWith: round2(avgIn),
      edgeDeltaPct: round2(avgIn - avgOut),
    });
  }
  return rows.sort((a, b) => b.edgeDeltaPct - a.edgeDeltaPct);
}

function summarizeBySignalType(trades: HmBacktestTradeRecord[]): HmSignalTypeRow[] {
  const groups = new Map<string, HmBacktestTradeRecord[]>();
  for (const t of trades) {
    const key = `${t.entrySignal}::${t.side}`;
    const arr = groups.get(key) ?? [];
    arr.push(t);
    groups.set(key, arr);
  }
  const rows: HmSignalTypeRow[] = [];
  for (const list of groups.values()) {
    const first = list[0];
    const wins = list.filter((t) => t.isWin);
    const grossWin = wins.reduce((a, t) => a + t.netPnlInr, 0);
    const grossLossAbs = Math.abs(
      list.filter((t) => !t.isWin).reduce((a, t) => a + t.netPnlInr, 0)
    );
    const netPnl = list.reduce((a, t) => a + t.netPnlInr, 0);
    const avgPct = list.reduce((a, t) => a + t.netPnlPct, 0) / list.length;
    const avgR = list.reduce((a, t) => a + t.rMultiple, 0) / list.length;
    rows.push({
      signal: first.entrySignal,
      side: first.side,
      trades: list.length,
      winRatePct: round1((wins.length / list.length) * 100),
      profitFactor: round2(
        grossLossAbs > 0 ? grossWin / grossLossAbs : grossWin > 0 ? 99.9 : 0
      ),
      avgNetPct: round2(avgPct),
      avgRMultiple: round2(avgR),
      netPnlInr: Math.round(netPnl),
    });
  }
  return rows.sort((a, b) => b.netPnlInr - a.netPnlInr);
}

function summarizeBySector(trades: HmBacktestTradeRecord[]): HmSectorBreakdownRow[] {
  const groups = new Map<string, HmBacktestTradeRecord[]>();
  for (const t of trades) {
    const arr = groups.get(t.sector) ?? [];
    arr.push(t);
    groups.set(t.sector, arr);
  }
  const rows: HmSectorBreakdownRow[] = [];
  for (const [sector, list] of groups.entries()) {
    const wins = list.filter((t) => t.isWin);
    const grossWin = wins.reduce((a, t) => a + t.netPnlInr, 0);
    const grossLossAbs = Math.abs(
      list.filter((t) => !t.isWin).reduce((a, t) => a + t.netPnlInr, 0)
    );
    rows.push({
      sector,
      trades: list.length,
      longTrades: list.filter((t) => t.side === 'LONG').length,
      shortTrades: list.filter((t) => t.side === 'SHORT').length,
      winRatePct: round1((wins.length / list.length) * 100),
      profitFactor: round2(
        grossLossAbs > 0 ? grossWin / grossLossAbs : grossWin > 0 ? 99.9 : 0
      ),
      netPnlInr: Math.round(list.reduce((a, t) => a + t.netPnlInr, 0)),
      avgRMultiple: round2(list.reduce((a, t) => a + t.rMultiple, 0) / list.length),
    });
  }
  return rows.sort((a, b) => b.netPnlInr - a.netPnlInr);
}

function simulateTradesOnStock(params: {
  stock: HmBacktestStockInput;
  style: HmTradingStyle;
  mode: HilegaSensitivityMode;
  gateMode: HmGateMode;
  directionMode: 'BOTH' | 'LONG_ONLY';
  capitalPerTradeInr: number;
  maxHoldBars: number;
  targetRMultiple: number;
  segment: 'EQUITY' | 'FNO';
  evaluateStars: boolean;
}): HmBacktestTradeRecord[] {
  const {
    stock,
    style,
    mode,
    gateMode,
    directionMode,
    capitalPerTradeInr,
    maxHoldBars,
    targetRMultiple,
    segment,
    evaluateStars,
  } = params;
  const mainBars = toHmBars(stock.mainBars);
  if (mainBars.length < 40) return [];
  const htfBarsAll = stock.htfBars ? toHmBars(stock.htfBars) : [];
  const series = evaluateHilegaMilegaSeries(mainBars, { mode });

  const trades: HmBacktestTradeRecord[] = [];
  const warmup = Math.min(35, Math.max(20, Math.floor(mainBars.length * 0.15)));
  let i = warmup;

  while (i < mainBars.length - 1) {
    const pt = series[i];
    const snap = pt?.snapshot;
    if (!snap) {
      i++;
      continue;
    }

    let side: 'LONG' | 'SHORT' | null = null;
    if (ENTRY_LONG_SIGNALS.has(pt.signal)) side = 'LONG';
    else if (directionMode === 'BOTH' && ENTRY_SHORT_SIGNALS.has(pt.signal)) side = 'SHORT';

    if (!side) {
      i++;
      continue;
    }

    const entryBar = mainBars[i];
    const entryPrice = entryBar.close;
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
      i++;
      continue;
    }

    const entryIst = toIstDateAndTime(entryBar.timestamp ?? entryBar.time ?? 0);

    let stars = Math.round((snap.score / 100) * 7);
    let maxStars = 7;
    let missingStars: string[] = [];
    if (evaluateStars) {
      const sliceMain = mainBars.slice(Math.max(0, i - 140), i + 1);
      const cutMs = entryIst.epochMs;
      const sliceHtf =
        htfBarsAll.length > 0
          ? htfBarsAll.filter((b) => {
              const t = b.timestamp ?? b.time ?? 0;
              return (t > 1e12 ? t : t * 1000) <= cutMs;
            })
          : undefined;
      const seven: Hm7StarResult = evaluateHm7StarSetup({
        style,
        gateMode,
        mainBars: sliceMain,
        htfBars: sliceHtf && sliceHtf.length >= 25 ? sliceHtf.slice(-120) : undefined,
        deliveryPct: stock.deliveryPct ?? null,
        high52w: stock.high52w ?? null,
        low52w: stock.low52w ?? null,
        rsOutperforming:
          typeof stock.change1mPct === 'number' && Number.isFinite(stock.change1mPct)
            ? stock.change1mPct >= 2
            : null,
        earningsGrowthPct: stock.epsGrowthPct ?? null,
      });
      stars = seven.finalStars;
      maxStars = seven.activeStarsDenominator || 7;
      missingStars = seven.stars
        .filter((s) => !s.na && !s.passed)
        .map((s) => `S${s.star}: ${s.label}`);
    }

    let stopLoss = snap.stopLoss;
    if (!Number.isFinite(stopLoss) || stopLoss <= 0) {
      stopLoss = side === 'LONG' ? entryPrice * 0.975 : entryPrice * 1.025;
    }
    const rawRiskPct =
      side === 'LONG'
        ? (entryPrice - stopLoss) / entryPrice
        : (stopLoss - entryPrice) / entryPrice;
    const clampedRiskPct = Math.max(0.005, Math.min(0.06, rawRiskPct > 0 ? rawRiskPct : 0.02));
    stopLoss =
      side === 'LONG'
        ? round2(entryPrice * (1 - clampedRiskPct))
        : round2(entryPrice * (1 + clampedRiskPct));

    const riskPerShare = Math.max(0.01, Math.abs(entryPrice - stopLoss));
    const targetPrice =
      side === 'LONG'
        ? round2(entryPrice + riskPerShare * targetRMultiple)
        : round2(entryPrice - riskPerShare * targetRMultiple);

    let exitIndex = Math.min(mainBars.length - 1, i + maxHoldBars);
    let exitPrice = mainBars[exitIndex].close;
    let exitReason: HmBacktestExitReason =
      i + maxHoldBars >= mainBars.length - 1 ? 'EOD_MARK' : 'MAX_HOLD_EXIT';
    let mfePct = 0;
    let maePct = 0;

    for (let j = i + 1; j <= Math.min(mainBars.length - 1, i + maxHoldBars); j++) {
      const b = mainBars[j];
      const bIst = toIstDateAndTime(b.timestamp ?? b.time ?? 0);

      if (side === 'LONG') {
        const fav = ((b.high - entryPrice) / entryPrice) * 100;
        const adv = ((b.low - entryPrice) / entryPrice) * 100;
        if (fav > mfePct) mfePct = fav;
        if (adv < maePct) maePct = adv;

        if (style === 'INTRADAY' && bIst.dateIst !== entryIst.dateIst) {
          const prev = mainBars[j - 1];
          exitIndex = j - 1;
          exitPrice = prev.close;
          exitReason = 'EOD_MARK';
          break;
        }
        if (b.low <= stopLoss) {
          exitIndex = j;
          exitPrice = stopLoss;
          exitReason = 'STOP_LOSS_HIT';
          break;
        }
        if (b.high >= targetPrice) {
          exitIndex = j;
          exitPrice = targetPrice;
          exitReason = 'TARGET_2R_HIT';
          break;
        }
        const sigJ = series[j]?.signal;
        if (sigJ && EXIT_LONG_SIGNALS.has(sigJ)) {
          exitIndex = j;
          exitPrice = b.close;
          exitReason = ENTRY_SHORT_SIGNALS.has(sigJ) ? 'OPPOSITE_SIGNAL' : 'HM_EXIT_SIGNAL';
          break;
        }
      } else {
        const fav = ((entryPrice - b.low) / entryPrice) * 100;
        const adv = ((entryPrice - b.high) / entryPrice) * 100;
        if (fav > mfePct) mfePct = fav;
        if (adv < maePct) maePct = adv;

        if (style === 'INTRADAY' && bIst.dateIst !== entryIst.dateIst) {
          const prev = mainBars[j - 1];
          exitIndex = j - 1;
          exitPrice = prev.close;
          exitReason = 'EOD_MARK';
          break;
        }
        if (b.high >= stopLoss) {
          exitIndex = j;
          exitPrice = stopLoss;
          exitReason = 'STOP_LOSS_HIT';
          break;
        }
        if (b.low <= targetPrice) {
          exitIndex = j;
          exitPrice = targetPrice;
          exitReason = 'TARGET_2R_HIT';
          break;
        }
        const sigJ = series[j]?.signal;
        if (sigJ && EXIT_SHORT_SIGNALS.has(sigJ)) {
          exitIndex = j;
          exitPrice = b.close;
          exitReason = ENTRY_LONG_SIGNALS.has(sigJ) ? 'OPPOSITE_SIGNAL' : 'HM_EXIT_SIGNAL';
          break;
        }
      }
      exitIndex = j;
      exitPrice = b.close;
    }

    const exitBar = mainBars[exitIndex];
    const exitIst = toIstDateAndTime(exitBar.timestamp ?? exitBar.time ?? 0);
    const quantity = Math.max(1, Math.floor(capitalPerTradeInr / entryPrice));
    const allocatedCapitalInr = Math.round(quantity * entryPrice);
    const rawDiff = side === 'LONG' ? exitPrice - entryPrice : entryPrice - exitPrice;
    const grossPnlInr = rawDiff * quantity;
    const chargesInr = computeTransactionChargesInr(
      segment,
      style === 'INTRADAY' ? 'MIS' : 'CNC',
      allocatedCapitalInr
    );
    const netPnlInr = grossPnlInr - chargesInr;
    const netPnlPct = allocatedCapitalInr > 0 ? (netPnlInr / allocatedCapitalInr) * 100 : 0;
    const rMultiple = rawDiff / riskPerShare;

    trades.push({
      id: `${stock.ticker}-${entryIst.dateIst}-${entryIst.timeIst}-${side}-${i}`,
      ticker: stock.ticker.toUpperCase(),
      sector: stock.sector || 'Diversified',
      style,
      mode,
      gateMode,
      side,
      entrySignal: pt.signal,
      stars,
      maxStars,
      missingStars,
      entryIndex: i,
      exitIndex,
      entryTimestampMs: entryIst.epochMs,
      exitTimestampMs: exitIst.epochMs,
      entryDateIst: entryIst.dateIst,
      entryTimeIst: entryIst.timeIst,
      exitDateIst: exitIst.dateIst,
      exitTimeIst: exitIst.timeIst,
      barsHeld: Math.max(1, exitIndex - i),
      entryPrice: round2(entryPrice),
      exitPrice: round2(exitPrice),
      stopLoss,
      targetPrice,
      exitReason,
      allocatedCapitalInr,
      quantity,
      grossPnlInr: Math.round(grossPnlInr),
      chargesInr: Math.round(chargesInr),
      netPnlInr: Math.round(netPnlInr),
      netPnlPct: round2(netPnlPct),
      rMultiple: round2(rMultiple),
      mfePct: round2(mfePct),
      maePct: round2(maePct),
      isWin: netPnlInr > 0,
    });

    i = Math.max(i + 1, exitIndex + 1);
  }

  return trades;
}

function summarizeTier(
  minStars: HmStarTier,
  style: HmTradingStyle,
  trades: HmBacktestTradeRecord[],
  capitalPerTradeInr: number
): HmTierBacktestResult {
  const baseEquity = Math.max(100_000, capitalPerTradeInr * 5);
  const base = summarizeCohort(`${minStars}★+ HM ${style}`, trades, baseEquity);
  const exitBreakdown: Record<HmBacktestExitReason, number> = {
    HM_EXIT_SIGNAL: 0,
    STOP_LOSS_HIT: 0,
    TARGET_2R_HIT: 0,
    OPPOSITE_SIGNAL: 0,
    MAX_HOLD_EXIT: 0,
    EOD_MARK: 0,
  };
  for (const t of trades) {
    exitBreakdown[t.exitReason] = (exitBreakdown[t.exitReason] ?? 0) + 1;
  }

  const dailyPnl = new Map<string, number>();
  for (const t of trades) {
    dailyPnl.set(t.exitDateIst, (dailyPnl.get(t.exitDateIst) ?? 0) + t.netPnlInr);
  }
  const rets = Array.from(dailyPnl.values()).map((p) => p / baseEquity);
  let sharpeRatio = 0;
  if (rets.length >= 2) {
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance =
      rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
    const std = Math.sqrt(variance);
    if (std > 1e-9) {
      sharpeRatio = round2((mean / std) * Math.sqrt(252));
    }
  }

  return {
    minStars,
    summary: {
      ...base,
      longTrades: trades.filter((t) => t.side === 'LONG').length,
      shortTrades: trades.filter((t) => t.side === 'SHORT').length,
      avgMfePct:
        trades.length > 0
          ? round2(trades.reduce((a, t) => a + t.mfePct, 0) / trades.length)
          : 0,
      avgMaePct:
        trades.length > 0
          ? round2(trades.reduce((a, t) => a + t.maePct, 0) / trades.length)
          : 0,
      sharpeRatio,
      exitBreakdown,
    },
    equityCurve: buildEquityCurve(trades, baseEquity),
    bySignalType: summarizeBySignalType(trades),
    bySector: summarizeBySector(trades),
    starAttribution: computeStarAttribution(trades),
    trades: [...trades].sort((a, b) => b.entryTimestampMs - a.entryTimestampMs),
  };
}

export function runHilegaMultiTierBacktest(params: {
  stocks: HmBacktestStockInput[];
  style?: HmTradingStyle;
  mode?: HilegaSensitivityMode;
  gateMode?: HmGateMode;
  directionMode?: 'BOTH' | 'LONG_ONLY';
  capitalPerTradeInr?: number;
  maxHoldBars?: number;
  targetRMultiple?: number;
  segment?: 'EQUITY' | 'FNO';
  includeModeComparison?: boolean;
}): HmMultiTierBacktestResult {
  const style: HmTradingStyle = params.style ?? 'SWING';
  const mode = normalizeHilegaMode(params.mode ?? 'STATE_MACHINE');
  const gateMode: HmGateMode =
    params.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';
  const directionMode = params.directionMode === 'LONG_ONLY' ? 'LONG_ONLY' : 'BOTH';
  const capitalPerTradeInr = Math.max(10_000, params.capitalPerTradeInr ?? 100_000);
  const maxHoldBars = Math.max(2, Math.min(40, params.maxHoldBars ?? defaultMaxHoldBars(style)));
  const targetRMultiple = Math.max(1, Math.min(5, params.targetRMultiple ?? 2));
  const segment = params.segment ?? (style === 'INTRADAY' ? 'FNO' : 'EQUITY');

  const allTrades: HmBacktestTradeRecord[] = [];
  const symbolsWithTrades = new Set<string>();

  for (const stock of params.stocks) {
    const trades = simulateTradesOnStock({
      stock,
      style,
      mode,
      gateMode,
      directionMode,
      capitalPerTradeInr,
      maxHoldBars,
      targetRMultiple,
      segment,
      evaluateStars: true,
    });
    if (trades.length > 0) {
      symbolsWithTrades.add(stock.ticker.toUpperCase());
      allTrades.push(...trades);
    }
  }

  const tierList: HmStarTier[] = [7, 6, 5, 4];
  const tiers = {} as Record<HmStarTier, HmTierBacktestResult>;
  for (const tier of tierList) {
    const filtered = allTrades.filter((t) => t.stars >= tier);
    tiers[tier] = summarizeTier(tier, style, filtered, capitalPerTradeInr);
  }

  const modeComparison: HmModeComparisonRow[] = [];
  if (params.includeModeComparison !== false) {
    const allModes: HilegaSensitivityMode[] = [
      'STATE_MACHINE',
      'BALANCED_EARLY',
      'AGGRESSIVE_EARLY',
      'CLASSIC_50',
    ];
    for (const m of allModes) {
      if (m === mode) {
        const s = summarizeCohort(m, allTrades, Math.max(100_000, capitalPerTradeInr * 5));
        modeComparison.push({
          mode: m,
          trades: s.trades,
          winRatePct: s.winRatePct,
          profitFactor: s.profitFactor,
          netPnlInr: s.netPnlInr,
          avgNetPct: s.avgNetPct,
          avgRMultiple: s.avgRMultiple,
          maxDrawdownPct: s.maxDrawdownPct,
        });
        continue;
      }
      const modeTrades: HmBacktestTradeRecord[] = [];
      for (const stock of params.stocks) {
        modeTrades.push(
          ...simulateTradesOnStock({
            stock,
            style,
            mode: m,
            gateMode,
            directionMode,
            capitalPerTradeInr,
            maxHoldBars,
            targetRMultiple,
            segment,
            evaluateStars: false,
          })
        );
      }
      const s = summarizeCohort(m, modeTrades, Math.max(100_000, capitalPerTradeInr * 5));
      modeComparison.push({
        mode: m,
        trades: s.trades,
        winRatePct: s.winRatePct,
        profitFactor: s.profitFactor,
        netPnlInr: s.netPnlInr,
        avgNetPct: s.avgNetPct,
        avgRMultiple: s.avgRMultiple,
        maxDrawdownPct: s.maxDrawdownPct,
      });
    }
  }

  const dates = allTrades.map((t) => t.entryDateIst).sort();

  return {
    generatedAtIso: new Date().toISOString(),
    style,
    mode,
    gateMode,
    directionMode,
    symbolsTested: params.stocks.length,
    symbolsWithTrades: symbolsWithTrades.size,
    capitalPerTradeInr,
    maxHoldBars,
    targetRMultiple,
    dateRangeStart: dates[0] ?? null,
    dateRangeEnd: dates[dates.length - 1] ?? null,
    tiers,
    modeComparison,
  };
}
