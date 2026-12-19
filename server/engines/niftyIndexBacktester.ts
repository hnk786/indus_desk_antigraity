import type { ChartOhlcvBar } from '../../src/types/market.ts';
import { computeAltronOverlay, getIstDayAndMinute } from './altronEngine.ts';
import { evaluateHilegaMilegaSeries, type HilegaSensitivityMode } from './hilegaMilegaEngine.ts';
import { assertAllowedIndexOiSymbol, type AllowedIndexOiSymbol } from './indexOiEngine.ts';
import { resolveLotSize } from './strategy/strikeExpiryResolver.ts';

export type NiftyBacktestMode = 'REGIME_ADAPTIVE' | 'DIRECTIONAL_ONLY';
export type NiftyBacktestVehicle = 'ATM_OPTION_PROXY' | 'FUTURES';

export interface NiftyBacktestTrade {
  id: string;
  side: 'LONG' | 'SHORT' | 'CONDOR_THETA';
  playbook: string;
  entryTs: number;
  entryTimeIst: string;
  exitTs: number;
  exitTimeIst: string;
  entrySpot: number;
  exitSpot: number;
  stopLossSpot: number;
  exitReason:
    | 'EARLY_TRIM_PARTIAL'
    | 'EARLY_FULL_EXIT'
    | 'FULL_EXIT'
    | 'STOP_LOSS'
    | 'TARGET_2'
    | 'TIME_1515'
    | 'THETA_CAPTURE'
    | 'CONDOR_BREACH'
    | 'END_OF_DATA';
  lots: number;
  qty: number;
  grossPnlInr: number;
  chargesInr: number;
  netPnlInr: number;
  rMultiple: number;
}

export interface NiftyEquityPoint {
  time: number;
  label: string;
  equityInr: number;
  drawdownPct: number;
}

export interface NiftyBacktestResult {
  ok: true;
  symbol: AllowedIndexOiSymbol;
  timeframe: '15m' | '1h' | '1d';
  mode: NiftyBacktestMode;
  vehicle: NiftyBacktestVehicle;
  barsCount: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number | null;
  totalGrossPnlInr: number;
  totalChargesInr: number;
  totalNetPnlInr: number;
  maxDrawdownInr: number;
  maxDrawdownPct: number;
  avgRMultiple: number;
  playbookBreakdown: Array<{
    playbook: string;
    trades: number;
    wins: number;
    netPnlInr: number;
  }>;
  equityCurve: NiftyEquityPoint[];
  trades: NiftyBacktestTrade[];
}

function formatIstShort(tsMs: number): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(tsMs));
}

function computeNiftyChargesInr(params: {
  spot: number;
  qty: number;
  vehicle: NiftyBacktestVehicle;
  isCondor?: boolean;
}): number {
  const { spot, qty, vehicle, isCondor } = params;
  if (isCondor) {
    // 4-leg Iron Condor entry + exit = 8 orders * ₹20 + ~₹90 STT/exchange/stamp per lot
    return Math.round(160 + (qty / 75) * 90);
  }
  if (vehicle === 'FUTURES') {
    const turnover = spot * qty * 2;
    return Math.round(40 + turnover * 0.00024);
  }
  // Option buy/sell proxy (~1.2% of spot premium)
  const premiumTurnover = spot * 0.012 * qty * 2;
  return Math.round(40 + premiumTurnover * 0.0014);
}

/**
 * Runs a causal bar-by-bar NIFTY Index backtest fusing Hilega-Milega v2 early signals
 * and Altron 15m ORB/SuperTrend structure.
 */
export function runNiftyIndexBacktest(params: {
  symbol?: AllowedIndexOiSymbol;
  bars: ChartOhlcvBar[];
  timeframe: '15m' | '1h' | '1d';
  mode?: NiftyBacktestMode;
  vehicle?: NiftyBacktestVehicle;
  hilegaMode?: HilegaSensitivityMode;
  lots?: number;
  initialCapitalInr?: number;
}): NiftyBacktestResult {
  const symbol = assertAllowedIndexOiSymbol(params.symbol ?? 'NIFTY');
  if (!symbol) {
    throw new Error('Index backtester is strictly restricted to NIFTY and SENSEX only.');
  }
  const {
    bars,
    timeframe,
    mode = 'REGIME_ADAPTIVE',
    vehicle = 'ATM_OPTION_PROXY',
    hilegaMode = 'BALANCED_EARLY',
    lots = 1,
    initialCapitalInr = 300_000,
  } = params;

  const cleanBars = [...bars]
    .filter((b) => Number.isFinite(b.close) && b.close > 0 && Number.isFinite(b.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp);

  const hmSeries = evaluateHilegaMilegaSeries(
    cleanBars.map((b) => ({
      time: b.timestamp,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume ?? 0,
    })),
    { mode: hilegaMode }
  );

  const chartSym = symbol === 'SENSEX' ? 'SENSEX' : 'NIFTY 50';
  const altron = computeAltronOverlay(cleanBars, null, {
    orPreset: 'EQUITY_0915_0930',
    autoSector: false,
    useIdx15: false,
    useIdxD: false,
    useRS: false,
  }, { symbol: chartSym, closeOpenAtEnd: false });

  const lotSize = resolveLotSize(symbol, cleanBars[cleanBars.length - 1]?.close ?? (symbol === 'SENSEX' ? 78500 : 24000));
  const strikeStep = symbol === 'SENSEX' ? 100 : 50;
  const effectiveLots = Math.max(1, Math.round(lots));
  const fullQty = effectiveLots * lotSize;
  const deltaMultiplier = vehicle === 'FUTURES' ? 1.0 : 0.56;

  interface OpenPos {
    side: 'LONG' | 'SHORT' | 'CONDOR_THETA';
    playbook: string;
    entryTs: number;
    entrySpot: number;
    stopLossSpot: number;
    target2Spot: number;
    riskPts: number;
    remainingFrac: number;
    realizedGrossInr: number;
    barsHeld: number;
  }

  let openPos: OpenPos | null = null;
  let equity = initialCapitalInr;
  let peakEquity = initialCapitalInr;
  let maxDrawdownInr = 0;
  let maxDrawdownPct = 0;

  const trades: NiftyBacktestTrade[] = [];
  const equityCurve: NiftyEquityPoint[] = [];

  const closePosition = (
    exitTs: number,
    exitSpot: number,
    reason: NiftyBacktestTrade['exitReason'],
    partialFrac = 1
  ) => {
    if (!openPos) return;
    const closeFrac = Math.min(openPos.remainingFrac, partialFrac);
    const isCondor = openPos.side === 'CONDOR_THETA';

    let legGross = 0;
    if (isCondor) {
      // Scale point caps proportionally to index level (NIFTY ~25k vs SENSEX ~83k)
      const pxScale = Math.max(1, openPos.entrySpot / 25_000);
      if (reason === 'CONDOR_BREACH') {
        legGross = -Math.min(120 * pxScale, Math.abs(exitSpot - openPos.entrySpot) * 0.45) * fullQty;
      } else {
        const thetaPts = Math.min(75 * pxScale, Math.max(12 * pxScale, openPos.barsHeld * (timeframe === '1d' ? 28 : 5.5) * pxScale));
        legGross = thetaPts * fullQty;
      }
    } else {
      const dir = openPos.side === 'LONG' ? 1 : -1;
      const pts = (exitSpot - openPos.entrySpot) * dir;
      legGross = pts * deltaMultiplier * fullQty * closeFrac;
    }

    openPos.realizedGrossInr += legGross;
    openPos.remainingFrac = Number((openPos.remainingFrac - closeFrac).toFixed(4));

    if (openPos.remainingFrac <= 0.01) {
      const charges = computeNiftyChargesInr({
        spot: openPos.entrySpot,
        qty: fullQty,
        vehicle,
        isCondor,
      });
      const net = Math.round(openPos.realizedGrossInr - charges);
      const gross = Math.round(openPos.realizedGrossInr);
      const riskInr = Math.max(500, openPos.riskPts * deltaMultiplier * fullQty);
      const rMult = Number((net / riskInr).toFixed(2));

      equity += net;
      if (equity > peakEquity) peakEquity = equity;
      const ddInr = Math.max(0, peakEquity - equity);
      const ddPct = peakEquity > 0 ? Number(((ddInr / peakEquity) * 100).toFixed(2)) : 0;
      if (ddInr > maxDrawdownInr) maxDrawdownInr = ddInr;
      if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

      trades.push({
        id: `nbt_${trades.length + 1}`,
        side: openPos.side,
        playbook: openPos.playbook,
        entryTs: openPos.entryTs,
        entryTimeIst: formatIstShort(openPos.entryTs),
        exitTs,
        exitTimeIst: formatIstShort(exitTs),
        entrySpot: Number(openPos.entrySpot.toFixed(2)),
        exitSpot: Number(exitSpot.toFixed(2)),
        stopLossSpot: Number(openPos.stopLossSpot.toFixed(2)),
        exitReason: reason,
        lots: effectiveLots,
        qty: fullQty,
        grossPnlInr: gross,
        chargesInr: charges,
        netPnlInr: net,
        rMultiple: rMult,
      });

      equityCurve.push({
        time: exitTs,
        label: formatIstShort(exitTs),
        equityInr: Math.round(equity),
        drawdownPct: ddPct,
      });
      openPos = null;
    }
  };

  for (let i = 35; i < cleanBars.length; i++) {
    const bar = cleanBars[i];
    const hm = hmSeries[i]?.snapshot;
    const alt = altron.points[i];
    if (!hm) continue;

    const { minuteOfDay } = getIstDayAndMinute(bar.timestamp);
    const isIntraday = timeframe === '15m' || timeframe === '1h';
    const isSquareOffBar = isIntraday && minuteOfDay >= 15 * 60 + 15;
    const canEnterSession = !isIntraday || (minuteOfDay >= 9 * 60 + 30 && minuteOfDay <= 14 * 60 + 45);

    // 1. Manage Open Position
    if (openPos) {
      openPos.barsHeld++;
      if (openPos.side === 'CONDOR_THETA') {
        const upperWing = openPos.target2Spot;
        const lowerWing = openPos.stopLossSpot;
        if (bar.high >= upperWing || bar.low <= lowerWing) {
          closePosition(bar.timestamp, bar.close, 'CONDOR_BREACH', 1);
        } else if (
          !hm.bbSqueeze &&
          (hm.signal === 'EARLY_BUY_TURN' ||
            hm.signal === 'EARLY_SHORT' ||
            hm.signal === 'BOTTOM_REVERSAL_BUY' ||
            hm.signal === 'TOP_REVERSAL_SHORT' ||
            hm.signal === 'HIGH_BREAKOUT_LONG' ||
            hm.signal === 'LOW_BREAKDOWN_SHORT')
        ) {
          closePosition(bar.timestamp, bar.close, 'THETA_CAPTURE', 1);
        } else if (isSquareOffBar || openPos.barsHeld >= (timeframe === '1d' ? 5 : 14)) {
          closePosition(bar.timestamp, bar.close, isSquareOffBar ? 'TIME_1515' : 'THETA_CAPTURE', 1);
        }
      } else if (openPos.side === 'LONG') {
        if (bar.low <= openPos.stopLossSpot) {
          closePosition(bar.timestamp, openPos.stopLossSpot, 'STOP_LOSS', 1);
        } else if (bar.high >= openPos.target2Spot) {
          closePosition(bar.timestamp, openPos.target2Spot, 'TARGET_2', 1);
        } else if (isSquareOffBar) {
          closePosition(bar.timestamp, bar.close, 'TIME_1515', 1);
        } else if (
          hm.signal === 'EARLY_FULL_EXIT' ||
          hm.signal === 'FULL_EXIT' ||
          hm.signal === 'EXIT_LONG' ||
          hm.signal === 'TOP_REVERSAL_SHORT' ||
          hm.signal === 'LOW_BREAKDOWN_SHORT' ||
          hm.signal === 'EARLY_SHORT' ||
          hm.signal === 'ADV_LOW_BREAK'
        ) {
          closePosition(
            bar.timestamp,
            bar.close,
            hm.signal === 'FULL_EXIT' || hm.signal === 'EXIT_LONG' ? 'FULL_EXIT' : 'EARLY_FULL_EXIT',
            1
          );
        } else if (
          openPos.remainingFrac > 0.6 &&
          (hm.signal === 'EARLY_TRIM' || hm.signal === 'EARLY_BEAR_DIV') &&
          bar.close > openPos.entrySpot
        ) {
          closePosition(bar.timestamp, bar.close, 'EARLY_TRIM_PARTIAL', 0.5);
          // Ratchet stop to breakeven after partial trim
          openPos.stopLossSpot = Math.max(openPos.stopLossSpot, openPos.entrySpot);
        }
      } else if (openPos.side === 'SHORT') {
        if (bar.high >= openPos.stopLossSpot) {
          closePosition(bar.timestamp, openPos.stopLossSpot, 'STOP_LOSS', 1);
        } else if (bar.low <= openPos.target2Spot) {
          closePosition(bar.timestamp, openPos.target2Spot, 'TARGET_2', 1);
        } else if (isSquareOffBar) {
          closePosition(bar.timestamp, bar.close, 'TIME_1515', 1);
        } else if (
          hm.signal === 'EARLY_BUY_TURN' ||
          hm.signal === 'EARLY_BULL_DIV' ||
          hm.signal === 'BUY_ENTRY' ||
          hm.signal === 'EXIT_SHORT' ||
          hm.signal === 'BOTTOM_REVERSAL_BUY' ||
          hm.signal === 'HIGH_BREAKOUT_LONG'
        ) {
          closePosition(
            bar.timestamp,
            bar.close,
            hm.signal === 'EXIT_SHORT' ? 'FULL_EXIT' : 'EARLY_FULL_EXIT',
            1
          );
        } else if (
          openPos.remainingFrac > 0.6 &&
          (hm.signal === 'EARLY_WMA_HOOK' || hm.signal === 'BOTTOM_ZONE') &&
          bar.close < openPos.entrySpot
        ) {
          closePosition(bar.timestamp, bar.close, 'EARLY_TRIM_PARTIAL', 0.5);
          openPos.stopLossSpot = Math.min(openPos.stopLossSpot, openPos.entrySpot);
        }
      }
    }

    // 2. Evaluate New Entry when flat
    if (!openPos && canEnterSession && i < cleanBars.length - 2) {
      const atr = Math.max(25, hm.atr14);
      const isBullHm =
        hm.signal === 'BOTTOM_REVERSAL_BUY' ||
        hm.signal === 'ADD_LONG_20SMA' ||
        hm.signal === 'HIGH_BREAKOUT_LONG' ||
        hm.signal === 'EARLY_BULL_DIV' ||
        hm.signal === 'EARLY_BUY_TURN' ||
        hm.signal === 'EARLY_WMA_HOOK' ||
        hm.signal === 'BUY_ENTRY' ||
        hm.signal === 'PULLBACK_20EMA' ||
        hm.signal === 'ADV_HIGH_BREAK';
      const isBearHm =
        hm.signal === 'TOP_REVERSAL_SHORT' ||
        hm.signal === 'ADD_SHORT_20SMA' ||
        hm.signal === 'LOW_BREAKDOWN_SHORT' ||
        hm.signal === 'EXIT_LONG' ||
        hm.signal === 'EARLY_SHORT' ||
        hm.signal === 'EARLY_FULL_EXIT' ||
        hm.signal === 'EARLY_BEAR_DIV' ||
        hm.signal === 'ADV_LOW_BREAK' ||
        hm.signal === 'FULL_EXIT';

      const orBullConfirm = !isIntraday || !alt || alt.orH === null || bar.close >= alt.orH || alt.stUp;
      const orBearConfirm = !isIntraday || !alt || alt.orL === null || bar.close <= alt.orL || !alt.stUp;

      if (isBullHm && orBullConfirm && !hm.bbSqueeze) {
        const sl = Math.max(bar.close - atr * 1.6, Math.min(hm.stopLoss, bar.close - atr * 0.9));
        const riskPts = Math.max(18, bar.close - sl);
        openPos = {
          side: 'LONG',
          playbook: `TREND_BULL (${hm.signal})`,
          entryTs: bar.timestamp,
          entrySpot: bar.close,
          stopLossSpot: sl,
          target2Spot: bar.close + riskPts * 2.4,
          riskPts,
          remainingFrac: 1,
          realizedGrossInr: 0,
          barsHeld: 0,
        };
      } else if (isBearHm && orBearConfirm && !hm.bbSqueeze) {
        const sl = Math.min(bar.close + atr * 1.6, Math.max(hm.stopLoss, bar.close + atr * 0.9));
        const riskPts = Math.max(18, sl - bar.close);
        openPos = {
          side: 'SHORT',
          playbook: `TREND_BEAR (${hm.signal})`,
          entryTs: bar.timestamp,
          entrySpot: bar.close,
          stopLossSpot: sl,
          target2Spot: bar.close - riskPts * 2.4,
          riskPts,
          remainingFrac: 1,
          realizedGrossInr: 0,
          barsHeld: 0,
        };
      } else if (mode === 'REGIME_ADAPTIVE' && hm.bbSqueeze && hm.rsi9 >= 43 && hm.rsi9 <= 57) {
        const wingDist = Math.max(strikeStep * 3, Math.round((atr * 2.2) / strikeStep) * strikeStep);
        openPos = {
          side: 'CONDOR_THETA',
          playbook: 'RANGE_PIN_CONDOR',
          entryTs: bar.timestamp,
          entrySpot: bar.close,
          stopLossSpot: bar.close - wingDist,
          target2Spot: bar.close + wingDist,
          riskPts: wingDist * 0.5,
          remainingFrac: 1,
          realizedGrossInr: 0,
          barsHeld: 0,
        };
      }
    }
  }

  if (openPos && cleanBars.length > 0) {
    const lastBar = cleanBars[cleanBars.length - 1];
    closePosition(lastBar.timestamp, lastBar.close, 'END_OF_DATA', 1);
  }

  let wins = 0;
  let losses = 0;
  let grossProfit = 0;
  let grossLossAbs = 0;
  let totalGross = 0;
  let totalCharges = 0;
  let totalNet = 0;
  let rSum = 0;

  const byPlaybook = new Map<string, { playbook: string; trades: number; wins: number; netPnlInr: number }>();

  for (const t of trades) {
    totalGross += t.grossPnlInr;
    totalCharges += t.chargesInr;
    totalNet += t.netPnlInr;
    rSum += t.rMultiple;
    if (t.netPnlInr > 0) {
      wins++;
      grossProfit += t.netPnlInr;
    } else {
      losses++;
      grossLossAbs += Math.abs(t.netPnlInr);
    }

    const baseName = t.playbook.split(' ')[0];
    const bucket = byPlaybook.get(baseName) ?? { playbook: baseName, trades: 0, wins: 0, netPnlInr: 0 };
    bucket.trades++;
    if (t.netPnlInr > 0) bucket.wins++;
    bucket.netPnlInr += t.netPnlInr;
    byPlaybook.set(baseName, bucket);
  }

  const totalTrades = trades.length;
  return {
    ok: true,
    symbol,
    timeframe,
    mode,
    vehicle,
    barsCount: cleanBars.length,
    totalTrades,
    wins,
    losses,
    winRatePct: totalTrades > 0 ? Number(((wins / totalTrades) * 100).toFixed(1)) : 0,
    profitFactor:
      grossLossAbs > 0
        ? Number((grossProfit / grossLossAbs).toFixed(2))
        : grossProfit > 0
          ? 99
          : null,
    totalGrossPnlInr: Math.round(totalGross),
    totalChargesInr: Math.round(totalCharges),
    totalNetPnlInr: Math.round(totalNet),
    maxDrawdownInr: Math.round(maxDrawdownInr),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    avgRMultiple: totalTrades > 0 ? Number((rSum / totalTrades).toFixed(2)) : 0,
    playbookBreakdown: Array.from(byPlaybook.values()),
    equityCurve,
    trades: trades.slice(-80).reverse(),
  };
}
