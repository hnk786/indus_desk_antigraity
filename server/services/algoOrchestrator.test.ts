import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ORCHESTRATOR_CONFIG,
  evaluateCandidateGate,
  makeSignalIdempotencyKey,
} from './algoOrchestrator.ts';

test('evaluateCandidateGate enforces kill switch, idempotency, max positions, and cutoff', () => {
  const key = makeSignalIdempotencyKey({
    ticker: 'RELIANCE',
    timeframe: '15m',
    side: 'LONG',
    strategyType: 'OPTION_BUY',
    entryDateIst: '2026-12-24',
    entryTimeIst: '10:15',
  });

  // Kill switch blocks
  assert.equal(
    evaluateCandidateGate({
      ticker: 'RELIANCE',
      timeframe: '15m',
      side: 'LONG',
      strategyType: 'OPTION_BUY',
      stars: 6,
      sizingMultiplier: '1.5x',
      convictionTier: 'DOUBLE_ALIGNED_PLUS',
      entryTimeIst: '10:15',
      idempotencyKey: key,
      killSwitchActive: true,
      openCount: 0,
      dailyPnlPct: 0,
      seenKeys: new Set(),
      config: DEFAULT_ORCHESTRATOR_CONFIG,
    }).allowed,
    false
  );

  // Duplicate idempotency key blocks
  assert.equal(
    evaluateCandidateGate({
      ticker: 'RELIANCE',
      timeframe: '15m',
      side: 'LONG',
      strategyType: 'OPTION_BUY',
      stars: 6,
      sizingMultiplier: '1.5x',
      convictionTier: 'DOUBLE_ALIGNED_PLUS',
      entryTimeIst: '10:15',
      idempotencyKey: key,
      killSwitchActive: false,
      openCount: 0,
      dailyPnlPct: 0,
      seenKeys: new Set([key]),
      config: DEFAULT_ORCHESTRATOR_CONFIG,
    }).allowed,
    false
  );

  // Post-13:30 breakout with 6★+ routes to BTST Watch
  const late = evaluateCandidateGate({
    ticker: 'YESBANK',
    timeframe: '15m',
    side: 'LONG',
    strategyType: 'OPTION_BUY',
    stars: 6,
    sizingMultiplier: '1.5x',
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    entryTimeIst: '15:15',
    idempotencyKey: 'k2',
    killSwitchActive: false,
    openCount: 0,
    dailyPnlPct: 0,
    seenKeys: new Set(),
    config: DEFAULT_ORCHESTRATOR_CONFIG,
  });
  assert.equal(late.allowed, false);
  assert.equal(late.btstWatch, true);

  // Valid morning 1.5x setup passes
  assert.equal(
    evaluateCandidateGate({
      ticker: 'RELIANCE',
      timeframe: '15m',
      side: 'LONG',
      strategyType: 'OPTION_BUY',
      stars: 6,
      sizingMultiplier: '1.5x',
      convictionTier: 'DOUBLE_ALIGNED_PLUS',
      entryTimeIst: '10:15',
      idempotencyKey: 'k3',
      killSwitchActive: false,
      openCount: 1,
      dailyPnlPct: 0.5,
      seenKeys: new Set(),
      config: DEFAULT_ORCHESTRATOR_CONFIG,
    }).allowed,
    true
  );
});

test('evaluateCandidateGate enforces VRP >= +12% and DTE > 7 for OPTION_SELL_SPREAD', () => {
  assert.equal(
    evaluateCandidateGate({
      ticker: 'TATACONSUM',
      timeframe: '1d',
      side: 'SHORT',
      strategyType: 'OPTION_SELL_SPREAD',
      stars: 6,
      sizingMultiplier: '1.0x',
      convictionTier: 'ALIGNED',
      entryTimeIst: '12:00',
      idempotencyKey: 's1',
      killSwitchActive: false,
      openCount: 0,
      dailyPnlPct: 0,
      seenKeys: new Set(),
      config: { ...DEFAULT_ORCHESTRATOR_CONFIG, fnoMode: 'OPTION_SELL_SPREAD' },
      vrpPct: 34.7,
      latestDte: 5,
    }).allowed,
    false
  );

  assert.equal(
    evaluateCandidateGate({
      ticker: 'YESBANK',
      timeframe: '1d',
      side: 'SHORT',
      strategyType: 'OPTION_SELL_SPREAD',
      stars: 6,
      sizingMultiplier: '1.0x',
      convictionTier: 'ALIGNED',
      entryTimeIst: '12:00',
      idempotencyKey: 's2',
      killSwitchActive: false,
      openCount: 0,
      dailyPnlPct: 0,
      seenKeys: new Set(),
      config: { ...DEFAULT_ORCHESTRATOR_CONFIG, fnoMode: 'OPTION_SELL_SPREAD' },
      vrpPct: 24.5,
      latestDte: 14,
    }).allowed,
    true
  );
});
