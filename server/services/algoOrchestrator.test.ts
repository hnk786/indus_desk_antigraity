import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOrchestratorPreset,
  computeScaledExitSnapshot,
  DEFAULT_ORCHESTRATOR_CONFIG,
  ensureDailyPnlIstDate,
  evaluateCandidateGate,
  makeSignalIdempotencyKey,
  updateOrchestratorConfig,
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
      ivpPct: 78,
      latestDte: 14,
    }).allowed,
    true
  );

  // Respects minIvpPct, minVrpPct, and minDte
  assert.equal(
    evaluateCandidateGate({
      ticker: 'INFY',
      timeframe: '1d',
      side: 'SHORT',
      strategyType: 'OPTION_SELL_SPREAD',
      stars: 6,
      sizingMultiplier: '1.0x',
      convictionTier: 'ALIGNED',
      entryTimeIst: '12:00',
      idempotencyKey: 's3',
      killSwitchActive: false,
      openCount: 0,
      dailyPnlPct: 0,
      seenKeys: new Set(),
      config: {
        ...DEFAULT_ORCHESTRATOR_CONFIG,
        fnoMode: 'OPTION_SELL_SPREAD',
        minVrpPct: 12,
        minIvpPct: 70,
        minDte: 11,
      },
      vrpPct: 18,
      ivpPct: 60,
      latestDte: 14,
    }).allowed,
    false
  );
});

test('evaluateCandidateGate enforces allowedTimeframes, minStars, sideFilter, and requireOrbConfluence', () => {
  const cfg = {
    ...DEFAULT_ORCHESTRATOR_CONFIG,
    allowedTimeframes: ['15m' as const],
    minStars: 6,
    sideFilter: 'LONG' as const,
    requireOrbConfluence: true,
  };
  const base = {
    ticker: 'TCS',
    timeframe: '15m',
    side: 'LONG' as const,
    strategyType: 'OPTION_BUY' as const,
    stars: 6,
    sizingMultiplier: '1.5x' as const,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    entryTimeIst: '10:30',
    idempotencyKey: 'f1',
    killSwitchActive: false,
    openCount: 0,
    dailyPnlPct: 0,
    seenKeys: new Set<string>(),
    altronConfluence: true,
    config: cfg,
  };

  assert.equal(evaluateCandidateGate(base).allowed, true);
  assert.equal(evaluateCandidateGate({ ...base, timeframe: '1h', idempotencyKey: 'f2' }).allowed, false);
  assert.equal(evaluateCandidateGate({ ...base, stars: 5, idempotencyKey: 'f3' }).allowed, false);
  assert.equal(evaluateCandidateGate({ ...base, side: 'SHORT', idempotencyKey: 'f4' }).allowed, false);
  assert.equal(
    evaluateCandidateGate({ ...base, altronConfluence: false, idempotencyKey: 'f5' }).allowed,
    false
  );
});

test('computeScaledExitSnapshot supports FRONT_LOADED (50/30/20) and ALL_AT_T1 (100/0/0)', () => {
  const front = computeScaledExitSnapshot({
    targetsPct: [10, 20, 30],
    peakGainPct: 32,
    splitPreset: 'FRONT_LOADED',
    beAfterT1: true,
    lockT1AfterT2: true,
    initialSlPct: 12,
    roundTripCostPct: 0.5,
  });
  assert.equal(front.closedAtTarget, true);
  assert.equal(front.lockedBankedPct, 17); // 10*0.5 + 20*0.3 + 30*0.2 = 5 + 6 + 6
  assert.equal(front.blendedNetPct, 16.5);

  const allT1 = computeScaledExitSnapshot({
    targetsPct: [10, 20, 30],
    peakGainPct: 10.5,
    splitPreset: 'ALL_AT_T1',
    beAfterT1: true,
    lockT1AfterT2: true,
    initialSlPct: 12,
    roundTripCostPct: 0.5,
  });
  assert.equal(allT1.closedAtTarget, true);
  assert.equal(allT1.lockedBankedPct, 10);
  assert.equal(allT1.blendedNetPct, 9.5);
  assert.equal(allT1.t2Hit, false);
});

test('applyOrchestratorPreset updates preset rules and restores BALANCED default', () => {
  const sniper = applyOrchestratorPreset('SNIPER');
  assert.equal(sniper.ok, true);
  if (sniper.ok) {
    assert.equal(sniper.status.config.activePreset, 'SNIPER');
    assert.equal(sniper.status.config.requireOrbConfluence, true);
    assert.deepEqual(sniper.status.config.allowedSizes, ['1.5x']);
    assert.equal(sniper.status.config.cutoff, '12:00');
    assert.equal(sniper.status.config.maxOpenPositions, 3);
  }

  const custom = updateOrchestratorConfig({ maxOpenPositions: 7 });
  assert.equal(custom.config.activePreset, 'CUSTOM');
  assert.equal(custom.config.maxOpenPositions, 7);

  const restored = applyOrchestratorPreset('BALANCED');
  assert.equal(restored.ok, true);
  if (restored.ok) {
    assert.equal(restored.status.config.activePreset, 'BALANCED');
    assert.equal(restored.status.config.maxOpenPositions, 4);
    assert.equal(restored.status.config.cutoff, '13:30');
    assert.equal(restored.status.auditLog[0]?.action, 'PRESET_APPLIED');
  }
});

test('ensureDailyPnlIstDate resets daily realized P&L when IST date rolls over', () => {
  const firstReset = ensureDailyPnlIstDate('2026-12-25');
  assert.equal(firstReset, true);
  assert.equal(ensureDailyPnlIstDate('2026-12-25'), false);
  assert.equal(ensureDailyPnlIstDate('2026-12-26'), true);
});

test('APEX_PP preset enforces regime alignment, minRvol, maxBuyerVrpPct, and -20% 15m SL', () => {
  const out = applyOrchestratorPreset('APEX_PP');
  assert.equal(out.ok, true);
  if (!out.ok) return;
  assert.equal(out.status.config.slOverridePct['15m'], 20);
  assert.equal(out.status.config.requireRegimeAligned, true);
  assert.equal(out.status.config.minRvol, 1.5);
  assert.equal(out.status.config.maxBuyerVrpPct, 12);

  const base = {
    ticker: 'TCS',
    timeframe: '15m',
    side: 'SHORT' as const,
    strategyType: 'OPTION_BUY' as const,
    stars: 6,
    sizingMultiplier: '1.5x' as const,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    entryTimeIst: '09:45',
    idempotencyKey: 'ap1',
    killSwitchActive: false,
    openCount: 0,
    dailyPnlPct: 0,
    seenKeys: new Set<string>(),
    altronConfluence: true,
    regimeAligned: true,
    rvol: 2.0,
    vrpPct: 3,
    config: out.status.config,
  };
  assert.equal(evaluateCandidateGate(base).allowed, true);
  assert.equal(evaluateCandidateGate({ ...base, regimeAligned: false, idempotencyKey: 'ap2' }).allowed, false);
  assert.equal(evaluateCandidateGate({ ...base, rvol: 1.1, idempotencyKey: 'ap3' }).allowed, false);
  assert.equal(evaluateCandidateGate({ ...base, vrpPct: 18, idempotencyKey: 'ap4' }).allowed, false);
  // Restore default balanced config persisted on disk
  applyOrchestratorPreset('BALANCED');
});
