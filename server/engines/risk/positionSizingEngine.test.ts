import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeFixedRiskPositionSize,
  computePortfolioRiskSummary,
  DEFAULT_TELEGRAM_RISK_PROFILE,
} from './positionSizingEngine.ts';
import type { StrategyTradeRecord } from '../../../src/types/strategy.ts';

test('computes fixed-% equity risk position size for Equity cash', () => {
  const res = computeFixedRiskPositionSize({
    entryPrice: 500,
    stopLossPrice: 480,
    targetPrice: 540,
    segment: 'EQUITY',
    riskProfile: {
      ...DEFAULT_TELEGRAM_RISK_PROFILE,
      accountEquityInr: 1_000_000,
      riskPerTradePct: 1.0,
      maxCapitalPerTradePct: 30,
    },
  });

  assert.equal(res.approved, true);
  assert.equal(res.recommendedQty, 500);
  assert.equal(res.recommendedLots, 0);
  assert.equal(res.plannedRiskInr, 10_000);
  assert.equal(res.capitalRequiredInr, 250_000);
  assert.equal(res.plannedRiskReward, 2.0);
  assert.equal(res.cappedByMaxCapital, false);
});

test('caps tight-SL trade by maxCapitalPerTradePct', () => {
  const res = computeFixedRiskPositionSize({
    entryPrice: 1000,
    stopLossPrice: 995, // ₹5 risk -> raw qty 2000 -> ₹20L notional > 20% of ₹10L (₹2L)
    targetPrice: 1015,
    segment: 'EQUITY',
    riskProfile: {
      ...DEFAULT_TELEGRAM_RISK_PROFILE,
      accountEquityInr: 1_000_000,
      riskPerTradePct: 1.0,
      maxCapitalPerTradePct: 20,
    },
  });

  assert.equal(res.approved, true);
  assert.equal(res.cappedByMaxCapital, true);
  assert.equal(res.recommendedQty, 200);
  assert.equal(res.capitalRequiredInr, 200_000);
  assert.equal(res.plannedRiskInr, 1_000);
});

test('rounds F&O sizing down to exact lot multiples and blocks if 1 lot exceeds budget', () => {
  const okFno = computeFixedRiskPositionSize({
    entryPrice: 240,
    stopLossPrice: 200,
    targetPrice: 320,
    segment: 'FNO',
    lotSize: 50,
    riskProfile: {
      ...DEFAULT_TELEGRAM_RISK_PROFILE,
      accountEquityInr: 1_000_000,
      riskPerTradePct: 1.0, // ₹10,000 budget, ₹40 * 50 = ₹2,000/lot -> 5 lots
      maxCapitalPerTradePct: 50,
    },
  });

  assert.equal(okFno.approved, true);
  assert.equal(okFno.recommendedLots, 5);
  assert.equal(okFno.recommendedQty, 250);
  assert.equal(okFno.plannedRiskInr, 10_000);

  const tooBigLot = computeFixedRiskPositionSize({
    entryPrice: 2000,
    stopLossPrice: 1900,
    targetPrice: 2250,
    segment: 'FNO',
    lotSize: 250, // ₹100 * 250 = ₹25,000/lot > ₹10,000 budget
    riskProfile: DEFAULT_TELEGRAM_RISK_PROFILE,
  });

  assert.equal(tooBigLot.approved, false);
  assert.equal(tooBigLot.recommendedLots, 0);
  assert.equal(tooBigLot.recommendedQty, 0);
  assert.ok(tooBigLot.gateChecks.some((g) => g.rule === 'MIN_TRADABLE_SIZE' && !g.passed));
});

test('blocks signals breaching daily circuit breaker, max positions, symbol cap, portfolio heat, and min R:R', () => {
  const blocked = computeFixedRiskPositionSize({
    entryPrice: 100,
    stopLossPrice: 90,
    targetPrice: 110, // 1:1 < 1.5
    segment: 'EQUITY',
    riskProfile: {
      ...DEFAULT_TELEGRAM_RISK_PROFILE,
      accountEquityInr: 1_000_000,
      riskPerTradePct: 1.0,
      maxOpenPositions: 3,
      maxPortfolioHeatPct: 4.0,
      dailyLossCircuitBreakerPct: 3.0,
      minRiskReward: 1.5,
      maxPerSymbolPositions: 1,
    },
    portfolioState: {
      openPositionsCount: 3,
      openSymbols: ['TCS', 'INFY', 'RELIANCE'],
      currentOpenRiskInr: 35_000, // 3.5% + 1% = 4.5% > 4.0%
      dailyAccountPnlPct: -3.2,
      symbol: 'TCS',
    },
  });

  assert.equal(blocked.approved, false);
  const failedRules = new Set(blocked.gateChecks.filter((g) => !g.passed).map((g) => g.rule));
  assert.ok(failedRules.has('DAILY_CIRCUIT_BREAKER'));
  assert.ok(failedRules.has('MAX_OPEN_POSITIONS'));
  assert.ok(failedRules.has('SYMBOL_CONCENTRATION'));
  assert.ok(failedRules.has('PORTFOLIO_HEAT'));
  assert.ok(failedRules.has('MIN_RISK_REWARD'));
});

test('applies strategy risk override precedence and summarizes portfolio risk', () => {
  const res = computeFixedRiskPositionSize({
    entryPrice: 500,
    stopLossPrice: 480,
    targetPrice: 560,
    segment: 'EQUITY',
    strategyRiskOverridePct: 2.0,
    strategyMinRrOverride: 2.5,
    riskProfile: {
      ...DEFAULT_TELEGRAM_RISK_PROFILE,
      accountEquityInr: 1_000_000,
      riskPerTradePct: 1.0,
      maxCapitalPerTradePct: 60,
    },
  });
  assert.equal(res.approved, true);
  assert.equal(res.recommendedQty, 1000);
  assert.equal(res.plannedRiskInr, 20_000);

  const mockTrades = [
    { status: 'OPEN', symbol: 'TCS', entryPrice: 100, stopLossPrice: 95, quantity: 100, initialRiskInr: 12_000 },
    { status: 'CLOSED', symbol: 'INFY', entryPrice: 100, stopLossPrice: 95, quantity: 100, initialRiskInr: 15_000 },
  ] as unknown as StrategyTradeRecord[];

  const summary = computePortfolioRiskSummary(mockTrades, 1_000_000);
  assert.equal(summary.openPositionsCount, 1);
  assert.equal(summary.currentOpenRiskInr, 12_000);
  assert.equal(summary.currentPortfolioHeatPct, 1.2);
  assert.deepEqual(summary.openSymbols, ['TCS']);
});
