import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAttributionThrottleRules,
  computeTradeAttributionReport,
  evaluateEventGuardAndPead,
  evaluateMarketRegimeGovernor,
  evaluateOptionChainOiWall,
  evaluateSmartMoneyAccumulation,
  matchTradeThrottleRules,
} from './algoIntelligenceEngine.ts';
import { evaluatePreTradeRiskGate } from '../services/algoRiskGuard.ts';
import type { StockMfOwnership, StockRecord, TapeInstrument } from '../../src/types/market.ts';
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
      { strike: 1305, ce: { oi: 9_000_000, chgOi: 500_000, gamma: 0.002 }, pe: { oi: 1_000_000, chgOi: 100_000, gamma: 0.001 } },
      { strike: 1350, ce: { oi: 3_000_000, chgOi: 100_000, gamma: 0.001 }, pe: { oi: 500_000, chgOi: 50_000, gamma: 0.0005 } },
    ],
  });
  assert.equal(blocked.oiWallBlocked, true);
  assert.equal(blocked.callWallStrike, 1305);
  assert.equal(blocked.gammaRegime, 'PINNING');
  assert.ok(blocked.pcrOi !== null && blocked.pcrOi < 0.2);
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

test('Smart Money Accumulation Score detects institutional leaders and governance risks', () => {
  const leaderStock = {
    ...stubStock('BEL', 2.4, true),
    deliveryPct: 62,
    mfHoldingPct: 14.5,
    promoterPledgePct: 0,
    beneishRiskFlag: 'CLEAN',
  } as StockRecord;
  const mfOwn = {
    net1mValueCr: 420,
    newEntriesCount: 5,
    increasedCount: 8,
    reducedCount: 1,
    exitsCount: 0,
  } as StockMfOwnership;

  const leader = evaluateSmartMoneyAccumulation({ stock: leaderStock, mfOwnership: mfOwn });
  assert.equal(leader.tier, 'ACCUMULATION_LEADER');
  assert.ok(leader.score >= 80);

  const junkStock = {
    ...stubStock('JUNK', -5.2, false),
    deliveryPct: 18,
    swingVolRatio20d: 0.7,
    promoterPledgePct: 28,
    beneishRiskFlag: 'HIGH RISK',
  } as StockRecord;
  const junk = evaluateSmartMoneyAccumulation({ stock: junkStock });
  assert.equal(junk.tier, 'DISTRIBUTION_RISK');
  assert.ok(junk.score < 20);
});

test('Closed-Loop Attribution Auto-Throttle pauses negative expectancy buckets and Pre-Trade Risk Gate enforces parity', () => {
  const losingMidday = Array.from({ length: 8 }, (_, i) => ({
    id: `m${i}`,
    ticker: 'XYZ',
    side: 'LONG',
    realizedPnlInr: -1200,
    unrealizedPnlInr: 0,
    rMultiple: -0.4,
    status: 'CLOSED',
    orbStars: 6,
    technoFundaScore: 72,
    openedAtIso: '2026-12-15T06:30:00Z', // 12:00 IST -> Midday (11:00–13:00)
  })) as ManagedTrade[];

  const report = computeTradeAttributionReport(losingMidday);
  const rules = computeAttributionThrottleRules(report, 8);
  assert.ok(rules.some((r) => r.dimension === 'SESSION' && r.action === 'PAUSE'));

  const middayNow = Date.parse('2026-12-15T06:45:00Z'); // 12:15 IST
  const match = matchTradeThrottleRules({
    rules,
    side: 'LONG',
    orbStars: 6,
    technoFundaScore: 72,
    nowMs: middayNow,
  });
  assert.equal(match.blocked, true);

  const blockedGate = evaluatePreTradeRiskGate(
    {
      symbol: 'XYZ',
      side: 'BUY',
      qty: 10,
      orderType: 'MARKET',
      productType: 'INTRADAY',
      bypassMarketHours: true,
    },
    {
      estimatedPrice: 500,
      attributionThrottle: match,
    }
  );
  assert.equal(blockedGate.allowed, false);
  assert.match(blockedGate.reason, /Attribution Auto-Throttle/i);

  // Closing orders must never be blocked by entry intelligence gates
  const exitGate = evaluatePreTradeRiskGate(
    {
      symbol: 'XYZ',
      side: 'SELL',
      qty: 10,
      orderType: 'MARKET',
      productType: 'INTRADAY',
      bypassMarketHours: true,
    },
    {
      estimatedPrice: 500,
      isClosingOrder: true,
      attributionThrottle: match,
    }
  );
  assert.equal(exitGate.allowed, true);
});
