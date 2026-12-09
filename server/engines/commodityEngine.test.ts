import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInstitutionalCommoditiesDataset,
  buildRebasedCommoditySeries,
  classifyCommodityTrendSignal,
  compute52WeekPositionPct,
  getCommodityMarginImpactPanel,
  getStockCommodityExposures,
} from './commodityEngine.ts';
import { buildSeedDataset } from '../../src/data/seedDataset.ts';

test('buildInstitutionalCommoditiesDataset returns all 10 anchored commodities with 90-day history arrays', () => {
  const commodities = buildInstitutionalCommoditiesDataset();
  assert.equal(commodities.length, 10);

  const byId = new Map(commodities.map((c) => [c.id, c]));
  assert.equal(byId.get('brent_crude')?.lastValue, 90.7);
  assert.equal(byId.get('mcx_gold')?.lastValue, 122250);
  assert.equal(byId.get('silver')?.lastValue, 41.5);
  assert.match(byId.get('silver')?.secondaryQuote ?? '', /1,46,990/);
  assert.equal(byId.get('lme_zinc')?.lastValue, 3520);
  assert.equal(byId.get('usd_inr')?.lastValue, 92.52);

  for (const c of commodities) {
    assert.ok(c.category, `Missing category for ${c.id}`);
    assert.ok(c.trendSignal, `Missing trendSignal for ${c.id}`);
    assert.equal(c.history90d?.length, 90, `Expected 90 daily points for ${c.id}`);
    assert.equal(c.history90d?.[89]?.close, c.lastValue, `Last 90d point must match spot for ${c.id}`);
    assert.ok((c.history1y?.length ?? 0) >= 60, `Expected 1Y history series for ${c.id}`);
    assert.ok((c.marginSensitivities?.length ?? 0) >= 3, `Expected mapped stocks for ${c.id}`);
  }
});

test('classifyCommodityTrendSignal and compute52WeekPositionPct map breakout, rangebound, and cost relief accurately', () => {
  assert.equal(
    classifyCommodityTrendSignal({
      spot: 3520,
      low52w: 2680,
      high52w: 3565,
      change1mPct: 8.95,
      changeYtdPct: 24.2,
    }),
    'BULLISH BREAKOUT'
  );
  assert.equal(
    classifyCommodityTrendSignal({
      spot: 90.7,
      low52w: 76.4,
      high52w: 104.8,
      change1mPct: -7.85,
      changeYtdPct: -6.4,
    }),
    'COST RELIEF'
  );
  assert.equal(
    classifyCommodityTrendSignal({
      spot: 3.42,
      low52w: 2.34,
      high52w: 4.18,
      change1mPct: 1.79,
      changeYtdPct: 4.27,
    }),
    'RANGEBOUND'
  );

  assert.equal(compute52WeekPositionPct(100, 80, 120), 50);
  assert.equal(compute52WeekPositionPct(130, 80, 120), 100);
});

test('buildRebasedCommoditySeries normalizes up to 3 commodities to 100 across 1M, 3M, 6M, and 1Y', () => {
  const commodities = buildInstitutionalCommoditiesDataset();
  const ids = ['lme_zinc', 'brent_crude', 'usd_inr', 'mcx_gold'];

  for (const tf of ['1M', '3M', '6M', '1Y'] as const) {
    const series = buildRebasedCommoditySeries(commodities, ids, tf);
    assert.ok(series.length >= 25, `Expected points for ${tf}`);
    assert.equal(series[0].lme_zinc, 100);
    assert.equal(series[0].brent_crude, 100);
    assert.equal(series[0].usd_inr, 100);
    // Capped at max 3 simultaneous overlays
    assert.equal(series[0].mcx_gold, undefined);
  }
});

test('every single one of the 24 seeded Nifty 500 stocks has 1-2 primary commodity/FX margin exposures mapped', () => {
  const dataset = buildSeedDataset();
  const validTickers = new Set(dataset.stocks.map((s) => s.ticker));

  for (const c of dataset.commoditiesExtended) {
    const panel = getCommodityMarginImpactPanel(c, dataset.stocks);
    for (const row of [...panel.beneficiaries, ...panel.headwinds]) {
      assert.ok(validTickers.has(row.ticker), `Unknown ticker ${row.ticker} in ${c.id}`);
    }
  }

  for (const stock of dataset.stocks) {
    const exposures = getStockCommodityExposures(stock.ticker, dataset.commoditiesExtended, 2);
    assert.ok(
      exposures.length >= 1 && exposures.length <= 2,
      `Expected 1-2 primary commodity exposures for ${stock.ticker}, got ${exposures.length}`
    );
  }
});
