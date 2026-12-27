import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFuturesContractKey,
  classifyOiBuildup,
  computeFuturesBasisMetrics,
  computeFuturesDeltaPlan,
  FuturesWarehouseDb,
  isCorruptedSplitBar,
} from './futuresWarehouseDb.ts';
import { enrichFuturesBarsWithBasisAndOi } from '../services/futuresWarehouseService.ts';

test('classifyOiBuildup tags all four NSE futures price/OI quadrants cleanly', () => {
  assert.equal(classifyOiBuildup(1.2, 4.5), 'LONG_BUILDUP');
  assert.equal(classifyOiBuildup(-1.4, 3.2), 'SHORT_BUILDUP');
  assert.equal(classifyOiBuildup(1.1, -2.5), 'SHORT_COVERING');
  assert.equal(classifyOiBuildup(-0.8, -3.1), 'LONG_UNWINDING');
  assert.equal(classifyOiBuildup(null, 2.0), 'NEUTRAL');
});

test('computeFuturesBasisMetrics calculates INR basis, basis %, and annualized carry', () => {
  const b = computeFuturesBasisMetrics({
    futuresClose: 1010,
    spotClose: 1000,
    tradeDateIst: '2026-12-19',
    expiryDateIst: '2026-12-29',
  });
  assert.equal(b.basisInr, 10);
  assert.equal(b.basisPct, 1);
  assert.equal(b.annualizedBasisPct, 36.5);
});

test('computeFuturesDeltaPlan handles FULL, DELTA, and SKIP cleanly', () => {
  const empty = computeFuturesDeltaPlan({
    latestTsMs: null,
    earliestTsMs: null,
    requestedFromDate: '2026-12-01',
    requestedToDate: '2026-12-25',
    interval: '15m',
  });
  assert.equal(empty.mode, 'FULL');

  const nowMs = Date.UTC(2026, 11, 25, 10, 0, 0);
  const dec25 = Date.parse('2026-12-25T15:15:00+05:30');
  const dec01 = Date.parse('2026-12-01T09:15:00+05:30');
  const skip = computeFuturesDeltaPlan({
    latestTsMs: dec25,
    earliestTsMs: dec01,
    requestedFromDate: '2026-12-01',
    requestedToDate: '2026-12-25',
    interval: '15m',
    lastSyncMs: nowMs - 2 * 60_000,
    nowMs,
  });
  assert.equal(skip.mode, 'SKIP');

  const dec23 = Date.parse('2026-12-23T15:15:00+05:30');
  const delta = computeFuturesDeltaPlan({
    latestTsMs: dec23,
    earliestTsMs: dec01,
    requestedFromDate: '2026-12-01',
    requestedToDate: '2026-12-25',
    interval: '15m',
    lastSyncMs: nowMs - 60 * 60_000,
    nowMs,
  });
  assert.equal(delta.mode, 'DELTA');
  assert.equal(delta.fromDate, '2026-12-22');
});

test('FuturesWarehouseDb isolates intervals, merges dates without overwrite, and computes stats', () => {
  const db = new FuturesWarehouseDb(':memory:');
  try {
    const ck = buildFuturesContractKey('RELIANCE', '2026-12-29');
    db.upsertContracts([
      {
        contractKey: ck,
        underlying: 'RELIANCE',
        expiryDateIst: '2026-12-29',
        seriesRank: 'NEAR',
        tradingSymbol: 'RELIANCE FUT 29 DEC 26',
        upstoxInstrumentKey: 'NSE_FO|12345',
        fyersSymbol: 'NSE:RELIANCE26DECFUT',
        lotSize: 250,
        tickSize: 0.05,
        estMarginPct: 20,
        isIndex: false,
        active: true,
        updatedAtIso: new Date().toISOString(),
      },
      {
        contractKey: buildFuturesContractKey('RELIANCE', '2027-01-25'),
        underlying: 'RELIANCE',
        expiryDateIst: '2027-01-25',
        seriesRank: 'NEXT',
        tradingSymbol: 'RELIANCE FUT 25 JAN 27',
        upstoxInstrumentKey: 'NSE_FO|12346',
        fyersSymbol: 'NSE:RELIANCE27JANFUT',
        lotSize: 250,
        tickSize: 0.05,
        estMarginPct: 20,
        isIndex: false,
        active: true,
        updatedAtIso: new Date().toISOString(),
      },
    ]);

    const t23 = Date.parse('2026-12-23T09:15:00+05:30');
    const t24 = Date.parse('2026-12-24T09:15:00+05:30');
    const rows15 = enrichFuturesBarsWithBasisAndOi({
      contractKey: ck,
      expiryDateIst: '2026-12-29',
      interval: '15m',
      rawBars: [
        { timestamp: t23, open: 1300, high: 1310, low: 1295, close: 1305, volume: 1000, oi: 100000 },
      ],
      spotBars: [{ timestamp: t23, open: 1295, high: 1302, low: 1290, close: 1300, volume: 5000 }],
      source: 'UPSTOX_LIVE',
    });
    const rows15NextDay = enrichFuturesBarsWithBasisAndOi({
      contractKey: ck,
      expiryDateIst: '2026-12-29',
      interval: '15m',
      rawBars: [
        { timestamp: t24, open: 1306, high: 1320, low: 1304, close: 1315, volume: 1200, oi: 105000 },
      ],
      spotBars: [{ timestamp: t24, open: 1300, high: 1312, low: 1298, close: 1310, volume: 6000 }],
      source: 'UPSTOX_LIVE',
    });
    const rows1h = enrichFuturesBarsWithBasisAndOi({
      contractKey: ck,
      expiryDateIst: '2026-12-29',
      interval: '1h',
      rawBars: [
        { timestamp: t24, open: 1306, high: 1322, low: 1302, close: 1318, volume: 4000, oi: 108000 },
      ],
      spotBars: [{ timestamp: t24, open: 1300, high: 1314, low: 1298, close: 1312, volume: 9000 }],
      source: 'UPSTOX_LIVE',
    });

    db.upsertBars(rows15);
    db.upsertBars(rows15NextDay); // Must merge, NOT overwrite 2026-12-23
    db.upsertBars(rows1h); // Must stay isolated under interval='1h'

    const got15 = db.getBars({ contractKey: ck, interval: '15m' });
    const got1h = db.getBars({ contractKey: ck, interval: '1h' });
    assert.equal(got15.length, 2);
    assert.equal(got15[0].tradeDateIst, '2026-12-23');
    assert.equal(got15[1].tradeDateIst, '2026-12-24');
    assert.equal(got15[0].basisInr, 5);
    assert.equal(got1h.length, 1);

    // Corporate-action split guard catches both high basis AND high notional (BOSCHLTD style)
    assert.equal(
      isCorruptedSplitBar({ close: 56450, basisPct: -0.4, lotSize: 500, isIndex: false, latestValidClose: 56450 }),
      true
    );
    assert.equal(
      isCorruptedSplitBar({ close: 1870, basisPct: 101.2, lotSize: 1200, isIndex: false, latestValidClose: 887 }),
      true
    );
    assert.equal(
      isCorruptedSplitBar({ close: 2855, basisPct: -0.5, lotSize: 500, isIndex: false, latestValidClose: 2855 }),
      false
    );

    // 1h OI recovery from 15m bars populates null OI on 1h
    const t24_1h = Date.parse('2026-12-24T09:15:00+05:30');
    db.upsertBars([
      {
        contractKey: ck,
        interval: '1h',
        tsMs: t24_1h + 3_600_000,
        tradeDateIst: '2026-12-24',
        open: 1318,
        high: 1325,
        low: 1315,
        close: 1322,
        volume: 2000,
        oi: null,
        spotClose: 1318,
        basisInr: 4,
        basisPct: 0.3,
        annualizedBasisPct: 21.9,
        oiChangePct: null,
        buildupTag: 'NEUTRAL',
        source: 'UPSTOX_LIVE',
      },
      {
        contractKey: ck,
        interval: '15m',
        tsMs: t24_1h + 3_600_000 + 15 * 60_000,
        tradeDateIst: '2026-12-24',
        open: 1318,
        high: 1325,
        low: 1315,
        close: 1322,
        volume: 800,
        oi: 112000,
        spotClose: 1318,
        basisInr: 4,
        basisPct: 0.3,
        annualizedBasisPct: 21.9,
        oiChangePct: 6.67,
        buildupTag: 'LONG_BUILDUP',
        source: 'UPSTOX_LIVE',
      },
    ]);
    const rec = db.backfillHourlyOiFrom15m();
    assert.ok(rec.hourlyBarsUpdated >= 1);
    const updated1h = db.getBars({ contractKey: ck, interval: '1h' });
    assert.equal(updated1h[1].oi, 112000);
    assert.equal(updated1h[1].buildupTag, 'LONG_BUILDUP');
    assert.equal(got1h[0].close, 1318);

    db.refreshContinuousMeta(ck, '15m', 'UPSTOX_LIVE');
    const meta = db.getContinuousMeta('RELIANCE', '15m');
    assert.ok(meta !== null);
    assert.equal(meta!.barCount, 3);

    const stats = db.getStats();
    assert.equal(stats.activeNearContracts, 1);
    assert.equal(stats.activeNextContracts, 1);
    assert.equal(stats.totalBars, 5);
    assert.equal(stats.oiCoveragePct, 100);
    assert.equal(stats.basisCoveragePct, 100);
  } finally {
    db.close();
  }
});
