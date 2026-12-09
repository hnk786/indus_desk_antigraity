import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBasketRelativePerformanceFromSeries,
  normalizeBasketWeights,
  type HistoricalCloseSeries,
} from './basketEngine.ts';

test('normalizeBasketWeights normalizes arbitrary custom weights cleanly to 100%', () => {
  const res = normalizeBasketWeights([
    { ticker: 'TCS', weightPct: 60 },
    { ticker: 'INFY', weightPct: 20 },
    { ticker: 'HCLTECH', weightPct: 20 },
  ]);
  assert.equal(res.length, 3);
  assert.equal(res[0].weightPct, 60);
  assert.equal(res[1].weightPct, 20);
  const sum = res.reduce((a, b) => a + b.weight, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test('computeBasketRelativePerformanceFromSeries computes exact equal-weight gross alpha vs Nifty 50', () => {
  const dates = ['2026-01-01', '2026-01-15', '2026-02-01', '2026-02-15', '2026-03-01'];
  const niftySeries: HistoricalCloseSeries = {
    dates,
    closes: [25000, 25250, 25500, 25750, 26000], // +4.00%
  };
  const stockSeriesByTicker = new Map<string, HistoricalCloseSeries>([
    ['ALPHA', { dates, closes: [100, 105, 110, 115, 120] }], // +20.00%
    ['BETA', { dates, closes: [200, 204, 208, 212, 220] }], // +10.00%
  ]);

  const gross = computeBasketRelativePerformanceFromSeries({
    constituents: [
      { ticker: 'ALPHA', weightPct: 50 },
      { ticker: 'BETA', weightPct: 50 },
    ],
    stockSeriesByTicker,
    niftySeries,
    horizon: '3M',
    costMode: 'GROSS',
    rebalanceMode: 'BUY_AND_HOLD',
  });

  // Equal weight 50% of +20% + 50% of +10% = +15.00%; Nifty = +4.00%; Active Alpha = +11.00%
  assert.equal(gross.metrics.basketReturnPct, 15);
  assert.equal(gross.metrics.niftyReturnPct, 4);
  assert.equal(gross.metrics.activeAlphaPct, 11);
  assert.equal(gross.metrics.estimatedCostDragPct, 0);
  assert.equal(gross.series.length, 5);
  assert.equal(gross.series[0].basketValue, 100);
  assert.equal(gross.series[0].niftyValue, 100);
  assert.equal(gross.series[4].basketValue, 115);
  assert.equal(gross.series[4].niftyValue, 104);
  assert.equal(gross.attribution.length, 2);
  assert.equal(gross.attribution[0].ticker, 'ALPHA');
  assert.equal(gross.attribution[0].contributionPct, 10);
  assert.equal(gross.attribution[1].contributionPct, 5);
});

test('computeBasketRelativePerformanceFromSeries applies 25 bps NSE delivery costs and monthly rebalancing', () => {
  const dates = ['2026-01-10', '2026-01-25', '2026-02-02', '2026-02-20', '2026-03-03'];
  const niftySeries: HistoricalCloseSeries = {
    dates,
    closes: [25000, 25100, 25050, 25400, 25500],
  };
  const stockSeriesByTicker = new Map<string, HistoricalCloseSeries>([
    ['FAST', { dates, closes: [100, 120, 130, 125, 140] }],
    ['STEADY', { dates, closes: [100, 100, 101, 102, 103] }],
  ]);

  const gross = computeBasketRelativePerformanceFromSeries({
    constituents: [
      { ticker: 'FAST', weightPct: 50 },
      { ticker: 'STEADY', weightPct: 50 },
    ],
    stockSeriesByTicker,
    niftySeries,
    horizon: '3M',
    costMode: 'GROSS',
    rebalanceMode: 'MONTHLY_REBALANCE',
  });

  const net = computeBasketRelativePerformanceFromSeries({
    constituents: [
      { ticker: 'FAST', weightPct: 50 },
      { ticker: 'STEADY', weightPct: 50 },
    ],
    stockSeriesByTicker,
    niftySeries,
    horizon: '3M',
    costMode: 'NET_NSE_25BPS',
    rebalanceMode: 'MONTHLY_REBALANCE',
  });

  // Two month transitions (Jan->Feb, Feb->Mar) => 2 rebalances
  assert.equal(gross.metrics.rebalanceCount, 2);
  assert.equal(net.metrics.rebalanceCount, 2);
  assert.ok(net.metrics.estimatedCostDragPct >= 0.25, 'Net cost drag must include >= 25 bps round-trip');
  assert.ok(
    net.metrics.basketReturnPct < gross.metrics.basketReturnPct,
    'Net return after NSE delivery/STT costs must be strictly lower than gross return'
  );
  assert.ok(net.metrics.maxDrawdownPct <= 0);
});
