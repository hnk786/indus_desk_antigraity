import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDailyJournalRecords,
  computeEdgeDiagnostics,
  computeModeQuantSummary,
  computeTimeOfDayBuckets,
  normalizeSlot15mIst,
  type QuantJournalTrade,
} from './altronQuantJournalEngine.ts';

function makeTrade(overrides: Partial<QuantJournalTrade>): QuantJournalTrade {
  return {
    id: 't1',
    dateIst: '2026-12-15',
    mode: 'ORB',
    ticker: 'BEL',
    sector: 'Capital Goods',
    side: 'LONG',
    stars: 7,
    maxStars: 7,
    missingChecks: [],
    entryTimeIst: '09:45',
    slot15mIst: '09:45',
    entryPrice: 400,
    exitPrice: 408,
    exitTimeIst: '11:30',
    exitReason: 'TARGET_FULL_EXIT',
    netPct: 2.0,
    rMultiple: 2.0,
    mfePct: 2.5,
    maePct: -0.4,
    isWin: true,
    ...overrides,
  };
}

test('computeModeQuantSummary computes Sharpe, Sortino, Max Drawdown, Win Rate, and Streaks', () => {
  const trades: QuantJournalTrade[] = [
    makeTrade({ id: '1', dateIst: '2026-12-11', netPct: 1.8, rMultiple: 1.8, isWin: true }),
    makeTrade({ id: '2', dateIst: '2026-12-12', netPct: -0.9, rMultiple: -1.0, isWin: false }),
    makeTrade({ id: '3', dateIst: '2026-12-15', netPct: 2.2, rMultiple: 2.2, isWin: true }),
    makeTrade({ id: '4', dateIst: '2026-12-16', mode: 'BTST', side: 'BTST', stars: 8, maxStars: 9, entryTimeIst: '15:15', slot15mIst: '15:15', netPct: 1.4, rMultiple: null, isWin: true }),
  ];

  const combined = computeModeQuantSummary('COMBINED', trades);
  assert.equal(combined.totalTrades, 4);
  assert.equal(combined.tradingDays, 4);
  assert.equal(combined.winRatePct, 75);
  assert.equal(combined.maxWinStreak, 2);
  assert.equal(combined.maxLossStreak, 1);
  assert.ok(combined.sharpeRatio !== null && combined.sharpeRatio > 0);
  assert.ok(combined.sortinoRatio !== null && combined.sortinoRatio > 0);
  assert.ok(combined.maxDrawdownPct > 0);
  assert.ok(combined.profitFactor !== null && combined.profitFactor > 4);

  const orbOnly = computeModeQuantSummary('ORB', trades);
  assert.equal(orbOnly.totalTrades, 3);
  assert.equal(orbOnly.winRatePct, 67);
});

test('computeTimeOfDayBuckets aggregates 15m IST slots and identifies Golden Hour vs Chop Zone', () => {
  const trades: QuantJournalTrade[] = [
    makeTrade({ id: 'a1', entryTimeIst: '09:47', slot15mIst: normalizeSlot15mIst('09:47'), netPct: 1.5, isWin: true }),
    makeTrade({ id: 'a2', entryTimeIst: '09:45', slot15mIst: '09:45', netPct: 1.2, isWin: true }),
    makeTrade({ id: 'a3', entryTimeIst: '09:45', slot15mIst: '09:45', netPct: 0.9, isWin: true }),
    makeTrade({ id: 'b1', entryTimeIst: '12:15', slot15mIst: '12:15', netPct: -0.7, exitReason: 'FAILED_BREAKOUT', isWin: false }),
    makeTrade({ id: 'b2', entryTimeIst: '12:15', slot15mIst: '12:15', netPct: -0.5, exitReason: 'FAILED_BREAKOUT', isWin: false }),
    makeTrade({ id: 'b3', entryTimeIst: '12:15', slot15mIst: '12:15', netPct: 0.2, isWin: true }),
  ];

  const buckets = computeTimeOfDayBuckets(trades);
  const b0945 = buckets.find((b) => b.slot15mIst === '09:45');
  const b1215 = buckets.find((b) => b.slot15mIst === '12:15');

  assert.ok(b0945);
  assert.equal(b0945.trades, 3);
  assert.equal(b0945.winRatePct, 100);
  assert.equal(b0945.tag, 'GOLDEN_HOUR');

  assert.ok(b1215);
  assert.equal(b1215.trades, 3);
  assert.equal(b1215.winRatePct, 33);
  assert.equal(b1215.failedBoRatePct, 67);
  assert.equal(b1215.tag, 'CHOP_ZONE');
});

test('computeDailyJournalRecords and computeEdgeDiagnostics summarize days and MFE/MAE capture', () => {
  const trades: QuantJournalTrade[] = [
    makeTrade({ id: 'd1', dateIst: '2026-12-15', mode: 'ORB', stars: 7, netPct: 2.0, mfePct: 4.0, isWin: true }),
    makeTrade({ id: 'd2', dateIst: '2026-12-15', mode: 'BTST', side: 'BTST', stars: 8, maxStars: 9, stage: 'FINAL', netPct: 1.0, mfePct: 2.0, isWin: true }),
  ];

  const days = computeDailyJournalRecords(trades);
  assert.equal(days.length, 1);
  assert.equal(days[0].orbCount, 1);
  assert.equal(days[0].btstCount, 1);
  assert.equal(days[0].combinedNetPct, 1.5);

  const diag = computeEdgeDiagnostics(trades);
  assert.equal(diag.mfeAvgPct, 3.0);
  assert.equal(diag.captureEfficiencyPct, 50);
  assert.equal(diag.provisionalVsFinalBtst.length, 1);
});
