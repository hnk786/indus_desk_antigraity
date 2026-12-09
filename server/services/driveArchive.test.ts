import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeedDataset } from '../../src/data/seedDataset.ts';
import {
  buildInitialArchiveVaultStore,
  compressArchiveBundle,
  computeCutoffDateIso,
  computeRestoredArchiveExpiryIso,
  decompressArchiveBundle,
  executeArchiveSweep,
  filterExpiredRestoredArchives,
  getArchiveVaultStatusSnapshot,
  groupRecordsByMonthBucket,
  partitionRecordsByAge,
  restoreArchiveManifest,
  type ArchivableRecord,
  type ArchiveBundlePayload,
} from './driveArchive.ts';

test('partitionRecordsByAge strictly separates records older than 365 days from active records', () => {
  const cutoff = computeCutoffDateIso('2026-11-27T00:00:00.000Z', 365);
  assert.equal(cutoff, '2025-11-27');

  const records: ArchivableRecord[] = [
    { id: 'old1', collection: 'historical_ohlcv', dateIso: '2025-10-15', summary: 'old', payload: {} },
    { id: 'edge', collection: 'historical_ohlcv', dateIso: '2025-11-27', summary: 'edge active', payload: {} },
    { id: 'new1', collection: 'market_news', dateIso: '2026-08-01', summary: 'new', payload: {} },
  ];
  const { expired, active } = partitionRecordsByAge(records, cutoff);
  assert.deepEqual(expired.map((r) => r.id), ['old1']);
  assert.deepEqual(active.map((r) => r.id), ['edge', 'new1']);
});

test('compressArchiveBundle & decompressArchiveBundle verify SHA-256 integrity and detect tampering', () => {
  const bundle: ArchiveBundlePayload = {
    schemaVersion: '1.0',
    app: 'indus-equity-desk',
    monthBucket: '2025-09',
    dateRange: '2025-09-01 to 2025-09-30',
    createdAtIso: '2026-11-27T00:00:00.000Z',
    retentionCutoffIso: '2025-11-27',
    collectionsSwept: ['historical_ohlcv'],
    recordCount: 1,
    records: [
      {
        id: 'rec_1',
        collection: 'historical_ohlcv',
        dateIso: '2025-09-12',
        ticker: 'RELIANCE',
        summary: 'RELIANCE EOD close',
        payload: { close: 1320.5 },
      },
    ],
  };

  const compressed = compressArchiveBundle(bundle);
  assert.ok(compressed.byteSize > 0);
  assert.equal(compressed.checksum.length, 64);

  const verified = decompressArchiveBundle(compressed.gzBuffer, compressed.checksum);
  assert.equal(verified.checksumVerified, true);
  assert.equal(verified.bundle.recordCount, 1);
  assert.equal(verified.bundle.records[0].ticker, 'RELIANCE');

  const tampered = decompressArchiveBundle(compressed.gzBuffer, '0'.repeat(64));
  assert.equal(tampered.checksumVerified, false);
});

test('groupRecordsByMonthBucket groups records cleanly by YYYY-MM', () => {
  const map = groupRecordsByMonthBucket([
    { id: '1', collection: 'market_news', dateIso: '2025-08-03', summary: 'a', payload: {} },
    { id: '2', collection: 'market_news', dateIso: '2025-08-29', summary: 'b', payload: {} },
    { id: '3', collection: 'generated_posts', dateIso: '2025-09-04', summary: 'c', payload: {} },
  ]);
  assert.equal(map.get('2025-08')?.length, 2);
  assert.equal(map.get('2025-09')?.length, 1);
});

test('filterExpiredRestoredArchives auto-purges entries past 7-day TTL', () => {
  const restoredAt = '2026-11-01T00:00:00.000Z';
  const expiresAt = computeRestoredArchiveExpiryIso(restoredAt, 7);
  assert.equal(expiresAt, '2026-11-08T00:00:00.000Z');

  const res = filterExpiredRestoredArchives(
    [
      {
        id: 'expired_1',
        manifestId: 'm1',
        fileName: '2025-05.json.gz',
        dateRange: '2025-05-01 to 2025-05-31',
        recordCount: 10,
        collectionsRestored: ['historical_ohlcv'],
        restoredAtIso: restoredAt,
        expiresAtIso: expiresAt,
        checksumVerified: true,
        sampleRecords: [],
      },
      {
        id: 'active_1',
        manifestId: 'm2',
        fileName: '2025-06.json.gz',
        dateRange: '2025-06-01 to 2025-06-30',
        recordCount: 5,
        collectionsRestored: ['market_news'],
        restoredAtIso: '2026-11-25T00:00:00.000Z',
        expiresAtIso: '2026-12-02T00:00:00.000Z',
        checksumVerified: true,
        sampleRecords: [],
      },
    ],
    '2026-11-27T00:00:00.000Z'
  );
  assert.equal(res.purgedCount, 1);
  assert.deepEqual(res.active.map((r) => r.id), ['active_1']);
});

test('executeArchiveSweep + restoreArchiveManifest purges >365d records and restores with 7-day TTL', async () => {
  const dataset = buildSeedDataset();
  const store = buildInitialArchiveVaultStore(dataset);
  const before = getArchiveVaultStatusSnapshot(store);
  const expiredBefore = before.collections.reduce((a, c) => a + c.expiredRecordsOver365d, 0);
  assert.ok(expiredBefore > 0, 'Initial store should contain >365d records to sweep');

  const sweepRes = await executeArchiveSweep(store, { mode: 'local' });
  assert.equal(sweepRes.ok, true);
  assert.equal(sweepRes.sweptRecordCount, expiredBefore);
  assert.equal(sweepRes.purgedRecordCount, expiredBefore);
  assert.ok(sweepRes.createdManifests.length >= 1);

  const afterExpired = sweepRes.status.collections.reduce((a, c) => a + c.expiredRecordsOver365d, 0);
  assert.equal(afterExpired, 0, 'All >365d records must be purged from active store after sweep');

  const firstManifest = sweepRes.createdManifests[0];
  const restoreRes = await restoreArchiveManifest(store, firstManifest.id);
  assert.equal(restoreRes.restored.checksumVerified, true);
  assert.equal(restoreRes.restored.recordCount, firstManifest.recordCount);
  assert.ok(Date.parse(restoreRes.restored.expiresAtIso) > Date.now() + 6 * 86_400_000);
});
