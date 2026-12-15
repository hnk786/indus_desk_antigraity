import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTradeAttributionReport,
  evaluateEventGuardAndPead,
  evaluateMarketRegimeGovernor,
  evaluateOptionChainOiWall,
} from './algoIntelligenceEngine.ts';
import type { StockRecord, TapeInstrument } from '../../src/types/market.ts';
import type { ManagedTrade } from '../services/tradeManagementService.ts';

function stubStock(ticker: string, chg: number, above50 = true): StockRecord {
  return {
    ticker,
    docId: ticker,
    name: ticker,
    sector: 'Capital Goods',
    cmp: 500,
    change1dPct: chg,
    change5dPct: chg * 2,
    above50Dma: above50,
    swingVolRatio20d: 1.8,
  } as StockRecord;
}

test('Market Regime Governor halts longs in RISK_OFF_SELL and scales 100% in TREND_UP', () => {
  const bullStocks = Array.from({ length: 10 }, (_, i) => stubStock(`B${i}`, i < 7 ? 1.5 : -0.4));
  const bullTape = [{ symbol: 'NIFTY 50', change1dPct: 0.7 } as TapeInstrument];
  const bull = evaluateMarketRegimeGovernor({ stocks: bullStocks, tape: bullTape });
  assert.equal(bull.regime, 'TREND_UP');
  assert.equal(bull.riskScale, 1.0);
  assert.equal(bull.allowNewLongs, true);

  const bearStocks = Array.from({ length: 10 }, (_, i) => stubStock(`S${i}`, i < 2 ? 0.4 : -2.1));
  const bearTape = [{ symbol: 'NIFTY 50', change1dPct: -1.4 } as TapeInstrument];
  const bear = evaluateMarketRegimeGovernor({ stocks: bearStocks, tape: bearTape });
  assert.equal(bear.regime, 'RISK_OFF_SELL');
  assert.equal(bear.riskScale, 0);
  assert.equal(bear.allowNewLongs, false);
});

test('Option Chain OI Wall blocks LONG when heavy Call OI sits < 0.7% overhead', () => {
  const blocked = evaluateOptionChainOiWall({
    symbol: 'RELIANCE',
    side: 'LONG',
    spotPrice: 1300,
    rows: [
      { strike: 1305, ce: { oi: 9_000_000, chgOi: 500_000 }, pe: { oi: 1_000_000, chgOi: 100_000 } },
      { strike: 1350, ce: { oi: 3_000_000, chgOi: 100_000 }, pe: { oi: 500_000, chgOi: 50_000 } },
    ],
  });
  assert.equal(blocked.oiWallBlocked, true);
  assert.equal(blocked.callWallStrike, 1305);
});

test('Event Guard blocks upcoming earnings and detects PEAD leader on Reg30 Beat + volume', () => {
  const now = Date.parse('2026-12-15T10:00:00Z');
  const stock = stubStock('BEL', 3.4, true);
  const res = evaluateEventGuardAndPead({
    stock,
    calendars: [
      {
        id: 'c1',
        date: '2026-12-16',
        timeIst: '16:00',
        category: 'EARNINGS',
        title: 'Q3 Results',
        ticker: 'BEL',
        region: 'INDIA',
        impact: 'HIGH',
        consensus: '',
        prior: '',
        isToday: false,
      },
    ],
    disclosures: [
      {
        id: 'd1',
        timestampIst: '10:00',
        dateIso: '2026-12-14',
        exchange: 'NSE',
        ticker: 'BEL',
        companyName: 'BEL',
        category: 'Pre-Quarter Business Updates',
        headline: 'Q3 Beat',
        keyMetricLabel: 'PAT',
        keyMetricValue: '+30%',
        impact: 'BEAT / POSITIVE',
        filingSummary: '',
        earningsReadThrough: '',
      },
    ],
    news: [],
    nowMs: now,
  });

  assert.equal(res.eventBlocked, true);
  assert.equal(res.isPeadLeader, true);
});

test('Trade Attribution calculates win rate, avgR, and expectancy buckets', () => {
  const trades = [
    {
      id: '1',
      ticker: 'BEL',
      side: 'LONG',
      realizedPnlInr: 4000,
      unrealizedPnlInr: 0,
      rMultiple: 2.0,
      status: 'CLOSED',
      orbStars: 7,
      technoFundaScore: 88,
      openedAtIso: '2026-12-15T04:30:00Z',
    },
    {
      id: '2',
      ticker: 'DLF',
      side: 'LONG',
      realizedPnlInr: -1500,
      unrealizedPnlInr: 0,
      rMultiple: -1.0,
      status: 'CLOSED',
      orbStars: 6,
      technoFundaScore: 74,
      openedAtIso: '2026-12-15T06:30:00Z',
    },
  ] as ManagedTrade[];

  const report = computeTradeAttributionReport(trades);
  assert.equal(report.totalTrades, 2);
  assert.equal(report.winRatePct, 50);
  assert.equal(report.totalNetPnlInr, 2500);
  assert.equal(report.byStars.length, 2);
});
