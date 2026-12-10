import test from 'node:test';
import assert from 'node:assert/strict';
import { extractOiSrLevels } from './chartOiOverlayUtils.ts';

test('extractOiSrLevels extracts top Call/Put walls, Max Pain, and 1-sigma bounds', () => {
  const summary = extractOiSrLevels({
    symbol: 'NIFTY 50',
    selectedExpiry: '2026-12-31',
    pcrOi: 1.18,
    atmIvPct: 13.4,
    maxPainStrike: 24500,
    expectedMove1Sigma: { lower: 24150, upper: 24850 },
    sourceMode: 'BROKER_LIVE',
    rows: [
      { strike: 24300, ce: { oi: 1_100_000, oiChange: 50_000 }, pe: { oi: 4_200_000, oiChange: 650_000 } },
      { strike: 24400, ce: { oi: 1_800_000, oiChange: 120_000 }, pe: { oi: 5_100_000, oiChange: 840_000 } },
      { strike: 24500, ce: { oi: 3_200_000, oiChange: 200_000 }, pe: { oi: 3_100_000, oiChange: 110_000 } },
      { strike: 24600, ce: { oi: 4_900_000, oiChange: 720_000 }, pe: { oi: 1_200_000, oiChange: -90_000 } },
      { strike: 24700, ce: { oi: 3_900_000, oiChange: 310_000 }, pe: { oi: 600_000, oiChange: -40_000 } },
    ],
  });

  assert.ok(summary);
  assert.equal(summary.maxPainStrike, 24500);
  assert.equal(summary.callWalls.length, 2);
  assert.equal(summary.callWalls[0].strike, 24600);
  assert.equal(summary.callWalls[0].oiLakhs, 49);
  assert.equal(summary.putWalls[0].strike, 24400);
  assert.equal(summary.putWalls[0].oiLakhs, 51);
  assert.equal(summary.expectedUpper, 24850);
  assert.equal(summary.expectedLower, 24150);
});

test('extractOiSrLevels returns null on empty rows', () => {
  assert.equal(
    extractOiSrLevels({
      symbol: 'RELIANCE',
      selectedExpiry: '2026-12-31',
      pcrOi: 1,
      atmIvPct: 20,
      maxPainStrike: 2700,
      sourceMode: 'BSM_THEORETICAL',
      rows: [],
    }),
    null
  );
});
