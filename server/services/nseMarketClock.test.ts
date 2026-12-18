import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getIstClockNow,
  isBtstEntryWindowIst,
  isBtstExitWindowIst,
  isTradeInitiationAllowedIst,
  toIstDateKey,
} from './nseMarketClock.ts';

function istMs(yyyy: number, mm: number, dd: number, hh: number, min: number): number {
  return Date.UTC(yyyy, mm - 1, dd, hh, min) - 330 * 60_000;
}

test('strict 09:15–15:30 IST trading window blocks pre-open, post-close, weekends, and holidays', () => {
  // Friday 2026-12-18
  assert.equal(isTradeInitiationAllowedIst(istMs(2026, 12, 18, 9, 14)), false);
  assert.equal(isTradeInitiationAllowedIst(istMs(2026, 12, 18, 9, 15)), true);
  assert.equal(isTradeInitiationAllowedIst(istMs(2026, 12, 18, 12, 0)), true);
  assert.equal(isTradeInitiationAllowedIst(istMs(2026, 12, 18, 15, 30)), true);
  assert.equal(isTradeInitiationAllowedIst(istMs(2026, 12, 18, 15, 31)), false);
  assert.equal(isTradeInitiationAllowedIst(istMs(2026, 12, 18, 0, 15)), false);

  // Saturday & Sunday
  assert.equal(isTradeInitiationAllowedIst(istMs(2026, 12, 19, 11, 0)), false);
  assert.equal(isTradeInitiationAllowedIst(istMs(2026, 12, 20, 11, 0)), false);

  // NSE Holiday (Christmas 2026-12-25 is a Friday)
  assert.equal(isTradeInitiationAllowedIst(istMs(2026, 12, 25, 11, 0)), false);
  assert.equal(getIstClockNow(istMs(2026, 12, 25, 11, 0)).isHoliday, true);
});

test('BTST entry window is 15:00–15:28 IST and exit window is 09:15–09:45 IST', () => {
  assert.equal(isBtstEntryWindowIst(istMs(2026, 12, 18, 14, 59)), false);
  assert.equal(isBtstEntryWindowIst(istMs(2026, 12, 18, 15, 0)), true);
  assert.equal(isBtstEntryWindowIst(istMs(2026, 12, 18, 15, 28)), true);
  assert.equal(isBtstEntryWindowIst(istMs(2026, 12, 18, 15, 29)), false);

  assert.equal(isBtstExitWindowIst(istMs(2026, 12, 18, 9, 14)), false);
  assert.equal(isBtstExitWindowIst(istMs(2026, 12, 18, 9, 15)), true);
  assert.equal(isBtstExitWindowIst(istMs(2026, 12, 18, 9, 45)), true);
  assert.equal(isBtstExitWindowIst(istMs(2026, 12, 18, 9, 46)), false);
});

test('toIstDateKey rolls over accurately at IST midnight (not UTC midnight)', () => {
  // 2026-12-18 18:45 UTC === 2026-12-19 00:15 IST
  assert.equal(toIstDateKey('2026-12-18T18:45:00.000Z'), '2026-12-19');
  // 2026-12-18 18:15 UTC === 2026-12-18 23:45 IST
  assert.equal(toIstDateKey('2026-12-18T18:15:00.000Z'), '2026-12-18');
});
