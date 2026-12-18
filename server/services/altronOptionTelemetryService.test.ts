import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateSecondCloseOptionLifecycle } from './altronOptionTelemetryService.ts';

function istMs(yyyy: number, mm: number, dd: number, hh: number, min: number): number {
  return Date.UTC(yyyy, mm - 1, dd, hh, min) - 330 * 60_000;
}

test('zero intrabar lookahead: spike inside the 2nd-close candle itself does NOT trigger 10%/20%/30%', () => {
  const bars = [
    // 2nd close candle 10:00–10:15 spiked to 120 intrabar, closed at 100
    { timestamp: istMs(2026, 12, 18, 10, 0), open: 95, high: 120, low: 94, close: 100, volume: 1000 },
    // Next candle 10:15–10:30 only reached 105, closed at 102
    { timestamp: istMs(2026, 12, 18, 10, 15), open: 100, high: 105, low: 99, close: 102, volume: 800 },
  ];

  const res = evaluateSecondCloseOptionLifecycle({
    ticker: 'RELIANCE',
    optionType: 'CE',
    strike: 1300,
    expiry: '2026-12-29',
    secondCloseSpotPrice: 1302,
    secondCloseDateIst: '2026-12-18',
    secondCloseTimeIst: '10:00',
    bars,
    isMarketLiveNow: false,
    todayIst: '2026-12-19',
    dataSource: 'UPSTOX_LIVE',
  });

  assert.ok(res);
  assert.equal(res.entryOptionPrice, 100);
  assert.equal(res.maxSameDayHighAfter, 105);
  assert.equal(res.hit10, false);
  assert.equal(res.hit20, false);
  assert.equal(res.hit30, false);
  assert.equal(res.dayClosePrice, 102);
  assert.equal(res.dayCloseGainPct, 2);
  assert.equal(res.dayCloseIsLive, false);
});

test('strict same-day match: refuses to match a prior day candle with the same HH:MM', () => {
  const bars = [
    { timestamp: istMs(2026, 12, 17, 11, 15), open: 50, high: 70, low: 49, close: 55, volume: 500 },
  ];

  const res = evaluateSecondCloseOptionLifecycle({
    ticker: 'SBIN',
    optionType: 'CE',
    strike: 1100,
    expiry: '2026-12-29',
    secondCloseSpotPrice: 1102,
    secondCloseDateIst: '2026-12-18',
    secondCloseTimeIst: '11:15',
    bars,
    isMarketLiveNow: false,
    todayIst: '2026-12-19',
    dataSource: 'UPSTOX_LIVE',
  });

  assert.equal(res, null);
});

test('no next-day leakage: same-day hit10 and dayClosePrice ignore next trading day gap', () => {
  const bars = [
    // 2nd close 2026-12-18 11:15 -> close 100
    { timestamp: istMs(2026, 12, 18, 11, 15), open: 98, high: 102, low: 97, close: 100, volume: 1000 },
    // Same day 13:00 -> high 114 (+14%)
    { timestamp: istMs(2026, 12, 18, 13, 0), open: 100, high: 114, low: 99, close: 111, volume: 1200 },
    // Same day EOD 15:15 -> close 108 (+8%)
    { timestamp: istMs(2026, 12, 18, 15, 15), open: 111, high: 112, low: 106, close: 108, volume: 900 },
    // Next day 2026-12-19 09:15 -> high 140 (+40% MUST NOT leak into 2026-12-18!)
    { timestamp: istMs(2026, 12, 19, 9, 15), open: 125, high: 140, low: 122, close: 138, volume: 1500 },
  ];

  const res = evaluateSecondCloseOptionLifecycle({
    ticker: 'TCS',
    optionType: 'PE',
    strike: 2500,
    expiry: '2026-12-29',
    secondCloseSpotPrice: 2498,
    secondCloseDateIst: '2026-12-18',
    secondCloseTimeIst: '11:15',
    bars,
    isMarketLiveNow: false,
    todayIst: '2026-12-19',
    dataSource: 'UPSTOX_LIVE',
  });

  assert.ok(res);
  assert.equal(res.entryOptionPrice, 100);
  assert.equal(res.maxSameDayHighAfter, 114);
  assert.equal(res.maxSameDayGainPct, 14);
  assert.equal(res.hit10, true);
  assert.equal(res.hit20, false);
  assert.equal(res.hit30, false);
  assert.equal(res.dayClosePrice, 108);
  assert.equal(res.dayCloseTimeIst, '15:15');
  assert.equal(res.dayCloseGainPct, 8);
  assert.equal(res.dayCloseIsLive, false);
});

test('15:30 closing print maps to 15:15 NSE bar on same day with 0 subsequent bars', () => {
  const bars = [
    { timestamp: istMs(2026, 12, 18, 15, 0), open: 80, high: 85, low: 79, close: 82, volume: 1000 },
    { timestamp: istMs(2026, 12, 18, 15, 15), open: 82, high: 95, low: 81, close: 83, volume: 1200 },
  ];

  const res = evaluateSecondCloseOptionLifecycle({
    ticker: 'HINDUNILVR',
    optionType: 'CE',
    strike: 2180,
    expiry: '2026-12-29',
    secondCloseSpotPrice: 2177.6,
    secondCloseDateIst: '2026-12-18',
    secondCloseTimeIst: '15:30',
    bars,
    isMarketLiveNow: false,
    todayIst: '2026-12-19',
    dataSource: 'UPSTOX_LIVE',
  });

  assert.ok(res);
  assert.equal(res.secondCloseTimeIst, '15:15');
  assert.equal(res.entryOptionPrice, 83);
  assert.equal(res.hit10, false); // high 95 was intrabar on 15:15 itself
  assert.equal(res.dayClosePrice, 83);
  assert.equal(res.dayCloseGainPct, 0);
});

test('live market session folds liveOptionLtp into dayClosePrice and post-close highs', () => {
  const bars = [
    { timestamp: istMs(2026, 12, 18, 11, 15), open: 98, high: 102, low: 97, close: 100, volume: 1000 },
  ];

  const res = evaluateSecondCloseOptionLifecycle({
    ticker: 'INFY',
    optionType: 'CE',
    strike: 1900,
    expiry: '2026-12-29',
    secondCloseSpotPrice: 1902,
    secondCloseDateIst: '2026-12-18',
    secondCloseTimeIst: '11:15',
    bars,
    liveOptionLtp: 132.5,
    todayIst: '2026-12-18',
    isMarketLiveNow: true,
    dataSource: 'UPSTOX_LIVE',
  });

  assert.ok(res);
  assert.equal(res.dayCloseIsLive, true);
  assert.equal(res.dayCloseTimeIst, 'LIVE');
  assert.equal(res.dayClosePrice, 132.5);
  assert.equal(res.dayCloseGainPct, 32.5);
  assert.equal(res.hit10, true);
  assert.equal(res.hit20, true);
  assert.equal(res.hit30, true);
});
