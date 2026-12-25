import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSlSweepMetrics } from './apexDeskService.ts';

test('computeSlSweepMetrics honors cutoff time filtering', () => {
  const sample = [
    { maxGain: 15, closeGain: 10, timeIst: '09:45' },
    { maxGain: 25, closeGain: 20, timeIst: '11:15' },
    { maxGain: 5, closeGain: -20, timeIst: '14:45' },
  ];
  const all = computeSlSweepMetrics(sample, { cutoff: 'ALL', beAfterT1: true });
  assert.equal(all.filteredCount, 3);

  const pre1330 = computeSlSweepMetrics(sample, { cutoff: '13:30', beAfterT1: true });
  assert.equal(pre1330.filteredCount, 2);

  const pre1030 = computeSlSweepMetrics(sample, { cutoff: '10:30', beAfterT1: true });
  assert.equal(pre1030.filteredCount, 1);
});

test('computeSlSweepMetrics applies exitSplit weight when protecting T1 winners at BE', () => {
  const reversed = [{ maxGain: 12, closeGain: -15, timeIst: '10:00' }];

  const even = computeSlSweepMetrics(reversed, {
    beAfterT1: true,
    includeCosts: false,
    exitSplit: 'EVEN_THIRDS',
  });
  const front = computeSlSweepMetrics(reversed, {
    beAfterT1: true,
    includeCosts: false,
    exitSplit: 'FRONT_LOADED',
  });
  const allT1 = computeSlSweepMetrics(reversed, {
    beAfterT1: true,
    includeCosts: false,
    exitSplit: 'ALL_AT_T1',
  });

  const sl12Even = even.rows.find((r) => r.slPct === 12)!;
  const sl12Front = front.rows.find((r) => r.slPct === 12)!;
  const sl12AllT1 = allT1.rows.find((r) => r.slPct === 12)!;

  assert.equal(sl12Even.avgNetPct, 3.33);
  assert.equal(sl12Front.avgNetPct, 5);
  assert.equal(sl12AllT1.avgNetPct, 10);
});

test('computeSlSweepMetrics computes avgWinPct, avgLossPct, expectancyPct, and cost drag', () => {
  const sample = [
    { maxGain: 25, closeGain: 20, timeIst: '10:00' },
    { maxGain: 2, closeGain: -30, timeIst: '10:30' },
  ];
  const res = computeSlSweepMetrics(sample, {
    beAfterT1: true,
    includeCosts: true,
    costPct: 0.5,
  });
  const sl10 = res.rows.find((r) => r.slPct === 10)!;
  assert.equal(sl10.avgWinPct, 19.5); // 20 - 0.5
  assert.equal(sl10.avgLossPct, -10.5); // -10 - 0.5
  assert.equal(sl10.expectancyPct, 4.5); // 0.5 * 19.5 - 0.5 * 10.5
  assert.equal(sl10.cappedLossCount, 1);
});
