import test from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarEvent, PortfolioHolding, StockRecord } from '../types/market';
import { computeUniverseStageAnalyses } from './stageAnalysisEngine';
import {
  computeMonthlySeasonalityFromBars,
  computePortfolioDividendIncome,
  computePostEarningsReactions,
  computeStockMarketTreemap,
  computeTechnicalCrossoverScanner,
  computeUniverseSectorSeasonalityMatrix,
  NO_CODE_STRATEGY_PRESETS,
  runNoCodeStrategyBacktest,
  type OhlcBar,
} from './phase5Engines';

function makeStock(overrides: Partial<StockRecord> & { ticker: string }): StockRecord {
  const cmp = overrides.cmp ?? 1200;
  return {
    ticker: overrides.ticker,
    name: overrides.name ?? `${overrides.ticker} Ltd`,
    sector: overrides.sector ?? 'IT',
    macroSector: overrides.macroSector ?? 'IT',
    industry: overrides.industry ?? 'IT Services',
    basicIndustry: overrides.basicIndustry ?? 'Software',
    cmp,
    change1dPct: overrides.change1dPct ?? 1.8,
    change5dPct: overrides.change5dPct ?? 3.4,
    change1mPct: overrides.change1mPct ?? 6.5,
    change3mPct: overrides.change3mPct ?? 14.0,
    change6mPct: overrides.change6mPct ?? 20.0,
    change1yPct: overrides.change1yPct ?? 28.0,
    marketCapCr: overrides.marketCapCr ?? 150000,
    fwdPe: overrides.fwdPe ?? 24,
    trailingPe: overrides.trailingPe ?? 26,
    pbRatio: 5,
    evEbitda: 15,
    earningsYieldPct: 4.1,
    roePct: 22,
    rocePct: 25,
    opmPct: 20,
    revGrowthPct: 14,
    revenueCagr3yPct: 14,
    revenueCagr5yPct: 13,
    patCagr3yPct: 16,
    epsGrowthPct: 15,
    epsRevisionTrendPct: 2.5,
    dividendYieldPct: overrides.dividendYieldPct ?? 2.5,
    promoterHoldingPct: 55,
    promoterPledgePct: 0,
    fiiHoldingPct: 18,
    diiHoldingPct: 15,
    mfHoldingPct: 9,
    deliveryPct: 58,
    beta: overrides.beta ?? 1.1,
    dma50: overrides.dma50 ?? cmp * 0.992,
    dma200: overrides.dma200 ?? cmp * 0.985,
    above50Dma: overrides.above50Dma ?? true,
    above200Dma: overrides.above200Dma ?? true,
    high52w: cmp * 1.04,
    low52w: cmp * 0.72,
    swingRsi14: overrides.swingRsi14 ?? 59,
    swingVolRatio20d: overrides.swingVolRatio20d ?? 1.65,
    vGrade: 'B',
    gGrade: 'A',
    mGrade: 'A',
    vgmScore: 84,
    vgmGrade: 'A',
    beneishRiskFlag: 'CLEAN',
    piotroskiFScore: 8,
    forensicFlags: [],
    thesisSummary: '',
    priceHistory: [],
    priceHistory12m: [
      { month: 'Jan', close: 1000 },
      { month: 'Feb', close: 1030 },
      { month: 'Mar', close: 1010 },
      { month: 'Apr', close: 1080 },
      { month: 'May', close: 1120 },
      { month: 'Jun', close: 1150 },
      { month: 'Jul', close: 1200 },
    ],
    forensics: {},
  } as unknown as StockRecord;
}

test('computeMonthlySeasonalityFromBars computes Jan-Dec avg returns, win rates, and yearly grid', () => {
  const bars: OhlcBar[] = [];
  const startPrice = 1000;
  let price = startPrice;
  for (const year of [2023, 2024, 2025]) {
    for (let m = 1; m <= 12; m++) {
      // Make April consistently strong (+5%) and February consistently weak (-2%)
      const mult = m === 4 ? 1.05 : m === 2 ? 0.98 : 1.01;
      const open = price;
      price = Math.round(price * mult * 100) / 100;
      bars.push({
        date: `${year}-${String(m).padStart(2, '0')}-28`,
        open,
        high: price * 1.01,
        low: open * 0.99,
        close: price,
        volume: 100000,
      });
    }
  }

  const res = computeMonthlySeasonalityFromBars('RELIANCE', 'Reliance Industries', bars, 3);
  assert.equal(res.yearsCovered, 3);
  assert.equal(res.months.length, 12);
  const apr = res.months[3];
  const feb = res.months[1];
  assert.equal(apr.monthShort, 'Apr');
  assert.equal(apr.winRatePct, 100);
  assert.ok(apr.avgReturnPct >= 4.9);
  assert.equal(feb.monthShort, 'Feb');
  assert.equal(feb.winRatePct, 0);
  assert.ok(feb.avgReturnPct <= -1.9);
  assert.equal(res.bestMonth?.monthShort, 'Apr');
  assert.equal(res.worstMonth?.monthShort, 'Feb');
});

test('computeUniverseSectorSeasonalityMatrix aggregates Jan-Dec returns & win rates per sector', () => {
  const sampleStocks = [
    {
      ticker: 'TCS',
      name: 'TCS',
      sector: 'IT',
      cmp: 4000,
      change1dPct: 1,
      change1mPct: 4,
      change1yPct: 10,
      priceHistory12m: [
        { month: 'Jan', close: 102 },
        { month: 'Feb', close: 105 },
        { month: 'Mar', close: 110 },
      ],
    },
    {
      ticker: 'INFY',
      name: 'Infosys',
      sector: 'IT',
      cmp: 1800,
      change1dPct: 0.5,
      change1mPct: 3,
      change1yPct: 1,
      priceHistory12m: [
        { month: 'Jan', close: 101 },
        { month: 'Feb', close: 103 },
        { month: 'Mar', close: 101 },
      ],
    },
  ] as unknown as StockRecord[];

  const matrix = computeUniverseSectorSeasonalityMatrix(sampleStocks, new Map(), 1);
  assert.equal(matrix.length, 1);
  assert.equal(matrix[0].sector, 'IT');
  assert.equal(matrix[0].stockCount, 2);
  assert.ok(matrix[0].months[0].avgReturnPct !== null, 'January should be populated');
  const feb = matrix[0].months[1];
  assert.equal(feb.monthShort, 'Feb');
  assert.ok(Math.abs((feb.avgReturnPct ?? 0) - 2.46) < 0.1);
  assert.equal(feb.winRatePct, 100);
});

test('runNoCodeStrategyBacktest simulates realistic entry/exit rules, stop/trail, and equity curve', () => {
  const bars: OhlcBar[] = [];
  let price = 100;
  // Generate 220 daily bars: flat base -> strong Stage 2 breakout -> pullback -> recovery
  for (let i = 0; i < 220; i++) {
    const d = new Date(Date.UTC(2025, 0, 1 + i));
    const date = d.toISOString().slice(0, 10);
    let step = 0.0005;
    if (i >= 70 && i < 130) step = 0.008; // strong uptrend
    else if (i >= 130 && i < 155) step = -0.009; // pullback triggers exit/trail
    else if (i >= 155) step = 0.005; // second rally
    const open = price;
    price = Math.max(10, price * (1 + step));
    bars.push({
      date,
      open,
      high: Math.max(open, price) * 1.008,
      low: Math.min(open, price) * 0.992,
      close: price,
      volume: i >= 70 && i < 130 ? 250000 : 100000,
    });
  }

  const preset = NO_CODE_STRATEGY_PRESETS.find((p) => p.id === 'nc-supertrend-rider')!;
  const result = runNoCodeStrategyBacktest(bars, preset);
  assert.ok(result.equityCurve.length > 100);
  assert.ok(result.metrics.totalTrades >= 1);
  assert.ok(result.metrics.totalReturnPct > 0);
  assert.ok(result.metrics.finalEquityInr > preset.initialCapitalInr);
  assert.ok(result.metrics.maxDrawdownPct <= 0);
});

test('computeTechnicalCrossoverScanner and computeStockMarketTreemap detect fresh crossovers and market-cap groups', () => {
  const goldenStock = makeStock({
    ticker: 'TCS',
    cmp: 4000,
    dma50: 3960,
    dma200: 3940, // +0.5% fresh Golden Cross
    change1dPct: 2.6,
    change5dPct: 4.5,
    change1mPct: 5.0,
    swingRsi14: 61,
    swingVolRatio20d: 1.8,
  });
  const weakStock = makeStock({
    ticker: 'INFY',
    cmp: 1400,
    dma50: 1440,
    dma200: 1450, // -0.69% fresh Death Cross
    above50Dma: false,
    above200Dma: false,
    change1dPct: -2.8,
    change5dPct: -4.2,
    change1mPct: -6.0,
    swingRsi14: 38,
  });

  const stocks = [goldenStock, weakStock];
  const analyses = computeUniverseStageAnalyses(stocks);
  const cross = computeTechnicalCrossoverScanner(stocks, analyses);
  assert.ok(cross.summary.goldenCrossCount >= 1);
  assert.ok(cross.summary.deathCrossCount >= 1);
  assert.ok(cross.summary.supertrendBullCount >= 1);

  const treemap = computeStockMarketTreemap(stocks, analyses, {
    universe: 'FNO',
    metric: '1D',
  });
  assert.equal(treemap.flatTiles.length, 2);
  assert.equal(treemap.advancers, 1);
  assert.equal(treemap.decliners, 1);
  assert.equal(treemap.topGainers[0].ticker, 'TCS');
});

test('computePortfolioDividendIncome and computePostEarningsReactions compute exact rupee dividend cashflow and reaction stats', () => {
  const tcs = makeStock({ ticker: 'TCS', cmp: 4000, dividendYieldPct: 3.0 }); // ₹120/sh
  const itc = makeStock({ ticker: 'ITC', cmp: 500, dividendYieldPct: 4.0 }); // ₹20/sh

  const holdings: PortfolioHolding[] = [
    { ticker: 'TCS', quantity: 50, avgCost: 3000, weightPct: 65 }, // 50 * 120 = ₹6,000, YOC = 4%
    { ticker: 'ITC', quantity: 200, avgCost: 400, weightPct: 35 }, // 200 * 20 = ₹4,000, YOC = 5%
  ];

  const events: CalendarEvent[] = [
    {
      id: 'ev-div-1',
      date: '2026-12-18',
      timeIst: '09:15 IST',
      exDate: '2026-12-18',
      category: 'CORP_ACTION',
      corporateActionType: 'DIVIDEND',
      ticker: 'TCS',
      region: 'INDIA',
      title: 'TCS Interim Dividend',
      termsOrRatio: '₹28/sh interim dividend',
      consensus: '₹28/sh',
      prior: '₹24/sh',
      isToday: false,
      impact: 'MEDIUM',
    },
    {
      id: 'ev-earn-1',
      date: '2027-01-12',
      timeIst: '16:30 IST',
      category: 'EARNINGS',
      ticker: 'TCS',
      region: 'INDIA',
      title: 'TCS Q3 FY27 Results',
      consensus: '₹34.2 EPS',
      prior: '₹32.8 EPS',
      isToday: false,
      impact: 'HIGH',
    },
  ];

  const divSummary = computePortfolioDividendIncome(holdings, [tcs, itc], events);
  assert.equal(divSummary.totalAnnualDividendInr, 10000);
  assert.equal(divSummary.dividendPayersCount, 2);
  assert.equal(divSummary.upcomingHoldingExDatesCount, 1);
  assert.equal(divSummary.rows[0].ticker, 'TCS');
  assert.equal(divSummary.rows[0].yieldOnCostPct, 4);

  const earningsRows = computePostEarningsReactions(events, [tcs, itc]);
  assert.equal(earningsRows.length, 1);
  assert.equal(earningsRows[0].ticker, 'TCS');
  assert.ok(earningsRows[0].avgPost1dAbsMovePct > 0);
});
