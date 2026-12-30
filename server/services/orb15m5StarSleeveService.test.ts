import assert from 'node:assert/strict';
import test from 'node:test';
import type { ApexDeskSetup } from './apexDeskService.ts';
import {
  getOrb15mSleeveStats,
  getOrb15mSleeveStatus,
  resetOrb15mSleeveForTest,
  runOrb15mSleeveTick,
  updateOrb15mSleeveConfig,
} from './orb15m5StarSleeveService.ts';

function makeSetup(overrides: Partial<ApexDeskSetup> = {}): ApexDeskSetup {
  return {
    ticker: 'RELIANCE',
    timeframe: '15m',
    side: 'LONG',
    stars: 5,
    altronConfluence: true,
    entryDateIst: '2026-12-29',
    entryTimeIst: '10:15',
    status: 'OPEN',
    entryOptionPrice: 100,
    currentOptionPrice: 100,
    optionCurrentGainPct: 0,
    sector: 'Energy',
    ...overrides,
  } as ApexDeskSetup;
}

test('runOrb15mSleeveTick strictly enforces 15m + ORB + 5star + cutoff + maxOpen', () => {
  resetOrb15mSleeveForTest({ maxOpenPositions: 1, cutoffIst: '13:30', minStars: 5 });

  const res = runOrb15mSleeveTick(
    [
      makeSetup({ ticker: 'WRONG_TF', timeframe: '1h' }),
      makeSetup({ ticker: 'NO_ORB', altronConfluence: false }),
      makeSetup({ ticker: 'LOW_STAR', stars: 4 }),
      makeSetup({ ticker: 'LATE', entryTimeIst: '14:00' }),
      makeSetup({ ticker: 'VALID_1', entryTimeIst: '10:15' }),
      makeSetup({ ticker: 'VALID_2', entryTimeIst: '10:30' }), // blocked by maxOpen=1
    ],
    { currentDateIst: '2026-12-29', currentHhmm: 1100 },
  );

  assert.equal(res.opened, 1);
  assert.equal(getOrb15mSleeveStatus().openPositions[0].ticker, 'VALID_1');
});

test('supports target presets 5/15/25, 10/20/30, 15/30/50 and BE after T1', () => {
  resetOrb15mSleeveForTest({ targetPreset: '5_15_25', slPct: 15, beAfterT1: true, lockT1AfterT2: true });
  runOrb15mSleeveTick([makeSetup({ ticker: 'ONGC', entryOptionPrice: 50, optionCurrentGainPct: 0 })], {
    currentDateIst: '2026-12-29',
    currentHhmm: 1030,
  });

  // Hit T1 (+5%) -> SL moves to BE (0%)
  runOrb15mSleeveTick([makeSetup({ ticker: 'ONGC', entryOptionPrice: 50, optionCurrentGainPct: 6 })], {
    currentDateIst: '2026-12-29',
    currentHhmm: 1045,
  });
  let pos = getOrb15mSleeveStatus().openPositions[0];
  assert.equal(pos.t1Hit, true);
  assert.equal(pos.activeSlPct, 0);

  // Hit T2 (+15%) -> SL locks at T1 (+5%)
  runOrb15mSleeveTick([makeSetup({ ticker: 'ONGC', entryOptionPrice: 50, optionCurrentGainPct: 16 })], {
    currentDateIst: '2026-12-29',
    currentHhmm: 1100,
  });
  pos = getOrb15mSleeveStatus().openPositions[0];
  assert.equal(pos.t2Hit, true);
  assert.equal(pos.activeSlPct, 5);

  // Hit T3 (+25%) -> CLOSED
  runOrb15mSleeveTick([makeSetup({ ticker: 'ONGC', entryOptionPrice: 50, optionCurrentGainPct: 26 })], {
    currentDateIst: '2026-12-29',
    currentHhmm: 1115,
  });
  const stats = getOrb15mSleeveStats();
  assert.equal(stats.closedCount, 1);
  assert.equal(stats.wins, 1);
  assert.equal(stats.netPnlPct, 26);
});

test('supports variable SL%=0 (no SL) and variable fixedRiskInr sizing', () => {
  resetOrb15mSleeveForTest();
  updateOrb15mSleeveConfig({ slPct: 0, fixedRiskInr: 10000, targetPreset: '15_30_50' });
  runOrb15mSleeveTick([makeSetup({ ticker: 'INFY', entryOptionPrice: 100, optionCurrentGainPct: 0 })], {
    currentDateIst: '2026-12-29',
    currentHhmm: 1015,
  });
  const pos = getOrb15mSleeveStatus().openPositions[0];
  assert.equal(pos.slPct, 0);
  assert.equal(pos.riskBudgetInr, 10000);
  assert.deepEqual(pos.targetsPct, [15, 30, 50]);

  // -40% drawdown stays OPEN because SL% = 0
  runOrb15mSleeveTick([makeSetup({ ticker: 'INFY', entryOptionPrice: 100, optionCurrentGainPct: -40 })], {
    currentDateIst: '2026-12-29',
    currentHhmm: 1100,
  });
  assert.equal(getOrb15mSleeveStatus().openPositions.length, 1);
});

test('re-anchors SPOT fallback entry to real option price once quote arrives', () => {
  resetOrb15mSleeveForTest();
  runOrb15mSleeveTick(
    [makeSetup({ ticker: 'GAIL', entryOptionPrice: null, entrySpotPrice: 181.45, optionCurrentGainPct: null })],
    { currentDateIst: '2026-12-29', currentHhmm: 930 },
  );
  const first = getOrb15mSleeveStatus().openPositions[0];
  assert.equal(first.priceKind, 'SPOT');
  assert.equal(first.entryOptionPrice, 181.45);

  runOrb15mSleeveTick(
    [makeSetup({ ticker: 'GAIL', entryOptionPrice: 4.51, currentOptionPrice: 5.55, optionCurrentGainPct: 23.06 })],
    { currentDateIst: '2026-12-29', currentHhmm: 945 },
  );
  const repaired = getOrb15mSleeveStatus().openPositions[0];
  assert.equal(repaired.priceKind, 'OPTION');
  assert.equal(repaired.entryOptionPrice, 4.51);
  assert.equal(repaired.currentOptionPrice, 5.55);
  assert.equal(repaired.currentGainPct, 23.06);
});
