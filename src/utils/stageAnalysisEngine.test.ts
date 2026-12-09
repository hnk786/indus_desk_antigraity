import test from 'node:test';
import assert from 'node:assert/strict';
import type { StockRecord } from '../types/market';
import {
  computeMarketStageStructure,
  computeNiftyValuationSnapshot,
  computeUniverseRsMetrics,
  computeUniverseStageAnalyses,
  matchesGuruTemplate,
} from './stageAnalysisEngine';

function makeStock(overrides: Partial<StockRecord> & { ticker: string }): StockRecord {
  const cmp = overrides.cmp ?? 1000;
  return {
    ticker: overrides.ticker,
    docId: overrides.ticker,
    name: overrides.name ?? `${overrides.ticker} Ltd`,
    macroSector: 'Financial Services',
    sector: overrides.sector ?? 'BFSI',
    industry: 'Banks',
    basicIndustry: 'Private Sector Bank',
    cmp,
    change1dPct: overrides.change1dPct ?? 1.5,
    change1mPct: overrides.change1mPct ?? 6,
    change3mPct: overrides.change3mPct ?? 18,
    change6mPct: overrides.change6mPct ?? 26,
    change1yPct: overrides.change1yPct ?? 38,
    high52w: overrides.high52w ?? cmp * 1.03,
    low52w: overrides.low52w ?? cmp * 0.65,
    marketCapCr: overrides.marketCapCr ?? 45000,
    trailingPe: overrides.trailingPe ?? 20,
    fwdPe: 18,
    pbRatio: 3,
    evEbitda: 12,
    earningsYieldPct: 5,
    opmPct: 22,
    roePct: overrides.roePct ?? 18,
    rocePct: 19,
    epsGrowthPct: overrides.epsGrowthPct ?? 22,
    revGrowthPct: overrides.revGrowthPct ?? 18,
    revenueCagr3yPct: 16,
    revenueCagr5yPct: 14,
    patCagr3yPct: 20,
    epsRevisionTrendPct: 2,
    deliveryPct: overrides.deliveryPct ?? 58,
    dma50: overrides.dma50 ?? cmp * 0.94,
    dma200: overrides.dma200 ?? cmp * 0.86,
    above50Dma: true,
    above200Dma: true,
    swingVolRatio20d: overrides.swingVolRatio20d ?? 1.7,
    swingBbSqueezePct: overrides.swingBbSqueezePct ?? 4.5,
    swingRsi14: overrides.swingRsi14 ?? 62,
    vGrade: 'B',
    gGrade: 'A',
    mGrade: 'A',
    vgmGrade: overrides.vgmGrade ?? 'A',
    vgmScore: 84,
    vgmBreakdown: {
      valuePercentile: 70,
      growthPercentile: 85,
      momentumPercentile: 88,
      rawWeightedScore: 82,
      compositeScore: 84,
      vGrade: 'B',
      gGrade: 'A',
      mGrade: 'A',
      vgmGrade: overrides.vgmGrade ?? 'A',
      sectorPeerCount: 20,
      valueMetrics: [],
      growthMetrics: [],
      momentumMetrics: [],
    },
    promoterHoldingPct: 55,
    promoterPledgePct: overrides.promoterPledgePct ?? 0,
    fiiHoldingPct: 22,
    diiHoldingPct: 16,
    mfHoldingPct: overrides.mfHoldingPct ?? 12,
    beta: 1.0,
    dividendYieldPct: 1.2,
    forensicFlags: overrides.forensicFlags ?? [],
    thesisSummary: 'Test stock',
    priceHistory: overrides.priceHistory ?? [],
    priceHistory12m: [],
    beneishRiskFlag: overrides.beneishRiskFlag ?? 'CLEAN',
    forensics: {
      piotroskiScore: 8,
      beneishMScore: -2.4,
      beneishFlag: overrides.beneishRiskFlag ?? 'CLEAN',
      debtToEquity: 0.2,
      interestCoverage: 14,
      cfoToEbitdaPct: 95,
      receivableDays: 42,
      receivableDaysYoyDelta: 0,
      contingentLiabPctNetWorth: 5,
      flags: overrides.forensicFlags ?? [],
    },
  };
}

test('computeUniverseRsMetrics ranks leaders at 99 and laggards at 1', () => {
  const stocks = [
    makeStock({ ticker: 'LEADER', change3mPct: 45, change6mPct: 75, change1yPct: 120 }),
    makeStock({ ticker: 'MID', change3mPct: 8, change6mPct: 12, change1yPct: 18 }),
    makeStock({ ticker: 'LAGGARD', change3mPct: -22, change6mPct: -35, change1yPct: -40 }),
  ];

  const rs = computeUniverseRsMetrics(stocks);
  assert.equal(rs.get('LEADER')?.rsRating, 99);
  assert.equal(rs.get('MID')?.rsRating, 50);
  assert.equal(rs.get('LAGGARD')?.rsRating, 1);
  assert.ok((rs.get('LEADER')?.mansfieldRs ?? 0) > 0);
  assert.ok((rs.get('LAGGARD')?.mansfieldRs ?? 0) < 0);
});

test('computeUniverseStageAnalyses separates Clean Early Stage 2 from Stage 4 & flags forensic risk', () => {
  const cleanLeader = makeStock({
    ticker: 'CLEAN_ES2',
    sector: 'BFSI',
    cmp: 1000,
    dma50: 960,
    dma200: 910, // dma150 ~ 924 -> dist ~ +8.2% (Early Stage 2)
    high52w: 1010,
    low52w: 720,
    change1dPct: 2.8,
    change1mPct: 8,
    change3mPct: 24,
    change6mPct: 28,
    change1yPct: 45,
    vgmGrade: 'A',
    forensicFlags: [],
    beneishRiskFlag: 'CLEAN',
    priceHistory: [{ date: '09 Dec', close: 1000 }],
  });

  const dirtyStage2 = makeStock({
    ticker: 'DIRTY_S2',
    sector: 'Metals',
    cmp: 500,
    dma50: 470,
    dma200: 420,
    high52w: 505,
    low52w: 320,
    change3mPct: 30,
    change6mPct: 42,
    change1yPct: 60,
    vgmGrade: 'D',
    forensicFlags: ['High Promoter Pledge'],
    promoterPledgePct: 35,
    beneishRiskFlag: 'HIGH RISK',
  });

  const stage4Loser = makeStock({
    ticker: 'STAGE4_DROP',
    sector: 'Metals',
    cmp: 200,
    dma50: 230,
    dma200: 270,
    high52w: 340,
    low52w: 195,
    change1dPct: -2.4,
    change1mPct: -14,
    change3mPct: -24,
    change6mPct: -32,
    change1yPct: -38,
    vgmGrade: 'F',
  });

  const analyses = computeUniverseStageAnalyses([cleanLeader, dirtyStage2, stage4Loser], {
    sectorQuadrantBySector: new Map([
      ['BFSI', 'LEADING'],
      ['Metals', 'LAGGING'],
    ]),
  });

  const es2 = analyses.get('CLEAN_ES2')!;
  assert.equal(es2.stage, 'STAGE_2');
  assert.equal(es2.stage2Maturity, 'ES2');
  assert.equal(es2.institutional.isInstitutionalClean, true);
  assert.equal(es2.institutional.score, 4);
  assert.equal(es2.setup.pattern, 'Wide-Range Breakout');
  assert.ok(es2.estimatedEntryDate && !es2.estimatedEntryDate.startsWith('2001-'));
  assert.ok(es2.setup.triggerPrice >= cleanLeader.cmp);
  assert.ok(es2.setup.stopLoss < es2.setup.triggerPrice);
  assert.ok(es2.setup.target2R > es2.setup.triggerPrice);
  assert.equal(matchesGuruTemplate(cleanLeader, es2, 'WEINSTEIN_EARLY'), true);

  const dirty = analyses.get('DIRTY_S2')!;
  assert.equal(dirty.stage, 'STAGE_2');
  assert.equal(dirty.institutional.cleanForensics, false);
  assert.equal(dirty.institutional.isInstitutionalClean, false);
  assert.equal(matchesGuruTemplate(dirtyStage2, dirty, 'CAN_SLIM_INDUS'), false);

  const s4 = analyses.get('STAGE4_DROP')!;
  assert.equal(s4.stage, 'STAGE_4');
  assert.equal(s4.stage2Maturity, null);

  const structure = computeMarketStageStructure(analyses);
  assert.equal(structure.total, 3);
  assert.equal(structure.stage2Count, 2);
  assert.equal(structure.stage4Count, 1);
  assert.equal(structure.institutionalCleanStage2Count, 1);
});

test('computeNiftyValuationSnapshot computes weighted Nifty 50 PE, BEER ratio, and historical >28 study', () => {
  const niftyPeers = [
    'RELIANCE',
    'HDFCBANK',
    'ICICIBANK',
    'INFY',
    'TCS',
    'SBIN',
    'LT',
    'ITC',
    'BHARTIARTL',
    'AXISBANK',
  ].map((t, idx) =>
    makeStock({
      ticker: t,
      marketCapCr: 200000 + idx * 10000,
      trailingPe: 21 + (idx % 3),
    })
  );
  const midcaps = ['MID1', 'MID2', 'MID3'].map((t) =>
    makeStock({ ticker: t, marketCapCr: 25000, trailingPe: 34 })
  );

  const snap = computeNiftyValuationSnapshot(
    [...niftyPeers, ...midcaps],
    [
      {
        id: 'nifty',
        symbol: 'NIFTY 50',
        label: 'Nifty 50',
        lastValue: 25935,
        change1dPct: 0.4,
        change1mPct: 2.1,
        unit: 'pts',
        format: 'index',
        sparkline: [25500, 25935],
        impactSectors: [],
        beneficiaries: [],
        headwinds: [],
      },
    ],
    []
  );

  assert.equal(snap.liveNiftyLevel, 25935);
  assert.ok(snap.liveNiftyPe >= 20 && snap.liveNiftyPe <= 24);
  assert.equal(snap.zone, 'FAIR');
  assert.equal(snap.midcapMedianPe, 34);
  assert.ok(snap.frothSpreadPct > 40);
  assert.ok(snap.beerRatio > 1.2 && snap.beerRatio < 2.0);
  assert.equal(snap.historicalOver28Study.length, 6);
});
