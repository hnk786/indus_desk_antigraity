import test from 'node:test';
import assert from 'node:assert/strict';
import { getPrecomputedMfMaster, MF_BI_MONTHLY_TTL_MS } from './mfPrecomputeService.ts';
import {
  computeAggregatedDebtHoldings,
  fetchRupeevestManagerFlows,
  mapRupeevestClassification,
  transformScreenerRow,
} from './rupeevestService.ts';

test('MF bi-monthly TTL is 15 days', () => {
  assert.equal(MF_BI_MONTHLY_TTL_MS, 15 * 24 * 60 * 60 * 1000);
});

test('getPrecomputedMfMaster builds and caches rated schemes, stockMfOwnership (>=400), and top holdings', async () => {
  const first = await getPrecomputedMfMaster({ forceRefresh: true });
  assert.ok(first.schemes.length > 100, `Expected >100 RupeeVest schemes, got ${first.schemes.length}`);
  assert.ok(Object.keys(first.categoryAverages).length > 0, 'Expected non-empty categoryAverages');
  assert.ok(
    Object.keys(first.stockMfOwnership).length >= 400,
    `Expected >=400 precomputed stockMfOwnership entries, got ${Object.keys(first.stockMfOwnership).length}`
  );
  const hydratedSchemes = first.schemes.filter((s) => s.holdings4m.length > 0);
  assert.ok(
    hydratedSchemes.length >= 50,
    `Expected >=50 precomputed schemes with holdings4m, got ${hydratedSchemes.length}`
  );
  assert.ok(first.lastSyncedIso.length > 0);
  assert.ok(first.nextSyncDueIso.length > 0);

  const second = await getPrecomputedMfMaster({ forceRefresh: false });
  assert.equal(second.cacheHit, true, 'Expected second read to hit 15-day precomputed cache');
  assert.equal(second.schemes.length, first.schemes.length);
});

test('fetchRupeevestManagerFlows loads attracting and sellingPressure stocks from cache', async () => {
  const flows = await fetchRupeevestManagerFlows(false);
  assert.ok(flows.attracting.length >= 500, `Expected >=500 attracting stocks, got ${flows.attracting.length}`);
  assert.ok(
    flows.sellingPressure.length >= 400,
    `Expected >=400 sellingPressure stocks, got ${flows.sellingPressure.length}`
  );
  assert.ok(flows.sectorNetSummary.length > 0, 'Expected non-empty sectorNetSummary');
});

test('mapRupeevestClassification maps Hybrid : Long - Short to dedicated SIF category', () => {
  const res = mapRupeevestClassification('Hybrid : Long - Short');
  assert.deepEqual(res, { assetClass: 'Hybrid', category: 'Long - Short (SIF)' });
});

test('transformScreenerRow parses 2Y return, avgMarketCapCr, avgMaturityYrs, fundType, and isSif', () => {
  const row = transformScreenerRow({
    schemecode: 99999,
    s_name: 'SBI Magnum SIF Long Short Fund(G)',
    fund_house: 'SBI Magnum SIF',
    classification: 'Hybrid : Long - Short',
    navrs: 10.5,
    aumtotal: 1200,
    expenceratio: 0.75,
    returns_1year: 14.2,
    returns_2year: 11.4,
    ytd_returns: 6.1,
    ppmcap: '185400.5',
    avg_maturity: 2.35,
    type_code: 2,
    rupeevest_rating: 'Unrated',
  });
  assert.ok(row);
  assert.equal(row.category, 'Long - Short (SIF)');
  assert.equal(row.isSif, true);
  assert.equal(row.fundType, 'Closed Ended');
  assert.equal(row.return2yPct, 11.4);
  assert.equal(row.ytdReturnPct, 6.1);
  assert.equal(row.avgMarketCapCr, 185400.5);
  assert.equal(row.avgMaturityYrs, 2.35);
});

test('computeAggregatedDebtHoldings aggregates debt, misc, and cash buckets across schemes', () => {
  const dummy = transformScreenerRow({
    schemecode: 11111,
    s_name: 'Test Hybrid Fund',
    fund_house: 'Test AMC',
    classification: 'Hybrid : Aggressive Hybrid',
    navrs: 100,
    aumtotal: 1000,
    expenceratio: 1.0,
    returns_1year: 10,
  });
  assert.ok(dummy);
  dummy.disclosureMonths = ['Aug-26', 'Sep-26', 'Oct-26', 'Nov-26'];
  dummy.monthwiseAumCr = [900, 950, 980, 1000];
  dummy.debtHoldings4m = [{ fincode: 1, instrument: '7.18% GOI 2033', bucket: 'DEBT', months: [2, 2, 3, 5] }];
  dummy.miscHoldings4m = [{ fincode: 2, instrument: 'Pref Shares', bucket: 'MISC', months: [0, 0, 1, 1] }];
  dummy.cashHoldings4m = [{ fincode: 3, instrument: 'Reverse Repo', bucket: 'CASH', months: [1, 1, 2, 4] }];
  const agg = computeAggregatedDebtHoldings([dummy]);
  assert.equal(agg.disclosureMonth, 'Nov-26');
  assert.equal(agg.schemeCountScanned, 1);
  assert.equal(agg.totalDebtCr, 50);
  assert.equal(agg.totalMiscCr, 10);
  assert.equal(agg.totalCashCr, 40);
  assert.equal(agg.debtItems[0]?.delta1mCr, 20.6);
});
