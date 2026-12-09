import assert from 'node:assert/strict';
import test from 'node:test';
import { runFactorBacktest } from './backtestEngine';
import { buildSeedDataset } from '../../src/data/seedDataset';
import type { BacktestRankingFactor } from '../../src/types/market';

const dataset = buildSeedDataset();

test('runFactorBacktest produces exact 1Y / 3Y / 5Y monthly series rebased to 100', () => {
  const res5y = runFactorBacktest(dataset.stocks, {
    universe: 'NIFTY_500',
    rebalance: 'MONTHLY',
    topN: 15,
    rankingFactor: 'COMPOSITE_VGM',
    above200DmaFilter: true,
    horizon: '5Y',
  });
  assert.equal(res5y.series.length, 61);
  assert.equal(res5y.series[0].strategyNav, 100);
  assert.equal(res5y.series[0].benchmarkNav, 100);
  assert.equal(res5y.metrics.rebalanceCount, 60);

  const res3y = runFactorBacktest(dataset.stocks, {
    universe: 'NIFTY_500',
    rebalance: 'QUARTERLY',
    topN: 12,
    rankingFactor: 'VALUE',
    above200DmaFilter: false,
    horizon: '3Y',
  });
  assert.equal(res3y.series.length, 37);
  assert.equal(res3y.metrics.rebalanceCount, 12);

  const res1y = runFactorBacktest(dataset.stocks, {
    universe: 'NIFTY_500',
    rebalance: 'MONTHLY',
    topN: 10,
    rankingFactor: 'MOMENTUM',
    above200DmaFilter: true,
    horizon: '1Y',
  });
  assert.equal(res1y.series.length, 13);
});

test('all 5 ranking factors run cleanly and produce distinct risk/return metrics', () => {
  const factors: BacktestRankingFactor[] = [
    'COMPOSITE_VGM',
    'VALUE',
    'GROWTH',
    'MOMENTUM',
    'PIOTROSKI_7',
  ];
  const cagrs = new Set<number>();

  for (const factor of factors) {
    const out = runFactorBacktest(dataset.stocks, {
      universe: 'NIFTY_500',
      rebalance: 'MONTHLY',
      topN: 15,
      rankingFactor: factor,
      above200DmaFilter: false,
      horizon: '5Y',
    });
    assert.ok(Number.isFinite(out.metrics.strategyCagrPct));
    assert.ok(out.metrics.maxDrawdownPct < 0);
    assert.ok(out.metrics.winRatePct >= 40 && out.metrics.winRatePct <= 100);
    assert.ok(out.currentConstituents.length > 0);
    const wtSum = out.currentConstituents.reduce((s, c) => s + c.weightPct, 0);
    assert.ok(Math.abs(wtSum - 100) < 1.5, `Expected weights ~100%, got ${wtSum}`);
    cagrs.add(out.metrics.strategyCagrPct);
  }

  assert.equal(cagrs.size, 5, 'Each factor should yield a distinct 5Y CAGR');
});

test('Above 200-DMA trend filter activates cash shield and reduces max drawdown', () => {
  const unhedged = runFactorBacktest(dataset.stocks, {
    universe: 'NIFTY_500',
    rebalance: 'MONTHLY',
    topN: 15,
    rankingFactor: 'MOMENTUM',
    above200DmaFilter: false,
    horizon: '5Y',
  });

  const hedged = runFactorBacktest(dataset.stocks, {
    universe: 'NIFTY_500',
    rebalance: 'MONTHLY',
    topN: 15,
    rankingFactor: 'MOMENTUM',
    above200DmaFilter: true,
    horizon: '5Y',
  });

  const cashMonths = hedged.series.filter((p) => p.inCashRegime).length;
  assert.ok(cashMonths > 0, '200-DMA filter should engage cash shield during drawdown regimes');
  assert.ok(
    hedged.metrics.maxDrawdownPct > unhedged.metrics.maxDrawdownPct,
    `Expected smaller drawdown with 200-DMA shield (${hedged.metrics.maxDrawdownPct}%) vs unhedged (${unhedged.metrics.maxDrawdownPct}%)`
  );
});
