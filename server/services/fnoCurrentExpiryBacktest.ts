import {
  buildRollingSnapshotsForBars,
  buildSyntheticStockFallback,
  evaluatePositionExit,
  evaluateStrategy,
  inferStrikeStep,
  resolveExpiryDate,
  resolveLotSize,
  resolveOptionStrike,
  type NiftyDateRegime,
} from '../engines/strategy/index.ts';
import {
  buildFyersFuturesSymbol,
  fetchFyersContractCandles,
  fetchFyersOptionChainDetailed,
  formatFyersContractLabel,
  fyersRateLimiter,
  isMonthlyOnlyFnoSymbol,
  type FyersCandle,
  type FyersChainLookupResult,
} from './fyersRateLimiter.ts';
import type { ServerBrokerConfig } from './fnoBrokerService.ts';
import type {
  ChartOhlcvBar,
  MarketDataset,
  RrgQuadrant,
  StockMfOwnership,
  StockRecord,
} from '../../src/types/market.ts';
import type {
  ExitReasonCode,
  ExpiryRule,
  FnoBacktestMeta,
  Position,
  PositionLegState,
  StrategyConfig,
  StrategyTradeRecord,
} from '../../src/types/strategy.ts';

function addDaysIso(dateIso: string, deltaDays: number): string {
  const ms = Date.parse(`${dateIso.slice(0, 10)}T00:00:00Z`) || Date.now();
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

function currentIstDateIso(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

function toIstDateIso(ms: number): string {
  return new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
}

function formatShortIstTime(ms: number): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ms));
}

export function resolveCurrentExpiryCycleWindow(params: {
  symbol: string;
  expiryRule?: ExpiryRule;
  instrumentType?: string;
  todayIso?: string;
}): {
  cycleKind: 'WEEKLY' | 'MONTHLY';
  effectiveRule: ExpiryRule;
  currentExpiryIso: string;
  previousExpiryIso: string;
  windowStartIso: string;
  windowEndIso: string;
} {
  const todayIso = (params.todayIso || currentIstDateIso()).slice(0, 10);
  const monthlyOnly = isMonthlyOnlyFnoSymbol(params.symbol);
  const useMonthly =
    monthlyOnly ||
    params.instrumentType === 'FUT' ||
    params.expiryRule === 'CURRENT_MONTH' ||
    params.expiryRule === 'NEXT_MONTH';

  if (useMonthly) {
    const effectiveRule: ExpiryRule =
      params.expiryRule === 'NEXT_MONTH' && !monthlyOnly ? 'NEXT_MONTH' : 'CURRENT_MONTH';
    const currentExpiryIso = resolveExpiryDate(
      `${todayIso}T00:00:00Z`,
      'CURRENT_MONTH',
      params.symbol
    );
    const curDt = new Date(`${currentExpiryIso}T00:00:00Z`);
    // Probe start of previous month to find previous monthly expiry deterministically
    let prevProbe = new Date(Date.UTC(curDt.getUTCFullYear(), curDt.getUTCMonth() - 1, 1));
    let previousExpiryIso = resolveExpiryDate(
      prevProbe.toISOString(),
      'CURRENT_MONTH',
      params.symbol
    );
    if (previousExpiryIso >= currentExpiryIso) {
      prevProbe = new Date(Date.UTC(curDt.getUTCFullYear(), curDt.getUTCMonth() - 2, 1));
      previousExpiryIso = resolveExpiryDate(
        prevProbe.toISOString(),
        'CURRENT_MONTH',
        params.symbol
      );
    }
    return {
      cycleKind: 'MONTHLY',
      effectiveRule,
      currentExpiryIso,
      previousExpiryIso,
      windowStartIso: addDaysIso(previousExpiryIso, 1),
      windowEndIso: todayIso,
    };
  }

  // Weekly scheme for NIFTY / SENSEX
  const currentExpiryIso = resolveExpiryDate(
    `${todayIso}T00:00:00Z`,
    'CURRENT_WEEK',
    params.symbol
  );
  const prevWeekProbeIso = `${addDaysIso(currentExpiryIso, -7)}T00:00:00Z`;
  const previousExpiryIso = resolveExpiryDate(
    prevWeekProbeIso,
    'CURRENT_WEEK',
    params.symbol
  );
  return {
    cycleKind: 'WEEKLY',
    effectiveRule: 'CURRENT_WEEK',
    currentExpiryIso,
    previousExpiryIso,
    windowStartIso: addDaysIso(previousExpiryIso, 1),
    windowEndIso: todayIso,
  };
}

export function computeFnoBacktestChargesInr(
  legs: PositionLegState[],
  isClosed: boolean
): number {
  if (legs.length === 0) return 0;
  const orderCount = legs.length * (isClosed ? 2 : 1);
  const brokerage = orderCount * 20;
  let sellTurnover = 0;
  let optTurnover = 0;
  let futTurnover = 0;

  for (const leg of legs) {
    const qty = Math.max(1, leg.quantity || 1);
    const entryVal = Math.max(0, leg.entryPrice) * qty;
    const exitVal = Math.max(0, leg.exitPrice ?? leg.currentPrice ?? leg.entryPrice) * qty;
    if (leg.instrument === 'FUT') {
      futTurnover += entryVal + (isClosed ? exitVal : 0);
      if (leg.side === 'SELL') sellTurnover += entryVal;
      else if (isClosed) sellTurnover += exitVal;
    } else {
      optTurnover += entryVal + (isClosed ? exitVal : 0);
      if (leg.side === 'SELL') sellTurnover += entryVal;
      else if (isClosed) sellTurnover += exitVal;
    }
  }

  const stt = optTurnover > 0 ? sellTurnover * 0.001 : sellTurnover * 0.0002;
  const exchTxn = optTurnover * 0.00035 + futTurnover * 0.000018;
  const stamp = optTurnover * 0.00003 + futTurnover * 0.00002;
  const gst = (brokerage + exchTxn) * 0.18;
  return Number((brokerage + stt + exchTxn + stamp + gst).toFixed(2));
}

function estimateMarginOrDebitInr(
  strategy: StrategyConfig,
  legs: PositionLegState[],
  spotPrice: number
): number {
  let netDebit = 0;
  let shortNotional = 0;
  for (const leg of legs) {
    const qty = Math.max(1, leg.quantity);
    if (leg.side === 'BUY') {
      netDebit += leg.entryPrice * qty;
    } else {
      netDebit -= leg.entryPrice * qty;
      shortNotional += Math.max(spotPrice, leg.strike ?? spotPrice) * qty;
    }
  }
  const hasShortOrFut = legs.some((l) => l.side === 'SELL' || l.instrument === 'FUT');
  if (!hasShortOrFut && netDebit > 0) {
    return Number(Math.max(1000, netDebit).toFixed(2));
  }
  if (strategy.instrumentType === 'FUT') {
    const futNotional = legs.reduce((s, l) => s + spotPrice * Math.max(1, l.quantity), 0);
    return Number(Math.max(25_000, futNotional * 0.2).toFixed(2));
  }
  return Number(Math.max(40_000, shortNotional * 0.18).toFixed(2));
}

export interface RealFnoLegInput {
  legId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  instrument: 'CE' | 'PE' | 'FUT';
  lots: number;
  lotSize: number;
  strike?: number;
  expiryDate: string;
  brokerSymbol: string;
  contractLabel: string;
  candles: FyersCandle[];
}

/**
 * Simulates a single F&O trade across synchronized real historical contract candles.
 * Strict zero-hallucination: only runs when every leg has real OHLCV candles from broker.
 */
export function simulateFnoTradeOnRealContractCandles(params: {
  strategy: StrategyConfig;
  symbol: string;
  triggerDateIso: string;
  triggerSpot: number;
  triggerReasons: string[];
  confidenceScore: number;
  legs: RealFnoLegInput[];
  spotBarsByDate: Map<string, ChartOhlcvBar>;
  closeOpenTradesAtEnd: boolean;
}): StrategyTradeRecord | null {
  const { strategy, symbol, triggerDateIso, triggerSpot, legs } = params;
  if (legs.length === 0) return null;

  // Build per-leg candle maps keyed by timestampMs, intersecting common timestamps
  const legMaps = legs.map((l) => {
    const m = new Map<number, FyersCandle>();
    for (const c of l.candles) m.set(c.timestampMs, c);
    return m;
  });

  // Sort candidate timestamps from leg[0] that exist across ALL legs
  const commonTimestamps = legs[0].candles
    .map((c) => c.timestampMs)
    .filter((ts) => legMaps.every((m) => m.has(ts)))
    .sort((a, b) => a - b);

  if (commonTimestamps.length === 0) return null;

  // Entry anchor: last bar on triggerDateIso (representing signal at daily bar close),
  // or first bar strictly after triggerDateIso if triggerDateIso has no contract trades yet.
  let entryIdx = -1;
  for (let i = 0; i < commonTimestamps.length; i++) {
    const dIso = toIstDateIso(commonTimestamps[i]);
    if (dIso === triggerDateIso) {
      entryIdx = i; // keeps advancing to last intraday candle on triggerDateIso
    } else if (dIso > triggerDateIso && entryIdx === -1) {
      entryIdx = i;
      break;
    }
  }
  if (entryIdx < 0) return null;

  const entryTs = commonTimestamps[entryIdx];
  const entryTimeIso = new Date(entryTs).toISOString();
  const entryDateIso = toIstDateIso(entryTs);
  const entrySpot = params.spotBarsByDate.get(entryDateIso)?.close ?? triggerSpot;

  const initialLegs: PositionLegState[] = legs.map((l, idx) => {
    const entryCandle = legMaps[idx].get(entryTs)!;
    const lots = 1; // 1-lot default per user mandate
    const qty = lots * Math.max(1, l.lotSize);
    return {
      legId: l.legId,
      symbol: l.symbol,
      side: l.side,
      instrument: l.instrument,
      lots,
      lotSize: l.lotSize,
      quantity: qty,
      strike: l.strike,
      expiryDate: l.expiryDate,
      brokerSymbol: l.brokerSymbol,
      contractLabel: l.contractLabel,
      entryPrice: Number(entryCandle.close.toFixed(2)),
      currentPrice: Number(entryCandle.close.toFixed(2)),
      entryTimeIso,
      entrySpotPrice: Number(entrySpot.toFixed(2)),
      legGrossPnlInr: 0,
      legPnlPct: 0,
      pricingSource: 'FYERS_HISTORY',
      quoteStatus: 'LIVE',
    };
  });

  const allocatedCapitalInr = estimateMarginOrDebitInr(strategy, initialLegs, entrySpot);
  const initialRiskInr = Number(
    ((allocatedCapitalInr * Math.max(0.5, strategy.riskRules.stopLossPct)) / 100).toFixed(2)
  );
  const netCreditInr = strategy.riskRules.isCreditStrategy
    ? initialLegs.reduce(
        (sum, leg) =>
          sum + (leg.side === 'SELL' ? 1 : -1) * leg.entryPrice * leg.quantity,
        0
      )
    : undefined;

  let mfePct = 0;
  let maePct = 0;
  let highWaterMarkPnlPct = 0;
  let workingLegs = initialLegs.map((l) => ({ ...l }));

  let exitReason: ExitReasonCode | null = null;
  let exitDetail = '';
  let exitTs = entryTs;
  let holdingBars = 0;

  // Walk subsequent synchronized bars
  for (let i = entryIdx + 1; i < commonTimestamps.length; i++) {
    const ts = commonTimestamps[i];
    holdingBars += 1;

    // Update MFE/MAE using intrabar high/low for single-leg F&O, else close
    if (workingLegs.length === 1) {
      const leg = workingLegs[0];
      const c = legMaps[0].get(ts)!;
      const qty = Math.max(1, leg.quantity);
      const favPx = leg.side === 'BUY' ? c.high : c.low;
      const advPx = leg.side === 'BUY' ? c.low : c.high;
      const favPnl =
        leg.side === 'BUY'
          ? (favPx - leg.entryPrice) * qty
          : (leg.entryPrice - favPx) * qty;
      const advPnl =
        leg.side === 'BUY'
          ? (advPx - leg.entryPrice) * qty
          : (leg.entryPrice - advPx) * qty;
      const favPct = (favPnl / Math.max(1, allocatedCapitalInr)) * 100;
      const advPct = (advPnl / Math.max(1, allocatedCapitalInr)) * 100;
      mfePct = Math.max(mfePct, favPct);
      maePct = Math.min(maePct, advPct);

      // Conservative intrabar SL -> Target check on single-leg option/future
      const slPct = strategy.riskRules.stopLossPct;
      const tgtPct = strategy.riskRules.targetPct;
      if (advPct <= -slPct) {
        const slPx =
          leg.side === 'BUY'
            ? Math.max(0.05, leg.entryPrice * (1 - slPct / 100))
            : leg.entryPrice * (1 + slPct / 100);
        const clamped =
          leg.side === 'BUY'
            ? Math.min(c.open, Math.max(c.low, slPx))
            : Math.max(c.open, Math.min(c.high, slPx));
        workingLegs = [{ ...leg, currentPrice: Number(clamped.toFixed(2)) }];
        exitReason = 'STOP_LOSS_HIT';
        exitDetail = `${leg.contractLabel} SL triggered at ₹${clamped.toFixed(2)} (${formatShortIstTime(ts)} IST)`;
        exitTs = ts;
        break;
      }
      if (favPct >= tgtPct) {
        const tgtPx =
          leg.side === 'BUY'
            ? leg.entryPrice * (1 + tgtPct / 100)
            : Math.max(0.05, leg.entryPrice * (1 - tgtPct / 100));
        const clamped =
          leg.side === 'BUY'
            ? Math.max(c.open, Math.min(c.high, tgtPx))
            : Math.min(c.open, Math.max(c.low, tgtPx));
        workingLegs = [{ ...leg, currentPrice: Number(clamped.toFixed(2)) }];
        exitReason = 'PROFIT_TARGET_HIT';
        exitDetail = `${leg.contractLabel} Target hit at ₹${clamped.toFixed(2)} (${formatShortIstTime(ts)} IST)`;
        exitTs = ts;
        break;
      }
    }

    // Standard bar close mark-to-market across ALL legs
    let barGross = 0;
    workingLegs = workingLegs.map((leg, idx) => {
      const c = legMaps[idx].get(ts)!;
      const qty = Math.max(1, leg.quantity);
      barGross +=
        leg.side === 'BUY'
          ? (c.close - leg.entryPrice) * qty
          : (leg.entryPrice - c.close) * qty;
      return {
        ...leg,
        currentPrice: Number(c.close.toFixed(2)),
      };
    });

    const barPnlPct = (barGross / Math.max(1, allocatedCapitalInr)) * 100;
    mfePct = Math.max(mfePct, barPnlPct);
    maePct = Math.min(maePct, barPnlPct);

    const tsIso = new Date(ts).toISOString();
    const curDateIso = toIstDateIso(ts);
    const barSpot = params.spotBarsByDate.get(curDateIso)?.close ?? entrySpot;
    const pos: Position = {
      positionId: 'sim_fno',
      strategyId: strategy.id,
      symbol,
      segment: 'FNO',
      regime: strategy.regime,
      openedAtIso: entryTimeIso,
      allocatedCapital: allocatedCapitalInr,
      initialNetCredit: netCreditInr && netCreditInr > 0 ? netCreditInr : undefined,
      legs: workingLegs,
      highWaterMarkPnlPct,
      expiryDate: legs[0]?.expiryDate,
      status: 'OPEN',
    };

    const exitCheck = evaluatePositionExit({
      position: pos,
      strategy,
      tick: {
        symbol,
        timestampIso: tsIso,
        open: barSpot,
        high: barSpot,
        low: barSpot,
        close: barSpot,
        volume: 0,
      },
      snapshot: {
        symbol,
        timestampIso: tsIso,
        close: barSpot,
      },
      accountEquityInr: 1_000_000,
    });

    highWaterMarkPnlPct = exitCheck.updatedHighWaterMarkPnlPct;
    if (exitCheck.shouldExit) {
      exitReason = exitCheck.reason;
      exitDetail = `${exitCheck.detail} (${formatShortIstTime(ts)} IST)`;
      exitTs = ts;
      break;
    }
    exitTs = ts;
  }

  const isClosed = Boolean(exitReason) || params.closeOpenTradesAtEnd;
  const finalStatus: 'OPEN' | 'CLOSED' = isClosed ? 'CLOSED' : 'OPEN';
  const finalExitReason = exitReason ?? (isClosed ? 'MAX_HOLDING_DAYS_EXCEEDED' : 'OPEN');
  const finalExitTimeIso = isClosed ? new Date(exitTs).toISOString() : undefined;
  const exitDateIso = toIstDateIso(exitTs);
  const exitSpot = params.spotBarsByDate.get(exitDateIso)?.close ?? entrySpot;

  let grossPnlInr = 0;
  const finalizedLegs: PositionLegState[] = workingLegs.map((leg) => {
    const qty = Math.max(1, leg.quantity);
    const refPx = leg.currentPrice;
    const legGross =
      leg.side === 'BUY'
        ? (refPx - leg.entryPrice) * qty
        : (leg.entryPrice - refPx) * qty;
    const legPct =
      leg.entryPrice > 0
        ? ((leg.side === 'BUY' ? refPx - leg.entryPrice : leg.entryPrice - refPx) /
            leg.entryPrice) *
          100
        : 0;
    grossPnlInr += legGross;
    return {
      ...leg,
      ...(isClosed ? { exitPrice: Number(refPx.toFixed(2)) } : {}),
      ...(isClosed && finalExitTimeIso ? { exitTimeIso: finalExitTimeIso } : {}),
      ...(isClosed ? { exitSpotPrice: Number(exitSpot.toFixed(2)) } : {}),
      legGrossPnlInr: Number(legGross.toFixed(2)),
      legPnlPct: Number(legPct.toFixed(2)),
    };
  });

  grossPnlInr = Number(grossPnlInr.toFixed(2));
  const chargesInr = computeFnoBacktestChargesInr(finalizedLegs, isClosed);
  const netPnlInr = Number((grossPnlInr - chargesInr).toFixed(2));
  const netPnlPct = Number(
    ((netPnlInr / Math.max(1, allocatedCapitalInr)) * 100).toFixed(2)
  );
  const realizedRMultiple = Number(
    (netPnlInr / Math.max(1, initialRiskInr)).toFixed(2)
  );
  const holdingDays = Math.max(0, Math.round((exitTs - entryTs) / 86_400_000));
  const plannedRiskReward = Number(
    (
      strategy.riskRules.targetPct /
      Math.max(0.5, strategy.riskRules.stopLossPct)
    ).toFixed(2)
  );

  const cycleKind = isMonthlyOnlyFnoSymbol(symbol) || strategy.instrumentType === 'FUT' || strategy.legs[0]?.expiryRule === 'CURRENT_MONTH'
    ? 'Monthly'
    : 'Weekly';

  return {
    tradeId: `bt_fno_${strategy.id}_${symbol}_${entryDateIso}_${entryTs}`,
    mode: 'BACKTEST',
    strategyId: strategy.id,
    strategyName: strategy.name,
    segment: 'FNO',
    regime: strategy.regime,
    instrumentType: strategy.instrumentType,
    symbol,
    direction:
      strategy.regime === 'BEARISH'
        ? 'SHORT'
        : strategy.regime === 'BULLISH'
        ? 'LONG'
        : 'NEUTRAL',
    lots: 1,
    lotSize: finalizedLegs[0]?.lotSize ?? 1,
    quantity: finalizedLegs.reduce((s, l) => s + l.quantity, 0),
    allocatedCapitalInr,
    isCreditStrategy: Boolean(strategy.riskRules.isCreditStrategy),
    entryTimeIso,
    entryTimestampMs: entryTs,
    entryPrice: Number(entrySpot.toFixed(2)),
    stopLossPrice: Number(entrySpot.toFixed(2)),
    targetPrice: Number(entrySpot.toFixed(2)),
    initialRiskInr,
    plannedRiskReward,
    ...(finalExitTimeIso ? { exitTimeIso: finalExitTimeIso } : {}),
    ...(isClosed ? { exitTimestampMs: exitTs, exitPrice: Number(exitSpot.toFixed(2)) } : {}),
    exitReason: finalExitReason,
    exitDetail:
      exitDetail ||
      `${cycleKind} expiry Fyers real contract mark (${finalizedLegs.length} leg${
        finalizedLegs.length > 1 ? 's' : ''
      }, 1 lot)`,
    status: finalStatus,
    currentPrice: Number(exitSpot.toFixed(2)),
    highWaterMarkPnlPct: Number(highWaterMarkPnlPct.toFixed(2)),
    mfePct: Number(mfePct.toFixed(2)),
    maePct: Number(maePct.toFixed(2)),
    holdingBars,
    holdingDays,
    grossPnlInr,
    estimatedChargesInr: chargesInr,
    netPnlInr,
    netPnlPct,
    realizedRMultiple,
    resolvedLegs: finalizedLegs,
    matchedReasons: params.triggerReasons.slice(0, 6),
    confidenceScore: params.confidenceScore,
    updatedAtIso: new Date().toISOString(),
  };
}

export async function runRealCurrentExpiryFnoBacktest(params: {
  dataset: MarketDataset;
  fnoStrategies: StrategyConfig[];
  tickers: string[];
  barsMap: Map<string, ChartOhlcvBar[]>;
  stockMap: Map<string, StockRecord>;
  ownershipMap: Record<string, StockMfOwnership>;
  sectorQuadrantMap: Map<string, RrgQuadrant>;
  indiaVix: number;
  brokerConfig: ServerBrokerConfig | null;
  closeOpenTradesAtEnd: boolean;
  niftyRegimeByDate: Map<string, NiftyDateRegime>;
  niftyClosesByDate: Map<string, number>;
}): Promise<{
  trades: StrategyTradeRecord[];
  meta: FnoBacktestMeta;
}> {
  const { fnoStrategies, tickers, barsMap, brokerConfig } = params;
  const todayIso = currentIstDateIso();

  if (fnoStrategies.length === 0) {
    return {
      trades: [],
      meta: {
        mode: 'EQUITY_ONLY',
        niftyScheme: 'Weekly Expiry (Current Week)',
        bankNiftyAndStocksScheme: 'Monthly Expiry (Current Month)',
        evaluatedFnoSignals: 0,
        executedFnoTrades: 0,
        skippedNoHistoryCount: 0,
        deferredRateLimitCount: 0,
        skippedSyntheticCount: 0,
        message: 'Equity-only strategy selection.',
      },
    };
  }

  const isFyersLive =
    brokerConfig?.brokerId === 'FYERS' &&
    Boolean(
      brokerConfig.accessToken?.trim() &&
        (brokerConfig.apiKey?.trim() ||
          brokerConfig.clientId?.trim() ||
          brokerConfig.accessToken.includes(':'))
    );

  if (!isFyersLive) {
    return {
      trades: [],
      meta: {
        mode: 'BROKER_REQUIRED',
        niftyScheme: 'Weekly Expiry (Current Week)',
        bankNiftyAndStocksScheme: 'Monthly Expiry (Current Month)',
        evaluatedFnoSignals: 0,
        executedFnoTrades: 0,
        skippedNoHistoryCount: 0,
        deferredRateLimitCount: 0,
        skippedSyntheticCount: fnoStrategies.length,
        message:
          'Synthetic F&O backtesting disabled (zero hallucination). Connect Fyers API v3 to backtest Current Active Expiry trades (Nifty Weekly · Bank Nifty & Stock Options Monthly) using real contract candles.',
      },
    };
  }

  // 1. STAGE 1 (0 Fyers Calls): Scan rolling indicator frames inside each symbol's Current Active Expiry Window
  interface CandidateFnoTrigger {
    symbol: string;
    strategy: StrategyConfig;
    triggerDateIso: string;
    triggerSpot: number;
    triggerReasons: string[];
    confidenceScore: number;
    cycleKind: 'WEEKLY' | 'MONTHLY';
    effectiveRule: ExpiryRule;
    windowStartIso: string;
  }

  const candidatesBySymbol = new Map<string, CandidateFnoTrigger[]>();
  const spotBarsMapBySymbol = new Map<string, Map<string, ChartOhlcvBar>>();
  let evaluatedFnoSignals = 0;

  for (const rawSym of tickers) {
    const sym = rawSym.trim().toUpperCase();
    const bars = barsMap.get(sym);
    if (!bars || bars.length < 35) continue;

    const spotByDate = new Map<string, ChartOhlcvBar>();
    for (const b of bars) {
      spotByDate.set(new Date(b.timestamp).toISOString().slice(0, 10), b);
    }
    spotBarsMapBySymbol.set(sym, spotByDate);

    // Precompute frames for the most recent 40 sessions (covers full monthly window + buffer) using full 2Y bars
    const startOffset = Math.max(25, bars.length - 40);
    const stock =
      params.stockMap.get(sym) ??
      buildSyntheticStockFallback(sym, bars[bars.length - 1].close);

    const { frames } = buildRollingSnapshotsForBars({
      symbol: sym,
      bars,
      stock,
      mfOwnership: params.ownershipMap[sym] ?? null,
      deals: params.dataset.deals,
      disclosures: params.dataset.reg30Disclosures,
      calendars: params.dataset.calendars,
      sectorQuadrantMap: params.sectorQuadrantMap,
      indiaVix: params.indiaVix,
      startBarOffset: startOffset,
      niftyClosesByDate: params.niftyClosesByDate,
    });

    if (frames.length === 0) continue;

    for (const strat of fnoStrategies) {
      const firstLegRule = strat.legs[0]?.expiryRule ?? 'CURRENT_WEEK';
      const win = resolveCurrentExpiryCycleWindow({
        symbol: sym,
        expiryRule: firstLegRule,
        instrumentType: strat.instrumentType,
        todayIso,
      });

      let lastTriggerBarIdx = -99;
      for (const frame of frames) {
        const barDateIso = new Date(frame.bar.timestamp).toISOString().slice(0, 10);
        if (barDateIso < win.windowStartIso || barDateIso > win.windowEndIso) continue;
        // Skip duplicate adjacent-day triggers for the same (sym, strat)
        if (frame.barIndex - lastTriggerBarIdx < 2) continue;

        const evalRes = evaluateStrategy(strat, frame.tick, frame.snapshot, 1_000_000);
        if (!evalRes.matched || !evalRes.signal) continue;

        lastTriggerBarIdx = frame.barIndex;
        evaluatedFnoSignals += 1;
        const list = candidatesBySymbol.get(sym) ?? [];
        list.push({
          symbol: sym,
          strategy: strat,
          triggerDateIso: barDateIso,
          triggerSpot: frame.bar.close,
          triggerReasons: evalRes.signal.matchedReasons,
          confidenceScore: evalRes.signal.confidenceScore,
          cycleKind: win.cycleKind,
          effectiveRule: win.effectiveRule,
          windowStartIso: win.windowStartIso,
        });
        candidatesBySymbol.set(sym, list);
      }
    }
  }

  if (evaluatedFnoSignals === 0) {
    return {
      trades: [],
      meta: {
        mode: 'BROKER_LIVE_EXPIRY',
        niftyScheme: 'Weekly Expiry (Current Week)',
        bankNiftyAndStocksScheme: 'Monthly Expiry (Current Month)',
        evaluatedFnoSignals: 0,
        executedFnoTrades: 0,
        skippedNoHistoryCount: 0,
        deferredRateLimitCount: 0,
        skippedSyntheticCount: 0,
        message:
          'Connected to Fyers API v3. 0 F&O signals triggered inside the current active expiry cycle (Nifty Weekly · Bank Nifty & Stock Monthly) for the selected universe.',
      },
    };
  }

  // 2. STAGE 2: Fetch Live Option Chains (strikecount=50) & Real /data/history Candles via Fyers Rate Limiter
  const trades: StrategyTradeRecord[] = [];
  const skippedDetails: Array<{
    symbol: string;
    strategyShortName: string;
    triggerDateIso: string;
    reason: string;
  }> = [];
  let skippedNoHistoryCount = 0;
  let deferredRateLimitCount = 0;
  let rateLimitAborted = false;

  const chainCachePerRun = new Map<string, FyersChainLookupResult | { error: string; rateLimited?: boolean }>();
  const candleCachePerRun = new Map<string, { candles: FyersCandle[]; error?: string; rateLimited?: boolean }>();

  for (const [sym, symCandidates] of candidatesBySymbol.entries()) {
    if (rateLimitAborted) {
      deferredRateLimitCount += symCandidates.length;
      continue;
    }

    const prevExitByStrat = new Map<string, number>();

    for (const cand of symCandidates) {
      if (rateLimitAborted) {
        deferredRateLimitCount += 1;
        continue;
      }

      const prevExit = prevExitByStrat.get(cand.strategy.id) ?? 0;
      const candApproxMs = Date.parse(`${cand.triggerDateIso}T10:00:00Z`) || 0;
      if (prevExit > 0 && candApproxMs <= prevExit) {
        continue; // Previous trade for this (sym, strategy) was still active
      }

      const lotSize = resolveLotSize(sym, cand.triggerSpot);
      const step = inferStrikeStep(sym, cand.triggerSpot);
      const resolvedLegInputs: RealFnoLegInput[] = [];
      let legResolveError: string | null = null;

      for (const legCfg of cand.strategy.legs) {
        if (legCfg.instrument === 'EQ') continue;

        if (legCfg.instrument === 'FUT') {
          const expDate = resolveExpiryDate(
            `${cand.triggerDateIso}T00:00:00Z`,
            legCfg.expiryRule ?? 'CURRENT_MONTH',
            sym
          );
          const brokerSym = buildFyersFuturesSymbol(sym, expDate);
          const candleKey = `${brokerSym}::${cand.triggerDateIso}::${todayIso}`;
          let hRes = candleCachePerRun.get(candleKey);
          if (!hRes) {
            hRes = await fetchFyersContractCandles(brokerConfig!, brokerSym, {
              resolution: '60',
              rangeFromIso: cand.triggerDateIso,
              rangeToIso: todayIso,
              priority: 'NORMAL',
            });
            if (!hRes.rateLimited && hRes.candles.length === 0) {
              hRes = await fetchFyersContractCandles(brokerConfig!, brokerSym, {
                resolution: 'D',
                rangeFromIso: cand.triggerDateIso,
                rangeToIso: todayIso,
                priority: 'NORMAL',
              });
            }
            candleCachePerRun.set(candleKey, hRes);
          }

          if (hRes.rateLimited) {
            rateLimitAborted = true;
            deferredRateLimitCount += 1;
            legResolveError = hRes.error || 'Fyers Standard Plan rate limit reached';
            break;
          }
          if (hRes.candles.length === 0) {
            legResolveError = `No real Fyers history candles for ${brokerSym}`;
            break;
          }

          resolvedLegInputs.push({
            legId: legCfg.legId,
            symbol: sym,
            side: legCfg.side,
            instrument: 'FUT',
            lots: 1,
            lotSize,
            expiryDate: expDate,
            brokerSymbol: brokerSym,
            contractLabel: formatFyersContractLabel({
              symbol: sym,
              instrument: 'FUT',
              expiryDate: expDate,
            }),
            candles: hRes.candles,
          });
          continue;
        }

        // CE / PE Option leg
        const rawRule: ExpiryRule = legCfg.expiryRule ?? 'CURRENT_WEEK';
        const effectiveLegRule: ExpiryRule = isMonthlyOnlyFnoSymbol(sym)
          ? rawRule === 'NEXT_MONTH'
            ? 'NEXT_MONTH'
            : 'CURRENT_MONTH'
          : rawRule;
        const chainKey = `${sym}::${effectiveLegRule}`;
        let chainRes = chainCachePerRun.get(chainKey);
        if (!chainRes) {
          const snap = fyersRateLimiter.getSnapshot();
          if (snap.isCooldownActive || snap.remainingMinuteBudget <= 0) {
            rateLimitAborted = true;
            deferredRateLimitCount += 1;
            legResolveError = 'Fyers Standard Plan minute budget paused';
            break;
          }
          chainRes = await fetchFyersOptionChainDetailed(brokerConfig!, sym, {
            expiryRule: effectiveLegRule,
            strikeCount: 50,
            priority: 'NORMAL',
          });
          chainCachePerRun.set(chainKey, chainRes);
        }

        if (!('contracts' in chainRes)) {
          if (chainRes.rateLimited) {
            rateLimitAborted = true;
            deferredRateLimitCount += 1;
          }
          legResolveError = chainRes.error;
          break;
        }

        const strike = legCfg.strikeRule
          ? resolveOptionStrike(cand.triggerSpot, legCfg.instrument, legCfg.strikeRule, step)
          : Math.round(cand.triggerSpot / step) * step;

        const contract = chainRes.contracts.get(`${legCfg.instrument}:${strike}`);
        if (!contract || !contract.brokerSymbol) {
          legResolveError = `Strike ${strike} ${legCfg.instrument} (${chainRes.expiryDate}) outside live ±25 strike chain window`;
          break;
        }

        const candleKey = `${contract.brokerSymbol}::${cand.triggerDateIso}::${todayIso}`;
        let hRes = candleCachePerRun.get(candleKey);
        if (!hRes) {
          const snap = fyersRateLimiter.getSnapshot();
          if (snap.isCooldownActive || snap.remainingMinuteBudget <= 0) {
            rateLimitAborted = true;
            deferredRateLimitCount += 1;
            legResolveError = 'Fyers Standard Plan minute budget paused';
            break;
          }
          hRes = await fetchFyersContractCandles(brokerConfig!, contract.brokerSymbol, {
            resolution: '60',
            rangeFromIso: cand.triggerDateIso,
            rangeToIso: todayIso,
            priority: 'NORMAL',
          });
          if (!hRes.rateLimited && hRes.candles.length === 0) {
            hRes = await fetchFyersContractCandles(brokerConfig!, contract.brokerSymbol, {
              resolution: 'D',
              rangeFromIso: cand.triggerDateIso,
              rangeToIso: todayIso,
              priority: 'NORMAL',
            });
          }
          candleCachePerRun.set(candleKey, hRes);
        }

        if (hRes.rateLimited) {
          rateLimitAborted = true;
          deferredRateLimitCount += 1;
          legResolveError = hRes.error || 'Fyers Standard Plan rate limit reached';
          break;
        }
        if (hRes.candles.length === 0) {
          legResolveError = `No real /data/history candles for ${contract.brokerSymbol}`;
          break;
        }

        resolvedLegInputs.push({
          legId: legCfg.legId,
          symbol: sym,
          side: legCfg.side,
          instrument: legCfg.instrument,
          lots: 1,
          lotSize,
          strike,
          expiryDate: chainRes.expiryDate,
          brokerSymbol: contract.brokerSymbol,
          contractLabel: formatFyersContractLabel({
            symbol: sym,
            instrument: legCfg.instrument,
            strike,
            expiryDate: chainRes.expiryDate,
          }),
          candles: hRes.candles,
        });
      }

      if (legResolveError || resolvedLegInputs.length !== cand.strategy.legs.length) {
        if (!rateLimitAborted) {
          skippedNoHistoryCount += 1;
          if (skippedDetails.length < 15) {
            skippedDetails.push({
              symbol: sym,
              strategyShortName: cand.strategy.shortName,
              triggerDateIso: cand.triggerDateIso,
              reason: legResolveError || 'Incomplete leg candle coverage',
            });
          }
        }
        continue;
      }

      const trade = simulateFnoTradeOnRealContractCandles({
        strategy: cand.strategy,
        symbol: sym,
        triggerDateIso: cand.triggerDateIso,
        triggerSpot: cand.triggerSpot,
        triggerReasons: cand.triggerReasons,
        confidenceScore: cand.confidenceScore,
        legs: resolvedLegInputs,
        spotBarsByDate: spotBarsMapBySymbol.get(sym) ?? new Map(),
        closeOpenTradesAtEnd: params.closeOpenTradesAtEnd,
      });

      if (!trade) {
        skippedNoHistoryCount += 1;
        if (skippedDetails.length < 15) {
          skippedDetails.push({
            symbol: sym,
            strategyShortName: cand.strategy.shortName,
            triggerDateIso: cand.triggerDateIso,
            reason: 'No overlapping contract candle timestamps on or after trigger date',
          });
        }
        continue;
      }

      trades.push(trade);
      if (trade.exitTimestampMs) {
        prevExitByStrat.set(cand.strategy.id, trade.exitTimestampMs);
      } else {
        prevExitByStrat.set(cand.strategy.id, Number.MAX_SAFE_INTEGER);
      }
    }
  }

  const budgetNote =
    deferredRateLimitCount > 0
      ? ` · ${deferredRateLimitCount} deferred cleanly to stay inside Fyers Standard Plan 32 rpm budget`
      : '';
  const skipNote =
    skippedNoHistoryCount > 0
      ? ` · ${skippedNoHistoryCount} skipped cleanly (no contract candles / strike out of ±25 range)`
      : '';

  return {
    trades,
    meta: {
      mode: 'BROKER_LIVE_EXPIRY',
      niftyScheme: 'Weekly Expiry (Current Week)',
      bankNiftyAndStocksScheme: 'Monthly Expiry (Current Month)',
      evaluatedFnoSignals,
      executedFnoTrades: trades.length,
      skippedNoHistoryCount,
      deferredRateLimitCount,
      skippedSyntheticCount: 0,
      skippedDetails,
      message: `Current-Expiry Real F&O Backtest via Fyers /data/history: ${trades.length} real trade${
        trades.length === 1 ? '' : 's'
      } executed across ${evaluatedFnoSignals} active-cycle signal${
        evaluatedFnoSignals === 1 ? '' : 's'
      } (1 lot/leg, NSE charges deducted, zero synthetic fallback)${skipNote}${budgetNote}.`,
    },
  };
}
