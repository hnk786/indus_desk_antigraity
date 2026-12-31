import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { applyMigrations } from '../db/schemaMigrations.ts';
import {
  createClientApiKey,
  deleteClientSavedScan,
  deleteClientWatchlist,
  getApiUsageToday,
  hashApiKey,
  listClientApiKeys,
  listClientSavedScans,
  listClientWatchlists,
  lookupActiveApiKey,
  recordApiUsage,
  revokeClientApiKey,
  upsertClientSavedScan,
  upsertClientWatchlist,
} from '../db/clientDataDb.ts';
import { parseNaturalLanguageWarehouseQuery } from '../routes/clientDataRoutes.ts';
import {
  classifyExpectancySlices,
  computeFourLayerConviction,
  evaluateAlphaDrift,
  scoreSmartMoneyConvergence,
} from './advancedIntelEngine.ts';

test('applyMigrations runs once per version and stays idempotent', () => {
  const db = new DatabaseSync(':memory:');
  const steps = [
    { version: 1, name: 'init_items', sql: 'CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);' },
    { version: 2, name: 'add_idx', sql: 'CREATE INDEX idx_items_name ON items(name);' },
  ];
  const r1 = applyMigrations(db, 'testdb', steps);
  assert.equal(r1.applied.length, 2);
  assert.equal(r1.currentVersion, 2);
  const r2 = applyMigrations(db, 'testdb', steps);
  assert.equal(r2.applied.length, 0);
  assert.equal(r2.currentVersion, 2);
  db.close();
});

test('clientDataDb enforces SHA-256 hashing, tier quotas, and strict tenant isolation', () => {
  const db = new DatabaseSync(':memory:');

  // User A creates a PRO API key
  const created = createClientApiKey({ uid: 'userA', label: 'My Bot', tier: 'PRO', db });
  assert.ok(created.plainKey.startsWith('ve_live_'));
  const rawStored = db.prepare('SELECT key_hash FROM client_api_keys WHERE id = ?').get(created.row.id) as { key_hash: string };
  assert.equal(rawStored.key_hash, hashApiKey(created.plainKey));
  assert.notEqual(rawStored.key_hash, created.plainKey);

  // Lookup works before revoke
  assert.equal(lookupActiveApiKey(created.plainKey, db)?.uid, 'userA');

  // User B CANNOT revoke User A's key
  assert.equal(revokeClientApiKey(created.row.id, 'userB', db), false);
  assert.equal(listClientApiKeys('userB', db).length, 0);

  // User A revokes own key -> lookup returns null
  assert.equal(revokeClientApiKey(created.row.id, 'userA', db), true);
  assert.equal(lookupActiveApiKey(created.plainKey, db), null);

  // Watchlist isolation & FREE tier cap (1)
  const wl = upsertClientWatchlist({ uid: 'userA', name: 'Core', tickers: ['hdfcbank', 'infy'], tier: 'FREE', db });
  assert.throws(() => upsertClientWatchlist({ uid: 'userA', name: 'Second', tickers: ['TCS'], tier: 'FREE', db }));
  assert.equal(deleteClientWatchlist(wl.id, 'userB', db), false);
  assert.equal(listClientWatchlists('userA', db).length, 1);

  // Saved scan isolation
  const sc = upsertClientSavedScan({ uid: 'userA', name: '5★ Long', dataset: 'v_client_setup_signals', filters: { minStars: 5 }, tier: 'STARTER', db });
  assert.equal(deleteClientSavedScan(sc.id, 'userB', db), false);
  assert.equal(listClientSavedScans('userA', db).length, 1);
  assert.equal(deleteClientSavedScan(sc.id, 'userA', db), true);

  // Usage meter
  recordApiUsage({ uid: 'userA', rows: 120, csvExport: true, db, dateIst: '2026-12-31' });
  recordApiUsage({ uid: 'userA', rows: 80, csvExport: false, db, dateIst: '2026-12-31' });
  const usage = getApiUsageToday('userA', db, '2026-12-31');
  assert.equal(usage.requestsCount, 2);
  assert.equal(usage.rowsReturned, 200);
  assert.equal(usage.csvExportsCount, 1);
  db.close();
});

test('parseNaturalLanguageWarehouseQuery maps plain English to safe whitelisted views', () => {
  const s = parseNaturalLanguageWarehouseQuery('F&O ALTRON long 1h 5 star INFy');
  assert.equal(s.viewName, 'v_client_setup_signals');
  assert.equal(s.filters.engine, 'ALTRON');
  assert.equal(s.filters.side, 'LONG');
  assert.equal(s.filters.timeframe, '1h');
  assert.equal(s.filters.minStars, 5);
  assert.equal(s.filters.isFno, true);
  assert.equal(s.filters.symbol, 'INFY');

  const f = parseNaturalLanguageWarehouseQuery('futures long buildup 15m HDFCBANK');
  assert.equal(f.viewName, 'v_client_futures_daily');
  assert.equal(f.filters.buildupTag, 'LONG_BUILDUP');
  assert.equal(f.filters.interval, '15m');
  assert.equal(f.filters.underlying, 'HDFCBANK');

  const o = parseNaturalLanguageWarehouseQuery('RELIANCE daily candles');
  assert.equal(o.viewName, 'v_client_ohlcv_summary');
  assert.equal(o.filters.symbol, 'RELIANCE');
  assert.equal(o.filters.interval, '1d');

  const g = parseNaturalLanguageWarehouseQuery('gift nifty gap history');
  assert.equal(g.viewName, 'v_client_gift_snapshots');
});

test('Phase C intelligence engines classify expectancy, alpha drift, conviction, and smart money', () => {
  const exp = classifyExpectancySlices([
    { engine: 'ALTRON', timeframe: '1h', side: 'LONG', vgmGrade: 'A', rrgQuadrant: 'LEADING', totalCount: 80, evaluatedCount: 80, winsCount: 52, avgR: 0.72, avgMfePct: 6.2, avgMaePct: -2.1 },
    { engine: 'HILEGA', timeframe: '15m', side: 'SHORT', vgmGrade: 'D', rrgQuadrant: 'LAGGING', totalCount: 60, evaluatedCount: 60, winsCount: 19, avgR: -0.35, avgMfePct: 1.5, avgMaePct: -4.2 },
    { engine: 'ALTRON', timeframe: '1d', side: 'LONG', vgmGrade: 'B', rrgQuadrant: 'IMPROVING', totalCount: 10, evaluatedCount: 10, winsCount: 8, avgR: 1.2, avgMfePct: 9, avgMaePct: -1 },
  ]);
  assert.equal(exp.topEdges[0].expectancyLabel, 'STRONG_EDGE');
  assert.equal(exp.avoidEdges[0].expectancyLabel, 'NEGATIVE_EDGE');
  assert.equal(exp.slices[2].expectancyLabel, 'LOW_SAMPLE');

  const drift = evaluateAlphaDrift([
    { engine: 'ALTRON', timeframe: '1h', side: 'LONG', baselineCount: 200, baselineWinRatePct: 55, baselineAvgR: 0.4, recentCount: 40, recentWinRatePct: 72, recentAvgR: 0.9 },
    { engine: 'HILEGA', timeframe: '15m', side: 'SHORT', baselineCount: 200, baselineWinRatePct: 52, baselineAvgR: 0.2, recentCount: 40, recentWinRatePct: 30, recentAvgR: -0.5 },
  ]);
  assert.equal(drift[0].status, 'HOT');
  assert.equal(drift[1].status, 'DECAYING');

  const conv = computeFourLayerConviction({
    ticker: 'hdfcbank',
    technicalScore: 80,
    derivativesScore: 76,
    historicalEdgeScore: 72,
    macroGlobalScore: 70,
    notes: { technical: 't', derivatives: 'd', historicalEdge: 'h', macroGlobal: 'm' },
  });
  assert.equal(conv.ticker, 'HDFCBANK');
  assert.equal(conv.convictionBand, 'HIGH_CONVICTION');
  assert.equal(conv.alignmentCount, 4);

  const sm = scoreSmartMoneyConvergence([
    { ticker: 'ICICIBANK', sector: 'BFSI', deliveryPct: 62, vgmScore: 84, change1mPct: 8, above50Dma: true, insiderBuyCount: 2, futuresBuildup: 'LONG_BUILDUP' },
    { ticker: 'WEAKCO', sector: 'IT', deliveryPct: 28, vgmScore: 35, change1mPct: -12, above50Dma: false, insiderBuyCount: 0, futuresBuildup: 'SHORT_BUILDUP' },
  ]);
  assert.equal(sm[0].ticker, 'ICICIBANK');
  assert.equal(sm[0].badge, 'STRONG_ACCUMULATION');
  assert.equal(sm[1].badge, 'DISTRIBUTION');
});
