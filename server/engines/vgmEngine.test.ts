import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { MarketDataset, StockRecord } from '../../src/types/market';
import { buildSeedDataset } from '../../src/data/seedDataset';
import {
  DEFAULT_VGM_WEIGHTS,
  adjustVgmWeight,
  aggregateVgmFactorScores,
  buildRebasedPriceSeries12m,
  buildSectorIntradayHeatmap,
  classifyRrgQuadrant,
  computeHierarchyRankings,
  computePeerPercentile,
  computeVgmRankings,
  computeWeightedVgmScore,
  createDefaultVgmFilterState,
  extractStockVgmFactors,
  findBestPeerTickers,
  getStockIntradayRvol,
  getStockMomentumForHorizon,
  getStockSwingRvol,
  isBfsiStock,
  isDefaultVgmWeights,
  matchesVgmFilters,
  normalizeVgmWeights,
  percentileToGrade,
  validateAndBuildPeerComparison,
} from './vgmEngine';
import {
  PLAYBOOK_BY_ID,
  STRATEGY_PLAYBOOKS,
  buildPlaybookContext,
  evaluateStrategyPlaybook,
} from '../../src/utils/strategyPlaybooks';
import {
  applyNlScreenerPills,
  parseNaturalLanguageQueryDeterministic,
} from '../ai/nlScreener';
import { applyClientNlPills, DEFAULT_NL_PRESETS } from '../../src/utils/nlScreenerClient';

test('percentileToGrade maps exact Zacks-style quintiles A..F', () => {
  assert.equal(percentileToGrade(100), 'A');
  assert.equal(percentileToGrade(80), 'A');
  assert.equal(percentileToGrade(79.9), 'B');
  assert.equal(percentileToGrade(60), 'B');
  assert.equal(percentileToGrade(59.9), 'C');
  assert.equal(percentileToGrade(40), 'C');
  assert.equal(percentileToGrade(39.9), 'D');
  assert.equal(percentileToGrade(20), 'D');
  assert.equal(percentileToGrade(19.9), 'F');
  assert.equal(percentileToGrade(0), 'F');
});

test('computePeerPercentile handles lower_better, higher_better, and ties deterministically', () => {
  assert.equal(computePeerPercentile(10, [10, 20, 30], 'lower_better'), 100);
  assert.equal(computePeerPercentile(30, [10, 20, 30], 'lower_better'), 0);
  assert.equal(computePeerPercentile(30, [10, 20, 30], 'higher_better'), 100);
  assert.equal(computePeerPercentile(20, [10, 20, 20, 30], 'higher_better'), 50);
});

test('computeVgmRankings computes null-safe sector-relative percentiles, uniform 33.3% equal weights, and 100% Desk Briefing/Screener parity', () => {
  const { stocks: ranked, isLiveSnapshot } = loadLiveHierarchyStocks();
  assert.ok(ranked.length >= 24);

  let aCount = 0;
  for (const s of ranked) {
    const b = s.vgmBreakdown;
    const factors = extractStockVgmFactors(s);
    assert.ok(b.valueMetrics.length >= 1 || s.pbRatio <= 0, `${s.ticker} should include valid value metrics`);
    assert.ok(b.growthMetrics.length >= 1 || (s.roePct === 0 && s.epsGrowthPct === 0), `${s.ticker} should include valid growth metrics`);
    assert.ok(b.momentumMetrics.length >= 3, `${s.ticker} should have >= 3 momentum metrics`);

    const expectedRaw =
      Math.round(((b.valuePercentile + b.growthPercentile + b.momentumPercentile) / 3) * 10) / 10;
    assert.equal(b.rawWeightedScore, expectedRaw, `${s.ticker} rawWeightedScore must equal (V+G+M)/3`);
    assert.equal(factors.compositeVgm, expectedRaw, `${s.ticker} Screener compositeVgm must match rawWeightedScore`);
    assert.equal(s.vgmGrade, percentileToGrade(b.compositeScore));
    assert.equal(factors.vgmGrade, s.vgmGrade, `${s.ticker} Screener grade must match Desk Briefing grade`);
    assert.equal(s.vGrade, percentileToGrade(b.valuePercentile));
    assert.equal(s.gGrade, percentileToGrade(b.growthPercentile));
    assert.equal(s.mGrade, percentileToGrade(b.momentumPercentile));
    if (s.vgmGrade === 'A') aCount += 1;
  }

  // Verify all 5 Zacks quintile grades (A, B, C, D, F) are populated across the universe
  const grades = new Set(ranked.map((s) => s.vgmGrade));
  for (const g of ['A', 'B', 'C', 'D', 'F'] as const) {
    assert.ok(grades.has(g), `Expected VGM grade ${g} in quintile distribution`);
  }

  if (isLiveSnapshot) {
    // Top 20% of 500 live stocks should yield ~100 Grade A stocks (not 0!)
    assert.ok(aCount >= 90 && aCount <= 110, `Expected ~100 Grade A stocks in Nifty 500, got ${aCount}`);
    // Missing zero evEbitda must never appear in valueMetrics as a "0x cheapest multiple"
    const tcs = ranked.find((s) => s.ticker === 'TCS');
    if (tcs) {
      const tcsEv = tcs.vgmBreakdown.valueMetrics.find((m) => m.key === 'evEbitda');
      if (tcsEv && tcs.evEbitda > 0) {
        assert.ok(tcsEv.sectorMedian > 0, 'EV/EBITDA sector median must exclude missing 0 values');
      }
    }
  }
});

function loadLiveHierarchyStocks(): { stocks: StockRecord[]; isLiveSnapshot: boolean } {
  const snapshotPath = path.resolve(process.cwd(), '.cache', 'live-nifty500-snapshot.json');
  if (fs.existsSync(snapshotPath)) {
    const parsed = JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) as {
      dataset?: MarketDataset;
    };
    const stocks = parsed?.dataset?.stocks ?? [];
    if (stocks.length >= 450) {
      return { stocks: computeVgmRankings(stocks), isLiveSnapshot: true };
    }
  }

  // Deterministic live-schema 4-tier fallback fixture if cache is absent (e.g., fresh CI checkout)
  const base = buildSeedDataset().stocks;
  const tiers: Array<{ macro: string; sector: string; group: string; industry: string }> = [
    { macro: 'Energy', sector: 'Oil, Gas & Consumable Fuels', group: 'Petroleum Products', industry: 'Refineries & Marketing' },
    { macro: 'Energy', sector: 'Oil, Gas & Consumable Fuels', group: 'Gas', industry: 'Gas Transmission/Marketing' },
    { macro: 'Financial Services', sector: 'Financial Services', group: 'Banks', industry: 'Private Sector Bank' },
    { macro: 'Financial Services', sector: 'Financial Services', group: 'Banks', industry: 'Public Sector Bank' },
    { macro: 'Financial Services', sector: 'Financial Services', group: 'Finance', industry: 'Non Banking Financial Company (NBFC)' },
    { macro: 'Information Technology', sector: 'Information Technology', group: 'IT - Software', industry: 'Computers - Software & Consulting' },
    { macro: 'Information Technology', sector: 'Information Technology', group: 'IT - Services', industry: 'IT Enabled Services' },
    { macro: 'Consumer Discretionary', sector: 'Automobile and Auto Components', group: 'Automobiles', industry: 'Passenger Cars & Utility Vehicles' },
    { macro: 'Consumer Discretionary', sector: 'Automobile and Auto Components', group: 'Auto Components', industry: 'Auto Components & Equipments' },
    { macro: 'Healthcare', sector: 'Healthcare', group: 'Pharmaceuticals & Biotechnology', industry: 'Pharmaceuticals' },
    { macro: 'Fast Moving Consumer Goods', sector: 'Fast Moving Consumer Goods', group: 'Diversified FMCG', industry: 'Diversified FMCG' },
    { macro: 'Commodities', sector: 'Metals & Mining', group: 'Ferrous Metals', industry: 'Iron & Steel' },
  ];
  const adapted = base.map((s, idx) => {
    const t = tiers[idx % tiers.length];
    return {
      ...s,
      macroSector: t.macro,
      sector: t.sector,
      group: t.group,
      industry: t.industry,
      basicIndustry: t.industry,
    };
  });
  return { stocks: computeVgmRankings(adapted), isLiveSnapshot: false };
}

test('computeHierarchyRankings aggregates live 4-tier Screener/NSE hierarchy with 40/30/30 composite scoring', () => {
  const { stocks, isLiveSnapshot } = loadLiveHierarchyStocks();
  const hierarchy = computeHierarchyRankings(stocks);

  if (isLiveSnapshot) {
    assert.ok(stocks.length >= 450, `Expected live Nifty 500 universe (>=450 stocks), got ${stocks.length}`);
    assert.ok(hierarchy.macroSector.length >= 8, `Expected >=8 live macro sectors, got ${hierarchy.macroSector.length}`);
    assert.ok(hierarchy.sector.length >= 15, `Expected >=15 live sectors, got ${hierarchy.sector.length}`);
    assert.ok(hierarchy.industry.length >= 15, `Expected >=15 live groups, got ${hierarchy.industry.length}`);
    assert.ok(hierarchy.basicIndustry.length >= 25, `Expected >=25 live industries, got ${hierarchy.basicIndustry.length}`);
  } else {
    assert.ok(hierarchy.macroSector.length >= 6);
    assert.ok(hierarchy.sector.length >= 6);
    assert.ok(hierarchy.industry.length >= 10);
    assert.ok(hierarchy.basicIndustry.length >= 12);
  }

  for (const tier of [
    hierarchy.macroSector,
    hierarchy.sector,
    hierarchy.industry,
    hierarchy.basicIndustry,
  ]) {
    // Ranks must be 1..N sorted descending by compositeScore
    for (let i = 0; i < tier.length; i += 1) {
      const b = tier[i];
      assert.equal(b.rank, i + 1);
      const expectedComposite =
        Math.round((0.4 * b.relativeStrengthScore + 0.3 * b.breadthScore + 0.3 * b.earningsGrowthScore) * 10) / 10;
      assert.equal(b.compositeScore, expectedComposite);
      assert.equal(b.quadrant, classifyRrgQuadrant(b.rsRatio, b.rsMomentum));
      if (i > 0) {
        assert.ok(tier[i - 1].compositeScore >= b.compositeScore);
      }
    }
  }

  // Sum of stockCount across every tier must equal the exact live universe size
  assert.equal(hierarchy.macroSector.reduce((sum, b) => sum + b.stockCount, 0), stocks.length);
  assert.equal(hierarchy.sector.reduce((sum, b) => sum + b.stockCount, 0), stocks.length);
  assert.equal(hierarchy.industry.reduce((sum, b) => sum + b.stockCount, 0), stocks.length);
  assert.equal(hierarchy.basicIndustry.reduce((sum, b) => sum + b.stockCount, 0), stocks.length);
});

test('validateAndBuildPeerComparison enforces strict same-sector and optional same-industry guards', () => {
  const dataset = buildSeedDataset();

  // Valid same-sector comparison (IT)
  const validIt = validateAndBuildPeerComparison(dataset.stocks, 'TCS', ['INFY', 'HCLTECH'], false);
  assert.equal(validIt.ok, true);
  if (validIt.ok) {
    assert.equal(validIt.data.sector, 'IT');
    assert.equal(validIt.data.peers.length, 2);
    assert.ok(validIt.data.eligiblePeers.every((p) => p.sector === 'IT'));
    assert.equal(validIt.data.rebasedSeries12m.length, 12);
    assert.equal(validIt.data.rebasedSeries12m[0].TCS, 100);
    assert.equal(validIt.data.rebasedSeries12m[0].INFY, 100);
    assert.equal(validIt.data.rebasedSeries12m[0].HCLTECH, 100);
  }

  // Cross-sector comparison MUST be blocked with HTTP 400
  const crossSector = validateAndBuildPeerComparison(dataset.stocks, 'TCS', ['HINDALCO'], false);
  assert.equal(crossSector.ok, false);
  if (!crossSector.ok) {
    assert.equal(crossSector.status, 400);
    assert.match(crossSector.error, /Cross-sector comparison blocked/i);
  }

  // Same-industry toggle blocks Diversified Metals (VEDL) against Non - Ferrous Metals (HINDZINC)
  const crossIndustry = validateAndBuildPeerComparison(dataset.stocks, 'HINDZINC', ['VEDL'], true);
  assert.equal(crossIndustry.ok, false);
  if (!crossIndustry.ok) {
    assert.equal(crossIndustry.status, 400);
    assert.match(crossIndustry.error, /Exact-industry filter active/i);
  }

  // Same-industry toggle allows HINDALCO & NATIONALUM with HINDZINC (all Non - Ferrous Metals)
  const validIndustry = validateAndBuildPeerComparison(
    dataset.stocks,
    'HINDZINC',
    ['HINDALCO', 'NATIONALUM'],
    true
  );
  assert.equal(validIndustry.ok, true);
});

test('buildRebasedPriceSeries12m and findBestPeerTickers compute accurate benchmarks', () => {
  const dataset = buildSeedDataset();
  const itBasket = dataset.stocks.filter((s) => ['TCS', 'INFY', 'HCLTECH'].includes(s.ticker));

  const series = buildRebasedPriceSeries12m(itBasket);
  assert.equal(series.length, 12);
  for (const s of itBasket) {
    assert.equal(series[0][s.ticker], 100);
  }

  // Lowest Fwd P/E among TCS (28.4), INFY (26.8), HCLTECH (27.1) is INFY
  const bestPe = findBestPeerTickers(itBasket, (s) => s.fwdPe, 'min_positive');
  assert.equal(bestPe.has('INFY'), true);
  assert.equal(bestPe.size, 1);

  // Highest ROE among TCS (51.4), INFY (32.1), HCLTECH (24.8) is TCS
  const bestRoe = findBestPeerTickers(itBasket, (s) => s.roePct, 'max');
  assert.equal(bestRoe.has('TCS'), true);
  assert.equal(bestRoe.size, 1);
});

test('computeHierarchyRankings exposes full-hierarchy VGM factor, composite scores, and tier quintile A..F grades across all 4 live tiers', () => {
  const { stocks } = loadLiveHierarchyStocks();
  const hierarchy = computeHierarchyRankings(stocks);

  for (const tier of [
    hierarchy.macroSector,
    hierarchy.sector,
    hierarchy.industry,
    hierarchy.basicIndustry,
  ]) {
    assert.ok(tier.length > 0);
    const tierGrades = new Set<string>();
    for (const bucket of tier) {
      assert.ok(bucket.vgm, `Bucket ${bucket.name} must expose vgm ratings`);
      assert.ok(bucket.vgm.vScore !== null && bucket.vgm.vScore >= 0 && bucket.vgm.vScore <= 100);
      assert.ok(bucket.vgm.gScore !== null && bucket.vgm.gScore >= 0 && bucket.vgm.gScore <= 100);
      assert.ok(bucket.vgm.mScore !== null && bucket.vgm.mScore >= 0 && bucket.vgm.mScore <= 100);
      assert.ok(bucket.vgm.compositeVgm !== null);

      const expectedComp =
        Math.round(((bucket.vgm.vScore + bucket.vgm.gScore + bucket.vgm.mScore) / 3) * 10) / 10;
      assert.equal(bucket.vgm.compositeVgm, expectedComp);
      assert.ok(bucket.vgm.vgmGrade !== null);
      tierGrades.add(bucket.vgm.vgmGrade);
      assert.equal(
        computeWeightedVgmScore(bucket.vgm, DEFAULT_VGM_WEIGHTS),
        bucket.vgm.compositeVgm
      );
    }
    if (tier.length >= 5) {
      assert.ok(tierGrades.has('A'), 'Expected top-quintile Grade A buckets in every hierarchy tier');
      assert.ok(tierGrades.has('F'), 'Expected bottom-quintile Grade F buckets in every hierarchy tier');
    }
  }
});

test('aggregateVgmFactorScores ignores null, undefined, and NaN factor values independently without skewing averages', () => {
  const dataset = buildSeedDataset();
  const base = dataset.stocks[0];

  const stockA = {
    ...base,
    ticker: 'TESTA',
    vgmBreakdown: {
      ...base.vgmBreakdown,
      valuePercentile: 80,
      growthPercentile: Number.NaN,
      momentumPercentile: 60,
    },
  };
  const stockB = {
    ...base,
    ticker: 'TESTB',
    vgmBreakdown: {
      ...base.vgmBreakdown,
      valuePercentile: 40,
      growthPercentile: 90,
      momentumPercentile: undefined as unknown as number,
    },
  };
  const stockC = {
    ...base,
    ticker: 'TESTC',
    vgmBreakdown: {
      ...base.vgmBreakdown,
      valuePercentile: null as unknown as number,
      growthPercentile: 70,
      momentumPercentile: 80,
    },
  };

  const agg = aggregateVgmFactorScores([stockA, stockB, stockC]);
  // V = mean(80, 40) = 60; G = mean(90, 70) = 80; M = mean(60, 80) = 70
  assert.equal(agg.vScore, 60);
  assert.equal(agg.gScore, 80);
  assert.equal(agg.mScore, 70);
  assert.equal(agg.compositeVgm, 70);
  assert.equal(agg.validVCount, 2);
  assert.equal(agg.validGCount, 2);
  assert.equal(agg.validMCount, 2);

  // When all constituents miss one factor, weighted score re-normalizes over remaining non-null factors
  const partialStock = {
    ...base,
    ticker: 'PART1',
    vgmBreakdown: {
      ...base.vgmBreakdown,
      valuePercentile: null as unknown as number,
      growthPercentile: 80,
      momentumPercentile: 40,
    },
  };
  const partialOnly = aggregateVgmFactorScores([partialStock]);
  assert.equal(partialOnly.vScore, null);
  assert.equal(partialOnly.gScore, 80);
  assert.equal(partialOnly.mScore, 40);
  assert.equal(partialOnly.compositeVgm, 60);
  // With 50% V, 30% G, 20% M -> V is null so G gets 30/50 = 0.6 and M gets 20/50 = 0.4 => 48 + 16 = 64
  assert.equal(
    computeWeightedVgmScore(partialOnly, { value: 50, growth: 30, momentum: 20 }),
    64
  );
});

test('VGM weight auto-normalization and dynamic weighted re-ranking work deterministically', () => {
  assert.equal(isDefaultVgmWeights(DEFAULT_VGM_WEIGHTS), true);
  assert.equal(isDefaultVgmWeights({ value: 33.3, growth: 33.3, momentum: 33.4 }), true);
  assert.equal(isDefaultVgmWeights({ value: 60, growth: 25, momentum: 15 }), false);

  const normalized = normalizeVgmWeights({ value: 2, growth: 1, momentum: 1 });
  assert.equal(Math.round(normalized.value + normalized.growth + normalized.momentum), 100);
  assert.equal(Math.round(normalized.value), 50);

  const adjusted = adjustVgmWeight(DEFAULT_VGM_WEIGHTS, 'value', 60);
  assert.equal(adjusted.value, 60);
  assert.equal(adjusted.value + adjusted.growth + adjusted.momentum, 100);
  assert.equal(adjusted.growth, 20);
  assert.equal(adjusted.momentum, 20);

  const valueHeavyEntity = {
    vScore: 95,
    gScore: 30,
    mScore: 35,
    compositeVgm: 53.3,
    vGrade: 'A' as const,
    gGrade: 'D' as const,
    mGrade: 'D' as const,
    vgmGrade: 'C' as const,
    validVCount: 1,
    validGCount: 1,
    validMCount: 1,
  };
  const momentumHeavyEntity = {
    vScore: 25,
    gScore: 70,
    mScore: 95,
    compositeVgm: 63.3,
    vGrade: 'D' as const,
    gGrade: 'B' as const,
    mGrade: 'A' as const,
    vgmGrade: 'B' as const,
    validVCount: 1,
    validGCount: 1,
    validMCount: 1,
  };

  const valueTilt = { value: 70, growth: 15, momentum: 15 };
  const scoreA = computeWeightedVgmScore(valueHeavyEntity, valueTilt)!;
  const scoreB = computeWeightedVgmScore(momentumHeavyEntity, valueTilt)!;
  assert.ok(scoreA > scoreB, 'Value-heavy entity should outrank momentum-heavy entity under value tilt');
});

test('matchesVgmFilters supports independent factor, composite grade, and custom weighted filtering', () => {
  const dataset = buildSeedDataset();
  const state = createDefaultVgmFilterState();

  // Filter for high Growth (>= 60) and high Momentum (>= 60) regardless of Valuation
  const gmFilter = {
    ...state,
    gRange: { min: 60, max: null },
    mRange: { min: 60, max: null },
  };

  const matching = dataset.stocks.filter((s) => {
    const factors = extractStockVgmFactors(s);
    const weighted = computeWeightedVgmScore(factors, gmFilter.weights);
    return matchesVgmFilters(factors, weighted, gmFilter);
  });

  for (const s of matching) {
    const factors = extractStockVgmFactors(s);
    assert.ok((factors.gScore ?? 0) >= 60);
    assert.ok((factors.mScore ?? 0) >= 60);
  }

  // Weighted min filter respects custom weights
  const weightedFilter = {
    ...state,
    weights: { value: 10, growth: 45, momentum: 45 },
    weightedRange: { min: 70, max: null },
  };
  const weightedMatches = dataset.stocks.filter((s) => {
    const factors = extractStockVgmFactors(s);
    const weighted = computeWeightedVgmScore(factors, weightedFilter.weights);
    return matchesVgmFilters(factors, weighted, weightedFilter);
  });
  for (const s of weightedMatches) {
    const factors = extractStockVgmFactors(s);
    const weighted = computeWeightedVgmScore(factors, weightedFilter.weights)!;
    assert.ok(weighted >= 70);
  }
});

test('Zero-gap VGM engine removes duplicate earningsYieldPct, adds weightPct, applies BFSI rules, penalizes loss-makers, and enforces 70% deep-metric coverage threshold', () => {
  const seed = buildSeedDataset().stocks;
  const rankedSeed = computeVgmRankings(seed);

  for (const s of rankedSeed) {
    const b = s.vgmBreakdown;
    assert.equal(
      b.valueMetrics.some((m) => m.key === 'earningsYieldPct'),
      false,
      `${s.ticker} should not double-count earningsYieldPct`
    );
    for (const metrics of [b.valueMetrics, b.growthMetrics, b.momentumMetrics]) {
      if (metrics.length > 0) {
        const sumWt = metrics.reduce((acc, m) => acc + (m.weightPct ?? 0), 0);
        assert.ok(
          Math.abs(sumWt - 100) <= 1.0,
          `${s.ticker} sub-metric weights should normalize to ~100%, got ${sumWt}`
        );
      }
    }
    if (isBfsiStock(s)) {
      assert.equal(b.valueMetrics.some((m) => m.key === 'evEbitda'), false);
      assert.equal(b.growthMetrics.some((m) => m.key === 'opmPct'), false);
      assert.equal(b.growthMetrics.some((m) => m.key === 'rocePct'), false);
    } else {
      assert.ok(b.growthMetrics.some((m) => m.key === 'opmPct'));
    }
    assert.ok(b.momentumMetrics.some((m) => m.key === 'range52wPos'));
    assert.ok(b.momentumMetrics.some((m) => m.key === 'dma200DistPct'));
  }

  // Sparse partial-hydration test (1 of 8 sector peers has evEbitda & rocePct => 12.5% < 70%)
  const template = seed.find((s) => !isBfsiStock(s))!;
  const sparseSectorPeers: StockRecord[] = Array.from({ length: 8 }, (_, idx) => ({
    ...template,
    ticker: `SPARSE${idx}`,
    sector: 'Capital Goods',
    group: 'Electrical Equipment',
    industry: 'Heavy Electrical Equipment',
    basicIndustry: 'Heavy Electrical Equipment',
    forensicProfile: undefined,
    trailingPe: idx === 7 ? -14 : 18 + idx * 3,
    fwdPe: idx === 7 ? 0 : 15 + idx * 2,
    pbRatio: idx === 7 ? 1.1 : 3.2 + idx * 0.4,
    roePct: idx === 7 ? -9 : 18 - idx,
    opmPct: 16,
    evEbitda: idx === 0 ? 7.5 : 0,
    rocePct: idx === 0 ? 32 : 0,
    patCagr3yPct: idx === 0 ? 28 : 0,
    revenueCagr3yPct: idx === 0 ? 22 : 0,
    revenueCagr5yPct: 0,
    epsRevisionTrendPct: 0,
  }));

  const rankedSparse = computeVgmRankings(sparseSectorPeers);
  const partialHydrated = rankedSparse.find((s) => s.ticker === 'SPARSE0')!;
  assert.equal(
    partialHydrated.vgmBreakdown.valueMetrics.some((m) => m.key === 'evEbitda'),
    false,
    'Partially hydrated evEbitda (<70% peer coverage) must not skew sector Value rankings'
  );
  assert.equal(
    partialHydrated.vgmBreakdown.growthMetrics.some((m) => m.key === 'rocePct'),
    false,
    'Partially hydrated rocePct (<70% peer coverage) must not skew sector Growth rankings'
  );

  // Loss-maker penalty: SPARSE7 (negative PE & negative ROE, low P/B) must NOT rank above healthy profitable SPARSE0
  const lossMaker = rankedSparse.find((s) => s.ticker === 'SPARSE7')!;
  assert.ok(
    lossMaker.vgmBreakdown.valuePercentile < partialHydrated.vgmBreakdown.valuePercentile,
    'Loss-making low-P/B stock should receive earnings penalty below healthy profitable peer'
  );
});

test('findBestPeerTickers skips unhydrated 0 placeholders when isValid guard is supplied', () => {
  const base = buildSeedDataset().stocks.slice(0, 3);
  const unhydrated = base.map((s) => ({ ...s, rocePct: 0, evEbitda: 0 }));

  assert.equal(
    findBestPeerTickers(unhydrated, (s) => s.rocePct, 'max', (_s, v) => v !== 0).size,
    0,
    'All-zero unhydrated ROCE row must not highlight any peer as best'
  );
  assert.equal(
    findBestPeerTickers(unhydrated, (s) => s.evEbitda, 'min_positive', (s, v) => !isBfsiStock(s) && v > 0).size,
    0,
    'All-zero unhydrated EV/EBITDA row must not highlight any peer as best'
  );
});

test('4-Horizon Momentum Engine classifies Long-Term, Medium-Term, Swing, and enforces zero-hallucination Intraday scoring', () => {
  const base = buildSeedDataset().stocks;
  const tpl = base[0];

  const mkStock = (
    ticker: string,
    overrides: Partial<StockRecord>
  ): StockRecord => ({
    ...tpl,
    ticker,
    name: `${ticker} Ltd`,
    sector: 'Information Technology',
    group: 'IT - Software',
    industry: 'Computers - Software & Consulting',
    basicIndustry: 'Computers - Software & Consulting',
    forensicProfile: undefined,
    ...overrides,
  });

  const universe: StockRecord[] = [
    // Strong across all 4 horizons (with Yahoo real-time)
    mkStock('LEADER', {
      cmp: 1100,
      change6mPct: 48,
      change1yPct: 72,
      change3mPct: 26,
      change1mPct: 14,
      change10dPct: 9.5,
      change5dPct: 6.2,
      dma200: 850,
      dma50: 960,
      swingEma20: 1020,
      swingRsi14: 66,
      swingVolRatio20d: 2.1,
      deliveryPct: 62,
      intradayFeedSource: 'YAHOO_REALTIME',
      intradayOpen: 1060,
      intradayHigh: 1104,
      intradayLow: 1055,
      intradayPrevClose: 1050,
      intradayVolume: 2_500_000,
      avgVolume10d: 1_100_000,
    }),
    // Strong LT/MT trend in short-term pullback + Fyers Broker fallback intraday
    mkStock('PULLBACK', {
      cmp: 1010,
      change6mPct: 36,
      change1yPct: 55,
      change3mPct: 18,
      change1mPct: 7,
      change10dPct: -3.2,
      change5dPct: -2.4,
      dma200: 820,
      dma50: 940,
      swingEma20: 1035,
      swingRsi14: 44,
      swingVolRatio20d: 0.75,
      deliveryPct: 54,
      intradayFeedSource: 'BROKER_FYERS',
      intradayOpen: 1018,
      intradayHigh: 1022,
      intradayLow: 1002,
      intradayPrevClose: 1015,
      intradayVwap: 1014,
      intradayVolume: 600_000,
      avgVolume10d: 850_000,
    }),
    // Delayed Yahoo & Broker offline -> Intraday MUST stay strictly null (UNAVAILABLE)
    mkStock('DELAYED_OFFLINE', {
      cmp: 950,
      change6mPct: 5,
      change1yPct: 10,
      change3mPct: 8,
      change1mPct: 5,
      change10dPct: 3.1,
      change5dPct: 1.8,
      dma200: 910,
      dma50: 925,
      swingEma20: 938,
      swingRsi14: 58,
      swingVolRatio20d: 1.2,
      deliveryPct: 48,
      intradayFeedSource: 'UNAVAILABLE',
      intradayDelayMinutes: 15,
      intradayOpen: null,
      intradayHigh: null,
      intradayLow: null,
      intradayPrevClose: null,
      intradayVolume: null,
    }),
    // Weak laggard across all horizons (Yahoo real-time negative session)
    mkStock('LAGGARD', {
      cmp: 700,
      change6mPct: -24,
      change1yPct: -32,
      change3mPct: -14,
      change1mPct: -9,
      change10dPct: -5.5,
      change5dPct: -3.8,
      dma200: 880,
      dma50: 790,
      swingEma20: 745,
      swingRsi14: 31,
      swingVolRatio20d: 0.65,
      deliveryPct: 32,
      intradayFeedSource: 'YAHOO_REALTIME',
      intradayOpen: 720,
      intradayHigh: 722,
      intradayLow: 698,
      intradayPrevClose: 724,
      intradayVolume: 400_000,
      avgVolume10d: 750_000,
    }),
  ];

  const ranked = computeVgmRankings(universe);
  const leader = ranked.find((s) => s.ticker === 'LEADER')!;
  const pullback = ranked.find((s) => s.ticker === 'PULLBACK')!;
  const delayed = ranked.find((s) => s.ticker === 'DELAYED_OFFLINE')!;
  const laggard = ranked.find((s) => s.ticker === 'LAGGARD')!;

  assert.ok(leader.vgmBreakdown.momentumHorizons, 'momentumHorizons breakdown must be populated');
  assert.equal(leader.vgmBreakdown.momentumHorizons!.alignmentTag, 'ALL_HORIZON_LEADER');
  assert.equal(pullback.vgmBreakdown.momentumHorizons!.alignmentTag, 'PULLBACK_IN_UPTREND');
  assert.equal(laggard.vgmBreakdown.momentumHorizons!.alignmentTag, 'DOWNTREND_WEAKNESS');

  // Strict zero-hallucination checks
  assert.equal(delayed.vgmBreakdown.momentumHorizons!.intraday.score, null);
  assert.equal(delayed.vgmBreakdown.momentumHorizons!.intraday.grade, null);
  assert.equal(delayed.vgmBreakdown.momentumHorizons!.intraday.source, 'UNAVAILABLE');
  assert.equal(getStockMomentumForHorizon(delayed, 'intraday').score, null);

  // Broker fallback produces real intraday score with BROKER_FYERS provenance
  assert.equal(pullback.vgmBreakdown.momentumHorizons!.intraday.source, 'BROKER_FYERS');
  assert.ok(typeof pullback.vgmBreakdown.momentumHorizons!.intraday.score === 'number');

  // Leader scores highest across LT, MT, Swing, and Intraday
  assert.ok(
    (leader.vgmBreakdown.momentumHorizons!.longTerm.score ?? 0) >
      (laggard.vgmBreakdown.momentumHorizons!.longTerm.score ?? 100)
  );
  assert.ok(
    (leader.vgmBreakdown.momentumHorizons!.swing.score ?? 0) >
      (pullback.vgmBreakdown.momentumHorizons!.swing.score ?? 100)
  );
  assert.ok(
    (leader.vgmBreakdown.momentumHorizons!.intraday.score ?? 0) >
      (laggard.vgmBreakdown.momentumHorizons!.intraday.score ?? 100)
  );

  // Horizon lens extraction keeps canonical baseline intact while swapping M cleanly on other lenses
  const canonDelayed = extractStockVgmFactors(delayed, 'canonical');
  assert.equal(canonDelayed.mScore, delayed.vgmBreakdown.momentumPercentile);
  const intradayDelayed = extractStockVgmFactors(delayed, 'intraday');
  assert.equal(intradayDelayed.mScore, null);
  assert.equal(intradayDelayed.mGrade, null);
});

test('STRATEGY_PLAYBOOKS horizon mapping and High-RVol Movers enforce zero-hallucination intraday RVol', () => {
  const baseDataset = buildSeedDataset();
  const tpl = baseDataset.stocks[0];
  const mk = (ticker: string, patch: Partial<StockRecord>): StockRecord => ({
    ...tpl,
    ticker,
    name: `${ticker} Ltd`,
    sector: 'IT',
    cmp: 1000,
    change1dPct: 2.5,
    change5dPct: 4.5,
    change10dPct: 7.0,
    change1mPct: 12,
    change3mPct: 18,
    change6mPct: 30,
    change1yPct: 42,
    dma200: 850,
    dma50: 930,
    above200Dma: true,
    above50Dma: true,
    swingEma20: 960,
    swingRsi14: 64,
    swingVolRatio20d: 1.9,
    deliveryPct: 58,
    intradayFeedSource: 'YAHOO_REALTIME',
    intradayOpen: 980,
    intradayHigh: 1004,
    intradayLow: 978,
    intradayPrevClose: 975,
    intradayVwap: 995,
    intradayVolume: 2_200_000,
    avgVolume10d: 1_000_000,
    ...patch,
  });

  const universe = computeVgmRankings([
    mk('RT_SURGE', {
      swingVolRatio20d: 2.4,
      intradayVolume: 2_800_000,
      avgVolume10d: 1_000_000,
      change1dPct: 3.1,
      change5dPct: 6.2,
      change10dPct: 9.5,
      intradayFeedSource: 'YAHOO_REALTIME',
    }),
    mk('FYERS_SURGE', {
      swingVolRatio20d: 1.8,
      intradayVolume: 1_900_000,
      avgVolume10d: 1_000_000,
      change1dPct: 2.2,
      change5dPct: 3.5,
      change10dPct: 5.5,
      intradayFeedSource: 'BROKER_FYERS',
    }),
    mk('NEUTRAL_RT', {
      swingVolRatio20d: 0.9,
      intradayVolume: 900_000,
      avgVolume10d: 1_000_000,
      change1dPct: 0.2,
      change5dPct: 0.5,
      change10dPct: 1.0,
      intradayFeedSource: 'YAHOO_REALTIME',
      intradayOpen: 1000,
      intradayHigh: 1003,
      intradayLow: 997,
      intradayPrevClose: 998,
      intradayVwap: 1000,
    }),
    mk('DELAYED_HIGH_VOL', {
      swingVolRatio20d: 2.1,
      intradayVolume: 3_500_000,
      avgVolume10d: 1_000_000,
      change1dPct: 4.0,
      change5dPct: 5.0,
      change10dPct: 8.0,
      intradayFeedSource: 'UNAVAILABLE',
      intradayOpen: null,
      intradayHigh: null,
      intradayLow: null,
      intradayPrevClose: null,
    }),
    mk('QUIET_LAGGARD', {
      swingVolRatio20d: 0.7,
      intradayVolume: 600_000,
      avgVolume10d: 1_000_000,
      change1dPct: -1.8,
      change5dPct: -3.2,
      change10dPct: -6.0,
      change1mPct: -9,
      change3mPct: -12,
      change6mPct: -20,
      change1yPct: -25,
      dma200: 1150,
      dma50: 1080,
      above200Dma: false,
      above50Dma: false,
      swingEma20: 1040,
      swingRsi14: 34,
      intradayFeedSource: 'YAHOO_REALTIME',
      intradayOpen: 1020,
      intradayHigh: 1022,
      intradayLow: 998,
      intradayPrevClose: 1018,
    }),
  ]);

  const rtSurge = universe.find((s) => s.ticker === 'RT_SURGE')!;
  const fyersSurge = universe.find((s) => s.ticker === 'FYERS_SURGE')!;
  const delayed = universe.find((s) => s.ticker === 'DELAYED_HIGH_VOL')!;

  assert.equal(getStockSwingRvol(rtSurge), 2.4);
  assert.equal(getStockIntradayRvol(rtSurge), 2.8);
  assert.equal(getStockIntradayRvol(fyersSurge), 1.9);
  assert.equal(getStockIntradayRvol(delayed), null, 'Delayed/offline equity must not fabricate intraday RVol');

  assert.equal(PLAYBOOK_BY_ID.get('__smart_low_beta_compounders')?.momentumHorizon, 'longTerm');
  assert.equal(PLAYBOOK_BY_ID.get('__smart_stealth_amfi')?.momentumHorizon, 'mediumTerm');
  assert.equal(PLAYBOOK_BY_ID.get('__smart_vcp_hi_deliv')?.momentumHorizon, 'swing');
  assert.equal(PLAYBOOK_BY_ID.get('__smart_swing_rvol_movers')?.momentumHorizon, 'swing');
  assert.equal(PLAYBOOK_BY_ID.get('__smart_intraday_rvol_movers')?.momentumHorizon, 'intraday');

  const swingPb = PLAYBOOK_BY_ID.get('__smart_swing_rvol_movers')!;
  const swingHits = evaluateStrategyPlaybook(swingPb, universe, {});
  assert.ok(swingHits.some((s) => s.ticker === 'RT_SURGE'));
  assert.ok(swingHits.every((s) => s.ticker !== 'QUIET_LAGGARD'));

  const intradayPb = PLAYBOOK_BY_ID.get('__smart_intraday_rvol_movers')!;
  const intradayHits = evaluateStrategyPlaybook(intradayPb, universe, {});
  assert.ok(intradayHits.some((s) => s.ticker === 'RT_SURGE'));
  assert.ok(intradayHits.some((s) => s.ticker === 'FYERS_SURGE'));
  assert.ok(
    intradayHits.every((s) => s.ticker !== 'DELAYED_HIGH_VOL'),
    'UNAVAILABLE feed stock must be excluded from Intraday High-RVol Movers'
  );

  // NL parser & preset checks for Swing / Intraday RVol
  const parsedSwing = parseNaturalLanguageQueryDeterministic('swing movers with high rvol > 1.8');
  assert.ok(parsedSwing.some((p) => p.field === 'swingRvol' && p.value === 1.8));
  const nlFiltered = applyNlScreenerPills(universe, parsedSwing);
  assert.ok(nlFiltered.some((s) => s.ticker === 'RT_SURGE'));
  assert.ok(nlFiltered.every((s) => (getStockSwingRvol(s) ?? 0) >= 1.8));

  const parsedIntraday = parseNaturalLanguageQueryDeterministic('intraday high rvol movers');
  assert.ok(parsedIntraday.some((p) => p.field === 'intradayRvol'));
  const nlIdFiltered = applyClientNlPills(universe, parsedIntraday);
  assert.ok(nlIdFiltered.every((s) => s.ticker !== 'DELAYED_HIGH_VOL'));

  const swingPreset = DEFAULT_NL_PRESETS.find((p) => p.id === 'preset_swing_rvol_movers');
  const idPreset = DEFAULT_NL_PRESETS.find((p) => p.id === 'preset_intraday_rvol_movers');
  assert.equal(swingPreset?.momentumHorizon, 'swing');
  assert.equal(idPreset?.momentumHorizon, 'intraday');
  assert.ok(STRATEGY_PLAYBOOKS.length >= 16);
});

test('Daily Intraday Sector Heatmap accurately toggles Previous Day Close vs Today Open and excludes UNAVAILABLE feeds', () => {
  const tpl = buildSeedDataset().stocks[0];
  const mk = (ticker: string, patch: Partial<StockRecord>): StockRecord => ({
    ...tpl,
    ticker,
    name: `${ticker} Ltd`,
    ...patch,
  });
  const stocks: StockRecord[] = [
    // Information Technology: gaps UP (+2.0% at Open vs Prev Close 1000 -> Open 1020), then FADES to CMP 1005
    // vs Prev Close: +0.50% (GREEN) | vs Today Open: (1005 - 1020)/1020 = -1.47% (RED!)
    mk('IT_GAPFADE', {
      sector: 'Information Technology',
      marketCapCr: 300_000,
      cmp: 1005,
      intradayFeedSource: 'YAHOO_REALTIME',
      intradayPrevClose: 1000,
      intradayOpen: 1020,
      intradayHigh: 1025,
      intradayLow: 1002,
      intradayVolume: 2_000_000,
      avgVolume10d: 1_000_000,
    }),
    // Second IT constituent: flat gap, steady +1.0% vs both Prev Close and Open (cap 100,000 Cr -> 25% weight)
    mk('IT_STEADY', {
      sector: 'Information Technology',
      marketCapCr: 100_000,
      cmp: 505,
      intradayFeedSource: 'BROKER_FYERS',
      intradayPrevClose: 500,
      intradayOpen: 500,
      intradayHigh: 507,
      intradayLow: 499,
      intradayVolume: 1_500_000,
      avgVolume10d: 1_000_000,
    }),
    // Healthcare: UNAVAILABLE delayed stock -> MUST NEVER leak change1dPct into intraday heatmap
    mk('HLTH_DELAYED', {
      sector: 'Healthcare',
      marketCapCr: 80_000,
      cmp: 900,
      change1dPct: 4.5,
      intradayFeedSource: 'UNAVAILABLE',
      intradayPrevClose: null,
      intradayOpen: null,
      intradayHigh: null,
      intradayLow: null,
    }),
    // Metals: gaps DOWN (-2.0% Prev Close 200 -> Open 196), then RALLIES to 198
    // vs Prev Close: -1.00% (RED) | vs Today Open: +1.02% (GREEN!)
    mk('METAL_REVERSAL', {
      sector: 'Metals & Mining',
      marketCapCr: 50_000,
      cmp: 198,
      intradayFeedSource: 'YAHOO_REALTIME',
      intradayPrevClose: 200,
      intradayOpen: 196,
      intradayHigh: 199,
      intradayLow: 195,
      intradayVolume: 3_000_000,
      avgVolume10d: 1_500_000,
    }),
  ];

  const vsPrevClose = buildSectorIntradayHeatmap(stocks, 'PREV_CLOSE');
  assert.equal(vsPrevClose.eligibleStocks, 3);
  assert.equal(vsPrevClose.unavailableCount, 1);
  assert.equal(vsPrevClose.yahooRealtimeCount, 2);
  assert.equal(vsPrevClose.brokerFyersCount, 1);

  const itPrev = vsPrevClose.sectors.find((s) => s.sector === 'Information Technology')!;
  // Cap-weighted IT vs Prev Close = (0.50 * 300k + 1.00 * 100k) / 400k = +0.63% (rounded 0.625 -> 0.63)
  assert.equal(itPrev.capWeightedReturnPct, 0.63);
  assert.equal(itPrev.advancers, 2);
  assert.equal(itPrev.decliners, 0);

  const metalPrev = vsPrevClose.sectors.find((s) => s.sector === 'Metals & Mining')!;
  assert.equal(metalPrev.capWeightedReturnPct, -1.0);
  assert.equal(metalPrev.avgGapPct, -2.0);

  const hlthPrev = vsPrevClose.sectors.find((s) => s.sector === 'Healthcare')!;
  assert.equal(hlthPrev.eligibleCount, 0);
  assert.equal(hlthPrev.capWeightedReturnPct, null);
  assert.equal(hlthPrev.openWeightedPct, null);
  assert.equal(hlthPrev.prevCloseWeightedPct, null);

  const vsTodayOpen = buildSectorIntradayHeatmap(stocks, 'TODAY_OPEN');
  const itOpen = vsTodayOpen.sectors.find((s) => s.sector === 'Information Technology')!;
  // Cap-weighted IT vs Today Open = (-1.47 * 300k + 1.00 * 100k) / 400k = -0.85%
  assert.equal(itOpen.capWeightedReturnPct, -0.85);
  assert.equal(itOpen.advancers, 1); // IT_STEADY above open
  assert.equal(itOpen.decliners, 1); // IT_GAPFADE below open!

  const metalOpen = vsTodayOpen.sectors.find((s) => s.sector === 'Metals & Mining')!;
  assert.equal(metalOpen.capWeightedReturnPct, 1.02); // Reversal positive vs Open!
  assert.equal(vsTodayOpen.sectors[0].sector, 'Metals & Mining'); // Leader sorted to #1 under TODAY_OPEN!
});

test('Bearish / Short-Side Smart Strategy Playbooks cover all 4 horizons, honor zero-hallucination intraday feeds, and isolate shorts from bullish leaders', () => {
  const bearishPlaybooks = STRATEGY_PLAYBOOKS.filter((pb) => pb.direction === 'BEARISH');
  assert.ok(bearishPlaybooks.length >= 8, `Expected >= 8 bearish playbooks, got ${bearishPlaybooks.length}`);
  for (const h of ['longTerm', 'mediumTerm', 'swing', 'intraday', 'canonical'] as const) {
    assert.ok(
      bearishPlaybooks.some((pb) => pb.momentumHorizon === h),
      `Expected at least one bearish playbook for momentum horizon ${h}`
    );
  }

  const tpl = buildSeedDataset().stocks[0];
  const mk = (ticker: string, patch: Partial<StockRecord>): StockRecord => ({
    ...tpl,
    ticker,
    name: `${ticker} Ltd`,
    sector: 'Information Technology',
    forensicProfile: undefined,
    ...patch,
  });

  const mkReading = (
    horizon: 'longTerm' | 'mediumTerm' | 'swing' | 'intraday',
    score: number | null,
    grade: 'A' | 'B' | 'C' | 'D' | 'F' | null,
    source: 'DAILY_BARS' | 'YAHOO_REALTIME' | 'BROKER_FYERS' | 'UNAVAILABLE'
  ) => ({
    horizon,
    label: horizon,
    timeframeLabel: horizon,
    score,
    grade,
    source,
    metrics: [],
  });

  const bullLeader = mk('BULL_LEADER', {
    cmp: 1200,
    dma200: 950,
    dma50: 1100,
    above200Dma: true,
    above50Dma: true,
    high52w: 1220,
    low52w: 700,
    change1dPct: 3.4,
    change5dPct: 6.5,
    change1mPct: 14.0,
    change3mPct: 24.0,
    change6mPct: 45.0,
    deliveryPct: 62,
    swingVolRatio20d: 2.2,
    vgmGrade: 'A',
    mGrade: 'A',
    intradayFeedSource: 'YAHOO_REALTIME',
    intradayOpen: 1165,
    intradayPrevClose: 1160,
    intradayHigh: 1205,
    intradayLow: 1160,
    intradayVolume: 2_500_000,
    avgVolume10d: 1_000_000,
    vgmBreakdown: {
      ...tpl.vgmBreakdown,
      valuePercentile: 75,
      growthPercentile: 82,
      momentumPercentile: 88,
      compositeScore: 84,
      momentumHorizons: {
        longTerm: mkReading('longTerm', 86, 'A', 'DAILY_BARS'),
        mediumTerm: mkReading('mediumTerm', 84, 'A', 'DAILY_BARS'),
        swing: mkReading('swing', 82, 'A', 'DAILY_BARS'),
        intraday: mkReading('intraday', 85, 'A', 'YAHOO_REALTIME'),
        alignmentTag: 'ALL_HORIZON_LEADER',
        alignmentLabel: 'All-Horizon Leader',
        alignmentSummary: 'Strong across all 4 horizons',
      },
    },
  });

  const stage4Short = mk('STAGE4_BEAR', {
    cmp: 410,
    dma200: 560,
    dma50: 470,
    above200Dma: false,
    above50Dma: false,
    high52w: 690,
    low52w: 400,
    change1dPct: -2.4,
    change5dPct: -5.2,
    change1mPct: -11.5,
    change3mPct: -22.0,
    change6mPct: -34.0,
    deliveryPct: 58,
    swingVolRatio20d: 2.1,
    vgmGrade: 'F',
    mGrade: 'F',
    piotroskiFScore: 3,
    promoterPledgePct: 35,
    intradayFeedSource: 'YAHOO_REALTIME',
    intradayOpen: 422,
    intradayPrevClose: 420,
    intradayHigh: 424,
    intradayLow: 408,
    intradayVolume: 2_800_000,
    avgVolume10d: 1_100_000,
    vgmBreakdown: {
      ...tpl.vgmBreakdown,
      valuePercentile: 30,
      growthPercentile: 24,
      momentumPercentile: 18,
      compositeScore: 22,
      momentumHorizons: {
        longTerm: mkReading('longTerm', 16, 'F', 'DAILY_BARS'),
        mediumTerm: mkReading('mediumTerm', 18, 'F', 'DAILY_BARS'),
        swing: mkReading('swing', 15, 'F', 'DAILY_BARS'),
        intraday: mkReading('intraday', 14, 'F', 'YAHOO_REALTIME'),
        alignmentTag: 'DOWNTREND_WEAKNESS',
        alignmentLabel: 'Downtrend Weakness',
        alignmentSummary: 'Weak across all 4 horizons',
      },
    },
  });

  const deadCatFade = mk('DEADCAT_SHORT', {
    cmp: 310,
    dma200: 420,
    dma50: 325,
    above200Dma: false,
    above50Dma: false,
    high52w: 490,
    low52w: 270,
    change1dPct: -1.8,
    change5dPct: 2.6,
    change1mPct: -4.0,
    vgmBreakdown: {
      ...tpl.vgmBreakdown,
      momentumPercentile: 30,
      momentumHorizons: {
        longTerm: mkReading('longTerm', 25, 'D', 'DAILY_BARS'),
        mediumTerm: mkReading('mediumTerm', 34, 'D', 'DAILY_BARS'),
        swing: mkReading('swing', 54, 'C', 'DAILY_BARS'),
        intraday: mkReading('intraday', null, null, 'UNAVAILABLE'),
        alignmentTag: 'MIXED_DRIFT',
        alignmentLabel: 'Mixed Drift',
        alignmentSummary: 'Counter-trend bounce rolling over',
      },
    },
  });

  // Zero-hallucination guard: delayed/unavailable stock plunging -6% MUST NOT enter intraday sell-off watchlist
  const delayedCrash = mk('DELAYED_CRASH', {
    cmp: 250,
    dma200: 360,
    dma50: 300,
    above200Dma: false,
    above50Dma: false,
    change1dPct: -6.2,
    intradayFeedSource: 'UNAVAILABLE',
    intradayOpen: null,
    intradayPrevClose: null,
    intradayVolume: null,
    avgVolume10d: 1_000_000,
    vgmBreakdown: {
      ...tpl.vgmBreakdown,
      momentumPercentile: 12,
      momentumHorizons: {
        longTerm: mkReading('longTerm', 15, 'F', 'DAILY_BARS'),
        mediumTerm: mkReading('mediumTerm', 14, 'F', 'DAILY_BARS'),
        swing: mkReading('swing', 12, 'F', 'DAILY_BARS'),
        intraday: mkReading('intraday', null, null, 'UNAVAILABLE'),
        alignmentTag: 'DOWNTREND_WEAKNESS',
        alignmentLabel: 'Downtrend Weakness',
        alignmentSummary: 'Delayed feed unavailable for intraday',
      },
    },
  });

  const universe = [bullLeader, stage4Short, deadCatFade, delayedCrash];
  const ctx = buildPlaybookContext({
    deals: [
      {
        id: 'd1',
        date: '2026-04-01',
        ticker: 'STAGE4_BEAR',
        companyName: 'STAGE4_BEAR Ltd',
        entity: 'Global Fund LP',
        dealType: 'BLOCK',
        side: 'SELL',
        quantity: 500_000,
        avgPrice: 415,
        dealSizeCr: 20.75,
        pctEquity: 1.4,
        exchange: 'NSE',
      },
    ],
    disclosures: [
      {
        id: 'r1',
        timestampIst: '10:00 IST',
        dateIso: '2026-04-01',
        exchange: 'NSE',
        ticker: 'STAGE4_BEAR',
        companyName: 'STAGE4_BEAR Ltd',
        headline: 'Weak quarterly EBITDA margin and orderbook contraction',
        category: 'Pre-Quarter Business Updates',
        keyMetricLabel: 'EBITDA Margin',
        keyMetricValue: '-180 bps YoY',
        impact: 'MISS / CAUTIOUS',
        filingSummary: 'Margins missed consensus by 180 bps.',
        earningsReadThrough: 'FY27 EPS downgrade risk.',
      },
    ],
  });

  const stage4Matches = evaluateStrategyPlaybook(
    PLAYBOOK_BY_ID.get('__smart_bear_stage4_breakdown')!,
    universe,
    ctx
  ).map((s) => s.ticker);
  assert.ok(stage4Matches.includes('STAGE4_BEAR'));
  assert.ok(!stage4Matches.includes('BULL_LEADER'));

  const instDistMatches = evaluateStrategyPlaybook(
    PLAYBOOK_BY_ID.get('__smart_bear_inst_distribution')!,
    universe,
    ctx
  ).map((s) => s.ticker);
  assert.ok(instDistMatches.includes('STAGE4_BEAR'));
  assert.ok(!instDistMatches.includes('BULL_LEADER'));

  const deadCatMatches = evaluateStrategyPlaybook(
    PLAYBOOK_BY_ID.get('__smart_bear_dead_cat_bounce')!,
    universe,
    ctx
  ).map((s) => s.ticker);
  assert.ok(deadCatMatches.includes('DEADCAT_SHORT'));
  assert.ok(!deadCatMatches.includes('BULL_LEADER'));

  const swingBreakMatches = evaluateStrategyPlaybook(
    PLAYBOOK_BY_ID.get('__smart_bear_swing_rvol_breakdown')!,
    universe,
    ctx
  ).map((s) => s.ticker);
  assert.ok(swingBreakMatches.includes('STAGE4_BEAR'));
  assert.ok(!swingBreakMatches.includes('BULL_LEADER'));

  const forensicMatches = evaluateStrategyPlaybook(
    PLAYBOOK_BY_ID.get('__smart_bear_forensic_trap')!,
    universe,
    ctx
  ).map((s) => s.ticker);
  assert.ok(forensicMatches.includes('STAGE4_BEAR'));
  assert.ok(!forensicMatches.includes('BULL_LEADER'));

  const intradaySellMatches = evaluateStrategyPlaybook(
    PLAYBOOK_BY_ID.get('__smart_bear_intraday_rvol_selloff')!,
    universe,
    ctx
  ).map((s) => s.ticker);
  assert.ok(intradaySellMatches.includes('STAGE4_BEAR'), 'Live Yahoo RT sell-off must qualify');
  assert.ok(!intradaySellMatches.includes('DELAYED_CRASH'), 'UNAVAILABLE delayed stock must never leak into intraday sell-offs');
  assert.ok(!intradaySellMatches.includes('BULL_LEADER'), 'Bullish leader must not qualify as intraday sell-off');

  const intradayBullMatches = evaluateStrategyPlaybook(
    PLAYBOOK_BY_ID.get('__smart_intraday_rvol_movers')!,
    universe,
    ctx
  ).map((s) => s.ticker);
  assert.ok(intradayBullMatches.includes('BULL_LEADER'));
  assert.ok(!intradayBullMatches.includes('STAGE4_BEAR'), 'Bullish and bearish intraday movers must stay mutually exclusive');

  // Bearish NL Screener Presets match stage4Short on both client & server evaluators
  const bearSwingPreset = DEFAULT_NL_PRESETS.find((p) => p.id === 'preset_bear_swing_rvol_breakdowns');
  const bearStage4Preset = DEFAULT_NL_PRESETS.find((p) => p.id === 'preset_bear_stage4_short');
  assert.ok(bearSwingPreset && bearStage4Preset, 'Bearish NL screener presets must be registered');
  assert.deepEqual(
    applyClientNlPills(universe, bearSwingPreset.pills).map((s) => s.ticker),
    ['STAGE4_BEAR']
  );
  assert.deepEqual(
    applyNlScreenerPills(universe, bearStage4Preset.pills).map((s) => s.ticker),
    ['STAGE4_BEAR', 'DEADCAT_SHORT']
  );
});

test('10 Intraday Watchlists (5 Bullish + 5 Bearish) accurately detect ORB, Gap-Up/Down, V-Reversal, Gap Fade, and VWAP Breakouts while strictly excluding UNAVAILABLE quotes', () => {
  const intradayPlaybooks = STRATEGY_PLAYBOOKS.filter((pb) => pb.momentumHorizon === 'intraday');
  assert.equal(intradayPlaybooks.length, 10, `Expected 10 intraday playbooks, got ${intradayPlaybooks.length}`);
  assert.equal(intradayPlaybooks.filter((p) => p.direction === 'BULLISH').length, 5);
  assert.equal(intradayPlaybooks.filter((p) => p.direction === 'BEARISH').length, 5);

  const tpl = buildSeedDataset().stocks[0];
  const mkReading = (
    horizon: 'longTerm' | 'mediumTerm' | 'swing' | 'intraday',
    score: number | null,
    grade: 'A' | 'B' | 'C' | 'D' | 'F' | null,
    source: 'DAILY_BARS' | 'YAHOO_REALTIME' | 'BROKER_FYERS' | 'UNAVAILABLE'
  ) => ({
    horizon,
    label: horizon,
    timeframeLabel: horizon,
    score,
    grade,
    source,
    metrics: [],
  });

  const mk = (ticker: string, idScore: number | null, patch: Partial<StockRecord>): StockRecord => ({
    ...tpl,
    ticker,
    name: `${ticker} Ltd`,
    sector: 'Information Technology',
    forensicProfile: undefined,
    intradayFeedSource: idScore === null ? 'UNAVAILABLE' : 'YAHOO_REALTIME',
    vgmBreakdown: {
      ...tpl.vgmBreakdown,
      momentumHorizons: {
        longTerm: mkReading('longTerm', 55, 'C', 'DAILY_BARS'),
        mediumTerm: mkReading('mediumTerm', 55, 'C', 'DAILY_BARS'),
        swing: mkReading('swing', 55, 'C', 'DAILY_BARS'),
        intraday: mkReading(
          'intraday',
          idScore,
          idScore === null ? null : idScore >= 60 ? 'B' : 'D',
          idScore === null ? 'UNAVAILABLE' : 'YAHOO_REALTIME'
        ),
        alignmentTag: 'MIXED_DRIFT',
        alignmentLabel: 'Mixed',
        alignmentSummary: 'Test stock',
      },
    },
    ...patch,
  });

  // 1. Bullish Open = Low + Day-High VWAP Breakout
  const openLowBull = mk('OPEN_LOW_BULL', 78, {
    above50Dma: true,
    intradayPrevClose: 1000,
    intradayOpen: 1002,
    intradayLow: 1001, // 0.10% wick
    intradayHigh: 1030,
    cmp: 1028, // +2.59% from open, rangePos = 0.93, dayRange = 2.9%
    intradayVwap: 1015,
    change1dPct: 2.8,
    intradayVolume: 2_000_000,
    avgVolume10d: 1_000_000,
  });

  // 2. Bullish Gap-Up & Go
  const gapUpGo = mk('GAP_UP_GO', 72, {
    above50Dma: true,
    intradayPrevClose: 500,
    intradayOpen: 510, // +2.0% gap
    intradayLow: 505, // 0.98% wick (so not Open=Low)
    intradayHigh: 520,
    cmp: 516, // +1.18% above open, rangePos = 0.73
    change1dPct: 3.2,
    intradayVolume: 1_600_000,
    avgVolume10d: 1_000_000,
  });

  // 3. Bullish Gap-Down V-Reversal
  const gapDownRev = mk('GAP_DOWN_REV', 62, {
    above50Dma: true,
    intradayPrevClose: 200,
    intradayOpen: 196, // -2.0% gap down
    intradayLow: 194,
    intradayHigh: 201,
    cmp: 200, // +2.04% above open, rangePos = 0.86
    change1dPct: 0.0,
    intradayVolume: 1_800_000,
    avgVolume10d: 1_000_000,
  });

  // 4. Bearish Open = High + Day-Low VWAP Short
  const openHighBear = mk('OPEN_HIGH_BEAR', 18, {
    above50Dma: false,
    intradayFeedSource: 'BROKER_FYERS',
    intradayPrevClose: 800,
    intradayOpen: 798,
    intradayHigh: 799, // 0.125% wick
    intradayLow: 770,
    cmp: 772, // -3.26% below open, rangePos = 0.07, dayRange = 3.77%
    intradayVwap: 785,
    change1dPct: -3.5,
    intradayVolume: 2_200_000,
    avgVolume10d: 1_000_000,
  });

  // 5. Bearish Gap-Up Fade (Long Trap)
  const gapUpFade = mk('GAP_UP_FADE', 32, {
    above50Dma: true,
    intradayPrevClose: 400,
    intradayOpen: 408, // +2.0% gap up
    intradayHigh: 412,
    intradayLow: 398,
    cmp: 401, // -1.72% below open, rangePos = 0.21
    change1dPct: 0.25,
    intradayVolume: 1_700_000,
    avgVolume10d: 1_000_000,
  });

  // 6. Bearish Gap-Down & Breakdown
  const gapDownBreak = mk('GAP_DOWN_BREAK', 24, {
    above50Dma: false,
    intradayPrevClose: 600,
    intradayOpen: 588, // -2.0% gap down
    intradayHigh: 594, // >0.35% wick above open
    intradayLow: 576,
    cmp: 580, // -1.36% below open, rangePos = 0.22
    change1dPct: -3.33,
    intradayVolume: 1_600_000,
    avgVolume10d: 1_000_000,
  });

  // 7. UNAVAILABLE delayed stock with tempting OHLC numbers -> MUST NEVER MATCH ANY INTRADAY WATCHLIST
  const delayedFake = mk('DELAYED_FAKE', null, {
    above50Dma: true,
    intradayFeedSource: 'UNAVAILABLE',
    intradayPrevClose: 100,
    intradayOpen: 102,
    intradayLow: 102,
    intradayHigh: 108,
    cmp: 108,
    change1dPct: 8.0,
    intradayVolume: 5_000_000,
    avgVolume10d: 1_000_000,
  });

  const universe = [
    openLowBull,
    gapUpGo,
    gapDownRev,
    openHighBear,
    gapUpFade,
    gapDownBreak,
    delayedFake,
  ];
  const ctx = buildPlaybookContext({});

  const evalIds = (id: string) =>
    evaluateStrategyPlaybook(PLAYBOOK_BY_ID.get(id)!, universe, ctx).map((s) => s.ticker);

  assert.ok(evalIds('__smart_intraday_open_low_drive').includes('OPEN_LOW_BULL'));
  assert.ok(!evalIds('__smart_intraday_open_low_drive').includes('OPEN_HIGH_BEAR'));

  assert.ok(evalIds('__smart_intraday_gap_up_go').includes('GAP_UP_GO'));
  assert.ok(!evalIds('__smart_intraday_gap_up_go').includes('GAP_UP_FADE'));

  assert.ok(evalIds('__smart_intraday_gap_down_reversal').includes('GAP_DOWN_REV'));
  assert.ok(!evalIds('__smart_intraday_gap_down_reversal').includes('GAP_DOWN_BREAK'));

  assert.ok(evalIds('__smart_intraday_day_high_vwap_breakout').includes('OPEN_LOW_BULL'));
  assert.ok(!evalIds('__smart_intraday_day_high_vwap_breakout').includes('OPEN_HIGH_BEAR'));

  assert.ok(evalIds('__smart_bear_intraday_open_high_rejection').includes('OPEN_HIGH_BEAR'));
  assert.ok(!evalIds('__smart_bear_intraday_open_high_rejection').includes('OPEN_LOW_BULL'));

  assert.ok(evalIds('__smart_bear_intraday_gap_up_fade').includes('GAP_UP_FADE'));
  assert.ok(!evalIds('__smart_bear_intraday_gap_up_fade').includes('GAP_UP_GO'));

  assert.ok(evalIds('__smart_bear_intraday_gap_down_breakdown').includes('GAP_DOWN_BREAK'));
  assert.ok(!evalIds('__smart_bear_intraday_gap_down_breakdown').includes('GAP_DOWN_REV'));

  assert.ok(evalIds('__smart_bear_intraday_day_low_vwap_breakdown').includes('OPEN_HIGH_BEAR'));
  assert.ok(!evalIds('__smart_bear_intraday_day_low_vwap_breakdown').includes('OPEN_LOW_BULL'));

  // Zero-hallucination assertion across ALL 10 intraday watchlists
  for (const pb of intradayPlaybooks) {
    const matches = evalIds(pb.id);
    assert.ok(
      !matches.includes('DELAYED_FAKE'),
      `UNAVAILABLE stock must never appear in intraday playbook ${pb.id}`
    );
  }
});

test('GFS Bearish DWM (Chartink F&O) enforces exact {33489} Futures segment, 36 < Daily RSI < 42, Weekly <= 40, Monthly <= 40, and zero-hallucination null guards', () => {
  const gfs = PLAYBOOK_BY_ID.get('__smart_bear_gfs_dwm');
  assert.ok(gfs, 'Expected __smart_bear_gfs_dwm playbook to be registered');
  assert.equal(gfs.direction, 'BEARISH');
  assert.equal(gfs.momentumHorizon, 'swing');
  assert.equal(gfs.requiresDwmRsiSync, true);

  const tpl = buildSeedDataset().stocks[0];
  const mk = (ticker: string, patch: Partial<StockRecord>): StockRecord => ({
    ...tpl,
    ticker,
    name: `${ticker} Ltd`,
    ...patch,
  });

  // RELIANCE, TCS, INFY, HDFCBANK, SBIN are guaranteed NSE F&O tickers; NON_FNO_XYZ is non-F&O
  const exactMatchDeep = mk('RELIANCE', {
    swingRsi14: 39.2,
    weeklyRsi14: 33.5,
    monthlyRsi14: 35.0,
  });
  const exactMatchBoundary = mk('TCS', {
    swingRsi14: 41.9,
    weeklyRsi14: 40.0,
    monthlyRsi14: 40.0,
  });
  const excludedDailyLow = mk('INFY', {
    swingRsi14: 36.0, // must be strictly > 36
    weeklyRsi14: 34.0,
    monthlyRsi14: 36.0,
  });
  const excludedDailyHigh = mk('HDFCBANK', {
    swingRsi14: 42.0, // must be strictly < 42
    weeklyRsi14: 34.0,
    monthlyRsi14: 36.0,
  });
  const excludedWeeklyAbove40 = mk('SBIN', {
    swingRsi14: 38.5,
    weeklyRsi14: 40.1,
    monthlyRsi14: 35.0,
  });
  const excludedMissingMonthly = mk('ICICIBANK', {
    swingRsi14: 38.5,
    weeklyRsi14: 35.0,
    monthlyRsi14: null,
  });
  const excludedNonFno = mk('NON_FNO_XYZ', {
    swingRsi14: 38.5,
    weeklyRsi14: 32.0,
    monthlyRsi14: 33.0,
  });

  const universe = [
    exactMatchBoundary,
    exactMatchDeep,
    excludedDailyLow,
    excludedDailyHigh,
    excludedWeeklyAbove40,
    excludedMissingMonthly,
    excludedNonFno,
  ];
  const matches = evaluateStrategyPlaybook(gfs, universe, buildPlaybookContext({})).map((s) => s.ticker);
  assert.deepEqual(matches, ['RELIANCE', 'TCS']);
});





