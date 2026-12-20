import assert from 'node:assert/strict';
import test from 'node:test';
import type { HmBacktestTradeRecord } from './hilegaBacktester.ts';
import { buildHilegaQuantJournal } from './hilegaQuantJournalEngine.ts';

function makeTrade(overrides: Partial<HmBacktestTradeRecord> & { id: string }): HmBacktestTradeRecord {
  return {
    ticker: 'TCS',
    sector: 'IT',
    style: 'SWING',
    mode: 'STATE_MACHINE',
    gateMode: 'STRICT_50',
    side: 'LONG',
    entrySignal: 'BOTTOM_REVERSAL_BUY',
    stars: 5,
    maxStars: 7,
    missingStars: ['S7: Weekly HM Aligned'],
    entryIndex: 10,
    exitIndex: 15,
    entryTimestampMs: Date.UTC(2026, 1, 10),
    exitTimestampMs: Date.UTC(2026, 1, 17),
    entryDateIst: '2026-02-10',
    entryTimeIst: '09:15',
    exitDateIst: '2026-02-17',
    exitTimeIst: '15:30',
    barsHeld: 5,
    entryPrice: 3500,
    exitPrice: 3640,
    stopLoss: 3400,
    targetPrice: 3700,
    exitReason: 'TARGET_2R_HIT',
    allocatedCapitalInr: 100000,
    quantity: 28,
    grossPnlInr: 3920,
    chargesInr: 180,
    netPnlInr: 3740,
    netPnlPct: 3.74,
    rMultiple: 1.4,
    mfePct: 4.5,
    maePct: -0.9,
    isWin: true,
    ...overrides,
  };
}

test('buildHilegaQuantJournal computes summary, buckets, and daily curve accurately', () => {
  const trades: HmBacktestTradeRecord[] = [
    makeTrade({ id: 't1', exitDateIst: '2026-02-10', netPnlInr: 3000, netPnlPct: 3.0, isWin: true }),
    makeTrade({
      id: 't2',
      entryDateIst: '2026-02-11',
      exitDateIst: '2026-02-12',
      exitTimestampMs: Date.UTC(2026, 1, 12),
      netPnlInr: -1200,
      netPnlPct: -1.2,
      rMultiple: -0.8,
      isWin: false,
      exitReason: 'STOP_LOSS_HIT',
    }),
    makeTrade({
      id: 't3',
      entryDateIst: '2026-02-13',
      exitDateIst: '2026-02-18',
      exitTimestampMs: Date.UTC(2026, 1, 18),
      netPnlInr: 2200,
      netPnlPct: 2.2,
      isWin: true,
    }),
  ];

  const report = buildHilegaQuantJournal({
    trades,
    starAttribution: [],
    style: 'SWING',
    mode: 'STATE_MACHINE',
    minStars: 5,
    symbolsEvaluated: 10,
  });

  assert.equal(report.summary.trades, 3);
  assert.equal(report.summary.wins, 2);
  assert.equal(report.summary.losses, 1);
  assert.ok(report.summary.profitFactor > 4);
  assert.equal(report.dailyCurve.length, 3);
  assert.equal(report.timingAxisLabel, 'Day of Week');
});
