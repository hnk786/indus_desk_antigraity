import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNearMonthFuturesSnapshot,
  type FuturesContractMeta,
} from './futuresTradeSnapshotEngine.ts';
import type { FuturesBarRow } from '../db/futuresWarehouseDb.ts';

function mkBar(over: Partial<FuturesBarRow>): FuturesBarRow {
  return {
    contractKey: 'TCS|2026-12-29',
    interval: '15m',
    tsMs: over.tsMs ?? 0,
    tradeDateIst: over.tradeDateIst ?? '2026-12-23',
    open: over.open ?? 4000,
    high: over.high ?? 4010,
    low: over.low ?? 3990,
    close: over.close ?? 4000,
    volume: over.volume ?? 1000,
    oi: over.oi ?? 500000,
    spotClose: over.spotClose ?? 3995,
    basisInr: over.basisInr ?? 5,
    basisPct: over.basisPct ?? 0.125,
    annualizedBasisPct: over.annualizedBasisPct ?? 7.5,
    oiChangePct: over.oiChangePct ?? 1.2,
    buildupTag: over.buildupTag ?? 'LONG_BUILDUP',
    source: 'UPSTOX_LIVE',
  };
}

const CONTRACT: FuturesContractMeta = {
  contractKey: 'TCS|2026-12-29',
  tradingSymbol: 'TCS26DECFUT',
  expiryDateIst: '2026-12-29',
  lotSize: 175,
  estMarginPct: 20,
};

test('computeNearMonthFuturesSnapshot computes LONG & SHORT peak/MAE/curr/exit/RoM/₹-per-lot accurately', () => {
  const t0 = Date.parse('2026-12-23T09:45:00+05:30');
  const t1 = Date.parse('2026-12-23T10:00:00+05:30');
  const t2 = Date.parse('2026-12-23T10:15:00+05:30');
  const t3 = Date.parse('2026-12-23T10:30:00+05:30');
  const bars = [
    mkBar({ tsMs: t0, close: 4000, high: 4010, low: 3990, buildupTag: 'LONG_BUILDUP' }),
    mkBar({ tsMs: t1, close: 4040, high: 4080, low: 3980, buildupTag: 'LONG_BUILDUP' }),
    mkBar({ tsMs: t2, close: 4020, high: 4050, low: 4010, buildupTag: 'LONG_UNWINDING' }),
    mkBar({ tsMs: t3, close: 4200, high: 4250, low: 4020, buildupTag: 'SHORT_COVERING' }), // post-exit bar
  ];

  // CLOSED LONG caps peak strictly at exitTimestampMs (t2) — ignores t3 spike!
  const closedLong = computeNearMonthFuturesSnapshot({
    trade: {
      side: 'LONG',
      status: 'CLOSED',
      entryDateIst: '2026-12-23',
      entryTimestampMs: t0,
      exitTimestampMs: t2,
      timeframe: '15m',
    },
    contract: CONTRACT,
    bars,
  });
  assert.equal(closedLong.futPriceStatus, 'LIVE');
  assert.equal(closedLong.entryFutPrice, 4000);
  // t1 hits T3 (+1.5% = 4060) before reversing to t2 close (4020) -> exact T3 fill = 4060!
  assert.equal(closedLong.closingReason, 'T3_HIT');
  assert.equal(closedLong.currentFutPrice, 4060);
  assert.equal(closedLong.exitFutPrice, 4060);
  assert.equal(closedLong.lastBarClosePx, 4040);
  assert.equal(closedLong.futCurrentGainPct, 1.5);
  assert.equal(closedLong.futPeakGainPct, 2); // 4080 vs 4000
  assert.equal(closedLong.futMaePct, -0.5); // 3980 vs 4000
  assert.equal(closedLong.futMarginCurrentPct, 7.5); // 1.5 / 0.2
  assert.equal(closedLong.futMarginPeakPct, 10); // 2.0 / 0.2
  assert.equal(closedLong.futPnlPerLotInr, 10500); // 60 * 175
  assert.equal(closedLong.futPeakPnlPerLotInr, 14000); // 80 * 175
  assert.equal(closedLong.dteAtEntry, 6);

  // OPEN SHORT: t1 hits high 4080 >= SL 4032 BEFORE low 3980 -> exact HARD_SL fill = 4032!
  const openShort = computeNearMonthFuturesSnapshot({
    trade: {
      side: 'SHORT',
      status: 'OPEN',
      entryDateIst: '2026-12-23',
      entryTimestampMs: t0,
      timeframe: '15m',
    },
    contract: CONTRACT,
    bars,
  });
  assert.equal(openShort.futPriceStatus, 'LIVE');
  assert.equal(openShort.closingReason, 'HARD_SL');
  assert.equal(openShort.currentFutPrice, 4032);
  assert.equal(openShort.futCurrentGainPct, -0.8); // SL stop -0.8%
  assert.equal(openShort.futPeakGainPct, 0.5); // low 3980 -> +20 / 4000
  assert.equal(openShort.futMaePct, -6.25); // high 4250 -> -250 / 4000
  assert.equal(openShort.peakFutPrice, 3980);
  assert.equal(openShort.closingFutPrice, 4032);
});

test('computeNearMonthFuturesSnapshot calculates T1/T2/T3 prices, hit checkmarks, Peak/Close, Margin, and Charges', () => {
  const t0 = Date.parse('2026-12-23T09:45:00+05:30');
  const t1 = Date.parse('2026-12-23T10:00:00+05:30');
  const t2 = Date.parse('2026-12-23T10:15:00+05:30');
  const t3 = Date.parse('2026-12-23T10:30:00+05:30');
  // Entry 4000, LONG, 15m default ladder 0.5 / 1.0 / 1.5% -> T1=4020, T2=4040, T3=4060, SL=3968 (-0.8%)
  const bars = [
    mkBar({ tsMs: t0, close: 4000, high: 4005, low: 3995 }),
    mkBar({ tsMs: t1, close: 4025, high: 4028, low: 3998 }), // hits T1 (4020)
    mkBar({ tsMs: t2, close: 4045, high: 4050, low: 4022 }), // hits T2 (4040)
    mkBar({ tsMs: t3, close: 4052, high: 4070, low: 4040 }), // hits T3 (4060), peak=4070, close=4052
  ];
  const snap = computeNearMonthFuturesSnapshot({
    trade: { side: 'LONG', status: 'CLOSED', entryDateIst: '2026-12-23', entryTimestampMs: t0, timeframe: '15m' },
    contract: CONTRACT,
    bars,
    targetMode: 'PERCENT',
  });
  assert.equal(snap.t1FutPrice, 4020);
  assert.equal(snap.t2FutPrice, 4040);
  assert.equal(snap.t3FutPrice, 4060);
  assert.equal(snap.slFutPrice, 3968);
  assert.equal(snap.t1Hit, true);
  assert.equal(snap.t2Hit, true);
  assert.equal(snap.t3Hit, true);
  assert.equal(snap.t1HitTimeIst, '10:00');
  assert.equal(snap.t2HitTimeIst, '10:15');
  assert.equal(snap.t3HitTimeIst, '10:30');
  assert.equal(snap.peakFutPrice, 4070);
  // Exact simulated T3 fill price (4060), NOT last bar close (4052)
  assert.equal(snap.closingFutPrice, 4060);
  assert.equal(snap.lastBarClosePx, 4052);
  assert.equal(snap.closingReason, 'T3_HIT');
  assert.equal(snap.notionalValueInr, 700000); // 4000 * 175
  assert.equal(snap.estMarginInr, 140000); // 20%
  assert.ok((snap.chargesInr ?? 0) > 0);
  assert.ok((snap.netPnlPerLotInr ?? 0) < (snap.futPnlPerLotInr ?? 0));
  assert.ok((snap.mfeCapturePct ?? 0) > 0 && (snap.mfeCapturePct ?? 0) <= 100);

  // SL hit first, then price surges through T1 -> t1Hit=false, t1TouchedAfter=true (✓*)
  const slFirstSnap = computeNearMonthFuturesSnapshot({
    trade: { side: 'LONG', status: 'CLOSED', entryDateIst: '2026-12-23', entryTimestampMs: t0, timeframe: '15m' },
    contract: CONTRACT,
    bars: [
      mkBar({ tsMs: t0, close: 4000, high: 4005, low: 3995 }),
      mkBar({ tsMs: t1, close: 3965, high: 4000, low: 3960 }), // hits SL 3968
      mkBar({ tsMs: t2, close: 4035, high: 4040, low: 3970 }), // touches T1/T2 AFTER SL
    ],
    targetMode: 'PERCENT',
  });
  assert.equal(slFirstSnap.slHit, true);
  assert.equal(slFirstSnap.closingReason, 'HARD_SL');
  assert.equal(slFirstSnap.closingFutPrice, 3968); // exact SL fill, never later 4035 recovery close!
  assert.equal(slFirstSnap.lastBarClosePx, 3965);
  assert.equal(slFirstSnap.t1Hit, false);
  assert.equal(slFirstSnap.t1TouchedAfter, true);
  assert.equal(slFirstSnap.t2TouchedAfter, true);
  assert.equal(slFirstSnap.peakFutPrice, 4040);

  // 15m without exitTimestampMs caps strictly at same IST day (never drifts to next day!)
  const cappedSameDay = computeNearMonthFuturesSnapshot({
    trade: { side: 'LONG', status: 'CLOSED', entryDateIst: '2026-12-23', entryTimestampMs: t0, timeframe: '15m' },
    contract: CONTRACT,
    bars: [
      mkBar({ tsMs: t0, tradeDateIst: '2026-12-23', close: 4000 }),
      mkBar({ tsMs: t1, tradeDateIst: '2026-12-23', close: 4005, high: 4008, low: 3999 }),
      mkBar({ tsMs: Date.parse('2026-12-24T10:00:00+05:30'), tradeDateIst: '2026-12-24', close: 4200, high: 4220, low: 4000 }),
    ],
  });
  assert.equal(cappedSameDay.closingFutDateIst, '2026-12-23');
  assert.equal(cappedSameDay.closingFutPrice, 4005);

  // 0 post-entry bars -> PENDING_NEXT_BAR with null netPnlPerLotInr
  const pendingSnap = computeNearMonthFuturesSnapshot({
    trade: { side: 'LONG', status: 'CLOSED', entryDateIst: '2026-12-24', entryTimestampMs: Date.parse('2026-12-24T15:15:00+05:30'), timeframe: '15m' },
    contract: CONTRACT,
    bars: [mkBar({ tsMs: Date.parse('2026-12-24T15:15:00+05:30'), tradeDateIst: '2026-12-24', close: 4000 })],
  });
  assert.equal(pendingSnap.closingReason, 'PENDING_NEXT_BAR');
  assert.equal(pendingSnap.netPnlPerLotInr, null);
  assert.equal(pendingSnap.chargesInr, null);

  // 1d trade resolves exact intraday HH:MM IST from 15m bars (never emits bogus 00:00!)
  const d1Entry = Date.parse('2026-12-21T00:00:00+05:30');
  const d2Midnight = Date.parse('2026-12-22T00:00:00+05:30');
  const d1Bars: FuturesBarRow[] = [
    mkBar({ interval: '1d', tsMs: d1Entry, tradeDateIst: '2026-12-21', close: 4000, high: 4020, low: 3980 }),
    // Day 2: dips below -2.5% SL (3900) AND rallies above +2.5% T1 (4100)
    mkBar({ interval: '1d', tsMs: d2Midnight, tradeDateIst: '2026-12-22', close: 4120, high: 4140, low: 3880 }),
  ];
  const m15Bars: FuturesBarRow[] = [
    mkBar({ interval: '15m', tsMs: Date.parse('2026-12-22T09:45:00+05:30'), tradeDateIst: '2026-12-22', close: 3895, high: 3990, low: 3880 }),
    mkBar({ interval: '15m', tsMs: Date.parse('2026-12-22T13:15:00+05:30'), tradeDateIst: '2026-12-22', close: 4120, high: 4140, low: 4010 }),
  ];
  const resolved1d = computeNearMonthFuturesSnapshot({
    trade: { side: 'LONG', status: 'CLOSED', entryDateIst: '2026-12-21', entryTimestampMs: d1Entry, timeframe: '1d' },
    contract: CONTRACT,
    bars: d1Bars,
    intradayBars15m: m15Bars,
  });
  assert.equal(resolved1d.slHit, true);
  assert.equal(resolved1d.stopHitDateIst, '2026-12-22');
  assert.equal(resolved1d.stopHitTimeIst, '09:45');
  assert.equal(resolved1d.t1TouchedAfter, true);
  assert.equal(resolved1d.t1HitDateIst, '2026-12-22');
  assert.equal(resolved1d.t1HitTimeIst, '13:15');
  assert.equal(resolved1d.peakFutTimeIst, '13:15');

  // 1d without 15m bars returns null time (UI displays date '12-22', NEVER '00:00')
  const no15m = computeNearMonthFuturesSnapshot({
    trade: { side: 'LONG', status: 'CLOSED', entryDateIst: '2026-12-21', entryTimestampMs: d1Entry, timeframe: '1d' },
    contract: CONTRACT,
    bars: d1Bars,
  });
  assert.equal(no15m.t1HitDateIst, '2026-12-22');
  assert.equal(no15m.t1HitTimeIst, null);
  assert.equal(no15m.stopHitTimeIst, null);
  assert.equal(no15m.peakFutTimeIst, null);
});

test('computeNearMonthFuturesSnapshot never leaks across days and tags missing bars honestly', () => {
  const wrongDay = [
    mkBar({
      tsMs: Date.parse('2026-12-22T15:15:00+05:30'),
      tradeDateIst: '2026-12-22',
      close: 3900,
    }),
  ];
  const noEntryDay = computeNearMonthFuturesSnapshot({
    trade: {
      side: 'LONG',
      entryDateIst: '2026-12-23',
      entryTimestampMs: Date.parse('2026-12-23T09:45:00+05:30'),
      timeframe: '15m',
    },
    contract: CONTRACT,
    bars: wrongDay,
  });
  assert.equal(noEntryDay.futPriceStatus, 'AWAITING_FUT_BARS');
  assert.equal(noEntryDay.futQuoteReason, 'NO_FUT_BAR_ON_ENTRY_DAY');
  assert.equal(noEntryDay.entryFutPrice, null);

  const cashOnly = computeNearMonthFuturesSnapshot({
    trade: {
      side: 'LONG',
      entryDateIst: '2026-12-23',
      entryTimestampMs: Date.parse('2026-12-23T09:45:00+05:30'),
      timeframe: '15m',
    },
    contract: null,
    bars: [],
    isFnoEligible: false,
  });
  assert.equal(cashOnly.futPriceStatus, 'N_A');
  assert.equal(cashOnly.futQuoteReason, null);
});
