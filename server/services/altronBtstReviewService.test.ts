import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateBtstAlertOutcome,
  summarizeBtstReviewOutcomes,
  type StoredBtstAlert,
} from './altronBtstReviewService.ts';
import type { ChartOhlcvBar } from '../../src/types/market.ts';

function istTimeSec(dateIso: string, hh: number, mm: number): number {
  const [y, m, d] = dateIso.split('-').map(Number);
  // IST is UTC+05:30 -> subtract 330 minutes from UTC
  return Math.floor((Date.UTC(y, m - 1, d, hh, mm, 0) - 330 * 60_000) / 1000);
}

test('evaluateBtstAlertOutcome scores winning BTST gap-up + 09:45 exit after cost', () => {
  const alert: StoredBtstAlert = {
    dateKey: '2026-12-15',
    ticker: 'BEL',
    sector: 'Capital Goods',
    side: 'BTST',
    score: 8,
    stage: 'FINAL',
    verdict: 'CANDIDATE',
    alertPrice: 400,
    invalidationPrice: 390,
    clvPct: 92,
    failedStars: ['ROOM'],
    recordedAtIso: '2026-12-15T10:00:00Z',
  };

  const nextDayBars: ChartOhlcvBar[] = [
    { timestamp: istTimeSec('2026-12-16', 9, 15), open: 406, high: 408, low: 405, close: 407, volume: 10000 },
    { timestamp: istTimeSec('2026-12-16', 9, 30), open: 407, high: 410, low: 406, close: 409, volume: 10000 },
    { timestamp: istTimeSec('2026-12-16', 9, 45), open: 409, high: 412, low: 408, close: 411, volume: 10000 },
  ];

  const row = evaluateBtstAlertOutcome({
    alert,
    nextDayBars15m: nextDayBars,
    outcomeDate: '2026-12-16',
    costPct: 0.1,
  });

  assert.equal(row.openGapPct, 1.5); // 406 vs 400 = +1.5%
  assert.equal(row.chk0930Pct, 1.75); // 407 vs 400 = +1.75%
  assert.equal(row.exit0945NetPct, 2.15); // +2.25% - 0.10% cost
  assert.equal(row.mfePct, 3.0); // 412 vs 400 = +3.0%
  assert.equal(row.invalidationHit, false);
  assert.equal(row.outcomeStatus, 'WIN');
});

test('evaluateBtstAlertOutcome detects STBT short win and invalidation breach', () => {
  const stbtAlert: StoredBtstAlert = {
    dateKey: '2026-12-15',
    ticker: 'KAYNES',
    sector: 'Capital Goods',
    side: 'STBT',
    score: 7,
    stage: 'FINAL',
    verdict: 'CANDIDATE',
    alertPrice: 1000,
    invalidationPrice: 1015,
    clvPct: 12,
    failedStars: ['CTX'],
    recordedAtIso: '2026-12-15T10:00:00Z',
  };

  const winBars: ChartOhlcvBar[] = [
    { timestamp: istTimeSec('2026-12-16', 9, 15), open: 985, high: 988, low: 980, close: 982, volume: 5000 },
    { timestamp: istTimeSec('2026-12-16', 9, 30), open: 982, high: 985, low: 978, close: 980, volume: 5000 },
    { timestamp: istTimeSec('2026-12-16', 9, 45), open: 980, high: 983, low: 975, close: 976, volume: 5000 },
  ];

  const winRow = evaluateBtstAlertOutcome({
    alert: stbtAlert,
    nextDayBars15m: winBars,
    outcomeDate: '2026-12-16',
    costPct: 0.1,
  });
  assert.equal(winRow.openGapPct, 1.5);
  assert.equal(winRow.exit0945NetPct, 1.9);
  assert.equal(winRow.outcomeStatus, 'WIN');

  const stopBars: ChartOhlcvBar[] = [
    { timestamp: istTimeSec('2026-12-16', 9, 15), open: 1008, high: 1020, low: 1005, close: 1018, volume: 5000 },
    { timestamp: istTimeSec('2026-12-16', 9, 30), open: 1018, high: 1022, low: 1014, close: 1020, volume: 5000 },
    { timestamp: istTimeSec('2026-12-16', 9, 45), open: 1020, high: 1025, low: 1018, close: 1022, volume: 5000 },
  ];
  const stopRow = evaluateBtstAlertOutcome({
    alert: stbtAlert,
    nextDayBars15m: stopBars,
    outcomeDate: '2026-12-16',
    costPct: 0.1,
  });
  assert.equal(stopRow.invalidationHit, true);
  assert.equal(stopRow.outcomeStatus, 'STOPPED_OUT');

  const summary = summarizeBtstReviewOutcomes([winRow, stopRow]);
  assert.equal(summary.totalAlerts, 2);
  assert.equal(summary.winRatePct, 50);
  assert.equal(summary.bySide.length, 1);
  assert.equal(summary.byStarTier.length, 1);
});
