import test from 'node:test';
import assert from 'node:assert/strict';
import { getPrecomputedMfMaster, MF_BI_MONTHLY_TTL_MS } from './mfPrecomputeService.ts';
import { fetchRupeevestManagerFlows } from './rupeevestService.ts';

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
