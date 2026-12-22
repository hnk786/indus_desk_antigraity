import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  applyLiveEdgeToBars,
  computeDeltaFetchPlan,
  getWarehouseSeries,
  getWarehouseStats,
  resetOhlcvWarehouseDbForTests,
  upsertOhlcvBars,
} from './ohlcvWarehouseDb.ts';

function tmpDbPath(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ohlcv-wh-'));
  return path.join(dir, `${name}.db`);
}

test('ohlcvWarehouseDb persists candles across close/reopen and computes DELTA sync cleanly', () => {
  const dbPath = tmpDbPath('persist');
  const day = 86_400_000;
  const baseTs = Date.UTC(2026, 9, 1, 3, 45, 0);
  const bars = Array.from({ length: 80 }, (_, i) => ({
    timestamp: baseTs + i * day,
    open: 100 + i,
    high: 105 + i,
    low: 98 + i,
    close: 102 + i,
    volume: 10000 + i * 100,
  }));

  upsertOhlcvBars({
    symbol: 'NSE:RELIANCE-EQ',
    interval: '1d',
    bars,
    source: 'FYERS_LIVE',
    lastSyncMs: baseTs + 79 * day + 10_000,
    customPath: dbPath,
  });

  // Ensure delayed Yahoo writes do NOT overwrite FYERS_LIVE bars
  upsertOhlcvBars({
    symbol: 'RELIANCE',
    interval: '1d',
    bars: [{ timestamp: bars[79].timestamp, open: 1, high: 2, low: 1, close: 1, volume: 0 }],
    source: 'YAHOO_DELAYED',
    customPath: dbPath,
  });

  // Reopen from disk
  resetOhlcvWarehouseDbForTests();
  const loaded = getWarehouseSeries({ symbol: 'RELIANCE', interval: '1d', customPath: dbPath });
  assert.equal(loaded.bars.length, 80);
  assert.equal(loaded.meta?.source, 'FYERS_LIVE');
  assert.equal(loaded.bars[79].close, bars[79].close);

  // Two days later -> should plan DELTA (not FULL)
  const twoDaysLater = baseTs + 82 * day;
  const plan = computeDeltaFetchPlan({
    meta: loaded.meta,
    interval: '1d',
    requestedRangeDays: 70,
    nowMs: twoDaysLater,
  });
  assert.equal(plan.mode, 'DELTA');

  // Stats check
  const stats = getWarehouseStats(dbPath);
  assert.equal(stats.totalBars, 80);
  assert.equal(stats.totalSymbols, 1);
  assert.equal(stats.byInterval['1d']?.barCount, 80);

  resetOhlcvWarehouseDbForTests();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
});

test('computeDeltaFetchPlan skips upstream call when market is closed and latest bar is current', () => {
  // Saturday 2026-12-19 14:00 IST (UTC 08:30)
  const saturdayUtcMs = Date.UTC(2026, 11, 19, 8, 30, 0);
  const fridayBarUtcMs = Date.UTC(2026, 11, 18, 3, 45, 0);

  const plan = computeDeltaFetchPlan({
    meta: {
      symbol: 'TCS',
      interval: '1d',
      earliestTsMs: fridayBarUtcMs - 300 * 86_400_000,
      latestTsMs: fridayBarUtcMs,
      lastSyncMs: saturdayUtcMs - 30 * 60_000,
      barCount: 220,
      source: 'UPSTOX_LIVE',
    },
    interval: '1d',
    requestedRangeDays: 365,
    nowMs: saturdayUtcMs,
  });
  assert.equal(plan.mode, 'SKIP');
  assert.equal(plan.reason, 'WAREHOUSE_FRESH_CLOSED');
});

test('applyLiveEdgeToBars updates forming daily bar during market hours without losing history', () => {
  // Monday 2026-12-21 11:00 IST (UTC 05:30)
  const mondayOpenUtc = Date.UTC(2026, 11, 21, 5, 30, 0);
  const mondayBarTs = Date.UTC(2026, 11, 21, 3, 45, 0);
  const res = applyLiveEdgeToBars(
    [{ timestamp: mondayBarTs, open: 100, high: 104, low: 99, close: 102, volume: 5000 }],
    '1d',
    108.5,
    mondayOpenUtc
  );
  assert.equal(res.patched, true);
  assert.equal(res.bars[0].high, 108.5);
  assert.equal(res.bars[0].close, 108.5);
  assert.equal(res.bars[0].low, 99);
});
