import type { ChartOhlcvBar } from '../../src/types/market.ts';
import {
  computeAltronMacdSeries,
  computeAltronOverlay,
  computeAltronTrendSeries,
  normalizeAltronParams,
  resampleBarsTo4hIst,
  type AltronExecutedTrade,
  type AltronMtfBundle,
  type AltronParams,
} from './altronEngine.ts';
import {
  computeSectorRankingsByTimestamp,
  resolveSectorIndexForStock,
  type TimestampSectorRankMap,
} from './nseSectorIndexMap.ts';
import { computeTransactionChargesInr } from './strategy/strategyBacktester.ts';

export type AltronStarTier = 7 | 6 | 5;

export interface AltronBacktestStockInput {
  ticker: string;
  sector?: string | null;
  bars15m: ChartOhlcvBar[];
  bars1h: ChartOhlcvBar[];
  bars1d: ChartOhlcvBar[];
  bars1w?: ChartOhlcvBar[];
}

export interface AltronBacktestTradeRecord extends AltronExecutedTrade {
  minStarsTier: AltronStarTier;
  sectorName: string;
  sectorIndexSymbol: string | null;
  sectorRankAtEntry: number | null;
  totalSectorsRanked: number;
  sectorReturnAtEntryPct: number | null;
  inTop2BullishSector: boolean;
  inBottom2BearishSector: boolean;
  allocatedCapitalInr: number;
  quantity: number;
  grossPnlInr: number;
  chargesInr: number;
  netPnlInr: number;
  netPnlPct: number;
}

export interface AltronCohortMetrics {
  label: string;
  trades: number;
  winningTrades: number;
  losingTrades: number;
  winRatePct: number;
  profitFactor: number;
  grossPnlInr: number;
  totalChargesInr: number;
  netPnlInr: number;
  expectancyInr: number;
  avgRMultiple: number;
  maxDrawdownInr: number;
  maxDrawdownPct: number;
}

export interface AltronSectorBreakdownRow {
  indexSymbol: string;
  sectorName: string;
  trades: number;
  longTrades: number;
  shortTrades: number;
  top2Longs: number;
  bottom2Shorts: number;
  winRatePct: number;
  netPnlInr: number;
  profitFactor: number;
  avgRMultiple: number;
}

export interface AltronStarAttributionRow {
  missingStar: 'MTF' | 'TRD' | 'MOM' | 'GAP' | 'ROOM' | 'CTX';
  label: string;
  trades: number;
  winRatePct: number;
  netPnlInr: number;
  profitFactor: number;
  avgRMultiple: number;
}

export interface AltronTierSummary extends AltronCohortMetrics {
  minStars: AltronStarTier;
  longTrades: number;
  shortTrades: number;
  avgWinInr: number;
  avgLossInr: number;
  netReturnOnCapitalPct: number;
  sharpeRatio: number;
  avgMfePct: number;
  avgMaePct: number;
  exitBreakdown: {
    targetFull: number;
    slHit: number;
    ratchetStop: number;
    failedBo: number;
    trendFlip: number;
    timeExit: number;
    eodMark: number;
  };
}

export interface AltronEquityPoint {
  tradeNum: number;
  timestampMs: number;
  dateIst: string;
  cumulativePnlInr: number;
  equityInr: number;
  drawdownPct: number;
}

export interface AltronTierBacktestResult {
  minStars: AltronStarTier;
  summary: AltronTierSummary;
  equityCurve: AltronEquityPoint[];
  sectorCohorts: {
    longTop2Bullish: AltronCohortMetrics;
    longOtherSectors: AltronCohortMetrics;
    shortBottom2Bearish: AltronCohortMetrics;
    shortOtherSectors: AltronCohortMetrics;
    bySector: AltronSectorBreakdownRow[];
  };
  starAttribution: AltronStarAttributionRow[];
  trades: AltronBacktestTradeRecord[];
}

export interface AltronMultiStarBacktestResult {
  generatedAtIso: string;
  symbolsTested: number;
  symbolsWithTrades: number;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  tradingDaysCount: number;
  capitalPerTradeInr: number;
  segment: 'EQUITY' | 'FNO';
  tiers: Record<AltronStarTier, AltronTierBacktestResult>;
}

function summarizeCohort(
  label: string,
  trades: AltronBacktestTradeRecord[],
  baseCapitalInr: number
): AltronCohortMetrics {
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

  let peakEq = baseCapitalInr;
  let curEq = baseCapitalInr;
  let maxDdInr = 0;
  let maxDdPct = 0;

  for (const t of sorted) {
    totalGross += t.grossPnlInr;
    totalCharges += t.chargesInr;
    totalNet += t.netPnlInr;
    sumR += t.realizedRMultiple;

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

  const pf =
    grossLossAbs > 0
      ? grossWin / grossLossAbs
      : grossWin > 0
      ? 99.9
      : 0;

  return {
    label,
    trades: count,
    winningTrades: wins,
    losingTrades: losses,
    winRatePct: count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0,
    profitFactor: Number(pf.toFixed(2)),
    grossPnlInr: Math.round(totalGross),
    totalChargesInr: Math.round(totalCharges),
    netPnlInr: Math.round(totalNet),
    expectancyInr: count > 0 ? Math.round(totalNet / count) : 0,
    avgRMultiple: count > 0 ? Number((sumR / count).toFixed(2)) : 0,
    maxDrawdownInr: Math.round(maxDdInr),
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
  };
}

function summarizeTier(
  minStars: AltronStarTier,
  trades: AltronBacktestTradeRecord[],
  capitalPerTradeInr: number
): AltronTierBacktestResult {
  const sorted = [...trades].sort((a, b) => a.exitTimestampMs - b.exitTimestampMs);
  const baseEquity = Math.max(100_000, capitalPerTradeInr * 5);
  const baseMetrics = summarizeCohort(`${minStars}★ Altron ORB`, sorted, baseEquity);

  const longTrades = sorted.filter((t) => t.direction === 'LONG').length;
  const shortTrades = sorted.filter((t) => t.direction === 'SHORT').length;
  const winners = sorted.filter((t) => t.netPnlInr > 0);
  const losers = sorted.filter((t) => t.netPnlInr <= 0);

  const avgWinInr =
    winners.length > 0
      ? Math.round(winners.reduce((a, t) => a + t.netPnlInr, 0) / winners.length)
      : 0;
  const avgLossInr =
    losers.length > 0
      ? Math.round(losers.reduce((a, t) => a + t.netPnlInr, 0) / losers.length)
      : 0;

  const avgMfePct =
    sorted.length > 0
      ? Number((sorted.reduce((a, t) => a + t.mfePct, 0) / sorted.length).toFixed(2))
      : 0;
  const avgMaePct =
    sorted.length > 0
      ? Number((sorted.reduce((a, t) => a + t.maePct, 0) / sorted.length).toFixed(2))
      : 0;

  // Daily return Sharpe (annualized 252 trading days)
  const dailyPnl = new Map<string, number>();
  for (const t of sorted) {
    dailyPnl.set(t.entryDayKey, (dailyPnl.get(t.entryDayKey) ?? 0) + t.netPnlInr);
  }
  const dayReturns = Array.from(dailyPnl.values()).map((p) => p / baseEquity);
  let sharpeRatio = 0;
  if (dayReturns.length >= 2) {
    const mean = dayReturns.reduce((a, b) => a + b, 0) / dayReturns.length;
    const variance =
      dayReturns.reduce((a, r) => a + (r - mean) * (r - mean), 0) / (dayReturns.length - 1);
    const std = Math.sqrt(variance);
    if (std > 1e-9) {
      sharpeRatio = Number(((mean / std) * Math.sqrt(252)).toFixed(2));
    }
  }

  const exitBreakdown = {
    targetFull: sorted.filter((t) => t.exitReason === 'TARGET_FULL_EXIT').length,
    slHit: sorted.filter((t) => t.exitReason === 'STOP_LOSS_HIT').length,
    ratchetStop: sorted.filter(
      (t) => t.exitReason === 'BE_OR_RATCHET_STOP' || t.exitReason === 'RUNNER_STOP'
    ).length,
    failedBo: sorted.filter((t) => t.exitReason === 'FAILED_BREAKOUT').length,
    trendFlip: sorted.filter((t) => t.exitReason === 'TREND_FLIP').length,
    timeExit: sorted.filter((t) => t.exitReason === 'TIME_EXIT').length,
    eodMark: sorted.filter((t) => t.exitReason === 'EOD_OPEN_MARK').length,
  };

  // Equity curve
  const equityCurve: AltronEquityPoint[] = [];
  let cumPnl = 0;
  let peakEq = baseEquity;
  sorted.forEach((t, idx) => {
    cumPnl += t.netPnlInr;
    const eq = baseEquity + cumPnl;
    if (eq > peakEq) peakEq = eq;
    const ddPct = peakEq > 0 ? ((peakEq - eq) / peakEq) * 100 : 0;
    equityCurve.push({
      tradeNum: idx + 1,
      timestampMs: t.exitTimestampMs,
      dateIst: t.entryDayKey,
      cumulativePnlInr: Math.round(cumPnl),
      equityInr: Math.round(eq),
      drawdownPct: Number(ddPct.toFixed(2)),
    });
  });

  // Sector cohorts: Longs in Top-2 Bullish vs Other, Shorts in Bottom-2 Bearish vs Other
  const longs = sorted.filter((t) => t.direction === 'LONG');
  const shorts = sorted.filter((t) => t.direction === 'SHORT');

  const longTop2Bullish = summarizeCohort(
    'Longs · Top 2 Bullish Sectors',
    longs.filter((t) => t.inTop2BullishSector),
    baseEquity
  );
  const longOtherSectors = summarizeCohort(
    'Longs · Other Sectors',
    longs.filter((t) => !t.inTop2BullishSector),
    baseEquity
  );
  const shortBottom2Bearish = summarizeCohort(
    'Shorts · Bottom 2 Bearish Sectors',
    shorts.filter((t) => t.inBottom2BearishSector),
    baseEquity
  );
  const shortOtherSectors = summarizeCohort(
    'Shorts · Other Sectors',
    shorts.filter((t) => !t.inBottom2BearishSector),
    baseEquity
  );

  // Per-sector performance breakdown
  const bySecMap = new Map<
    string,
    { indexSymbol: string; sectorName: string; trades: AltronBacktestTradeRecord[] }
  >();
  for (const t of sorted) {
    const key = t.sectorIndexSymbol ?? t.sectorName ?? 'Unclassified';
    let bucket = bySecMap.get(key);
    if (!bucket) {
      bucket = {
        indexSymbol: t.sectorIndexSymbol ?? 'UNMAPPED',
        sectorName: t.sectorName || 'Unclassified',
        trades: [],
      };
      bySecMap.set(key, bucket);
    }
    bucket.trades.push(t);
  }
  const bySector: AltronSectorBreakdownRow[] = Array.from(bySecMap.values())
    .map((b) => {
      const m = summarizeCohort(b.sectorName, b.trades, baseEquity);
      return {
        indexSymbol: b.indexSymbol,
        sectorName: b.sectorName,
        trades: m.trades,
        longTrades: b.trades.filter((t) => t.direction === 'LONG').length,
        shortTrades: b.trades.filter((t) => t.direction === 'SHORT').length,
        top2Longs: b.trades.filter((t) => t.direction === 'LONG' && t.inTop2BullishSector).length,
        bottom2Shorts: b.trades.filter((t) => t.direction === 'SHORT' && t.inBottom2BearishSector)
          .length,
        winRatePct: m.winRatePct,
        netPnlInr: m.netPnlInr,
        profitFactor: m.profitFactor,
        avgRMultiple: m.avgRMultiple,
      };
    })
    .sort((a, b) => b.netPnlInr - a.netPnlInr);

  // Star Attribution: Which missing star appears in 5★ / 6★ trades and how it performs
  const missingLabels: Array<{
    key: AltronStarAttributionRow['missingStar'];
    label: string;
  }> = [
    { key: 'MTF', label: '★1 MTF Alignment' },
    { key: 'TRD', label: '★2 Primary EMA Trend' },
    { key: 'MOM', label: '★3 RSI + MACD + Slot Vol' },
    { key: 'GAP', label: '★5 Gap & Risk Sanity' },
    { key: 'ROOM', label: '★6 Room to Run' },
    { key: 'CTX', label: '★7 Market & Sector Context' },
  ];
  const starAttribution: AltronStarAttributionRow[] = missingLabels.map(({ key, label }) => {
    const sub = sorted.filter((t) => t.failedStars.includes(key));
    const m = summarizeCohort(label, sub, baseEquity);
    return {
      missingStar: key,
      label,
      trades: m.trades,
      winRatePct: m.winRatePct,
      netPnlInr: m.netPnlInr,
      profitFactor: m.profitFactor,
      avgRMultiple: m.avgRMultiple,
    };
  });

  const summary: AltronTierSummary = {
    ...baseMetrics,
    minStars,
    longTrades,
    shortTrades,
    avgWinInr,
    avgLossInr,
    netReturnOnCapitalPct: Number(((baseMetrics.netPnlInr / baseEquity) * 100).toFixed(2)),
    sharpeRatio,
    avgMfePct,
    avgMaePct,
    exitBreakdown,
  };

  return {
    minStars,
    summary,
    equityCurve,
    sectorCohorts: {
      longTop2Bullish,
      longOtherSectors,
      shortBottom2Bearish,
      shortOtherSectors,
      bySector,
    },
    starAttribution,
    trades: sorted,
  };
}

/**
 * Pure multi-star intraday backtester comparing 7★ vs 6★ vs 5★ side-by-side
 * on real 15m/1H/1D bars, with automatic Sector Index resolution and zero-lookahead
 * point-in-time Top-2 Bullish / Bottom-2 Bearish sector cohort tagging.
 */
export function runAltronMultiStarBacktestOnBars(input: {
  stocks: AltronBacktestStockInput[];
  indexBars15m: ChartOhlcvBar[];
  indexBars1d: ChartOhlcvBar[];
  sectorBarsBySymbol: Map<string, ChartOhlcvBar[]>;
  starTiers?: AltronStarTier[];
  capitalPerTradeInr?: number;
  segment?: 'EQUITY' | 'FNO';
  altronParams?: Partial<AltronParams>;
}): AltronMultiStarBacktestResult {
  const tiersToRun: AltronStarTier[] =
    input.starTiers && input.starTiers.length > 0 ? input.starTiers : [7, 6, 5];
  const capitalPerTradeInr =
    Number.isFinite(input.capitalPerTradeInr) && (input.capitalPerTradeInr ?? 0) >= 10_000
      ? Number(input.capitalPerTradeInr)
      : 100_000;
  const segment: 'EQUITY' | 'FNO' = input.segment === 'EQUITY' ? 'EQUITY' : 'FNO';

  const baseParams = normalizeAltronParams({
    entryFilter: 'STAR_SCORE',
    noRunner: true,
    useIchi: false,
    require1dTrend: false,
    autoSector: true,
    ...input.altronParams,
  });

  // 1. Precompute zero-lookahead sector ranks at every 15m bar timestamp across all 11 canonical sectors
  const sectorRanksByTs: Map<number, TimestampSectorRankMap> = computeSectorRankingsByTimestamp(
    input.sectorBarsBySymbol
  );

  // Build ordered timestamps list for nearest <= lookup if a stock bar has slight timestamp offset
  const sortedRankTs = Array.from(sectorRanksByTs.keys()).sort((a, b) => a - b);
  const findSectorRankAt = (ts: number): TimestampSectorRankMap | null => {
    const exact = sectorRanksByTs.get(ts);
    if (exact) return exact;
    if (sortedRankTs.length === 0) return null;
    // Binary search nearest <= within 15 minutes
    let lo = 0;
    let hi = sortedRankTs.length - 1;
    let bestIdx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (sortedRankTs[mid] <= ts) {
        bestIdx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (bestIdx >= 0 && ts - sortedRankTs[bestIdx] <= 20 * 60 * 1000) {
      return sectorRanksByTs.get(sortedRankTs[bestIdx]) ?? null;
    }
    return null;
  };

  // 2. Initialize trade collections per star tier
  const tradesByTier = new Map<AltronStarTier, AltronBacktestTradeRecord[]>([
    [7, []],
    [6, []],
    [5, []],
  ]);

  const allDays = new Set<string>();
  const symbolsWithAnyTrade = new Set<string>();

  for (const s of input.stocks) {
    if (!s.bars15m || s.bars15m.length < 30) continue;
    const sym = s.ticker.trim().toUpperCase();
    const secSpec = resolveSectorIndexForStock(s.sector, sym);
    const secBars = secSpec ? input.sectorBarsBySymbol.get(secSpec.indexSymbol) ?? [] : [];

    const bars4h = resampleBarsTo4hIst(s.bars1h);
    const bundle: AltronMtfBundle = {
      symbol: sym,
      asOfIso: new Date().toISOString(),
      tf15m: computeAltronTrendSeries(s.bars15m, baseParams.stFactor, baseParams.stLen),
      tf1h: computeAltronTrendSeries(s.bars1h, baseParams.stFactor, baseParams.stLen),
      tf4h: computeAltronTrendSeries(bars4h, baseParams.stFactor, baseParams.stLen),
      tf1d: computeAltronTrendSeries(s.bars1d, baseParams.stFactor, baseParams.stLen),
      advMacd1h: computeAltronMacdSeries(s.bars1h),
      dailyBars: s.bars1d,
      weeklyBars: s.bars1w,
      indexBars15m: input.indexBars15m,
      indexBars1d: input.indexBars1d,
      indexSymbol: 'NIFTY 50',
      sectorBars15m: secBars,
      sectorSymbol: secSpec?.indexSymbol ?? null,
      sectorName: secSpec?.displaySector ?? s.sector ?? 'Unclassified',
      trendTable: {
        t3m: null,
        t5m: null,
        t15m: null,
        t1h: null,
        t4h: null,
        t1d: null,
        t1w: null,
      },
    };

    for (const bar of s.bars15m) {
      const ist = new Date(bar.timestamp + 330 * 60 * 1000);
      allDays.add(ist.toISOString().slice(0, 10));
    }

    for (const tier of tiersToRun) {
      const tierParams: AltronParams = {
        ...baseParams,
        entryFilter: 'STAR_SCORE',
        minStars: tier,
      };
      const res = computeAltronOverlay(s.bars15m, bundle, tierParams, {
        closeOpenAtEnd: true,
        symbol: sym,
      });

      const list = tradesByTier.get(tier)!;
      for (const t of res.trades) {
        symbolsWithAnyTrade.add(sym);
        const qty = Math.max(1, Math.floor(capitalPerTradeInr / Math.max(1, t.entryPrice)));
        const notional = qty * t.entryPrice;
        const grossPnl =
          t.direction === 'LONG'
            ? (t.weightedExitPrice - t.entryPrice) * qty
            : (t.entryPrice - t.weightedExitPrice) * qty;
        const charges = computeTransactionChargesInr(segment, 'MIS', notional);
        const netPnl = grossPnl - charges;
        const netPnlPct = notional > 0 ? (netPnl / notional) * 100 : 0;

        const rankSnap = findSectorRankAt(t.entryTimestampMs);
        const secEntry =
          secSpec && rankSnap ? rankSnap.byIndexSymbol.get(secSpec.indexSymbol) ?? null : null;

        const inTop2BullishSector = Boolean(
          t.direction === 'LONG' && secEntry?.isTop2Bullish
        );
        const inBottom2BearishSector = Boolean(
          t.direction === 'SHORT' && secEntry?.isBottom2Bearish
        );

        list.push({
          ...t,
          tradeId: `${t.tradeId}_${tier}star`,
          minStarsTier: tier,
          sectorName: secSpec?.displaySector ?? s.sector ?? 'Unclassified',
          sectorIndexSymbol: secSpec?.indexSymbol ?? null,
          sectorRankAtEntry: secEntry ? secEntry.rank : null,
          totalSectorsRanked: secEntry ? secEntry.totalRanked : 0,
          sectorReturnAtEntryPct: secEntry ? secEntry.intradayPct : null,
          inTop2BullishSector,
          inBottom2BearishSector,
          allocatedCapitalInr: Math.round(notional),
          quantity: qty,
          grossPnlInr: Math.round(grossPnl),
          chargesInr: Math.round(charges),
          netPnlInr: Math.round(netPnl),
          netPnlPct: Number(netPnlPct.toFixed(2)),
        });
      }
    }
  }

  const sortedDays = Array.from(allDays).sort();
  const tiers: Record<AltronStarTier, AltronTierBacktestResult> = {
    7: summarizeTier(7, tradesByTier.get(7) ?? [], capitalPerTradeInr),
    6: summarizeTier(6, tradesByTier.get(6) ?? [], capitalPerTradeInr),
    5: summarizeTier(5, tradesByTier.get(5) ?? [], capitalPerTradeInr),
  };

  return {
    generatedAtIso: new Date().toISOString(),
    symbolsTested: input.stocks.length,
    symbolsWithTrades: symbolsWithAnyTrade.size,
    dateRangeStart: sortedDays[0] ?? null,
    dateRangeEnd: sortedDays[sortedDays.length - 1] ?? null,
    tradingDaysCount: sortedDays.length,
    capitalPerTradeInr,
    segment,
    tiers,
  };
}
