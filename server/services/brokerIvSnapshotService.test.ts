import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AltronOptionStatsDb } from '../db/altronOptionStatsDb.ts';
import { extractAtmBrokerIvSnapshot } from './brokerIvSnapshotService.ts';

test('extractAtmBrokerIvSnapshot selects ATM strike, normalizes IV scale, and computes PCR', () => {
  const snap = extractAtmBrokerIvSnapshot({
    ticker: 'TCS',
    tradeDateIst: '2026-12-28',
    expiryDateIst: '2027-01-28',
    spotPrice: 4012,
    sourceLabel: 'Upstox v2 Live Option Chain & Greeks',
    rows: [
      { strike: 3900, ceOi: 1000, peOi: 2500, ceIv: 28.0, peIv: 30.0 },
      { strike: 4000, ceOi: 3000, peOi: 4500, ceIv: 22.4, peIv: 24.6, ceLtp: 145, peLtp: 120, ceDelta: 0.52, peDelta: -0.48 },
      { strike: 4100, ceOi: 5000, peOi: 2000, ceIv: 20.1, peIv: 21.5 },
    ],
  });
  assert.ok(snap);
  assert.equal(snap.atmStrike, 4000);
  assert.equal(snap.atmCeIv, 22.4);
  assert.equal(snap.atmPeIv, 24.6);
  assert.equal(snap.atmAvgIv, 23.5);
  assert.equal(snap.totalCeOi, 9000);
  assert.equal(snap.totalPeOi, 9000);
  assert.equal(snap.pcrOi, 1);

  // Decimal IV input (e.g. 0.245) normalizes cleanly to 24.5%
  const dec = extractAtmBrokerIvSnapshot({
    ticker: 'INFY',
    tradeDateIst: '2026-12-28',
    expiryDateIst: '2027-01-28',
    spotPrice: 1500,
    sourceLabel: 'UPSTOX',
    rows: [{ strike: 1500, ceIv: 0.245, peIv: 0.265 }],
  });
  assert.ok(dec);
  assert.equal(dec.atmAvgIv, 25.5);
});

test('AltronOptionStatsDb persists, deduplicates, and queries broker_iv_snapshots history', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 've-biv-'));
  const dbPath = path.join(tmpDir, 'test_altron.db');
  const db = new AltronOptionStatsDb(dbPath);
  try {
    const s1 = extractAtmBrokerIvSnapshot({
      ticker: 'RELIANCE',
      tradeDateIst: '2026-12-24',
      expiryDateIst: '2027-01-28',
      spotPrice: 1250,
      sourceLabel: 'UPSTOX',
      rows: [{ strike: 1250, ceIv: 21.0, peIv: 23.0, ceOi: 1000, peOi: 1200 }],
    })!;
    const s2 = extractAtmBrokerIvSnapshot({
      ticker: 'RELIANCE',
      tradeDateIst: '2026-12-28',
      expiryDateIst: '2027-01-28',
      spotPrice: 1265,
      sourceLabel: 'UPSTOX',
      rows: [{ strike: 1260, ceIv: 24.0, peIv: 26.0, ceOi: 1500, peOi: 1800 }],
    })!;
    db.upsertBrokerIvSnapshot(s1);
    db.upsertBrokerIvSnapshot(s2);
    // Upsert same date/expiry replaces cleanly
    db.upsertBrokerIvSnapshot({ ...s2, atmAvgIv: 25.4 });

    const counts = db.countBrokerIvSnapshots();
    assert.equal(counts.totalRows, 2);
    assert.equal(counts.uniqueTickers, 1);
    assert.equal(counts.latestDateIst, '2026-12-28');

    const latest = db.listLatestBrokerIvSnapshots();
    assert.equal(latest.length, 1);
    assert.equal(latest[0].atmAvgIv, 25.4);
    assert.equal(latest[0].obsCount, 2);

    const hist = db.listBrokerIvHistory('RELIANCE');
    assert.equal(hist.length, 2);
    assert.equal(hist[0].tradeDateIst, '2026-12-24');
    assert.equal(hist[1].tradeDateIst, '2026-12-28');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
