import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import {
  computeHmReviewSummary,
  evaluateHmAlertOutcome,
  type HmAlertRecord,
} from './hilegaReviewService.ts';

function baseAlert(overrides?: Partial<HmAlertRecord>): HmAlertRecord {
  return {
    id: 'TCS|SWING|BOTTOM_REVERSAL_BUY|LONG|2026-12-18',
    ticker: 'TCS',
    sector: 'IT',
    style: 'SWING',
    mode: 'STATE_MACHINE',
    gateMode: 'STRICT_50',
    timeframe: '1d',
    signal: 'BOTTOM_REVERSAL_BUY',
    side: 'LONG',
    stars: 5,
    maxStars: 7,
    entryPrice: 100,
    stopLoss: 96,
    targetPrice: 108,
    alertDateIst: '2026-12-18',
    alertTimeIst: '15:30',
    alertTimestampMs: Date.UTC(2026, 11, 18, 10, 0),
    source: 'LIVE_SCAN',
    recordedAtIso: new Date().toISOString(),
    outcomeStatus: 'PENDING',
    barsElapsed: 0,
    horizonBars: 10,
    latestPrice: null,
    latestNetPct: null,
    mfePct: null,
    maePct: null,
    netPctAfterCosts: null,
    reviewedAtIso: null,
    ...overrides,
  };
}

test('same-day PENDING alert with no forward bars keeps null return and evaluatedCount=0', () => {
  const bars: ChartOhlcvBar[] = [
    {
      timestamp: Date.UTC(2026, 11, 17, 10, 0),
      open: 98,
      high: 101,
      low: 97,
      close: 99,
      volume: 100000,
    },
    {
      timestamp: Date.UTC(2026, 11, 18, 10, 0),
      open: 99,
      high: 102,
      low: 98.5,
      close: 100,
      volume: 120000,
    },
  ];

  const reviewed = evaluateHmAlertOutcome(baseAlert(), bars);
  assert.equal(reviewed.outcomeStatus, 'PENDING');
  assert.equal(reviewed.latestNetPct, null);
  assert.equal(reviewed.mfePct, null);
  assert.equal(reviewed.maePct, null);

  const summary = computeHmReviewSummary([reviewed]);
  assert.equal(summary.totalAlerts, 1);
  assert.equal(summary.evaluatedCount, 0);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.bySignalType[0].evaluated, 0);
});

test('alert hitting target on forward bar marks TARGET_HIT and increments evaluatedCount', () => {
  const bars: ChartOhlcvBar[] = [
    {
      timestamp: Date.UTC(2026, 11, 18, 10, 0),
      open: 99,
      high: 101,
      low: 98,
      close: 100,
      volume: 120000,
    },
    {
      timestamp: Date.UTC(2026, 11, 19, 10, 0),
      open: 100,
      high: 109,
      low: 99.5,
      close: 107,
      volume: 200000,
    },
  ];

  const reviewed = evaluateHmAlertOutcome(baseAlert(), bars);
  assert.equal(reviewed.outcomeStatus, 'TARGET_HIT');
  assert.equal(reviewed.latestNetPct, 8);
  assert.equal(reviewed.barsElapsed, 1);

  const summary = computeHmReviewSummary([reviewed]);
  assert.equal(summary.evaluatedCount, 1);
  assert.equal(summary.pendingCount, 0);
  assert.equal(summary.wins, 1);
  assert.equal(summary.targetsHit, 1);
});
