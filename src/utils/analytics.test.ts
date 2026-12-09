import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeedDataset } from '../data/seedDataset';
import {
  buildStockMfOwnership,
  classifyRrgQuadrant,
  computeFlowSummary,
  computeMarketBreadth,
  computePortfolioAnalytics,
  computeSectorRankings,
  filterAndSortStocks,
  getInstitutionalMovers,
  scoreToGrade,
  toFirestoreDocId,
} from './analytics';

test('seed dataset contains all 24 requested Nifty 500 tickers across 6 sectors and 10 flow sessions', () => {
  const ds = buildSeedDataset();
  assert.equal(ds.stocks.length, 24);
  assert.equal(ds.tape.length, 7);
  assert.equal(ds.fiiDiiFlows.length, 10);

  const expectedTickers = [
    'TCS', 'INFY', 'HCLTECH', 'TECHM', 'WIPRO', 'PERSISTENT',
    'HINDZINC', 'HINDALCO', 'NATIONALUM', 'VEDL',
    'HDFCBANK', 'ICICIBANK', 'BAJFINANCE', 'SBIN',
    'M&M', 'TATAMOTORS', 'MARUTI', 'BAJAJ-AUTO',
    'SUNPHARMA', 'CIPLA', 'DRREDDY',
    'ITC', 'HINDUNILVR', 'NESTLEIND',
  ];
  const actualTickers = new Set(ds.stocks.map((s) => s.ticker));
  for (const t of expectedTickers) {
    assert.ok(actualTickers.has(t), `Missing expected ticker ${t}`);
  }
});

test('toFirestoreDocId normalizes M&M and special characters safely for Firestore ID rules', () => {
  assert.equal(toFirestoreDocId('M&M'), 'M_M');
  assert.equal(toFirestoreDocId('BAJAJ-AUTO'), 'BAJAJ-AUTO');
  assert.match(toFirestoreDocId('M&M'), /^[a-zA-Z0-9_\-]+$/);
});

test('scoreToGrade and classifyRrgQuadrant map boundaries accurately', () => {
  assert.equal(scoreToGrade(90), 'A');
  assert.equal(scoreToGrade(75), 'B');
  assert.equal(scoreToGrade(60), 'C');
  assert.equal(scoreToGrade(42), 'D');
  assert.equal(scoreToGrade(20), 'F');

  assert.equal(classifyRrgQuadrant(103, 102), 'LEADING');
  assert.equal(classifyRrgQuadrant(103, 98), 'WEAKENING');
  assert.equal(classifyRrgQuadrant(97, 98), 'LAGGING');
  assert.equal(classifyRrgQuadrant(97, 102), 'IMPROVING');
});

test('computeMarketBreadth and computeFlowSummary return valid metrics', () => {
  const ds = buildSeedDataset();
  const breadth = computeMarketBreadth(ds.stocks);
  assert.equal(breadth.total, 24);
  assert.equal(breadth.advancers + breadth.decliners + breadth.unchanged, 24);
  assert.ok(breadth.above50Pct > 0 && breadth.above50Pct <= 100);
  assert.ok(breadth.above200Pct > 0 && breadth.above200Pct <= 100);

  const flow = computeFlowSummary(ds.fiiDiiFlows);
  assert.equal(flow.regime, 'Net Institutional Buyer');
  assert.equal(flow.latestNetCr, flow.latestFiiCr + flow.latestDiiCr);
  assert.equal(flow.mtdNetCr, flow.mtdFiiCr + flow.mtdDiiCr);
});

test('computeSectorRankings covers all 6 sectors with #1 leader in LEADING quadrant', () => {
  const ds = buildSeedDataset();
  const rankings = computeSectorRankings(ds.stocks);
  assert.equal(rankings.length, 6);
  assert.equal(rankings[0].quadrant, 'LEADING');
  assert.ok(rankings[0].rankScore >= rankings[1].rankScore);
});

test('getInstitutionalMovers and filterAndSortStocks sort and filter deterministically', () => {
  const ds = buildSeedDataset();
  const gainers = getInstitutionalMovers(ds.stocks, 'gainers', 5);
  assert.ok(gainers[0].change1dPct >= gainers[1].change1dPct);

  const losers = getInstitutionalMovers(ds.stocks, 'losers', 5);
  assert.ok(losers[0].change1dPct <= losers[1].change1dPct);

  const itA = filterAndSortStocks(ds.stocks, {
    query: '',
    sector: 'IT',
    vgmGrade: 'A',
    minDeliveryPct: 50,
    above200Only: true,
    sortBy: 'vgmScore',
    sortDir: 'desc',
  });
  assert.ok(itA.length >= 1);
  assert.ok(itA.every((s) => s.sector === 'IT' && s.vgmGrade === 'A' && s.above200Dma));
});

test('buildStockMfOwnership and computePortfolioAnalytics calculate accurate attribution', () => {
  const ds = buildSeedDataset();
  const ownership = buildStockMfOwnership(ds.stocks, ds.mutualFunds);
  assert.ok(ownership['HDFCBANK'].holders.length >= 3);

  const analytics = computePortfolioAnalytics(ds.defaultPortfolio.holdings, ds.stocks);
  assert.equal(analytics.totalWeightPct, 100);
  assert.ok(analytics.portfolioBeta > 0.5 && analytics.portfolioBeta < 1.5);
  assert.ok(analytics.sectorExposure.length >= 4);
});
