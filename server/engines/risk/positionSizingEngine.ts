import type {
  ComputedPositionSize,
  RiskGateCheck,
  TelegramRiskProfile,
} from '../../../src/types/telegram.ts';
import type { StrategySegment, StrategyTradeRecord } from '../../../src/types/strategy.ts';

export interface PositionSizingPortfolioState {
  openPositionsCount: number;
  openSymbols: string[];
  currentOpenRiskInr: number;
  dailyAccountPnlPct: number;
  symbol: string;
}

export interface PositionSizingInput {
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  direction?: 'LONG' | 'SHORT' | 'NEUTRAL';
  segment: StrategySegment;
  lotSize?: number;
  plannedRiskRewardOverride?: number;
  riskProfile: TelegramRiskProfile;
  strategyRiskOverridePct?: number;
  strategyMinRrOverride?: number;
  portfolioState?: PositionSizingPortfolioState;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export const DEFAULT_TELEGRAM_RISK_PROFILE: TelegramRiskProfile = {
  accountEquityInr: 1_000_000,
  riskPerTradePct: 1.0,
  maxCapitalPerTradePct: 20.0,
  maxOpenPositions: 5,
  maxPortfolioHeatPct: 5.0,
  dailyLossCircuitBreakerPct: 3.0,
  minRiskReward: 1.5,
  maxPerSymbolPositions: 1,
  allowBlockedSignalAlerts: false,
};

/**
 * Computes fixed-% equity risk position sizing and evaluates portfolio-level
 * risk management gates for both Equity Cash and F&O contracts.
 */
export function computeFixedRiskPositionSize(
  input: PositionSizingInput
): ComputedPositionSize {
  const rp = input.riskProfile;
  const accountEquityInr = Math.max(
    1_000,
    Number.isFinite(rp.accountEquityInr) ? rp.accountEquityInr : 1_000_000
  );
  const rawRiskPct =
    typeof input.strategyRiskOverridePct === 'number' &&
    Number.isFinite(input.strategyRiskOverridePct)
      ? input.strategyRiskOverridePct
      : rp.riskPerTradePct;
  const riskPct = clamp(Number.isFinite(rawRiskPct) ? rawRiskPct : 1.0, 0.1, 5.0);
  const maxCapitalPct = clamp(
    Number.isFinite(rp.maxCapitalPerTradePct) ? rp.maxCapitalPerTradePct : 20,
    1,
    100
  );
  const minRr = clamp(
    typeof input.strategyMinRrOverride === 'number' &&
      Number.isFinite(input.strategyMinRrOverride)
      ? input.strategyMinRrOverride
      : Number.isFinite(rp.minRiskReward)
      ? rp.minRiskReward
      : 1.5,
    0.1,
    20
  );

  const entryPrice = Math.max(0.05, Number.isFinite(input.entryPrice) ? input.entryPrice : 0.05);
  const stopLossPrice = Math.max(
    0.05,
    Number.isFinite(input.stopLossPrice) ? input.stopLossPrice : entryPrice * 0.98
  );
  const targetPrice = Math.max(
    0.05,
    Number.isFinite(input.targetPrice) ? input.targetPrice : entryPrice * 1.04
  );

  const isFno = input.segment === 'FNO';
  const lotSize = isFno
    ? Math.max(1, Math.round(Number.isFinite(input.lotSize) && (input.lotSize ?? 0) > 0 ? input.lotSize! : 1))
    : 1;

  const riskBudgetInr = accountEquityInr * (riskPct / 100);
  const riskPerUnitInr = Math.max(0.05, Math.abs(entryPrice - stopLossPrice));
  const rewardPerUnitInr = Math.max(0, Math.abs(targetPrice - entryPrice));

  const computedRr =
    typeof input.plannedRiskRewardOverride === 'number' &&
    Number.isFinite(input.plannedRiskRewardOverride) &&
    input.plannedRiskRewardOverride > 0
      ? input.plannedRiskRewardOverride
      : rewardPerUnitInr / riskPerUnitInr;
  const plannedRiskReward = round2(Math.max(0, computedRr));

  const maxCapitalInr = accountEquityInr * (maxCapitalPct / 100);

  let recommendedLots = 0;
  let recommendedQty = 0;
  let cappedByMaxCapital = false;

  if (isFno) {
    const riskPerLotInr = riskPerUnitInr * lotSize;
    const rawLots = Math.max(0, Math.floor(riskBudgetInr / riskPerLotInr));
    const capitalPerLotInr = entryPrice * lotSize;
    const maxLotsByCapital = Math.max(0, Math.floor(maxCapitalInr / Math.max(0.05, capitalPerLotInr)));
    if (rawLots > maxLotsByCapital) {
      recommendedLots = maxLotsByCapital;
      cappedByMaxCapital = true;
    } else {
      recommendedLots = rawLots;
    }
    recommendedQty = recommendedLots * lotSize;
  } else {
    const rawQty = Math.max(0, Math.floor(riskBudgetInr / riskPerUnitInr));
    const maxQtyByCapital = Math.max(0, Math.floor(maxCapitalInr / entryPrice));
    if (rawQty > maxQtyByCapital) {
      recommendedQty = maxQtyByCapital;
      cappedByMaxCapital = true;
    } else {
      recommendedQty = rawQty;
    }
  }

  const capitalRequiredInr = Math.round(recommendedQty * entryPrice);
  const capitalAllocationPct = round2((capitalRequiredInr / accountEquityInr) * 100);
  const plannedRiskInr = Math.round(recommendedQty * riskPerUnitInr);
  const plannedRiskPct = round2((plannedRiskInr / accountEquityInr) * 100);
  const projectedTargetProfitInr = Math.round(plannedRiskInr * plannedRiskReward);

  const ps = input.portfolioState;
  const dailyPnlPct = ps?.dailyAccountPnlPct ?? 0;
  const openCount = ps?.openPositionsCount ?? 0;
  const currentOpenRiskInr = Math.max(0, ps?.currentOpenRiskInr ?? 0);
  const targetSym = (ps?.symbol ?? '').trim().toUpperCase();
  const sameSymbolOpenCount =
    targetSym && ps?.openSymbols
      ? ps.openSymbols.filter((s) => s.trim().toUpperCase() === targetSym).length
      : 0;

  const projectedHeatPct = round2(
    ((currentOpenRiskInr + plannedRiskInr) / accountEquityInr) * 100
  );

  const gateChecks: RiskGateCheck[] = [
    {
      rule: 'DAILY_CIRCUIT_BREAKER',
      passed: dailyPnlPct > -Math.abs(rp.dailyLossCircuitBreakerPct),
      detail:
        dailyPnlPct > -Math.abs(rp.dailyLossCircuitBreakerPct)
          ? `Daily P&L ${round2(dailyPnlPct)}% within -${Math.abs(rp.dailyLossCircuitBreakerPct)}% cap`
          : `Daily P&L ${round2(dailyPnlPct)}% breached -${Math.abs(rp.dailyLossCircuitBreakerPct)}% circuit breaker`,
    },
    {
      rule: 'MAX_OPEN_POSITIONS',
      passed: openCount < Math.max(1, rp.maxOpenPositions),
      detail: `Open positions ${openCount}/${Math.max(1, rp.maxOpenPositions)}`,
    },
    {
      rule: 'SYMBOL_CONCENTRATION',
      passed: sameSymbolOpenCount < Math.max(1, rp.maxPerSymbolPositions),
      detail:
        targetSym
          ? `${targetSym} open positions ${sameSymbolOpenCount}/${Math.max(1, rp.maxPerSymbolPositions)}`
          : `Symbol concentration within ${Math.max(1, rp.maxPerSymbolPositions)} limit`,
    },
    {
      rule: 'PORTFOLIO_HEAT',
      passed: projectedHeatPct <= rp.maxPortfolioHeatPct,
      detail: `Projected heat ${projectedHeatPct}% vs ${rp.maxPortfolioHeatPct}% max`,
    },
    {
      rule: 'MIN_RISK_REWARD',
      passed: plannedRiskReward >= minRr,
      detail: `R:R 1:${plannedRiskReward} vs 1:${round2(minRr)} min`,
    },
    {
      rule: 'MIN_TRADABLE_SIZE',
      passed: recommendedQty > 0,
      detail:
        recommendedQty > 0
          ? isFno
            ? `${recommendedLots} lot(s) (${recommendedQty} qty)`
            : `${recommendedQty} share(s)`
          : isFno
          ? `1 lot risk (₹${Math.round(riskPerUnitInr * lotSize)}) or capital exceeds budget (₹${Math.round(riskBudgetInr)})`
          : `Risk budget ₹${Math.round(riskBudgetInr)} insufficient for 1 share`,
    },
  ];

  const blockedReasons = gateChecks.filter((g) => !g.passed).map((g) => g.detail);

  return {
    approved: blockedReasons.length === 0,
    recommendedQty,
    recommendedLots,
    lotSize,
    entryPrice: round2(entryPrice),
    stopLossPrice: round2(stopLossPrice),
    targetPrice: round2(targetPrice),
    riskPerUnitInr: round2(riskPerUnitInr),
    plannedRiskInr,
    plannedRiskPct,
    capitalRequiredInr,
    capitalAllocationPct,
    plannedRiskReward,
    projectedTargetProfitInr,
    cappedByMaxCapital,
    gateChecks,
    blockedReasons,
  };
}

/**
 * Summarizes live open risk & portfolio heat across active forward trades.
 */
export function computePortfolioRiskSummary(
  openTrades: StrategyTradeRecord[],
  accountEquityInr: number
): {
  openPositionsCount: number;
  currentOpenRiskInr: number;
  currentPortfolioHeatPct: number;
  openSymbols: string[];
} {
  const safeEquity = Math.max(1_000, accountEquityInr);
  const openOnly = openTrades.filter((t) => t.status === 'OPEN');
  let currentOpenRiskInr = 0;
  const openSymbols: string[] = [];

  for (const t of openOnly) {
    openSymbols.push(t.symbol);
    const risk =
      typeof t.initialRiskInr === 'number' && Number.isFinite(t.initialRiskInr) && t.initialRiskInr > 0
        ? t.initialRiskInr
        : Math.abs(t.entryPrice - t.stopLossPrice) * Math.max(1, t.quantity);
    currentOpenRiskInr += risk;
  }

  return {
    openPositionsCount: openOnly.length,
    currentOpenRiskInr: Math.round(currentOpenRiskInr),
    currentPortfolioHeatPct: round2((currentOpenRiskInr / safeEquity) * 100),
    openSymbols,
  };
}
