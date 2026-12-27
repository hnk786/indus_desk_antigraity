import test from 'node:test';
import assert from 'node:assert/strict';
import { computeWeightedDailyCurve } from './portfolioWeighting.ts';

test('TRADE_WEIGHTED_DAILY eliminates the equal-weight daily sign-flip bug', () => {
  // Exact live distortion pattern: Day 1 has 1 huge loss (-19.2%), Day 2 has 20 steady wins (+1.5% each = +30% sum)
  // Overall total expectancy is POSITIVE (+10.8% across 21 trades -> +0.51%/trade)!
  const buckets = [
    { dateIst: '2026-12-01', tradeRetsPct: [-19.2] },
    { dateIst: '2026-12-02', tradeRetsPct: Array.from({ length: 20 }, () => 1.5) },
  ];

  const legacy = computeWeightedDailyCurve(buckets, { mode: 'EQ_WT_DAILY' });
  assert.ok(legacy.totalCompoundedPct < 0, `expected legacy EQ_WT_DAILY to flip negative, got ${legacy.totalCompoundedPct}`);

  const weighted = computeWeightedDailyCurve(buckets, { mode: 'TRADE_WEIGHTED_DAILY' });
  // maxN = 20 -> Day 1 = -19.2/20 = -0.96%, Day 2 = 30/20 = +1.50% -> sum = +0.54%, compounded = +0.53%
  assert.equal(weighted.maxTradesInDay, 20);
  assert.equal(weighted.slotWeightPct, 5);
  assert.equal(weighted.days[0].dayWeightPct, 5); // 1/20 = 5% capital deployed
  assert.equal(weighted.days[0].weightedDayRetPct, -0.96);
  assert.equal(weighted.days[1].dayWeightPct, 100);
  assert.equal(weighted.days[1].weightedDayRetPct, 1.5);
  assert.equal(weighted.totalAdditivePct, 0.54);
  assert.ok(weighted.totalCompoundedPct > 0);
  assert.equal(weighted.days[1].cumCompoundedPct, weighted.totalCompoundedPct);
  // Fewer than 10 trading days -> Sharpe/Sortino withheld cleanly as null
  assert.equal(weighted.sharpeRatio, null);
  assert.equal(weighted.sortinoRatio, null);
});

test('FIXED_SLOT_PCT and FIXED_RISK_PCT compute exact compounded returns and geometric drawdown', () => {
  const buckets = [
    { dateIst: '2026-12-21', tradeRetsPct: [10, 10], tradeRMultiples: [1, 1] },
    { dateIst: '2026-12-22', tradeRetsPct: [-20], tradeRMultiples: [-2] },
  ];

  const fixedSlot = computeWeightedDailyCurve(buckets, { mode: 'FIXED_SLOT_PCT', slotPct: 10 });
  // Day 1: +20 * 0.1 = +2%, Day 2: -20 * 0.1 = -2% -> 1.02 * 0.98 = 0.9996 (-0.04%)
  assert.equal(fixedSlot.days[0].weightedDayRetPct, 2);
  assert.equal(fixedSlot.days[1].weightedDayRetPct, -2);
  assert.equal(fixedSlot.totalCompoundedPct, -0.04);
  assert.equal(fixedSlot.maxDrawdownPct, 2);

  const fixedRisk = computeWeightedDailyCurve(buckets, { mode: 'FIXED_RISK_PCT', riskPct: 1 });
  // Day 1: +2R * 1% = +2%, Day 2: -2R * 1% = -2% -> -0.04%
  assert.equal(fixedRisk.totalCompoundedPct, -0.04);
});
