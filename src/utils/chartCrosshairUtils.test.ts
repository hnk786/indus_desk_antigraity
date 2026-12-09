import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampCrosshairBarIndex,
  computeCrosshairBadgePosition,
  formatChartCrosshairTimestamp,
} from './chartCrosshairUtils';

test('formatChartCrosshairTimestamp formats intraday IST timestamps cleanly', () => {
  // 2026-12-08 07:35:00 UTC === 2026-12-08 13:05:00 IST (+05:30)
  const utcMs = Date.UTC(2026, 11, 8, 7, 35, 0);
  assert.equal(formatChartCrosshairTimestamp(utcMs, '5m', 'crosshair'), '08 Dec · 13:05 IST');
  assert.equal(formatChartCrosshairTimestamp(utcMs, '15m', 'tooltip'), '08 Dec 2026 · 13:05 IST');
  assert.equal(formatChartCrosshairTimestamp(utcMs, '1h', 'xAxis', 'HH:mm'), '13:05');
  assert.equal(formatChartCrosshairTimestamp(utcMs, '1h', 'xAxis', 'MM-DD HH:mm'), '08 Dec 13:05');
});

test('formatChartCrosshairTimestamp formats daily, weekly, and monthly IST timestamps', () => {
  // 2026-11-01 18:30:00 UTC === 2026-11-02 00:00:00 IST
  const utcMs = Date.UTC(2026, 10, 1, 18, 30, 0);
  assert.equal(formatChartCrosshairTimestamp(utcMs, '1d', 'crosshair'), '02 Nov 2026');
  assert.equal(formatChartCrosshairTimestamp(utcMs, '1w', 'tooltip'), '02 Nov 2026');
  assert.equal(formatChartCrosshairTimestamp(utcMs, '1M', 'crosshair'), 'Nov 2026');
  assert.equal(formatChartCrosshairTimestamp(Number.NaN, '1d', 'crosshair'), '—');
});

test('clampCrosshairBarIndex bounds indices safely', () => {
  assert.equal(clampCrosshairBarIndex(undefined, 10), null);
  assert.equal(clampCrosshairBarIndex(4, 0), null);
  assert.equal(clampCrosshairBarIndex(-3, 10), 0);
  assert.equal(clampCrosshairBarIndex(15, 10), 9);
  assert.equal(clampCrosshairBarIndex(3.6, 10), 4);
});

test('computeCrosshairBadgePosition flips left near Y-axis and avoids top legend', () => {
  const normal = computeCrosshairBadgePosition({
    anchorX: 300,
    anchorY: 220,
    containerWidth: 900,
    containerHeight: 700,
  });
  assert.equal(normal.side, 'right');
  assert.equal(normal.left, 312);
  assert.equal(normal.top, 186);

  const nearRight = computeCrosshairBadgePosition({
    anchorX: 780,
    anchorY: 220,
    containerWidth: 900,
    containerHeight: 700,
  });
  assert.equal(nearRight.side, 'left');
  assert.ok(nearRight.left < 780);

  const nearTop = computeCrosshairBadgePosition({
    anchorX: 300,
    anchorY: 30,
    containerWidth: 900,
    containerHeight: 700,
  });
  assert.equal(nearTop.top, 46);
});
