import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getHmScanRowsForConfig,
  resetHmScanCacheDbForTests,
  upsertHmScanRows,
} from './hilegaScanCacheDb.ts';

test('hilegaScanCacheDb persists scan rows by config and filters tickers cleanly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-scan-cache-test-'));
  const dbPath = path.join(dir, 'hm_scans.db');
  try {
    resetHmScanCacheDbForTests();
    const now = Date.now();
    upsertHmScanRows(
      [
        {
          ticker: 'TCS',
          timeframe: '1d',
          htfTf: '1w',
          mode: 'STATE_MACHINE',
          style: 'SWING',
          gateMode: 'STRICT_50',
          row: { ticker: 'TCS', score: 78, signal: 'BUY_ENTRY' },
          scannedAtMs: now,
          expiresAtMs: now + 60_000,
          lastBarTs: 1_700_000_000_000,
          dataSource: 'FYERS',
        },
        {
          ticker: 'INFY',
          timeframe: '1d',
          htfTf: '1w',
          mode: 'STATE_MACHINE',
          style: 'SWING',
          gateMode: 'STRICT_50',
          row: { ticker: 'INFY', score: 62, signal: 'NEUTRAL' },
          scannedAtMs: now - 5_000,
          expiresAtMs: now - 1_000, // stale
          lastBarTs: 1_699_900_000_000,
          dataSource: 'UPSTOX',
        },
      ],
      dbPath
    );

    // Close and re-open to prove disk persistence
    resetHmScanCacheDbForTests();

    const all = getHmScanRowsForConfig<{ ticker: string; score: number; signal: string }>({
      timeframe: '1d',
      htfTf: '1w',
      mode: 'STATE_MACHINE',
      style: 'SWING',
      gateMode: 'STRICT_50',
      customPath: dbPath,
    });
    assert.equal(all.size, 2);
    assert.equal(all.get('TCS')?.row.score, 78);
    assert.equal(all.get('INFY')?.row.score, 62);
    assert.ok((all.get('INFY')?.expiresAtMs ?? 0) < now);

    const subset = getHmScanRowsForConfig<{ ticker: string }>({
      timeframe: '1d',
      htfTf: '1w',
      mode: 'STATE_MACHINE',
      style: 'SWING',
      gateMode: 'STRICT_50',
      tickers: ['TCS'],
      customPath: dbPath,
    });
    assert.equal(subset.size, 1);
    assert.equal(subset.has('TCS'), true);
    assert.equal(subset.has('INFY'), false);
  } finally {
    resetHmScanCacheDbForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
