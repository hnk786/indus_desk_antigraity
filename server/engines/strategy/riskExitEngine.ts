import type {
  ExitCheckResult,
  IndicatorSnapshot,
  MarketTick,
  Position,
  StrategyConfig,
} from "../../../src/types/strategy.ts";
import { evaluateConditionNode } from './strategyEvaluator.ts';

export interface PositionMtmSummary {
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  capitalReturnPct: number;
  accountLossPct: number;
}

/**
 * Computes net multi-leg MTM P&L and return % across BUY and SELL legs.
 * For credit structures (`isCreditStrategy: true`), `unrealizedPnlPct` expresses
 * % of `initialNetCredit` captured (positive = profit, negative = loss).
 */
export function computePositionMarkToMarket(
  position: Position,
  strategy: StrategyConfig,
  tick: MarketTick,
  accountEquityInr = 1_000_000
): PositionMtmSummary {
  let unrealizedPnl = 0;

  for (const leg of position.legs) {
    const cur =
      leg.instrument === 'EQ' || leg.instrument === 'FUT'
        ? leg.currentPrice > 0
          ? leg.currentPrice
          : tick.close
        : leg.currentPrice;

    if (leg.side === 'BUY') {
      unrealizedPnl += (cur - leg.entryPrice) * leg.quantity;
    } else {
      unrealizedPnl += (leg.entryPrice - cur) * leg.quantity;
    }
  }

  const capital = Math.max(1, position.allocatedCapital);
  const capitalReturnPct = Number(((unrealizedPnl / capital) * 100).toFixed(2));
  const accountLossPct = Number(
    ((unrealizedPnl / Math.max(1, accountEquityInr)) * 100).toFixed(2)
  );

  let unrealizedPnlPct = capitalReturnPct;
  if (
    strategy.riskRules.isCreditStrategy &&
    typeof position.initialNetCredit === 'number' &&
    position.initialNetCredit > 0
  ) {
    unrealizedPnlPct = Number(
      ((unrealizedPnl / position.initialNetCredit) * 100).toFixed(2)
    );
  }

  return {
    unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
    unrealizedPnlPct,
    capitalReturnPct,
    accountLossPct,
  };
}

/**
 * Converts an ISO UTC timestamp into minutes since 00:00 IST (UTC+05:30),
 * ensuring deterministic intraday square-off behavior across any host timezone.
 */
export function getIstMinutesOfDay(timestampIso: string): number {
  const ms = Date.parse(timestampIso);
  if (!Number.isFinite(ms)) return 0;
  const istMs = ms + 330 * 60_000;
  const d = new Date(istMs);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function parseHhMmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((n) => Number(n));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 15 * 60 + 15;
  return h * 60 + m;
}

/**
 * Returns minutes remaining until NSE F&O expiry close (15:30 IST / 10:00 UTC on `expiryDate`).
 */
export function getMinutesToExpiryClose(timestampIso: string, expiryDate: string): number {
  const nowMs = Date.parse(timestampIso);
  // 15:30 IST === 10:00:00Z on YYYY-MM-DD
  const expiryCloseMs = Date.parse(`${expiryDate}T10:00:00.000Z`);
  if (!Number.isFinite(nowMs) || !Number.isFinite(expiryCloseMs)) return Infinity;
  return (expiryCloseMs - nowMs) / 60_000;
}

export interface EvaluatePositionExitInput {
  position: Position;
  strategy: StrategyConfig;
  tick: MarketTick;
  snapshot: IndicatorSnapshot;
  accountEquityInr?: number;
}

export function evaluatePositionExit(input: EvaluatePositionExitInput): ExitCheckResult {
  const { position, strategy, tick, snapshot, accountEquityInr = 1_000_000 } = input;
  const mtm = computePositionMarkToMarket(position, strategy, tick, accountEquityInr);
  const updatedHwm = Number(
    Math.max(position.highWaterMarkPnlPct, mtm.unrealizedPnlPct).toFixed(2)
  );
  const { riskRules, exitRules } = strategy;

  const makeExit = (
    reason: ExitCheckResult['reason'],
    detail: string
  ): ExitCheckResult => ({
    shouldExit: reason !== 'HOLD',
    reason,
    detail,
    unrealizedPnl: mtm.unrealizedPnl,
    unrealizedPnlPct: mtm.unrealizedPnlPct,
    updatedHighWaterMarkPnlPct: updatedHwm,
  });

  // 1. Account-level daily max loss circuit breaker
  if (
    typeof tick.dailyAccountPnlPct === 'number' &&
    tick.dailyAccountPnlPct <= -riskRules.maxDailyLossPct
  ) {
    return makeExit(
      'MAX_DAILY_LOSS_CIRCUIT_BREAKER',
      `Daily account drawdown ${tick.dailyAccountPnlPct.toFixed(2)}% breached circuit breaker (-${riskRules.maxDailyLossPct}%)`
    );
  }

  // 2. Hard stop-loss / max-loss % / structural trend-flip stops
  if (mtm.unrealizedPnlPct <= -riskRules.stopLossPct) {
    return makeExit(
      'STOP_LOSS_HIT',
      `Position P&L ${mtm.unrealizedPnlPct.toFixed(2)}% breached stop-loss (-${riskRules.stopLossPct}%)`
    );
  }

  if (mtm.accountLossPct <= -riskRules.maxLossPct) {
    return makeExit(
      'STOP_LOSS_HIT',
      `Portfolio risk impact ${mtm.accountLossPct.toFixed(2)}% breached maxLossPct (-${riskRules.maxLossPct}%)`
    );
  }

  if (typeof position.stopLossPrice === 'number') {
    if (strategy.regime === 'BULLISH' && tick.close <= position.stopLossPrice) {
      return makeExit(
        'STOP_LOSS_HIT',
        `Spot ${tick.close.toFixed(2)} broke structural SL ${position.stopLossPrice.toFixed(2)}`
      );
    }
    if (strategy.regime === 'BEARISH' && tick.close >= position.stopLossPrice) {
      return makeExit(
        'STOP_LOSS_HIT',
        `Spot ${tick.close.toFixed(2)} broke structural short SL ${position.stopLossPrice.toFixed(2)}`
      );
    }
  }

  if (exitRules.stopType === 'SUPERTREND_FLIP' && snapshot.supertrendDir) {
    const flippedAgainst =
      (strategy.regime === 'BULLISH' && snapshot.supertrendDir === 'BEARISH') ||
      (strategy.regime === 'BEARISH' && snapshot.supertrendDir === 'BULLISH');
    if (flippedAgainst) {
      return makeExit(
        'STOP_LOSS_HIT',
        `SuperTrend flipped ${snapshot.supertrendDir} against ${strategy.regime} position`
      );
    }
  }

  if (exitRules.stopType === 'SAR_FLIP' && snapshot.sarDirection) {
    const flippedAgainst =
      (strategy.regime === 'BULLISH' && snapshot.sarDirection === 'BEARISH') ||
      (strategy.regime === 'BEARISH' && snapshot.sarDirection === 'BULLISH');
    if (flippedAgainst) {
      return makeExit(
        'STOP_LOSS_HIT',
        `Parabolic SAR flipped ${snapshot.sarDirection} against ${strategy.regime} position`
      );
    }
  }

  // 3. Trailing stop-loss (once activated above profit threshold)
  if (typeof riskRules.trailingStopPct === 'number') {
    const activation = riskRules.trailActivationPct ?? riskRules.trailingStopPct;
    if (
      updatedHwm >= activation &&
      mtm.unrealizedPnlPct <= updatedHwm - riskRules.trailingStopPct
    ) {
      return makeExit(
        'TRAILING_STOP_HIT',
        `Trailing stop triggered: P&L pulled back from ${updatedHwm.toFixed(2)}% peak to ${mtm.unrealizedPnlPct.toFixed(2)}% (trail ${riskRules.trailingStopPct}%)`
      );
    }
  }

  // 4. Profit target checks (% return, % max credit captured, or Volume Profile POC)
  if (mtm.unrealizedPnlPct >= riskRules.targetPct) {
    return makeExit(
      'PROFIT_TARGET_HIT',
      `Profit target achieved: ${mtm.unrealizedPnlPct.toFixed(2)}% >= ${riskRules.targetPct}%`
    );
  }

  if (
    exitRules.targetType === 'MEAN_REVERT_POC' &&
    typeof snapshot.vpPoc === 'number' &&
    ((strategy.regime !== 'BEARISH' && tick.close >= snapshot.vpPoc) ||
      (strategy.regime === 'BEARISH' && tick.close <= snapshot.vpPoc))
  ) {
    return makeExit(
      'PROFIT_TARGET_HIT',
      `Mean reversion reached Volume Profile POC (${snapshot.vpPoc.toFixed(2)})`
    );
  }

  if (typeof position.targetPrice === 'number') {
    if (strategy.regime === 'BULLISH' && tick.close >= position.targetPrice) {
      return makeExit(
        'PROFIT_TARGET_HIT',
        `Spot ${tick.close.toFixed(2)} hit target ${position.targetPrice.toFixed(2)}`
      );
    }
    if (strategy.regime === 'BEARISH' && tick.close <= position.targetPrice) {
      return makeExit(
        'PROFIT_TARGET_HIT',
        `Spot ${tick.close.toFixed(2)} hit short target ${position.targetPrice.toFixed(2)}`
      );
    }
  }

  // 5. Declarative indicator-based exit condition (e.g. Connors RSI-2 > 80 or Close > 5-EMA)
  if (exitRules.exitCondition) {
    const condRes = evaluateConditionNode(exitRules.exitCondition, snapshot);
    if (condRes.passed) {
      return makeExit(
        'INDICATOR_EXIT_TRIGGERED',
        `Exit rule satisfied: ${condRes.reasons.join(' | ')}`
      );
    }
  }

  // 6. Intraday MIS time square-off (IST HH:MM)
  if (exitRules.intradaySquareOffIst) {
    const nowIstMins = getIstMinutesOfDay(tick.timestampIso);
    const cutoffMins = parseHhMmToMinutes(exitRules.intradaySquareOffIst);
    if (nowIstMins >= cutoffMins) {
      return makeExit(
        'INTRADAY_SQUAREOFF',
        `Intraday square-off time reached (${exitRules.intradaySquareOffIst} IST)`
      );
    }
  }

  // 7. F&O expiry square-off buffer before Thursday 15:30 IST close
  if (typeof exitRules.exitBeforeExpiryMins === 'number' && position.expiryDate) {
    const minsLeft = getMinutesToExpiryClose(tick.timestampIso, position.expiryDate);
    if (minsLeft <= exitRules.exitBeforeExpiryMins) {
      return makeExit(
        'EXPIRY_SQUAREOFF',
        `F&O expiry square-off (${Math.max(0, Math.round(minsLeft))} mins <= ${exitRules.exitBeforeExpiryMins} mins buffer)`
      );
    }
  }

  // 8. Max holding duration cap
  const openedMs = Date.parse(position.openedAtIso);
  const nowMs = Date.parse(tick.timestampIso);
  if (Number.isFinite(openedMs) && Number.isFinite(nowMs)) {
    const elapsedDays = (nowMs - openedMs) / 86_400_000;
    if (elapsedDays >= exitRules.maxHoldingDays) {
      return makeExit(
        'MAX_HOLDING_DAYS_EXCEEDED',
        `Max holding window reached (${elapsedDays.toFixed(1)} >= ${exitRules.maxHoldingDays} days)`
      );
    }
  }

  return makeExit(
    'HOLD',
    `Open (${mtm.unrealizedPnlPct >= 0 ? '+' : ''}${mtm.unrealizedPnlPct.toFixed(2)}% | HWM ${updatedHwm.toFixed(2)}%)`
  );
}
