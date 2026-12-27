import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDailyCapitalMetrics, computeReturnOnCapitalPct } from './capitalMetrics.ts';

const ist = (isoLocal: string) => Date.parse(`${isoLocal}+05:30`);

test('non-overlapping intraday recycling keeps peak concurrent at 1x while gross is 2x', () => {
  const res = computeDailyCapitalMetrics([
    { entryDateIst: '2026-12-22', entryTsMs: ist('2026-12-22T09:30:00'), exitTsMs: ist('2026-12-22T10:30:00'), capitalInr: 100_000 },
    { entryDateIst: '2026-12-22', entryTsMs: ist('2026-12-22T11:00:00'), exitTsMs: ist('2026-12-22T12:00:00'), capitalInr: 100_000 },
  ]);
  assert.equal(res.hasData, true);
  assert.equal(res.peakDailyGrossCapitalInr, 200_000);
  assert.equal(res.peakConcurrentCapitalInr, 100_000);
  assert.equal(res.peakConcurrentTrades, 1);
  assert.equal(res.byDate.get('2026-12-22')?.carryInTrades, 0);
});

test('exact-timestamp handoff processes exits before entries (zero double-counting)', () => {
  const res = computeDailyCapitalMetrics([
    { entryDateIst: '2026-12-22', entryTsMs: ist('2026-12-22T09:30:00'), exitTsMs: ist('2026-12-22T10:30:00'), capitalInr: 150_000 },
    { entryDateIst: '2026-12-22', entryTsMs: ist('2026-12-22T10:30:00'), exitTsMs: ist('2026-12-22T11:30:00'), capitalInr: 120_000 },
  ]);
  assert.equal(res.peakDailyGrossCapitalInr, 270_000);
  assert.equal(res.peakConcurrentCapitalInr, 150_000);
  assert.equal(res.peakConcurrentTrades, 1);
});

test('overlapping trades sum together and multi-day carry increases next-day peak', () => {
  const res = computeDailyCapitalMetrics([
    // Holds across overnight into 2026-12-23 14:00
    { entryDateIst: '2026-12-22', entryTsMs: ist('2026-12-22T10:00:00'), exitTsMs: ist('2026-12-23T14:00:00'), capitalInr: 200_000 },
    { entryDateIst: '2026-12-22', entryTsMs: ist('2026-12-22T11:00:00'), exitTsMs: ist('2026-12-22T15:00:00'), capitalInr: 100_000 },
    // Entered on 2026-12-23 while trade 1 is still open!
    { entryDateIst: '2026-12-23', entryTsMs: ist('2026-12-23T10:00:00'), exitTsMs: ist('2026-12-23T15:00:00'), capitalInr: 180_000 },
  ]);
  assert.equal(res.peakDailyGrossCapitalInr, 300_000);
  assert.equal(res.peakDailyGrossDateIst, '2026-12-22');
  // Peak concurrent is 200k (carry) + 180k (new) = 380k on 2026-12-23 at 10:00!
  assert.equal(res.peakConcurrentCapitalInr, 380_000);
  assert.equal(res.peakConcurrentDateIst, '2026-12-23');
  assert.equal(res.peakConcurrentAtIst, '10:00');
  assert.equal(res.peakConcurrentTrades, 2);
  assert.equal(res.byDate.get('2026-12-23')?.grossCapitalInr, 180_000);
  assert.equal(res.byDate.get('2026-12-23')?.carryInTrades, 1);
  assert.equal(res.byDate.get('2026-12-23')?.peakConcurrentCapitalInr, 380_000);
  assert.equal(computeReturnOnCapitalPct(38_000, res.peakConcurrentCapitalInr), 10);
});

test('empty input and zero-capital return null cleanly', () => {
  const res = computeDailyCapitalMetrics([]);
  assert.equal(res.hasData, false);
  assert.equal(res.peakConcurrentCapitalInr, null);
  assert.equal(computeReturnOnCapitalPct(1000, 0), null);
  assert.equal(computeReturnOnCapitalPct(null, 1000), null);
});
