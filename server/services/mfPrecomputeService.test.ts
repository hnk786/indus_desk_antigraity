import test from 'node:test';
import assert from 'node:assert/strict';
import { getPrecomputedMfMaster, MF_BI_MONTHLY_TTL_MS } from './mfPrecomputeService.ts';

test('MF bi-monthly TTL is 15 days', () => {
  assert.equal(MF_BI_MONTHLY_TTL_MS, 15 * 24 * 60 * 60 * 1000);
});

test('getPrecomputedMfMaster builds and caches rated schemes and categoryAverages', async () => {
  const first = await getPrecomputedMfMaster({ forceRefresh: false });
  assert.ok(first.schemes.length > 100, `Expected >100 RupeeVest schemes, got ${first.schemes.length}`);
  assert.ok(Object.keys(first.categoryAverages).length > 0, 'Expected non-empty categoryAverages');
  assert.ok(first.lastSyncedIso.length > 0);
  assert.ok(first.nextSyncDueIso.length > 0);

  const second = await getPrecomputedMfMaster({ forceRefresh: false });
  assert.equal(second.cacheHit, true, 'Expected second read to hit 15-day precomputed cache');
  assert.equal(second.schemes.length, first.schemes.length);
});
