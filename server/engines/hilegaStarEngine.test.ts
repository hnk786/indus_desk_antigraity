import test from 'node:test';
import assert from 'node:assert/strict';
import type { OhlcvBar } from './hilegaMilegaEngine.ts';
import {
  computeDailyPivotsAndCpr,
  computeObvSeries,
  computeSessionVwapSeries,
  detectReversalCandle,
  evaluateHm7StarSetup,
} from './hilegaStarEngine.ts';

function makeIntradayBars(count: number, base = 1000, step = 1.2): OhlcvBar[] {
  const startSec = Math.floor(Date.parse('2026-12-17T09:15:00+05:30') / 1000);
  const bars: OhlcvBar[] = [];
  let p = base;
  for (let i = 0; i < count; i++) {
    const dayOffset = Math.floor(i / 25) * 86400;
    const slot = (i % 25) * 900;
    const close = p + step;
    bars.push({
      time: startSec + dayOffset + slot,
      open: p,
      high: Math.max(p, close) + 0.6,
      low: Math.min(p, close) - 0.5,
      close,
      volume: 100000,
    });
    p = close;
  }
  return bars;
}

test('computeSessionVwapSeries, computeDailyPivotsAndCpr, and computeObvSeries calculate cleanly', () => {
  const bars = makeIntradayBars(50, 500, 1.0);
  const vwap = computeSessionVwapSeries(bars);
  assert.equal(vwap.length, 50);
  assert.ok(vwap[49] !== null && vwap[49]! > 500);

  const pivots = computeDailyPivotsAndCpr(bars);
  assert.ok(pivots !== null);
  assert.ok(pivots.tc >= pivots.bc);
  assert.ok(pivots.r1 > pivots.pivot && pivots.s1 < pivots.pivot);

  const obv = computeObvSeries(bars);
  assert.ok(obv[49] > 0);
});

test('detectReversalCandle identifies Shooting Star and Hammer patterns', () => {
  const topBars: OhlcvBar[] = [
    { open: 100, high: 102, low: 99, close: 101 },
    { open: 101, high: 103, low: 100.5, close: 102.5 },
    { open: 102.5, high: 108, low: 101.8, close: 102.0 },
  ];
  assert.equal(detectReversalCandle(topBars, 'TOP').matched, true);

  const botBars: OhlcvBar[] = [
    { open: 100, high: 101, low: 98, close: 99 },
    { open: 99, high: 99.5, low: 97, close: 97.5 },
    { open: 97.5, high: 98.2, low: 92, close: 98.0 },
  ];
  assert.equal(detectReversalCandle(botBars, 'BOTTOM').matched, true);
});

test('INTRADAY 7-star enforces gate and applies expiry-day penalty cleanly', () => {
  const bars = makeIntradayBars(60, 1000, 0.8);
  const res = evaluateHm7StarSetup({
    style: 'INTRADAY',
    gateMode: 'STRICT_50',
    mainBars: bars,
    isExpiryDay: true,
  });

  assert.equal(res.style, 'INTRADAY');
  assert.equal(res.stars.length, 7);
  assert.equal(res.minStarsToAct, 5);
  assert.ok(res.penalties.some((p) => p.code === 'EXPIRY_DAY'));
});

test('SWING 7-star scores 7 stars and applies RS leader/earnings penalties', () => {
  const up = makeIntradayBars(40, 200, 1.5);
  const roll = makeIntradayBars(3, up[up.length - 1].close, -3.0);
  const bars = [...up, ...roll].map((b, i) => ({ ...b, time: 1700000000 + i * 86400 }));

  const res = evaluateHm7StarSetup({
    style: 'SWING',
    mainBars: bars,
    htfBars: bars,
    deliveryPct: 62,
    rsOutperforming: true,
    earningsImminent: true,
  });

  assert.equal(res.style, 'SWING');
  assert.equal(res.stars.length, 7);
  assert.equal(res.direction, 'TOP');
  assert.ok(res.penalties.some((p) => p.code === 'EARNINGS_IMMINENT'));
});

test('INVESTMENT 7-star integrates real 10Y valuation percentiles, BEER, breadth, VIX, and FRED macro cycle', () => {
  const down = makeIntradayBars(45, 500, -4.0);
  const rebound = makeIntradayBars(3, down[down.length - 1].close, 0.8);
  const bars = [...down, ...rebound].map((b, i) => ({ ...b, time: 1600000000 + i * 2592000 }));

  const res = evaluateHm7StarSetup({
    style: 'INVESTMENT',
    mainBars: bars,
    realValuation: {
      ticker: 'HDFCBANK',
      sampleMonths: 60,
      source: 'REAL_BACKFILL',
      pePercentile: 12,
      pbPercentile: 15,
      eyPercentile: 88,
      peMedian: 22,
      pbMedian: 3.1,
      latestMonthKey: '2026-12',
      available: true,
    },
    beerRatio: 0.85,
    above200DmaPct: 24,
    indiaVix: 24.5,
    fiiStance: 'DEFENSIVE_BEARISH',
    earningsGrowthPct: 16,
    macroCycle: {
      india10yYieldPct: 6.65,
      india10yDelta12mBps: -55,
      india10yAsOf: '2026-11-01',
      indiaPolicyRatePct: 6.0,
      indiaPolicyDelta12mBps: -50,
      indiaPolicyAsOf: '2026-11-01',
      rateCycle: 'EASING',
      rateCycleSource: 'FRED_PUBLIC',
      us10yYieldPct: 4.1,
      niftyPrice: 24000,
      niftyLongMa: 24500,
      niftyMaWeeksUsed: 200,
      niftyDistFromMaPct: -2.04,
      generatedAtIso: '2026-12-19T00:00:00.000Z',
    },
  });

  assert.equal(res.style, 'INVESTMENT');
  assert.equal(res.activeStarsDenominator, 7);
  assert.equal(res.stars[3].passed, true, 'Expected real valuation star #4 to pass at 12th percentile');
  assert.equal(res.stars[4].passed, true, 'Expected breadth star #5 to pass at 24% > 200DMA');
  assert.equal(res.stars[5].passed, true, 'Expected VIX/FII sentiment star #6 to pass');
  assert.equal(res.stars[6].passed, true, 'Expected macro easing + EPS growth + Nifty<200W star #7 to pass');
});

test('INVESTMENT 7-star marks Star #4 N/A cleanly when real valuation history < 24 months', () => {
  const bars = makeIntradayBars(45, 500, -1.0).map((b, i) => ({ ...b, time: 1600000000 + i * 2592000 }));
  const res = evaluateHm7StarSetup({
    style: 'INVESTMENT',
    mainBars: bars,
    realValuation: {
      ticker: 'NEWIPO',
      sampleMonths: 8,
      source: 'INSUFFICIENT_HISTORY',
      pePercentile: null,
      pbPercentile: null,
      eyPercentile: null,
      peMedian: null,
      pbMedian: null,
      latestMonthKey: '2026-12',
      available: false,
    },
  });

  assert.equal(res.stars[3].na, true);
  assert.equal(res.stars[4].na, true);
  assert.equal(res.stars[5].na, true);
  assert.equal(res.stars[6].na, true);
  assert.equal(res.activeStarsDenominator, 3);
});
