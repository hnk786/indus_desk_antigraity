import test from 'node:test';
import assert from 'node:assert/strict';
import type { StockRecord } from '../types/market';
import { computeUniverseStageAnalyses } from './stageAnalysisEngine';
import { computeFnoScannerUniverse, isFnoEligibleTicker, matchesFnoPreset } from './fnoScannerEngine';
import {
  computeIntradayScorecard,
  computePositionSize,
  computeRealTechnicalOscillators,
} from './intradayScorecardEngine';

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
    intradayOpen: overrides.intradayOpen,
    intradayHigh: overrides.intradayHigh,
    intradayLow: overrides.intradayLow,
    change1dPct: overrides.change1dPct ?? 1.5,
    change1mPct: overrides.change1mPct ?? 6,
    change3mPct: overrides.change3mPct ?? 18,
    change6mPct: overrides.change6mPct ?? 26,
    change1yPct: overrides.change1yPct ?? 38,
    high52w: overrides.high52w ?? cmp * 1.03,
    low52w: overrides.low52w ?? cmp * 0.65,
    marketCapCr: overrides.marketCapCr ?? 65000,
    trailingPe: 20,
    fwdPe: 18,
    pbRatio: 3,
    evEbitda: 12,
    earningsYieldPct: 5,
    opmPct: 22,
    roePct: 18,
    rocePct: 19,
    epsGrowthPct: 22,
    revGrowthPct: 18,
    revenueCagr3yPct: 16,
    revenueCagr5yPct: 14,
    patCagr3yPct: 20,
    epsRevisionTrendPct: 2,
    deliveryPct: overrides.deliveryPct ?? 56,
    dma50: overrides.dma50 ?? cmp * 0.94,
    dma200: overrides.dma200 ?? cmp * 0.86,
    swingEma20: overrides.swingEma20 ?? cmp * 0.97,
    above50Dma: true,
    above200Dma: true,
    swingVolRatio20d: overrides.swingVolRatio20d ?? 1.8,
    swingBbSqueezePct: overrides.swingBbSqueezePct ?? 5.5,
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
    mfHoldingPct: 12,
    beta: overrides.beta ?? 1.1,
    dividendYieldPct: 1.2,
    forensicFlags: overrides.forensicFlags ?? [],
    thesisSummary: 'Test stock',
    priceHistory: [],
    priceHistory12m: [],
    beneishRiskFlag: overrides.beneishRiskFlag ?? 'CLEAN',
    forensics: {
      piotroskiScore: 8,
      beneishMScore: -2.4,
      beneishFlag: overrides.beneishRiskFlag ?? 'CLEAN',
      debtToEquity: 0.25,
      interestCoverage: 12,
      cfoToEbitdaPct: 92,
      receivableDays: 45,
      receivableDaysYoyDelta: 0,
      contingentLiabPctNetWorth: 6,
      flags: overrides.forensicFlags ?? [],
    },
  };
}

test('computeFnoScannerUniverse filters F&O tickers and classifies Long Buildup vs Short Buildup & Trap Risk', () => {
  assert.equal(isFnoEligibleTicker('RELIANCE'), true);
  assert.equal(isFnoEligibleTicker('NOT_A_REAL_FNO_TICKER'), false);

  const longBuildupLeader = makeStock({
    ticker: 'RELIANCE',
    sector: 'Energy',
    cmp: 1420,
    dma50: 1340,
    dma200: 1250,
    high52w: 1435,
    low52w: 1050,
    change1dPct: 2.6,
    change1mPct: 8.5,
    change3mPct: 22,
    change6mPct: 28,
    change1yPct: 35,
    deliveryPct: 58,
    swingVolRatio20d: 1.85,
  });

  const shortBuildupBear = makeStock({
    ticker: 'TATASTEEL',
    sector: 'Metals',
    cmp: 140,
    dma50: 158,
    dma200: 174,
    high52w: 195,
    low52w: 135,
    change1dPct: -3.2,
    change1mPct: -12,
    change3mPct: -24,
    change6mPct: -30,
    change1yPct: -28,
    deliveryPct: 38,
    swingVolRatio20d: 1.7,
    vgmGrade: 'F',
  });

  const trapBounce = makeStock({
    ticker: 'INDUSINDBK',
    sector: 'BFSI',
    cmp: 880,
    dma50: 990,
    dma200: 1150,
    high52w: 1480,
    low52w: 840,
    change1dPct: 1.9,
    change1mPct: -14,
    change3mPct: -28,
    change6mPct: -35,
    change1yPct: -40,
    deliveryPct: 26,
    swingVolRatio20d: 1.1,
    vgmGrade: 'F',
  });

  const nonFno = makeStock({ ticker: 'RANDOM_SMALLCAP_XYZ', cmp: 120 });

  const stocks = [longBuildupLeader, shortBuildupBear, trapBounce, nonFno];
  const stageMap = computeUniverseStageAnalyses(stocks, {
    sectorQuadrantBySector: new Map([['Energy', 'LEADING']]),
  });

  const { rows, summary } = computeFnoScannerUniverse(stocks, stageMap, []);
  assert.equal(summary.totalFno, 3);
  assert.equal(rows.some((r) => r.ticker === 'RANDOM_SMALLCAP_XYZ'), false);

  const rel = rows.find((r) => r.ticker === 'RELIANCE')!;
  assert.equal(rel.buildup, 'LONG_BUILDUP');
  assert.ok(rel.oiChangePct > 0);
  assert.equal(rel.confluenceTag, 'INST_LONG_BUILDUP');
  assert.equal(matchesFnoPreset(rel, 'STAGE2_LONG_BUILDUP'), true);
  assert.ok(rel.putSupportStrike < rel.cmp && rel.callResistanceStrike > rel.cmp);

  const tata = rows.find((r) => r.ticker === 'TATASTEEL')!;
  assert.equal(tata.buildup, 'SHORT_BUILDUP');
  assert.equal(tata.confluenceTag, 'BEARISH_BREAKDOWN');

  const indus = rows.find((r) => r.ticker === 'INDUSINDBK')!;
  assert.equal(indus.buildup, 'SHORT_COVERING');
  assert.equal(indus.confluenceTag, 'FNO_TRAP_RISK');
});

test('computeIntradayScorecard classifies ORB Breakout, VWAP Breakdown, hit rate, and computes position sizing', () => {
  const orbLeader = makeStock({
    ticker: 'HDFCBANK',
    sector: 'BFSI',
    cmp: 1750,
    intradayOpen: 1700,
    intradayHigh: 1755,
    intradayLow: 1695,
    change1dPct: 3.1,
    dma50: 1660,
    dma200: 1580,
    high52w: 1760,
    low52w: 1380,
    swingVolRatio20d: 2.1,
    swingRsi14: 66,
  });

  const vwapBear = makeStock({
    ticker: 'WIPRO',
    sector: 'IT',
    cmp: 260,
    intradayOpen: 270,
    intradayHigh: 272,
    intradayLow: 259,
    change1dPct: -3.5,
    change1mPct: -11,
    change3mPct: -22,
    change6mPct: -28,
    change1yPct: -30,
    dma50: 295,
    dma200: 320,
    high52w: 360,
    low52w: 255,
    swingVolRatio20d: 1.9,
    swingRsi14: 31,
    vgmGrade: 'F',
  });

  const stocks = [orbLeader, vwapBear];
  const stageMap = computeUniverseStageAnalyses(stocks, {
    sectorQuadrantBySector: new Map([['BFSI', 'LEADING']]),
  });

  const { signals, summary } = computeIntradayScorecard(stocks, stageMap);
  assert.equal(signals.length, 2);
  assert.equal(summary.longCount, 1);
  assert.equal(summary.shortCount, 1);

  const hdfc = signals.find((s) => s.ticker === 'HDFCBANK')!;
  assert.equal(hdfc.strategy, 'ORB_BREAKOUT');
  assert.equal(hdfc.direction, 'LONG');
  assert.ok(hdfc.target1 > hdfc.entryPrice && hdfc.stopLoss < hdfc.entryPrice);
  assert.ok(typeof hdfc.currentReturnPct === 'number');
  assert.ok(typeof hdfc.liveRMultiple === 'number');

  const wipro = signals.find((s) => s.ticker === 'WIPRO')!;
  assert.equal(wipro.strategy, 'INTRADAY_BREAKDOWN');
  assert.equal(wipro.direction, 'SHORT');
  assert.ok(wipro.target1 < wipro.entryPrice && wipro.stopLoss > wipro.entryPrice);
  assert.ok(typeof wipro.currentReturnPct === 'number');

  const expectedCum = Math.round((hdfc.currentReturnPct + wipro.currentReturnPct) * 100) / 100;
  assert.equal(summary.triggeredSignalsCount, 2);
  assert.equal(summary.cumulativeReturnPct, expectedCum);
  assert.equal(summary.avgReturnPerSignalPct, Number((expectedCum / 2).toFixed(2)));

  // Position size test: ₹10,000 risk budget with ₹20 risk/share -> 500 shares
  const size = computePositionSize(10000, 1000, 980);
  assert.equal(size.quantity, 500);
  assert.equal(size.capitalRequiredInr, 500000);
  assert.equal(size.potential1_5RProfitInr, 15000);
  assert.equal(size.potential2_5RProfitInr, 25000);

  const osc = computeRealTechnicalOscillators(stocks, stageMap);
  assert.equal(osc.length, 2);
  assert.equal(osc[0].rsi14, 66);
  assert.ok(osc[0].r1 > osc[0].pivot && osc[0].s1 < osc[0].pivot);
});
