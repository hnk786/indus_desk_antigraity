import assert from 'node:assert/strict';
import test from 'node:test';
import type { ManagedTrade } from '../services/tradeManagementService.ts';
import {
  computePaperTradeAnalytics,
  paperTradesToCsv,
} from './paperTradeAnalyticsEngine.ts';

function mkTrade(patch: Partial<ManagedTrade>): ManagedTrade {
  return {
    id: `t_${Math.random()}`,
    ticker: 'OPT:RELIANCE:2026-12-29:1300:CE',
    mode: 'PAPER',
    productType: 'INTRADAY',
    strategyMode: 'ORB_15M',
    instrumentType: 'OPTION',
    underlyingTicker: 'RELIANCE',
    sector: 'Energy',
    signalSide: 'LONG',
    optionType: 'CE',
    strike: 1300,
    expiry: '2026-12-29',
    lotSize: 500,
    side: 'LONG',
    initialQty: 500,
    remainingQty: 0,
    entryPrice: 40,
    initialSl: 32,
    activeSl: 32,
    stopSource: 'BREAKOUT_CANDLES',
    stopStage: 'INITIAL',
    orH: null,
    orL: null,
    tp1: { price: 44, label: 'ATM CE +10% T1', score: 2, booked: false },
    tp2: { price: 48, label: 'ATM CE +20% T2', score: 3, booked: false },
    tp3: { price: 52, label: 'ATM CE +30% T3', score: 3, booked: false },
    bookingSplits: [40, 30, 30],
    realizedPnlInr: 0,
    unrealizedPnlInr: 0,
    lastPrice: 40,
    exitPrice: 40,
    rMultiple: 0,
    status: 'CLOSED',
    orbStars: 6,
    entryDateIst: '2026-12-17',
    entryTimeIst: '09:45 IST',
    slot15mIst: '09:45',
    exitTimeIst: '10:30 IST',
    events: [],
    openedAtIso: '2026-12-17T04:15:00.000Z',
    closedAtIso: '2026-12-17T05:00:00.000Z',
    ...patch,
  };
}

test('computePaperTradeAnalytics computes daily win rate, drawdown, profit factor, and breakdowns', () => {
  const trades: ManagedTrade[] = [
    mkTrade({
      id: '1',
      entryDateIst: '2026-12-17',
      strategyMode: 'ORB_15M',
      signalSide: 'LONG',
      optionType: 'CE',
      realizedPnlInr: 4000,
      rMultiple: 1.5,
      exitReason: 'T3_COMPLETE',
    }),
    mkTrade({
      id: '2',
      entryDateIst: '2026-12-17',
      strategyMode: 'BTST_STBT',
      signalSide: 'STBT',
      optionType: 'PE',
      btstScore: 7,
      realizedPnlInr: -2000,
      rMultiple: -0.75,
      exitReason: 'SL_HIT',
      openedAtIso: '2026-12-17T09:45:00.000Z',
    }),
    mkTrade({
      id: '3',
      entryDateIst: '2026-12-18',
      strategyMode: 'ORB_15M',
      signalSide: 'SHORT',
      optionType: 'PE',
      realizedPnlInr: 3000,
      rMultiple: 1.2,
      exitReason: 'TIME_1515',
      openedAtIso: '2026-12-18T04:30:00.000Z',
    }),
  ];

  const res = computePaperTradeAnalytics(trades, { mode: 'PAPER' });
  assert.equal(res.summary.totalTrades, 3);
  assert.equal(res.summary.winCount, 2);
  assert.equal(res.summary.lossCount, 1);
  assert.equal(res.summary.winRatePct, 66.67);
  assert.equal(res.summary.realizedPnlInr, 5000);
  assert.equal(res.summary.profitFactor, 3.5);
  assert.equal(res.dailyRollups.length, 2);
  assert.equal(res.dailyRollups[0].dateIst, '2026-12-18'); // newest first
  assert.equal(res.dailyRollups[0].winRatePct, 100);
  assert.equal(res.dailyRollups[1].winRatePct, 50);
  assert.equal(res.dailyRollups[0].cumulativePnlInr, 5000);

  const csv = paperTradesToCsv(res.trades);
  assert.ok(csv.includes('Date IST,Entry Time IST'));
  assert.ok(csv.includes('OPT:RELIANCE:2026-12-29:1300:CE'));
});
