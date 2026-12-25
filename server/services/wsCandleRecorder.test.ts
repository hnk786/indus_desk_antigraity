import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  computeBucketVolume,
  computeIstBucketStartMs,
  shouldAcceptSourceTick,
  WsCandleRecorder,
} from './wsCandleRecorder.ts';
import { getWarehouseSeries, resetOhlcvWarehouseDbForTests } from '../db/ohlcvWarehouseDb.ts';

test('computeIstBucketStartMs aligns 15m, 1h NSE anchor, and 1d IST midnight accurately', () => {
  const ts = Date.parse('2026-12-24T10:27:42+05:30');
  assert.equal(computeIstBucketStartMs(ts, '15m'), Date.parse('2026-12-24T10:15:00+05:30'));
  assert.equal(computeIstBucketStartMs(ts, '1h'), Date.parse('2026-12-24T10:15:00+05:30'));
  assert.equal(computeIstBucketStartMs(ts, '1d'), Date.parse('2026-12-24T00:00:00+05:30'));

  const ts2 = Date.parse('2026-12-24T11:05:00+05:30');
  assert.equal(computeIstBucketStartMs(ts2, '15m'), Date.parse('2026-12-24T11:00:00+05:30'));
  assert.equal(computeIstBucketStartMs(ts2, '1h'), Date.parse('2026-12-24T10:15:00+05:30'));
});

test('computeBucketVolume converts cumulative daily volume into per-bar delta safely', () => {
  const a = computeBucketVolume({ currentBucketVolume: 0, startCumVol: null, incomingCumVol: 1000 });
  assert.equal(a.volume, 0);
  assert.equal(a.startCumVol, 1000);

  const b = computeBucketVolume({ currentBucketVolume: a.volume, startCumVol: a.startCumVol, incomingCumVol: 1450 });
  assert.equal(b.volume, 450);

  // Reconnect reset (incoming < baseline) must not wipe accumulated bar volume
  const c = computeBucketVolume({ currentBucketVolume: b.volume, startCumVol: b.startCumVol, incomingCumVol: 200 });
  assert.equal(c.volume, 450);
  assert.equal(c.startCumVol, 200);
});

test('shouldAcceptSourceTick prefers FYERS_WS real volume over UPSTOX_WS 0-volume ticks', () => {
  assert.equal(
    shouldAcceptSourceTick({
      existingSource: 'FYERS_WS',
      existingHasRealVolume: true,
      incomingSource: 'UPSTOX_WS',
      incomingHasRealVolume: false,
    }),
    false
  );
  assert.equal(
    shouldAcceptSourceTick({
      existingSource: 'UPSTOX_WS',
      existingHasRealVolume: false,
      incomingSource: 'FYERS_WS',
      incomingHasRealVolume: true,
    }),
    true
  );
});

test('WsCandleRecorder gates holidays, rolls buckets, and flushes deduplicated bars to SQLite', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 've-wsrec-'));
  const dbPath = path.join(tmpDir, 'test_wh.db');
  const rec = new WsCandleRecorder();

  try {
    // 2026-12-25 is Christmas (official NSE holiday) -> rejected when market gating is active
    const rejected = rec.ingestTick(
      {
        symbol: 'RELIANCE',
        brokerSymbol: 'NSE:RELIANCE-EQ',
        ltp: 1250,
        changeAbs: 0,
        changePct: 0,
        volume: 5000,
        timestampMs: Date.parse('2026-12-25T10:00:00+05:30'),
        timestamp: Date.now(),
      },
      'FYERS_WS'
    );
    assert.equal(rejected, false);
    assert.equal(rec.getStatus().ticksDroppedOutOfHours, 1);

    // Trading day 2026-12-24 live ticks -> two 15m buckets rolled + flushed cleanly
    rec.ingestTick(
      {
        symbol: 'RELIANCE',
        brokerSymbol: 'NSE:RELIANCE-EQ',
        ltp: 1250,
        changeAbs: 0,
        changePct: 0,
        volume: 1000,
        timestampMs: Date.parse('2026-12-24T10:01:00+05:30'),
        timestamp: Date.now(),
      },
      'FYERS_WS'
    );
    rec.ingestTick(
      {
        symbol: 'RELIANCE',
        brokerSymbol: 'NSE:RELIANCE-EQ',
        ltp: 1262,
        changeAbs: 12,
        changePct: 0.96,
        volume: 1800,
        timestampMs: Date.parse('2026-12-24T10:12:00+05:30'),
        timestamp: Date.now(),
      },
      'FYERS_WS'
    );
    rec.ingestTick(
      {
        symbol: 'RELIANCE',
        brokerSymbol: 'NSE:RELIANCE-EQ',
        ltp: 1258,
        changeAbs: 8,
        changePct: 0.64,
        volume: 2100,
        timestampMs: Date.parse('2026-12-24T10:16:00+05:30'),
        timestamp: Date.now(),
      },
      'FYERS_WS'
    );

    const flushed = rec.flush(dbPath);
    assert.ok(flushed.written >= 4); // two 15m + one 1h + one 1d

    const s15 = getWarehouseSeries({ symbol: 'RELIANCE', interval: '15m', customPath: dbPath });
    assert.equal(s15.bars.length, 2);
    assert.equal(s15.bars[0].open, 1250);
    assert.equal(s15.bars[0].high, 1262);
    assert.equal(s15.bars[0].close, 1262);
    assert.equal(s15.bars[0].volume, 800);
    assert.equal(s15.bars[1].open, 1258);
  } finally {
    resetOhlcvWarehouseDbForTests();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('WsCandleRecorder syncActiveOptionContracts resolves active legs and routes option ticks cleanly', async () => {
  const rec = new WsCandleRecorder();
  const res = await rec.syncActiveOptionContracts({
    legs: [
      { ticker: 'TCS', optionType: 'CE', strike: 4000, expiry: '2026-12-29', contractKey: 'TCS|CE|4000|2026-12-29' },
      { ticker: 'NOPE', optionType: 'PE', strike: 100, expiry: '2026-12-29', contractKey: 'NOPE|PE|100|2026-12-29' },
    ],
    resolver: async (p) => (p.underlying === 'TCS' ? 'NSE_FO|55501' : null),
  });
  assert.equal(res.candidates, 2);
  assert.equal(res.registered, 1);
  assert.equal(res.unresolved, 1);
  assert.equal(rec.getStatus().registeredOptionContracts, 1);
  assert.ok(rec.getStatus().lastOptionSyncAtIso !== null);

  const accepted = rec.ingestTick(
    {
      symbol: 'OPT:TCS|CE|4000|2026-12-29',
      brokerSymbol: 'NSE_FO|55501',
      ltp: 82.5,
      changeAbs: 0,
      changePct: 0,
      volume: 0,
      timestampMs: Date.parse('2026-12-24T10:18:00+05:30'),
      timestamp: Date.now(),
    },
    'UPSTOX_WS'
  );
  assert.equal(accepted, true);
  assert.equal(rec.getStatus().ticksAccepted, 1);

  // Disabling recordActiveOptions clears registered contracts cleanly
  const disabledStatus = rec.updateConfig({ recordActiveOptions: false });
  assert.equal(disabledStatus.registeredOptionContracts, 0);
});
