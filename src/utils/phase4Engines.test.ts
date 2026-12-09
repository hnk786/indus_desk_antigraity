import test from 'node:test';
import assert from 'node:assert/strict';
import type { StockRecord } from '../types/market';
import {
  computeConvictionLeaderboard,
  computeTradeJournalMetrics,
  evaluateCustomFormulaScreen,
  exportConvictionRowsToCsv,
  INSTITUTIONAL_FORMULA_PRESETS,
  type TradeJournalEntry,
} from './phase4Engines';

function makeStock(overrides: Partial<StockRecord> & { ticker: string }): StockRecord {
  const cmp = overrides.cmp ?? 1000;
  const dma50 = overrides.dma50 ?? cmp * 0.93;
  const dma200 = overrides.dma200 ?? cmp * 0.84;
  const history = Array.from({ length: 65 }, (_, i) => ({
    date: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
    close: Number((dma200 + ((cmp - dma200) * i) / 64).toFixed(2)),
  }));

  return {
    ticker: overrides.ticker,
    docId: overrides.ticker,
    name: overrides.name ?? `${overrides.ticker} Ltd`,
    macroSector: overrides.macroSector ?? 'Industrials',
    sector: overrides.sector ?? 'Capital Goods',
    industry: overrides.industry ?? 'Aerospace & Defense',
    basicIndustry: overrides.basicIndustry ?? 'Aerospace & Defense',
    cmp,
    change1dPct: overrides.change1dPct ?? 2.6,
    change5dPct: overrides.change5dPct ?? 5.4,
    change10dPct: overrides.change10dPct ?? 8.1,
    change1mPct: overrides.change1mPct ?? 11.2,
    change3mPct: overrides.change3mPct ?? 22.0,
    change6mPct: overrides.change6mPct ?? 31.0,
    change1yPct: overrides.change1yPct ?? 48.0,
    high52w: overrides.high52w ?? cmp * 1.01,
    low52w: overrides.low52w ?? cmp * 0.65,
    marketCapCr: overrides.marketCapCr ?? 85000,
    trailingPe: overrides.trailingPe ?? 28,
    fwdPe: overrides.fwdPe ?? 24,
    pbRatio: overrides.pbRatio ?? 5.0,
    evEbitda: overrides.evEbitda ?? 16,
    earningsYieldPct: overrides.earningsYieldPct ?? 3.6,
    opmPct: overrides.opmPct ?? 22,
    roePct: overrides.roePct ?? 21,
    rocePct: overrides.rocePct ?? 24,
    epsGrowthPct: overrides.epsGrowthPct ?? 22,
    revGrowthPct: overrides.revGrowthPct ?? 18,
    revenueCagr3yPct: overrides.revenueCagr3yPct ?? 19,
    revenueCagr5yPct: overrides.revenueCagr5yPct ?? 16,
    patCagr3yPct: overrides.patCagr3yPct ?? 24,
    epsRevisionTrendPct: overrides.epsRevisionTrendPct ?? 4.2,
    deliveryPct: overrides.deliveryPct ?? 55,
    dma50,
    dma200,
    above50Dma: overrides.above50Dma ?? cmp > dma50,
    above200Dma: overrides.above200Dma ?? cmp > dma200,
    swingEma20: overrides.swingEma20 ?? cmp * 0.96,
    swingRsi14: overrides.swingRsi14 ?? 64,
    swingAdx14: overrides.swingAdx14 ?? 27,
    swingVolRatio20d: overrides.swingVolRatio20d ?? 1.9,
    swingBbSqueezePct: overrides.swingBbSqueezePct ?? 4.1,
    vGrade: overrides.vGrade ?? 'B',
    gGrade: overrides.gGrade ?? 'A',
    mGrade: overrides.mGrade ?? 'A',
    vgmGrade: overrides.vgmGrade ?? 'A',
    vgmScore: overrides.vgmScore ?? 86,
    vgmBreakdown: overrides.vgmBreakdown ?? {
      valuePercentile: 62,
      growthPercentile: 86,
      momentumPercentile: 90,
      rawWeightedScore: 80,
      compositeScore: 86,
      vGrade: 'B',
      gGrade: 'A',
      mGrade: 'A',
      vgmGrade: 'A',
      sectorPeerCount: 25,
      valueMetrics: [],
      growthMetrics: [],
      momentumMetrics: [],
    },
    promoterHoldingPct: overrides.promoterHoldingPct ?? 58,
    promoterPledgePct: overrides.promoterPledgePct ?? 0,
    fiiHoldingPct: overrides.fiiHoldingPct ?? 19,
    diiHoldingPct: overrides.diiHoldingPct ?? 15,
    mfHoldingPct: overrides.mfHoldingPct ?? 11,
    beta: overrides.beta ?? 1.05,
    dividendYieldPct: overrides.dividendYieldPct ?? 1.1,
    forensicFlags: overrides.forensicFlags ?? [],
    thesisSummary: overrides.thesisSummary ?? 'Strong institutional execution.',
    priceHistory: overrides.priceHistory ?? history,
    priceHistory12m: overrides.priceHistory12m ?? [
      { month: 'Jan', close: cmp * 0.72 },
      { month: 'Jun', close: cmp * 0.88 },
      { month: 'Dec', close: cmp },
    ],
    beneishRiskFlag: overrides.beneishRiskFlag ?? 'CLEAN',
    forensics: overrides.forensics ?? {
      piotroskiScore: 8,
      beneishMScore: -2.4,
      beneishFlag: overrides.beneishRiskFlag ?? 'CLEAN',
      debtToEquity: 0.2,
      interestCoverage: 14,
      cfoToEbitdaPct: 92,
      receivableDays: 42,
      receivableDaysYoyDelta: 0,
      contingentLiabPctNetWorth: 5,
      flags: overrides.forensicFlags ?? [],
    },
  };
}

function makeWeakStock(ticker: string, cmp: number): StockRecord {
  return makeStock({
    ticker,
    sector: 'Information Technology',
    industry: 'IT - Software',
    basicIndustry: 'IT - Software',
    cmp,
    dma50: cmp * 1.12,
    dma200: cmp * 1.22,
    above50Dma: false,
    above200Dma: false,
    change1dPct: -2.1,
    change1mPct: -11,
    change3mPct: -19,
    change6mPct: -24,
    change1yPct: -21,
    vgmGrade: 'D',
    vgmScore: 32,
    swingVolRatio20d: 0.85,
    priceHistory: Array.from({ length: 65 }, (_, i) => ({
      date: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
      close: Number((cmp * 1.28 - i * (cmp * 0.0044)).toFixed(2)),
    })),
  });
}

test('computeConvictionLeaderboard fuses Stage 2, RS, Theme & F&O into ranked conviction tiers with sizing', () => {
  const hal = makeStock({ ticker: 'HAL', cmp: 4500, change3mPct: 30, change6mPct: 34, change1yPct: 60 });
  const bel = makeStock({ ticker: 'BEL', cmp: 320, change3mPct: 26, change6mPct: 32, change1yPct: 54 });
  const wipro = makeWeakStock('WIPRO', 240);
  const techm = makeWeakStock('TECHM', 1300);
  const infy = makeWeakStock('INFY', 1420);

  const { rows, summary } = computeConvictionLeaderboard({
    stocks: [hal, bel, wipro, techm, infy],
    capitalInr: 1000000,
    riskPerTradePct: 1.0,
  });

  assert.equal(rows.length, 5);
  assert.equal(summary.topPick?.ticker === 'HAL' || summary.topPick?.ticker === 'BEL', true);

  const halRow = rows.find((r) => r.ticker === 'HAL')!;
  const wiproRow = rows.find((r) => r.ticker === 'WIPRO')!;
  assert.ok(halRow.convictionScore >= 75, `Expected HAL conviction >= 75, got ${halRow.convictionScore}`);
  assert.equal(halRow.convictionTier, 'TIER_1_CONVICTION');
  assert.equal(wiproRow.convictionTier, 'AVOID_WEAK');
  assert.ok(halRow.suggestedQty >= 1);
  assert.ok(halRow.target2R > halRow.entryTrigger && halRow.entryTrigger > halRow.stopLoss);

  const csv = exportConvictionRowsToCsv([halRow, wiproRow]);
  assert.ok(csv.startsWith('Ticker,Company,Sector,Theme,CMP'));
  assert.ok(csv.includes('HAL'));
});

test('evaluateCustomFormulaScreen filters by multi-condition AND/OR rules & presets', () => {
  const hal = makeStock({ ticker: 'HAL', cmp: 4500, roePct: 24, fwdPe: 26 });
  const bel = makeStock({ ticker: 'BEL', cmp: 320, roePct: 22, fwdPe: 28 });
  const wipro = makeWeakStock('WIPRO', 240);
  const techm = makeWeakStock('TECHM', 1300);

  const { rows } = computeConvictionLeaderboard({ stocks: [hal, bel, wipro, techm] });

  const garpPreset = INSTITUTIONAL_FORMULA_PRESETS.find((p) => p.id === 'preset-institutional-garp')!;
  const garpMatches = evaluateCustomFormulaScreen(rows, garpPreset.rules, garpPreset.combinator);
  assert.ok(garpMatches.some((r) => r.ticker === 'HAL'));
  assert.ok(!garpMatches.some((r) => r.ticker === 'WIPRO'));

  const orMatches = evaluateCustomFormulaScreen(
    rows,
    [
      { id: 'a', field: 'stage', operator: 'eq', value: 'STAGE_2' },
      { id: 'b', field: 'vgmScore', operator: 'lte', value: 40 },
    ],
    'OR'
  );
  assert.equal(orMatches.length, 4);
});

test('computeTradeJournalMetrics calculates live CMP, Return %, P&L, R-Multiple, and cumulative expectancy', () => {
  const hal = makeStock({ ticker: 'HAL', cmp: 4950 }); // +10% vs entry 4500
  const bel = makeStock({ ticker: 'BEL', cmp: 304 }); // -5% vs entry 320

  const entries: TradeJournalEntry[] = [
    {
      id: 'j1',
      ticker: 'HAL',
      companyName: 'HAL Ltd',
      sector: 'Capital Goods',
      theme: 'Defence',
      stageAtEntry: 'ES2-A',
      rsAtEntry: 92,
      convictionAtEntry: 88,
      entryPrice: 4500,
      stopLoss: 4275, // 225 risk/share -> +450 = +2.0R
      targetPrice: 5000,
      quantity: 20,
      status: 'OPEN',
      thesisNote: 'Fresh ES2 Defence leader',
      loggedAtIso: '2026-12-08T09:30:00Z',
    },
    {
      id: 'j2',
      ticker: 'BEL',
      companyName: 'BEL Ltd',
      sector: 'Capital Goods',
      theme: 'Defence',
      stageAtEntry: 'MS2-A',
      rsAtEntry: 86,
      convictionAtEntry: 81,
      entryPrice: 320,
      stopLoss: 304,
      targetPrice: 355,
      quantity: 100,
      status: 'OPEN',
      thesisNote: '55D pivot continuation',
      loggedAtIso: '2026-12-08T10:15:00Z',
    },
  ];

  const { rows, summary } = computeTradeJournalMetrics(entries, [hal, bel]);
  const halEntry = rows.find((r) => r.ticker === 'HAL')!;
  const belEntry = rows.find((r) => r.ticker === 'BEL')!;

  assert.equal(halEntry.liveCmp, 4950);
  assert.equal(halEntry.liveReturnPct, 10);
  assert.equal(halEntry.livePnlInr, 9000);
  assert.equal(halEntry.rMultiple, 2);

  assert.equal(belEntry.liveCmp, 304);
  assert.equal(belEntry.liveReturnPct, -5);
  assert.equal(belEntry.livePnlInr, -1600);

  assert.equal(summary.totalLivePnlInr, 7400);
  assert.equal(summary.winRatePct, 50);
  assert.ok(summary.cumulativeReturnPct > 0);
});
