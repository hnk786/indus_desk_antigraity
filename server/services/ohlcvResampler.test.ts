import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resampleBarsIst } from './ohlcvResampler.ts';
import {
  resetSetupAnalyticsDbForTests,
  upsertSetupSignals,
  getSetupAnalyticsStats,
} from '../db/setupAnalyticsDb.ts';
import {
  queryAltronHilegaConfluence,
  queryLocalSetupAnalytics,
} from './localAnalyticsQueryService.ts';

test('resampleBarsIst aggregates 5m bars into IST-aligned 15m bars cleanly', () => {
  const base = Date.UTC(2026, 11, 22, 3, 45, 0); // 09:15 IST
  const bars = [
    { timestamp: base, open: 100, high: 102, low: 99, close: 101, volume: 10 },
    { timestamp: base + 5 * 60_000, open: 101, high: 104, low: 100, close: 103, volume: 20 },
    { timestamp: base + 10 * 60_000, open: 103, high: 105, low: 102, close: 104, volume: 30 },
    { timestamp: base + 15 * 60_000, open: 104, high: 106, low: 103, close: 105, volume: 40 },
  ];
  const res = resampleBarsIst(bars, '15m');
  assert.equal(res.length, 2);
  assert.equal(res[0].open, 100);
  assert.equal(res[0].high, 105);
  assert.equal(res[0].low, 99);
  assert.equal(res[0].close, 104);
  assert.equal(res[0].volume, 60);
  assert.equal(res[1].close, 105);
});

test('setupAnalyticsDb stores ALTRON and HILEGA signals and serves attribution + confluence queries', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-analytics-'));
  const dbPath = path.join(tmpDir, 'setup_analytics.db');
  resetSetupAnalyticsDbForTests();

  const nowIso = new Date().toISOString();
  upsertSetupSignals(
    [
      {
        engine: 'ALTRON',
        symbol: 'RELIANCE',
        timeframe: '15m',
        mode: 'TREND_ST_EMA50',
        barTsMs: 1766375100000,
        tradeDateIst: '2026-12-22',
        entryTimeIst: '09:30',
        side: 'LONG',
        signalName: 'ALTRON_LONG_CONFIRMED',
        signalFamily: 'TREND_CONFIRMED',
        stars: 6,
        entryPrice: 1250,
        stopLoss: 1240,
        targetPrice: 1270,
        sector: 'Energy',
        isFno: true,
        vgmScore: 72,
        vgmGrade: 'A',
        rrgQuadrant: 'LEADING',
        intelAlignment: 'ALIGNED',
        intelScore: 85,
        sourceData: 'FYERS_LIVE',
        fwd1bPct: 0.4,
        fwd3bPct: 0.8,
        fwd5bPct: 1.2,
        fwd10bPct: 1.5,
        fwd20bPct: 2.0,
        mfePct: 2.1,
        maePct: -0.3,
        rMultiple: 1.5,
        hit1r: true,
        hit2r: true,
        hit3r: false,
        isWin: true,
        updatedAtIso: nowIso,
      },
      {
        engine: 'HILEGA',
        symbol: 'RELIANCE',
        timeframe: '15m',
        mode: 'STATE_MACHINE',
        barTsMs: 1766375100000,
        tradeDateIst: '2026-12-22',
        entryTimeIst: '09:30',
        side: 'LONG',
        signalName: 'BOTTOM_REVERSAL_BUY',
        signalFamily: 'REVERSAL',
        stars: 5,
        entryPrice: 1250,
        stopLoss: 1235,
        targetPrice: 1280,
        sector: 'Energy',
        isFno: true,
        vgmScore: 72,
        vgmGrade: 'A',
        rrgQuadrant: 'LEADING',
        intelAlignment: 'ALIGNED',
        intelScore: 85,
        sourceData: 'FYERS_LIVE',
        fwd1bPct: 0.4,
        fwd3bPct: 0.8,
        fwd5bPct: 1.2,
        fwd10bPct: 1.5,
        fwd20bPct: 2.0,
        mfePct: 2.1,
        maePct: -0.3,
        rMultiple: 1.0,
        hit1r: true,
        hit2r: false,
        hit3r: false,
        isWin: true,
        updatedAtIso: nowIso,
      },
    ],
    dbPath
  );

  const stats = getSetupAnalyticsStats(dbPath);
  assert.equal(stats.totalSignals, 2);

  const q = queryLocalSetupAnalytics({ groupBy: 'engine', customPath: dbPath });
  assert.equal(q.ok, true);
  assert.equal(q.buckets.length, 2);

  const conf = queryAltronHilegaConfluence({ timeframe: '15m', side: 'LONG', customPath: dbPath });
  assert.equal(conf.ok, true);
  assert.equal(conf.rows.length, 1);
  assert.equal(conf.rows[0].symbol, 'RELIANCE');

  resetSetupAnalyticsDbForTests();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
