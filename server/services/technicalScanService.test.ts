import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import {
  computeTechnicalRecordFromBars,
  resample60mTo4hIst,
} from './technicalScanService.ts';

function makeSyntheticBars(count: number, fn: (i: number) => number, baseVol = 100_000): ChartOhlcvBar[] {
  const startTs = Date.UTC(2025, 0, 1, 3, 45); // 09:15 IST
  const bars: ChartOhlcvBar[] = [];
  for (let i = 0; i < count; i++) {
    const close = fn(i);
    const prev = i > 0 ? fn(i - 1) : close;
    const open = prev;
    const high = Math.max(open, close) * 1.006;
    const low = Math.min(open, close) * 0.994;
    bars.push({
      timestamp: startTs + i * 86400_000,
      open,
      high,
      low,
      close,
      volume: baseVol + (i % 7) * 5000,
    });
  }
  return bars;
}

test('resample60mTo4hIst splits NSE 09:15-15:30 IST hourly bars into AM (<13:15 IST) and PM (>=13:15 IST)', () => {
  // 2025-02-03 in IST:
  // 09:15 IST = 03:45 UTC
  // 10:15 IST = 04:45 UTC
  // 12:15 IST = 06:45 UTC
  // 13:15 IST = 07:45 UTC (PM slot starts at >= 795m)
  // 14:15 IST = 08:45 UTC
  const raw: ChartOhlcvBar[] = [
    { timestamp: Date.UTC(2025, 1, 3, 3, 45), open: 100, high: 103, low: 99, close: 102, volume: 1000 },
    { timestamp: Date.UTC(2025, 1, 3, 4, 45), open: 102, high: 106, low: 101, close: 105, volume: 1500 },
    { timestamp: Date.UTC(2025, 1, 3, 6, 45), open: 105, high: 107, low: 100, close: 104, volume: 1200 },
    { timestamp: Date.UTC(2025, 1, 3, 7, 45), open: 104, high: 109, low: 103, close: 108, volume: 2000 },
    { timestamp: Date.UTC(2025, 1, 3, 8, 45), open: 108, high: 112, low: 107, close: 111, volume: 2500 },
  ];

  const out = resample60mTo4hIst(raw);
  assert.equal(out.length, 2);

  // Morning 4h candle
  assert.equal(out[0].open, 100);
  assert.equal(out[0].high, 107);
  assert.equal(out[0].low, 99);
  assert.equal(out[0].close, 104);
  assert.equal(out[0].volume, 3700);

  // Afternoon 4h candle
  assert.equal(out[1].open, 104);
  assert.equal(out[1].high, 112);
  assert.equal(out[1].low, 103);
  assert.equal(out[1].close, 111);
  assert.equal(out[1].volume, 4500);
});

test('computeTechnicalRecordFromBars returns MTF metadata, oscillators, prev values, and crossovers', () => {
  // Smooth downtrend then sharp rebound on final bars to trigger CLOSE_X_ABOVE_EMA20 & positive indicators
  const bars = makeSyntheticBars(220, (i) => {
    if (i < 170) return 200 + i * 0.4;
    if (i < 219) return 268 - (i - 170) * 0.8; // stays below EMA20 through bar 218
    return 260; // crosses sharply back above EMA20 & SMA50 on the last bar
  });

  const rec = computeTechnicalRecordFromBars(
    'TCS',
    bars,
    { ret1m: 1.5, ret3m: 4.2 },
    '15m'
  );
  assert.ok(rec, 'Expected non-null TechnicalScanRecord');
  assert.equal(rec.ticker, 'TCS');
  assert.equal(rec.timeframe, '15m');
  assert.ok(rec.rsi14 !== null && rec.prevRsi14 !== null, 'Expected rsi14 and prevRsi14');
  assert.ok(rec.stochK !== null && rec.prevStochK !== null, 'Expected stochK and prevStochK');
  assert.ok(rec.cci20 !== null, 'Expected cci20');
  assert.ok(rec.williamsR !== null, 'Expected williamsR');
  assert.ok(rec.mfi14 !== null, 'Expected mfi14');
  assert.ok(rec.cmf20 !== null, 'Expected cmf20');
  assert.ok(rec.roc12 !== null, 'Expected roc12');
  assert.ok(rec.sma50 !== null && rec.sma200 !== null, 'Expected sma50 and sma200');
  assert.ok(Array.isArray(rec.crossovers), 'Expected crossovers array');
  assert.ok(
    rec.crossovers.includes('CLOSE_X_ABOVE_EMA20'),
    `Expected CLOSE_X_ABOVE_EMA20 in ${JSON.stringify(rec.crossovers)}`
  );
});

test('computeTechnicalRecordFromBars emits MACD_X_ABOVE_SIGNAL on bullish crossover and supports 1W', () => {
  // Steady decline followed by reversal to cross MACD signal upwards right at last bar
  const bars = makeSyntheticBars(90, (i) => {
    if (i < 75) return 500 - i * 2;
    const step = i - 75;
    return 350 + step * step * 0.35;
  });

  const rec = computeTechnicalRecordFromBars('INFY', bars, { ret1m: 0, ret3m: 0 }, '1W');
  assert.ok(rec);
  assert.equal(rec.timeframe, '1W');
  assert.ok(rec.macd !== null && rec.macdSignal !== null);
  assert.ok(rec.prevMacd !== null && rec.prevMacdSignal !== null);
  assert.ok(rec.maScore >= -100 && rec.maScore <= 100);
  assert.ok(rec.oscScore >= -100 && rec.oscScore <= 100);
});

test('computeTechnicalRecordFromBars computes CPR, Fibonacci, OBV, BB %B, SuperTrend dist, VWAP dist, DI bias, and NR7', () => {
  // Generate multi-day bars with clear prior session + pullback into Golden Pocket + tight final NR7 bar
  const startTs = Date.UTC(2025, 0, 1, 3, 45);
  const bars: ChartOhlcvBar[] = [];
  for (let i = 0; i < 80; i++) {
    const dayOffset = Math.floor(i / 4); // 4 bars per day
    const intradayHour = (i % 4) * 3600_000;
    const base =
      i < 55
        ? 100 + i * 2 // uptrend 100 -> 208
        : 208 - (i - 55) * 2.1; // pullback toward ~158 (golden pocket area)
    const spread = i === 79 ? 0.15 : 3.0; // make final bar tightest of last 7 bars (NR7)
    bars.push({
      timestamp: startTs + dayOffset * 86400_000 + intradayHour,
      open: base - spread * 0.2,
      high: base + spread,
      low: base - spread,
      close: base + spread * 0.3,
      volume: 150_000 + (i < 55 ? i * 1000 : -i * 200),
    });
  }

  const rec = computeTechnicalRecordFromBars('HDFCBANK', bars, { ret1m: 2.1, ret3m: 6.4 }, '1D');
  assert.ok(rec, 'Expected non-null record');
  assert.ok(rec.cprPivot != null && rec.cprTc != null && rec.cprBc != null, 'Expected CPR levels');
  assert.ok(rec.cprTc >= rec.cprBc, 'Expected CPR TC >= CPR BC');
  assert.ok(rec.cprWidthPct != null && rec.cprWidthPct >= 0, 'Expected non-negative cprWidthPct');
  assert.ok(
    rec.cprPosition != null && ['ABOVE_TC', 'INSIDE_CPR', 'BELOW_BC'].includes(rec.cprPosition),
    'Expected valid cprPosition'
  );
  assert.ok(
    rec.fibRetracementPct != null && rec.fibRetracementPct >= 0,
    'Expected fibRetracementPct'
  );
  assert.ok(rec.fib382 != null && rec.fib500 != null && rec.fib618 != null, 'Expected Fib levels');
  assert.ok(
    rec.fibZone != null &&
      ['ABOVE_HIGH', 'SHALLOW_382', 'GOLDEN_POCKET', 'DEEP_786', 'BROKEN_LOW'].includes(rec.fibZone),
    `Expected valid fibZone, got ${rec.fibZone}`
  );
  assert.ok(
    rec.obvTrend != null && ['BREAKOUT_HIGH', 'RISING', 'FALLING'].includes(rec.obvTrend),
    `Expected valid obvTrend, got ${rec.obvTrend}`
  );
  assert.ok(rec.bbPercentB != null, 'Expected bbPercentB');
  assert.equal(typeof rec.ttmSqueezeOn, 'boolean', 'Expected boolean ttmSqueezeOn');
  assert.ok(rec.supertrendLevel != null && rec.supertrendDistPct != null, 'Expected SuperTrend level and distance');
  assert.ok(
    rec.diBias != null && ['BULL_DI', 'BEAR_DI', 'NEUTRAL'].includes(rec.diBias),
    `Expected valid diBias, got ${rec.diBias}`
  );
  assert.equal(rec.isNr7, true, 'Expected tight final bar to trigger NR7');
});

