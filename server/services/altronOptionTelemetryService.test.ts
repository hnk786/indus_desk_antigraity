import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateSameDayOptionHits } from './altronOptionTelemetryService.ts';

function istSec(yyyy: number, mm: number, dd: number, hh: number, min: number): number {
  return Math.floor((Date.UTC(yyyy, mm - 1, dd, hh, min) - 330 * 60_000) / 1000);
}

test('evaluateSameDayOptionHits checks +10%, +20%, +30% strictly on the same IST day after alert', () => {
  const bars = [
    // Alert bar on 2026-12-18 at 13:15 IST, close = 100
    { timestamp: istSec(2026, 12, 18, 13, 15), open: 98, high: 102, low: 97, close: 100, volume: 1000 },
    // Same day 13:30 IST, high = 112 (+12% -> hits 10%)
    { timestamp: istSec(2026, 12, 18, 13, 30), open: 100, high: 112, low: 99, close: 110, volume: 1500 },
    // Same day 14:00 IST, high = 123 (+23% -> hits 20%, NOT 30%)
    { timestamp: istSec(2026, 12, 18, 14, 0), open: 110, high: 123, low: 108, close: 118, volume: 1800 },
    // Next day 09:15 IST, high = 150 (+50% MUST NOT count for 2026-12-18!)
    { timestamp: istSec(2026, 12, 19, 9, 15), open: 125, high: 150, low: 124, close: 145, volume: 2000 },
  ];

  const res = evaluateSameDayOptionHits({
    ticker: 'RELIANCE',
    optionType: 'CE',
    strike: 1300,
    expiry: '2026-12-29',
    alertTimeIst: '13:15',
    bars,
    dataSource: 'UPSTOX_LIVE',
  });

  assert.ok(res);
  assert.equal(res.alertDateIst, '2026-12-18');
  assert.equal(res.atmAlertPrice, 100);
  assert.equal(res.maxSameDayHigh, 123);
  assert.equal(res.maxSameDayGainPct, 23);
  assert.equal(res.hit10, true);
  assert.equal(res.hit20, true);
  assert.equal(res.hit30, false);
});

test('evaluateSameDayOptionHits returns null when target alertTimeIst is not in series', () => {
  const bars = [
    { timestamp: istSec(2026, 12, 18, 10, 0), open: 50, high: 60, low: 49, close: 55, volume: 500 },
  ];
  const res = evaluateSameDayOptionHits({
    ticker: 'BEL',
    optionType: 'CE',
    strike: 425,
    expiry: '2026-12-29',
    alertTimeIst: '14:45',
    bars,
    dataSource: 'UPSTOX_LIVE',
  });
  assert.equal(res, null);
});

test('evaluateSameDayOptionHits folds same-day liveOptionLtp into maxSameDayHigh and liveGainPct', () => {
  const bars = [
    { timestamp: istSec(2026, 12, 18, 13, 15), open: 98, high: 102, low: 97, close: 100, volume: 1000 },
  ];
  const res = evaluateSameDayOptionHits({
    ticker: 'INFY',
    optionType: 'CE',
    strike: 1900,
    expiry: '2026-12-29',
    alertTimeIst: '13:15',
    bars,
    liveOptionLtp: 131.5,
    todayIst: '2026-12-18',
    dataSource: 'UPSTOX_LIVE',
  });
  assert.ok(res);
  assert.equal(res.liveOptionLtp, 131.5);
  assert.equal(res.liveGainPct, 31.5);
  assert.equal(res.maxSameDayHigh, 131.5);
  assert.equal(res.hit10, true);
  assert.equal(res.hit20, true);
  assert.equal(res.hit30, true);
});

test('evaluateSameDayOptionHits maps closing print 15:30 alertTimeIst to 15:15 NSE candle', () => {
  const bars = [
    { timestamp: istSec(2026, 12, 18, 15, 0), open: 80, high: 85, low: 79, close: 82, volume: 1000 },
    { timestamp: istSec(2026, 12, 18, 15, 15), open: 82, high: 92, low: 81, close: 83, volume: 1200 },
  ];
  const res = evaluateSameDayOptionHits({
    ticker: 'HINDUNILVR',
    optionType: 'CE',
    strike: 2180,
    expiry: '2026-12-29',
    alertTimeIst: '15:30',
    bars,
    dataSource: 'UPSTOX_LIVE',
  });
  assert.ok(res);
  assert.equal(res.alertTimeIst, '15:15');
  assert.equal(res.atmAlertPrice, 83);
  assert.equal(res.hit10, true);
});

test('evaluateSameDayOptionHits tracks 2nd-close CE/PE price and since-then 10%/20%/30% across subsequent bars', () => {
  const bars = [
    // 2nd close on 2026-12-18 at 11:15 IST, close = 100
    { timestamp: istSec(2026, 12, 18, 11, 15), open: 98, high: 102, low: 97, close: 100, volume: 1000 },
    // Same day 12:00 IST, high = 115 (+15% -> same-day hit10 only)
    { timestamp: istSec(2026, 12, 18, 12, 0), open: 100, high: 115, low: 99, close: 112, volume: 1200 },
    // Next day 09:30 IST, high = 132 (+32% -> since-2nd-close hits 10/20/30%!)
    { timestamp: istSec(2026, 12, 19, 9, 30), open: 120, high: 132, low: 118, close: 129, volume: 1500 },
  ];
  const res = evaluateSameDayOptionHits({
    ticker: 'SBIN',
    optionType: 'CE',
    strike: 1100,
    expiry: '2026-12-29',
    alertTimeIst: '11:15',
    secondCloseTimeIst: '11:15',
    bars,
    todayIst: '2026-12-19',
    dataSource: 'UPSTOX_LIVE',
  });
  assert.ok(res);
  // Same-day alert only reached +15%
  assert.equal(res.hit10, true);
  assert.equal(res.hit20, false);
  assert.equal(res.hit30, false);
  // Since 2nd close reached +32%
  assert.equal(res.c2OptionPrice, 100);
  assert.equal(res.c2MaxHighSince, 132);
  assert.equal(res.c2MaxGainPct, 32);
  assert.equal(res.c2Hit10, true);
  assert.equal(res.c2Hit20, true);
  assert.equal(res.c2Hit30, true);
});
