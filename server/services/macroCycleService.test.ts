import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyRateCycle,
  computeBeerRatio,
  parseFredCsvSeries,
} from './macroCycleService.ts';

test('parseFredCsvSeries skips missing dots and parses valid date,value rows', () => {
  const csv = [
    'DATE,INDIRLTLT01STM',
    '2025-10-01,7.15',
    '2025-11-01,.',
    '2025-12-01,6.78',
    '2026-01-01,6.65',
  ].join('\n');

  const pts = parseFredCsvSeries(csv);
  assert.equal(pts.length, 3);
  assert.deepEqual(pts[0], { date: '2025-10-01', value: 7.15 });
  assert.deepEqual(pts[2], { date: '2026-01-01', value: 6.65 });
});

test('classifyRateCycle maps YoY bps deltas cleanly', () => {
  assert.equal(classifyRateCycle(-55), 'EASING');
  assert.equal(classifyRateCycle(-35), 'EASING');
  assert.equal(classifyRateCycle(0), 'NEUTRAL');
  assert.equal(classifyRateCycle(20), 'NEUTRAL');
  assert.equal(classifyRateCycle(35), 'TIGHTENING');
  assert.equal(classifyRateCycle(80), 'TIGHTENING');
  assert.equal(classifyRateCycle(null), 'UNAVAILABLE');
});

test('computeBeerRatio calculates India 10Y / Earnings Yield safely', () => {
  assert.equal(computeBeerRatio(7.0, 5.0), 1.4);
  assert.equal(computeBeerRatio(6.3, 7.0), 0.9);
  assert.equal(computeBeerRatio(null, 5.0), null);
  assert.equal(computeBeerRatio(7.0, 0), null);
  assert.equal(computeBeerRatio(7.0, null), null);
});
