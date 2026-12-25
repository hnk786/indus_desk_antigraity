import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFixedRiskRupeePlan,
  evaluateEarningsBlackout,
  evaluateOptionSpreadLiquidity,
} from './executionGuards.ts';

test('evaluateOptionSpreadLiquidity blocks wide bid-ask spreads and thin volume', () => {
  const wide = evaluateOptionSpreadLiquidity({ bid: 10, ask: 10.6, maxSpreadPct: 1.5 });
  assert.equal(wide.allowed, false);
  assert.ok(wide.spreadPct !== null && wide.spreadPct > 5);

  const tight = evaluateOptionSpreadLiquidity({ bid: 20, ask: 20.2, volume: 1500, maxSpreadPct: 1.5, minVolume: 100 });
  assert.equal(tight.allowed, true);
  assert.ok(tight.spreadPct !== null && tight.spreadPct < 1.5);

  const thin = evaluateOptionSpreadLiquidity({ bid: 20, ask: 20.1, volume: 10, maxSpreadPct: 1.5, minVolume: 100 });
  assert.equal(thin.allowed, false);
});

test('evaluateEarningsBlackout blocks trades within +/-2 days of results', () => {
  const blocked = evaluateEarningsBlackout({
    ticker: 'TCS',
    dateIst: '2026-12-24',
    earningsDatesIst: ['2026-12-26'],
    windowDays: 2,
  });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.daysToEvent, 2);

  const safe = evaluateEarningsBlackout({
    ticker: 'TCS',
    dateIst: '2026-12-24',
    earningsDatesIst: ['2027-01-12'],
    windowDays: 2,
  });
  assert.equal(safe.blocked, false);
});

test('computeFixedRiskRupeePlan caps risk per trade across different SL widths', () => {
  // ₹5,00,000 * 1% = ₹5,000 max risk. At ₹100 option, -20% SL -> ₹20 risk/unit -> 250 units
  const r20 = computeFixedRiskRupeePlan({
    capitalInr: 500_000,
    riskPerTradePct: 1,
    entryOptionPrice: 100,
    slPct: 20,
  });
  assert.equal(r20.maxRiskInr, 5000);
  assert.equal(r20.riskPerUnitInr, 20);
  assert.equal(r20.suggestedUnits, 250);
  assert.equal(r20.actualRiskInr, 5000);

  // Lot too big warning
  const tiny = computeFixedRiskRupeePlan({
    capitalInr: 100_000,
    riskPerTradePct: 0.5, // ₹500 max risk
    entryOptionPrice: 50,
    slPct: 20, // ₹10/unit -> max 50 units < 1 lot of 250
    lotSize: 250,
  });
  assert.equal(tiny.suggestedUnits, 0);
  assert.ok(tiny.warning !== null);
});
