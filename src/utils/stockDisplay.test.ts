import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeStockRecord } from '../lib/stockNormalizer';
import {
  buildScreenerHierarchyTree,
  formatPiotroskiScore,
  getDisplaySector,
  getStockGroup,
  getStockIndustry,
  getStockPiotroskiScore,
  hydrateNormalizedStock,
  mergeNormalizedStocksWithBase,
} from './stockDisplay';
import { filterAndSortStocks } from './analytics';

test('normalizeStockRecord preserves null sector/group/industry and null piotroskiScore (no IT or 6 fallbacks)', () => {
  const norm = normalizeStockRecord({
    ticker: '  infy  ',
    name: 'Infosys Limited',
    sector: '',
    group: '-',
    industry: 'N/A',
    cmp: '₹1,540.50',
    forensics: {
      piotroskiScore: null,
    },
  });

  assert.ok(norm);
  assert.equal(norm.ticker, 'INFY');
  assert.equal(norm.sector, null);
  assert.equal(norm.group, null);
  assert.equal(norm.industry, null);
  assert.equal(norm.forensics.piotroskiScore, null);
  assert.equal(norm.piotroskiFScore, null);
});

test('formatPiotroskiScore renders F X/9 only for valid 0..9 scores and em-dash for null', () => {
  assert.equal(formatPiotroskiScore(8), 'F 8/9');
  assert.equal(formatPiotroskiScore(0), 'F 0/9');
  assert.equal(formatPiotroskiScore(9), 'F 9/9');
  assert.equal(formatPiotroskiScore(null), '—');
  assert.equal(formatPiotroskiScore(undefined), '—');
});

test('hydrateNormalizedStock and mergeNormalizedStocksWithBase preserve Sector > Group > Industry hierarchy and null-safety', () => {
  const normA = normalizeStockRecord({
    ticker: 'RELIANCE',
    name: 'Reliance Industries Ltd',
    sector: 'Oil Gas & Consumable Fuels',
    group: 'Energy',
    industry: 'Refining & Marketing',
    cmp: 1350,
    marketCapCr: 1825000,
    forensics: { piotroskiScore: 7, beneishFlag: 'CLEAN' },
  });
  const normB = normalizeStockRecord({
    ticker: 'MYSTERY',
    name: 'Mystery Corp',
    sector: null,
    group: null,
    industry: null,
    cmp: 100,
    forensics: { piotroskiScore: null },
  });

  assert.ok(normA && normB);
  const hydrated = mergeNormalizedStocksWithBase([normA, normB], []);
  assert.equal(hydrated.length, 2);

  const rel = hydrated.find((s) => s.ticker === 'RELIANCE')!;
  assert.equal(getDisplaySector(rel), 'Oil Gas & Consumable Fuels');
  assert.equal(getStockGroup(rel), 'Energy');
  assert.equal(getStockIndustry(rel), 'Refining & Marketing');
  assert.equal(getStockPiotroskiScore(rel), 7);

  const mys = hydrated.find((s) => s.ticker === 'MYSTERY')!;
  assert.equal(mys.sector, null);
  assert.equal(getDisplaySector(mys), 'Unclassified');
  assert.equal(getStockGroup(mys), null);
  assert.equal(getStockIndustry(mys), null);
  assert.equal(getStockPiotroskiScore(mys), null);
  assert.equal(formatPiotroskiScore(getStockPiotroskiScore(mys)), '—');
});

test('filterAndSortStocks deterministically filters cascading Sector > Group > Industry > Stock hierarchy', () => {
  const s1 = hydrateNormalizedStock(
    normalizeStockRecord({
      ticker: 'TCS',
      name: 'Tata Consultancy Services',
      sector: 'Information Technology',
      group: 'IT Services',
      industry: 'Computers - Software & Consulting',
      cmp: 3900,
      forensics: { piotroskiScore: 8 },
    })!
  );
  const s2 = hydrateNormalizedStock(
    normalizeStockRecord({
      ticker: 'TATAELXSI',
      name: 'Tata Elxsi',
      sector: 'Information Technology',
      group: 'ER&D',
      industry: 'Software Products',
      cmp: 6800,
      forensics: { piotroskiScore: 7 },
    })!
  );
  const s3 = hydrateNormalizedStock(
    normalizeStockRecord({
      ticker: 'UNCLASS',
      name: 'Unclassified Holdings',
      sector: null,
      group: null,
      industry: null,
      cmp: 250,
      forensics: { piotroskiScore: null },
    })!
  );

  const universe = [s1, s2, s3];

  const bySector = filterAndSortStocks(universe, {
    query: '',
    sector: 'Information Technology',
    group: 'ALL',
    industry: 'ALL',
    vgmGrade: 'ALL',
    minDeliveryPct: 0,
    above200Only: false,
    sortBy: 'ticker',
    sortDir: 'asc',
  });
  assert.deepEqual(
    bySector.map((s) => s.ticker),
    ['TATAELXSI', 'TCS']
  );

  const byGroup = filterAndSortStocks(universe, {
    query: '',
    sector: 'Information Technology',
    group: 'IT Services',
    industry: 'ALL',
    vgmGrade: 'ALL',
    minDeliveryPct: 0,
    above200Only: false,
    sortBy: 'ticker',
    sortDir: 'asc',
  });
  assert.deepEqual(
    byGroup.map((s) => s.ticker),
    ['TCS']
  );

  const byUnclassified = filterAndSortStocks(universe, {
    query: '',
    sector: 'Unclassified',
    group: 'ALL',
    industry: 'ALL',
    vgmGrade: 'ALL',
    minDeliveryPct: 0,
    above200Only: false,
    sortBy: 'ticker',
    sortDir: 'asc',
  });
  assert.deepEqual(
    byUnclassified.map((s) => s.ticker),
    ['UNCLASS']
  );
});

test('buildScreenerHierarchyTree nests Stocks inside Industries, Industries inside Groups, and Groups inside Sectors', () => {
  const mk = (
    ticker: string,
    sector: string,
    group: string,
    industry: string,
    marketCapCr: number
  ) =>
    hydrateNormalizedStock(
      normalizeStockRecord({
        ticker,
        name: `${ticker} Ltd`,
        sector,
        group,
        industry,
        cmp: 1000,
        marketCapCr,
        forensics: { piotroskiScore: null },
      })!
    );

  const tree = buildScreenerHierarchyTree([
    mk('HDFCBANK', 'Financial Services', 'Banks', 'Private Sector Bank', 1300000),
    mk('ICICIBANK', 'Financial Services', 'Banks', 'Private Sector Bank', 900000),
    mk('SBIN', 'Financial Services', 'Banks', 'Public Sector Bank', 700000),
    mk('BAJFINANCE', 'Financial Services', 'Finance', 'Non Banking Financial Company (NBFC)', 500000),
    mk('TCS', 'Information Technology', 'IT - Software', 'Computers - Software & Consulting', 1400000),
  ]);

  assert.equal(tree.totalStocks, 5);
  assert.equal(tree.sectorCount, 2);
  assert.equal(tree.groupCount, 3);
  assert.equal(tree.industryCount, 4);

  const fin = tree.sectors.find((s) => s.name === 'Financial Services')!;
  assert.equal(fin.groupCount, 2);
  assert.equal(fin.industryCount, 3);
  assert.equal(fin.stockCount, 4);

  const banks = fin.groups.find((g) => g.name === 'Banks')!;
  assert.equal(banks.industryCount, 2);
  assert.equal(banks.stockCount, 3);

  const privBanks = banks.industries.find((i) => i.name === 'Private Sector Bank')!;
  assert.deepEqual(
    privBanks.stocks.map((s) => s.ticker),
    ['HDFCBANK', 'ICICIBANK']
  );
});
