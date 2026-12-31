import assert from 'node:assert/strict';
import test from 'node:test';
import type { ApexDeskSetup } from './apexDeskService.ts';
import {
  getOrb15mSleeveStats,
  getOrb15mSleeveStatus,
  recalcOrbSleevePreview,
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

  // Hit T3 (+25%) -> CLOSED at limit target T3 (25% - 1.5% cost = +23.5%)
  runOrb15mSleeveTick([makeSetup({ ticker: 'ONGC', entryOptionPrice: 50, optionCurrentGainPct: 26 })], {
    currentDateIst: '2026-12-29',
    currentHhmm: 1115,
  });
  const stats = getOrb15mSleeveStats();
  assert.equal(stats.closedCount, 1);
  assert.equal(stats.wins, 1);
  assert.equal(stats.netPnlPct, 23.5);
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
  assert.equal(repaired.currentGainPct, 21.56); // 23.06% gross - 1.5% default round-trip cost
});

test('populates contractKey, exitOptionPrice, exitTimeIst, marginRequiredInr, pnlInr and dailyMetrics', () => {
  resetOrb15mSleeveForTest();
  runOrb15mSleeveTick(
    [
      makeSetup({
        ticker: 'MARICO',
        entryDateIst: '2026-12-30',
        contractKey: 'MARICO|PE|940|2027-01-25',
        expiryDateIst: '2027-01-25',
        entryOptionPrice: 20,
        currentOptionPrice: 20,
        optionCurrentGainPct: 0,
      }),
    ],
    { currentDateIst: '2026-12-30', currentHhmm: 1015 },
  );
  let status = getOrb15mSleeveStatus();
  const opened = status.openPositions[0];
  assert.equal(opened.strike, 940);
  assert.equal(opened.optionType, 'PE');
  assert.equal(opened.contractLabel, 'MARICO 940 PE');
  assert.ok((opened.marginRequiredInr ?? 0) > 0);

  runOrb15mSleeveTick(
    [
      makeSetup({
        ticker: 'MARICO',
        entryDateIst: '2026-12-30',
        contractKey: 'MARICO|PE|940|2027-01-25',
        expiryDateIst: '2027-01-25',
        entryOptionPrice: 20,
        currentOptionPrice: 27,
        optionCurrentGainPct: 35,
      }),
    ],
    { currentDateIst: '2026-12-30', currentHhmm: 1115 },
  );
  status = getOrb15mSleeveStatus();
  const closed = status.closedPositions[0];
  assert.equal(closed.exitOptionPrice, 26); // T3 limit target = 30% on 20 = 26
  assert.ok(closed.exitTimeIst);
  // T3 target (+30%) - 1.5% default round-trip cost = +28.5% net
  assert.equal(closed.pnlInr, Number(((closed.marginRequiredInr! * 28.5) / 100).toFixed(2)));
  assert.equal(status.dailyMetrics.today.dateIst.length, 10);
});

test('supports EVEN_THIRDS (3L), custom targets [15,30,50], SL=0, costPct=1.5%, and recalcOrbSleevePreview', () => {
  resetOrb15mSleeveForTest();
  updateOrb15mSleeveConfig({
    exitMode: 'EVEN_THIRDS',
    sizingMode: 'LOT_MULTIPLE',
    lotMultiplier: 1,
    slPct: 0,
    customTargetsPct: [15, 30, 50],
    beBufferPct: 1.5,
    roundTripCostPct: 1.5,
  });
  runOrb15mSleeveTick(
    [
      makeSetup({
        ticker: 'BEL',
        entryDateIst: '2026-12-30',
        contractKey: 'BEL|CE|300|2027-01-25',
        entryOptionPrice: 10,
        currentOptionPrice: 10,
        optionCurrentGainPct: 0,
      }),
    ],
    { currentDateIst: '2026-12-30', currentHhmm: 1015 },
  );
  let pos = getOrb15mSleeveStatus().openPositions[0];
  assert.equal(pos.lots, 3);
  assert.deepEqual(pos.targetsPct, [15, 30, 50]);
  assert.equal(pos.slPct, 0);

  // Hit T1 (+16%) and T2 (+31%), then drop to +15% (triggers T1_LOCK on final 1L)
  runOrb15mSleeveTick(
    [
      makeSetup({
        ticker: 'BEL',
        entryDateIst: '2026-12-30',
        contractKey: 'BEL|CE|300|2027-01-25',
        entryOptionPrice: 10,
        currentOptionPrice: 13.1,
        optionCurrentGainPct: 31,
      }),
    ],
    { currentDateIst: '2026-12-30', currentHhmm: 1045 },
  );
  pos = getOrb15mSleeveStatus().openPositions[0];
  assert.equal(pos.t1Hit, true);
  assert.equal(pos.t2Hit, true);
  assert.equal(pos.activeSlPct, 15);
  assert.equal(pos.trancheLegs?.filter((l) => l.leg === 'T1' || l.leg === 'T2').length, 2);

  runOrb15mSleeveTick(
    [
      makeSetup({
        ticker: 'BEL',
        entryDateIst: '2026-12-30',
        contractKey: 'BEL|CE|300|2027-01-25',
        entryOptionPrice: 10,
        currentOptionPrice: 11.4,
        optionCurrentGainPct: 14,
      }),
    ],
    { currentDateIst: '2026-12-30', currentHhmm: 1100 },
  );
  const closed = getOrb15mSleeveStatus().closedPositions[0];
  assert.equal(closed.exitReason, 'TRAIL_T1_LOCK');
  // 1L@15%, 1L@30%, 1L@15% => avg gross 20% - 1.5% cost = +18.5% net
  assert.equal(closed.realizedPnlPct, 18.5);
  assert.equal(closed.trancheLegs?.length, 3);

  // Non-destructive What-If preview comparing ALL_AT_T1 (1L) vs saved EVEN_THIRDS (3L)
  const preview = recalcOrbSleevePreview({
    dateIst: '2026-12-30',
    exitMode: 'ALL_AT_T1',
    lotMultiplier: 1,
    customTargetsPct: [15, 30, 50],
    roundTripCostPct: 1.5,
  });
  assert.equal(preview.ok, true);
  assert.equal(preview.trades[0].lots, 1);
  assert.equal(preview.trades[0].netGainPct, 13.5); // 15% - 1.5%
  // Ensure persisted config & trade untouched
  assert.equal(getOrb15mSleeveStatus().config.exitMode, 'EVEN_THIRDS');
  assert.equal(getOrb15mSleeveStatus().closedPositions[0].lots, 3);
});
