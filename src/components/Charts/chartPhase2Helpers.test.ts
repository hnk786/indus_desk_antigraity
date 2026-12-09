import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAnchoredVwapSeries,
  computeVolumeProfileBins,
  findSessionBreakIndices,
  getResampleFetchSpec,
  resampleOhlcvBars,
} from './chartPhase2Helpers';

function istToUtcMs(isoIst: string): number {
  return Date.parse(`${isoIst}+05:30`);
}

test('getResampleFetchSpec maps NSE custom timeframes accurately', () => {
  assert.equal(getResampleFetchSpec('3m')?.baseInterval, '1m');
  assert.equal(getResampleFetchSpec('3m')?.bucketMinutes, 3);
  assert.equal(getResampleFetchSpec('75m')?.baseInterval, '15m');
  assert.equal(getResampleFetchSpec('75m')?.bucketMinutes, 75);
  assert.equal(getResampleFetchSpec('2h')?.bucketMinutes, 120);
  assert.equal(getResampleFetchSpec('4h')?.bucketMinutes, 240);
  assert.equal(getResampleFetchSpec('15m'), null);
});

test('resampleOhlcvBars produces exact NSE 75m candles aligned to 09:15 IST', () => {
  // 5 x 15m bars -> 09:15 bucket (09:15..10:15) and 2 bars in 10:30 bucket
  const baseBars = [
    { timestamp: istToUtcMs('2026-04-06T09:15:00'), open: 100, high: 103, low: 99, close: 102, volume: 10 },
    { timestamp: istToUtcMs('2026-04-06T09:30:00'), open: 102, high: 106, low: 101, close: 105, volume: 15 },
    { timestamp: istToUtcMs('2026-04-06T09:45:00'), open: 105, high: 107, low: 104, close: 104, volume: 20 },
    { timestamp: istToUtcMs('2026-04-06T10:00:00'), open: 104, high: 108, low: 98, close: 107, volume: 25 },
    { timestamp: istToUtcMs('2026-04-06T10:15:00'), open: 107, high: 109, low: 106, close: 108, volume: 30 },
    { timestamp: istToUtcMs('2026-04-06T10:30:00'), open: 108, high: 112, low: 107, close: 111, volume: 40 },
    { timestamp: istToUtcMs('2026-04-06T10:45:00'), open: 111, high: 113, low: 110, close: 112, volume: 50 },
  ];

  const out = resampleOhlcvBars(baseBars, 75);
  assert.equal(out.length, 2);

  assert.equal(out[0].timestamp, istToUtcMs('2026-04-06T09:15:00'));
  assert.equal(out[0].open, 100);
  assert.equal(out[0].high, 109);
  assert.equal(out[0].low, 98);
  assert.equal(out[0].close, 108);
  assert.equal(out[0].volume, 100);

  assert.equal(out[1].timestamp, istToUtcMs('2026-04-06T10:30:00'));
  assert.equal(out[1].open, 108);
  assert.equal(out[1].high, 113);
  assert.equal(out[1].low, 107);
  assert.equal(out[1].close, 112);
  assert.equal(out[1].volume, 90);
});

test('computeVolumeProfileBins computes POC, VAH, VAL and buy/sell histograms', () => {
  const bars = [
    { open: 100, high: 102, low: 99, close: 101, volume: 100 },
    { open: 101, high: 105, low: 101, close: 104, volume: 200 },
    { open: 104, high: 106, low: 103, close: 103.5, volume: 800 }, // heavy node near 103-106
    { open: 103.5, high: 105.5, low: 103, close: 105, volume: 900 },
    { open: 105, high: 110, low: 105, close: 109, volume: 150 },
  ];

  const vp = computeVolumeProfileBins(bars, 12);
  assert.ok(vp !== null);
  assert.equal(vp.bins.length, 12);
  assert.ok(vp.poc >= 103 && vp.poc <= 106);
  assert.ok(vp.vah >= vp.poc);
  assert.ok(vp.val <= vp.poc);
  assert.ok(vp.totalVol >= 2150 - 1e-6);
});

test('computeAnchoredVwapSeries calculates cumulative volume-weighted price and bands from anchor', () => {
  const bars = [
    { timestamp: 1000, high: 50, low: 40, close: 45, volume: 1000 }, // ignored before anchor
    { timestamp: 2000, high: 103, low: 97, close: 100, volume: 100 }, // TP = 100 -> VWAP 100
    { timestamp: 3000, high: 112, low: 108, close: 110, volume: 300 }, // TP = 110 -> (100*100 + 110*300)/400 = 107.5
  ];

  const res = computeAnchoredVwapSeries(bars, 2000);
  assert.ok(res !== null);
  assert.equal(res.anchorIndex, 1);
  assert.equal(res.points.length, 2);
  assert.equal(res.points[0].vwap, 100);
  assert.equal(res.points[1].vwap, 107.5);
  assert.ok(res.points[1].upper1 > res.points[1].vwap);
  assert.ok(res.points[1].lower1 < res.points[1].vwap);
});

test('findSessionBreakIndices identifies IST day transitions for intraday bars', () => {
  const bars = [
    { timestamp: istToUtcMs('2026-04-06T09:15:00') },
    { timestamp: istToUtcMs('2026-04-06T15:15:00') },
    { timestamp: istToUtcMs('2026-04-07T09:15:00') },
    { timestamp: istToUtcMs('2026-04-07T14:00:00') },
    { timestamp: istToUtcMs('2026-04-08T09:15:00') },
  ];
  assert.deepEqual(findSessionBreakIndices(bars, 'intraday'), [2, 4]);
});
