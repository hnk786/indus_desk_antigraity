import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeStrikeOiProfileBars,
  detectOiWriterRangeAndTraps,
  extractOiSrLevels,
} from './chartOiOverlayUtils.ts';

test('extractOiSrLevels extracts top Call/Put walls, Max Pain, strikes array, and 1-sigma bounds', () => {
  const summary = extractOiSrLevels({
    symbol: 'NIFTY 50',
    selectedExpiry: '2026-12-31',
    pcrOi: 1.18,
    atmIvPct: 13.4,
    maxPainStrike: 24500,
    atmStrike: 24500,
    strikeStep: 100,
    expectedMove1Sigma: { lower: 24150, upper: 24850 },
    sourceMode: 'BROKER_LIVE',
    rows: [
      { strike: 24300, ce: { oi: 1_100_000, chgOi: 50_000 }, pe: { oi: 4_200_000, chgOi: 650_000 } },
      { strike: 24400, ce: { oi: 1_800_000, oiChange: 120_000 }, pe: { oi: 5_100_000, oiChange: 840_000 } },
      { strike: 24500, isAtm: true, ce: { oi: 3_200_000, chgOi: -250_000 }, pe: { oi: 3_100_000, chgOi: 110_000 } },
      { strike: 24600, ce: { oi: 4_900_000, oiChange: 720_000 }, pe: { oi: 1_200_000, oiChange: -190_000 } },
      { strike: 24700, ce: { oi: 3_900_000, chgOi: 310_000 }, pe: { oi: 600_000, chgOi: -40_000 } },
    ],
  });

  assert.ok(summary);
  assert.equal(summary.maxPainStrike, 24500);
  assert.equal(summary.callWalls.length, 2);
  assert.equal(summary.callWalls[0].strike, 24600);
  assert.equal(summary.callWalls[0].oiLakhs, 49);
  assert.equal(summary.putWalls[0].strike, 24400);
  assert.equal(summary.putWalls[0].oiLakhs, 51);
  assert.equal(summary.strikes.length, 5);
  assert.equal(summary.strikes[0].ceOiChange, 50_000);
  assert.equal(summary.expectedUpper, 24850);
  assert.equal(summary.expectedLower, 24150);

  // Classic Writer Walls: below spot max Put OI = 24400 (MAX ↓), above spot max Call OI = 24600 (MAX ↑)
  // Even with a narrow intraday candle range (24470..24530), Behavior A returns full [24400, 24500, 24600]
  // while omitting deeper beyond-wall strikes (24300, 24700).
  const profileBars = computeStrikeOiProfileBars(summary, 24470, 24530, 60, 'TOTAL_OI');
  assert.deepEqual(
    profileBars.map((b) => b.strike),
    [24400, 24500, 24600]
  );
  const s24400 = profileBars.find((b) => b.strike === 24400)!;
  assert.equal(s24400.peRatio, 1);
  assert.equal(s24400.isTopPutWall, true);
  assert.equal(s24400.isMaxOiBelow, true);
  assert.equal(s24400.isMaxOiAbove, false);
  assert.ok(s24400.labelText.includes('MAX ↓'));
  assert.ok(s24400.ceTop > s24400.ceBottom && s24400.ceBottom > s24400.strike);
  assert.ok(s24400.strike > s24400.peTop && s24400.peTop > s24400.peBottom);

  const s24600 = profileBars.find((b) => b.strike === 24600)!;
  assert.equal(s24600.isTopCallWall, true);
  assert.equal(s24600.isMaxOiAbove, true);
  assert.equal(s24600.isMaxOiBelow, false);
  assert.ok(s24600.labelText.includes('MAX ↑'));
  assert.ok(s24600.ceRatio > 0.9);

  // CHG_OI mode preserves signed negative unwinding ratio & detects trap strikes
  const chgBars = computeStrikeOiProfileBars(summary, 24470, 24530, 60, 'CHG_OI');
  const chg24500 = chgBars.find((b) => b.strike === 24500)!;
  assert.ok(chg24500.ceRatio < 0);
  assert.equal(chg24500.isCallUnwindTrap, true);
  assert.ok(chg24500.labelText.includes('CE Cover'));

  // COMBINED mode retains both ceTotalRatio and signed ceRatio
  const combinedBars = computeStrikeOiProfileBars(summary, 24470, 24530, 60, 'COMBINED');
  const comb24400 = combinedBars.find((b) => b.strike === 24400)!;
  assert.equal(comb24400.peTotalRatio, 1);
  assert.equal(comb24400.peRatio, 1);

  // NET_PUT_CALL mode yields positive Put bias below Spot and negative Call bias above Spot
  const netBars = computeStrikeOiProfileBars(summary, 24470, 24530, 60, 'NET_PUT_CALL');
  assert.ok(netBars.find((b) => b.strike === 24400)!.netRatio > 0);
  assert.ok(netBars.find((b) => b.strike === 24600)!.netRatio < 0);

  // Writer Range S1..R1 detection
  const writerZones = detectOiWriterRangeAndTraps(summary, 24470, 24530);
  assert.equal(writerZones.putSupportStrike, 24400);
  assert.equal(writerZones.callResistanceStrike, 24600);
  assert.equal(writerZones.inRange, true);
  assert.ok(writerZones.callShortCoveringStrikes.includes(24500));

  // Out-of-range option premium chart (e.g. Rs 100..250 vs 24500 Spot strikes) returns []
  assert.deepEqual(computeStrikeOiProfileBars(summary, 100, 250), []);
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
