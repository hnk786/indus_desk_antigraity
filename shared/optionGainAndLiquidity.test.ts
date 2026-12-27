import test from 'node:test';
import assert from 'node:assert/strict';
import { computeOptionGainAnalysis, computeOptionLiquidityRating } from './optionGainAndLiquidity.ts';

test('computeOptionGainAnalysis identifies Gain Level, Max Pain, Profit Zone, and OI walls', () => {
  const out = computeOptionGainAnalysis({
    spotPrice: 25000,
    lotSize: 75,
    atmIvPct: 14,
    dteDays: 7,
    rows: [
      { strike: 24500, callOi: 100000, callLtp: 580, putOi: 1800000, putLtp: 40 },
      { strike: 25000, callOi: 1500000, callLtp: 180, putOi: 1600000, putLtp: 175 },
      { strike: 25500, callOi: 2200000, callLtp: 38, putOi: 200000, putLtp: 560 },
    ],
  });
  assert.equal(out.gainLevelStrike, 25000);
  assert.equal(out.maxPainStrike, 25000);
  assert.equal(out.ceWallStrike, 25500);
  assert.equal(out.peWallStrike, 24500);
  assert.ok(out.gainLevelCr > 0);
  assert.ok(out.expectedMove1SdPts && out.expectedMove1SdPts > 0);
});

test('computeOptionLiquidityRating rates tight liquid contracts near 5.0 and wide illiquid near 1.0', () => {
  const tight = computeOptionLiquidityRating({ bid: 99.8, ask: 100.1, ltp: 100, volume: 120000, oi: 2000000 });
  const wide = computeOptionLiquidityRating({ bid: 80, ask: 95, ltp: 87.5, volume: 100, oi: 2000 });
  assert.ok(tight.rating >= 4.5, `tight=${tight.rating}`);
  assert.ok(wide.rating <= 1.8, `wide=${wide.rating}`);
  assert.equal(tight.label, 'EXCELLENT');
  assert.equal(wide.label, 'ILLIQUID');
});
