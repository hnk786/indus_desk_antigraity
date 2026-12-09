import test from 'node:test';
import assert from 'node:assert/strict';
import type { PortfolioHolding, StockRecord } from '../types/market';
import { computeUniverseStageAnalyses } from './stageAnalysisEngine';
import {
  computeMarketReadinessChecklist,
  computePortfolioStageHealth,
  computeSectorStageBreadth,
  computeThematicStageBreadth,
  evaluateScannerAlerts,
  type ScannerAlertRule,
} from './phase3Engines';

function makeStock(overrides: Partial<StockRecord> & { ticker: string }): StockRecord {
  const cmp = overrides.cmp ?? 1000;
  const dma50 = overrides.dma50 ?? cmp * 0.92;
  const dma200 = overrides.dma200 ?? cmp * 0.82;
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
    change1dPct: overrides.change1dPct ?? 2.4,
    change5dPct: overrides.change5dPct ?? 5.1,
    change10dPct: overrides.change10dPct ?? 7.8,
    change1mPct: overrides.change1mPct ?? 12.5,
    change3mPct: overrides.change3mPct ?? 24.0,
    change6mPct: overrides.change6mPct ?? 36.0,
    change1yPct: overrides.change1yPct ?? 52.0,
    high52w: overrides.high52w ?? cmp * 1.01,
    low52w: overrides.low52w ?? cmp * 0.62,
    marketCapCr: overrides.marketCapCr ?? 95000,
    trailingPe: overrides.trailingPe ?? 28,
    fwdPe: overrides.fwdPe ?? 24,
    pbRatio: overrides.pbRatio ?? 5.2,
    evEbitda: overrides.evEbitda ?? 16,
    earningsYieldPct: overrides.earningsYieldPct ?? 3.5,
    opmPct: overrides.opmPct ?? 22,
    roePct: overrides.roePct ?? 21,
    rocePct: overrides.rocePct ?? 24,
    epsGrowthPct: overrides.epsGrowthPct ?? 22,
    revGrowthPct: overrides.revGrowthPct ?? 18,
    revenueCagr3yPct: overrides.revenueCagr3yPct ?? 19,
    revenueCagr5yPct: overrides.revenueCagr5yPct ?? 16,
    patCagr3yPct: overrides.patCagr3yPct ?? 24,
    epsRevisionTrendPct: overrides.epsRevisionTrendPct ?? 4.2,
    deliveryPct: overrides.deliveryPct ?? 54,
    dma50,
    dma200,
    above50Dma: overrides.above50Dma ?? cmp > dma50,
    above200Dma: overrides.above200Dma ?? cmp > dma200,
    swingEma20: overrides.swingEma20 ?? cmp * 0.96,
    swingRsi14: overrides.swingRsi14 ?? 66,
    swingAdx14: overrides.swingAdx14 ?? 28,
    swingVolRatio20d: overrides.swingVolRatio20d ?? 2.1,
    swingBbSqueezePct: overrides.swingBbSqueezePct ?? 4.2,
    vGrade: overrides.vGrade ?? 'B',
    gGrade: overrides.gGrade ?? 'A',
    mGrade: overrides.mGrade ?? 'A',
    vgmGrade: overrides.vgmGrade ?? 'A',
    vgmScore: overrides.vgmScore ?? 88,
    vgmBreakdown: overrides.vgmBreakdown ?? {
      valuePercentile: 62,
      growthPercentile: 86,
      momentumPercentile: 91,
      rawWeightedScore: 80,
      compositeScore: 88,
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
    thesisSummary: overrides.thesisSummary ?? 'Strong orderbook visibility.',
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

function makeWeakStock(ticker: string, sector: string, industry: string, cmp: number): StockRecord {
  return makeStock({
    ticker,
    sector,
    industry,
    basicIndustry: industry,
    cmp,
    dma50: cmp * 1.12,
    dma200: cmp * 1.22,
    above50Dma: false,
    above200Dma: false,
    change1dPct: -1.6,
    change1mPct: -10,
    change3mPct: -18,
    change6mPct: -22,
    change1yPct: -19,
    swingVolRatio20d: 0.9,
    priceHistory: Array.from({ length: 65 }, (_, i) => ({
      date: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`,
      close: Number((cmp * 1.28 - i * (cmp * 0.0044)).toFixed(2)),
    })),
  });
}

test('computeThematicStageBreadth maps Indian themes and ranks Stage 2 leadership', () => {
  const hal = makeStock({
    ticker: 'HAL',
    sector: 'Capital Goods',
    industry: 'Aerospace & Defense',
    cmp: 4500,
    change3mPct: 32,
    change6mPct: 48,
    change1yPct: 68,
  });
  const bel = makeStock({
    ticker: 'BEL',
    sector: 'Capital Goods',
    industry: 'Aerospace & Defense',
    cmp: 320,
    change3mPct: 28,
    change6mPct: 42,
    change1yPct: 58,
  });
  const wipro = makeWeakStock('WIPRO', 'Information Technology', 'IT - Software', 240);
  const infy = makeWeakStock('INFY', 'Information Technology', 'IT - Software', 1400);
  const techm = makeWeakStock('TECHM', 'Information Technology', 'IT - Software', 1350);
  const laggard1 = makeWeakStock('UPL', 'Chemicals', 'Agrochemicals', 510);
  const laggard2 = makeWeakStock('ATUL', 'Chemicals', 'Specialty Chemicals', 6200);

  const stocks = [hal, bel, wipro, infy, techm, laggard1, laggard2];
  const analyses = computeUniverseStageAnalyses(stocks);
  const { themes, summary } = computeThematicStageBreadth(stocks, analyses);
  const { sectors } = computeSectorStageBreadth(stocks, analyses);

  const defence = themes.find((t) => t.id === 'defence-aerospace');
  const it = themes.find((t) => t.id === 'it-digital');
  assert.ok(defence, 'Defence theme should populate');
  assert.ok(it, 'IT theme should populate');
  assert.equal(defence.stage2BreadthPct, 100);
  assert.equal(it.stage2BreadthPct, 0);
  assert.equal(summary.topTheme?.id, 'defence-aerospace');
  assert.ok(sectors.length >= 2, 'Sector breadth should cover multiple sectors');
});

test('computePortfolioStageHealth flags Stage 4 trims, extended trails, and clean Stage 2 leaders', () => {
  const hal = makeStock({
    ticker: 'HAL',
    cmp: 4500,
    dma50: 4200,
    dma200: 3600,
    change3mPct: 30,
    change6mPct: 44,
    change1yPct: 60,
  });
  const extended = makeStock({
    ticker: 'DIXON',
    cmp: 16000,
    dma50: 12800, // +25% extended above 50-DMA
    dma200: 10500,
    swingEma20: 15100,
    change3mPct: 36,
    change6mPct: 54,
    change1yPct: 75,
  });
  const wipro = makeWeakStock('WIPRO', 'Information Technology', 'IT - Software', 240);
  const laggard1 = makeWeakStock('UPL', 'Chemicals', 'Agrochemicals', 510);
  const laggard2 = makeWeakStock('ATUL', 'Chemicals', 'Specialty Chemicals', 6200);
  const laggard3 = makeWeakStock('AARTIIND', 'Chemicals', 'Specialty Chemicals', 480);

  const stocks = [hal, extended, wipro, laggard1, laggard2, laggard3];
  const analyses = computeUniverseStageAnalyses(stocks);
  const holdings: PortfolioHolding[] = [
    { ticker: 'HAL', quantity: 10, avgCost: 4000, weightPct: 40 },
    { ticker: 'DIXON', quantity: 5, avgCost: 13000, weightPct: 40 },
    { ticker: 'WIPRO', quantity: 100, avgCost: 300, weightPct: 20 },
  ];

  const audit = computePortfolioStageHealth(holdings, ['UPL'], stocks, analyses);
  const halRow = audit.holdingRows.find((r) => r.ticker === 'HAL');
  const dixonRow = audit.holdingRows.find((r) => r.ticker === 'DIXON');
  const wiproRow = audit.holdingRows.find((r) => r.ticker === 'WIPRO');

  assert.equal(halRow?.actionVerdict, 'HOLD LEADER');
  assert.ok(
    halRow?.stopBasis === '50-DMA Structural' || halRow?.stopBasis === 'ES2 Base Support',
    `Expected Stage 2 structural stop basis, got ${halRow?.stopBasis}`
  );
  assert.equal(dixonRow?.actionVerdict, 'TRAIL TIGHT');
  assert.equal(wiproRow?.actionVerdict, 'TRIM / EXIT');
  assert.equal(audit.summary.trimExitCount, 1);
  assert.ok(audit.summary.totalCapitalAtRiskInr > 0);
});

test('evaluateScannerAlerts evaluates price, RS, stage warning, and RVOL rules accurately', () => {
  const hal = makeStock({ ticker: 'HAL', cmp: 4500, swingVolRatio20d: 2.3 });
  const wipro = makeWeakStock('WIPRO', 'Information Technology', 'IT - Software', 240);

  const stocks = [hal, wipro];
  const analyses = computeUniverseStageAnalyses(stocks);

  const rules: ScannerAlertRule[] = [
    { id: 'r1', ticker: 'HAL', condition: 'PRICE_ABOVE', threshold: 4400, note: 'Breakout trigger', enabled: true, createdAtIso: '2026-12-09T00:00:00Z' },
    { id: 'r2', ticker: 'HAL', condition: 'PRICE_ABOVE', threshold: 4800, note: 'Future target', enabled: true, createdAtIso: '2026-12-09T00:00:00Z' },
    { id: 'r3', ticker: 'WIPRO', condition: 'STAGE_3_4_WARN', threshold: 0, note: 'Trend break', enabled: true, createdAtIso: '2026-12-09T00:00:00Z' },
    { id: 'r4', ticker: 'HAL', condition: 'RVOL_SURGE', threshold: 2.0, note: 'Volume surge', enabled: true, createdAtIso: '2026-12-09T00:00:00Z' },
  ];

  const evaluated = evaluateScannerAlerts(rules, stocks, analyses);
  const byId = new Map(evaluated.map((e) => [e.id, e]));

  assert.equal(byId.get('r1')?.triggered, true);
  assert.equal(byId.get('r2')?.triggered, false);
  assert.equal(byId.get('r3')?.triggered, true);
  assert.equal(byId.get('r4')?.triggered, true);

  const playbook = computeMarketReadinessChecklist({
    stocks,
    tape: [],
    fiiDiiFlows: [],
    indiaVix: 13.8,
  });
  assert.equal(playbook.checks.length, 6);
  assert.ok(playbook.exposureCapPct >= 25 && playbook.exposureCapPct <= 100);
});
