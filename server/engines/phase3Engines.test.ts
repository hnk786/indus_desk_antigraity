import test from 'node:test';
import assert from 'node:assert/strict';
import { backtestPairFromSeries } from './pairTradingEngine.ts';
import { computeMcxFuturesPnl, computeMcxAtmStraddleEstimate, getMcxFnoDeskSnapshot } from './mcxFnoEngine.ts';

test('backtestPairFromSeries executes mean-reversion trades when spread deviates beyond entrySd', () => {
  const a = new Map<string, number>();
  const b = new Map<string, number>();
  for (let i = 0; i < 120; i++) {
    const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    const base = 100 + i * 0.2;
    const spike = i === 80 ? 18 : i === 81 ? 14 : i === 82 ? 6 : 0;
    a.set(d, base + spike);
    b.set(d, base);
  }
  const res = backtestPairFromSeries({ symA: 'TCS', symB: 'INFY', closesA: a, closesB: b, lookback: 30, entrySd: 2.0, exitSd: 0.3, stopSd: 5.0 });
  assert.ok(res !== null);
  assert.ok(res!.trades >= 1);
  assert.ok(res!.totalRetPct > 0);
});

test('MCX F&O engine calculates accurate lot P&L, CTT/charges, Black-76 straddle, and parity catalog', () => {
  const pnl = computeMcxFuturesPnl({ symbol: 'GOLDM', side: 'LONG', entryPrice: 75000, exitPrice: 75500, lots: 2 });
  // 500 pts * ₹10/pt * 2 lots = ₹10,000 gross
  assert.equal(pnl.grossPnlInr, 10000);
  assert.ok(pnl.totalChargesInr > 40 && pnl.totalChargesInr < 400);
  assert.equal(pnl.netPnlInr, pnl.grossPnlInr - pnl.totalChargesInr);

  const straddle = computeMcxAtmStraddleEstimate({ symbol: 'CRUDEOIL', futuresPrice: 6000, ivPct: 35, dteDays: 14 });
  assert.ok(straddle.straddlePts > 100);
  assert.equal(straddle.straddleCostInr, Math.round(straddle.straddlePts * 100));

  const desk = getMcxFnoDeskSnapshot({ usdInr: 84.5 });
  assert.equal(desk.contracts.length, 12);
  assert.equal(desk.feedStatus, 'GLOBAL_PARITY_MODE');
  assert.ok(desk.weeklyCalendarIst.length >= 4);
});
