import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExpiryCycleFromDates,
  getFirstTradingDayAfterIst,
  getPreviousMonthlyExpiryIst,
  listTradingDaysInRangeIst,
} from './expiryCycleResolver.ts';
import { splitDateRangeChunks } from './fnoInstrumentResolver.ts';

test('2026-12-29 monthly stock expiry maps prev expiry to 2026-11-23 (holiday shift from Nov 24) and starts 2026-11-25', () => {
  // 2026-11-24 is Prakash Gurpurb holiday in NSE_TRADING_HOLIDAYS -> shifts to 2026-11-23 (Mon)
  assert.equal(getPreviousMonthlyExpiryIst('2026-12-29'), '2026-11-23');
  // Next day after Nov 23 is Nov 24 (holiday) -> skips to Wed 2026-11-25!
  assert.equal(getFirstTradingDayAfterIst('2026-11-23'), '2026-11-25');

  const nowMs = Date.UTC(2026, 11, 18, 12, 0) - 330 * 60_000;
  const cycle = buildExpiryCycleFromDates('2026-12-29', nowMs);
  assert.equal(cycle.seriesId, 'NSE_STK_2026-12-29');
  assert.equal(cycle.firstTradingDayIst, '2026-11-25');
  assert.equal(cycle.endDateIst, '2026-12-18');
  assert.equal(cycle.tradingDays[0], '2026-11-25');
  assert.equal(cycle.tradingDays[cycle.tradingDays.length - 1], '2026-12-18');
  assert.ok(cycle.tradingDays.length >= 16 && cycle.tradingDays.length <= 20);
});

test('listTradingDaysInRangeIst excludes weekends and NSE holidays', () => {
  // 2026-12-24 (Thu) .. 2026-12-28 (Mon): excludes Dec 25 (Christmas holiday), Dec 26 (Sat), Dec 27 (Sun)
  const days = listTradingDaysInRangeIst('2026-12-24', '2026-12-28');
  assert.deepEqual(days, ['2026-12-24', '2026-12-28']);
});

test('splitDateRangeChunks splits >27 day spans safely for Upstox 1-month cap', () => {
  const chunks = splitDateRangeChunks('2026-11-19', '2026-12-19', 27);
  assert.equal(chunks.length, 2);
  assert.deepEqual(chunks[0], { fromDate: '2026-11-19', toDate: '2026-12-15' });
  assert.deepEqual(chunks[1], { fromDate: '2026-12-16', toDate: '2026-12-19' });

  const fullCycle = splitDateRangeChunks('2026-11-25', '2026-12-29', 27);
  assert.equal(fullCycle.length, 2);
  assert.equal(fullCycle[0].fromDate, '2026-11-25');
  assert.equal(fullCycle[fullCycle.length - 1].toDate, '2026-12-29');
});
