import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOrchestratorPreset,
  buildDailyEodSummaryText,
  computeScaledExitSnapshot,
  computeTrackRecordSummary,
  DEFAULT_ORCHESTRATOR_CONFIG,
  ensureDailyPnlIstDate,
  ensureOrchestratorWebhookToken,
  evaluateCandidateGate,
  extractEarningsDatesByTicker,
  formatTelegramExitAlert,
  getOrchestratorReadiness,
  handleLiveOptionTick,
  handleTradingViewWebhook,
  makeSignalIdempotencyKey,
  monitorOpenPositionsFromDesk,
  monitorOpenShortSpreads,
  resetPaperLedger,
  seedPaperPositionForTests,
  setTelegramAlertSenderForTests,
  squareOffAllPaperPositions,
  updateOrchestratorConfig,
  type PaperAlgoPosition,
} from './algoOrchestrator.ts';
import type { ApexDeskSetup } from './apexDeskService.ts';
import type { IvScannerRow } from './ivScannerService.ts';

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

test('CROWN_JEWEL preset enforces requireCrownJewel in BALANCED and ULTRA_STRICT modes', () => {
  const out = applyOrchestratorPreset('CROWN_JEWEL');
  assert.equal(out.ok, true);
  if (!out.ok) return;
  assert.equal(out.status.config.requireCrownJewel, true);
  assert.equal(out.status.config.crownJewelMode, 'BALANCED');
  assert.equal(out.status.config.slOverridePct['1h'], 18);
  assert.equal(out.status.config.slOverridePct['15m'], 25);

  const base = {
    ticker: 'INFY',
    timeframe: '1h',
    side: 'SHORT' as const,
    strategyType: 'OPTION_BUY' as const,
    stars: 6,
    sizingMultiplier: '1.0x' as const,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    entryTimeIst: '11:15',
    idempotencyKey: 'cj1',
    killSwitchActive: false,
    openCount: 0,
    dailyPnlPct: 0,
    seenKeys: new Set<string>(),
    altronConfluence: true,
    regimeAligned: true,
    rvol: 1.4,
    vrpPct: -2.0,
    isCrownJewel: true,
    isCrownJewelUltra: false,
    config: out.status.config,
  };
  assert.equal(evaluateCandidateGate(base).allowed, true);
  assert.equal(evaluateCandidateGate({ ...base, isCrownJewel: false, idempotencyKey: 'cj2' }).allowed, false);
  assert.equal(
    evaluateCandidateGate({
      ...base,
      idempotencyKey: 'cj3',
      config: { ...out.status.config, crownJewelMode: 'ULTRA_STRICT' as const },
    }).allowed,
    false
  );
  // Restore default balanced config persisted on disk
  applyOrchestratorPreset('BALANCED');
});

test('computeTrackRecordSummary computes PF, drawdown, losing streak, and multi-regime graduation', () => {
  const mk = (id: string, date: string, regime: 'BULLISH' | 'BEARISH', pnl: number): PaperAlgoPosition => ({
    id,
    idempotencyKey: id,
    ticker: 'TCS',
    timeframe: '15m',
    strategyType: 'OPTION_BUY',
    side: regime === 'BULLISH' ? 'LONG' : 'SHORT',
    sizingMultiplier: '1.5x',
    entryDateIst: date,
    entryTimeIst: '09:45',
    entryOptionPrice: 100,
    currentOptionPrice: 100 + pnl,
    peakGainPct: Math.max(0, pnl),
    currentGainPct: pnl,
    initialSlPct: 20,
    activeSlPct: 0,
    targetsPct: [10, 20, 30],
    t1Hit: pnl > 0,
    t2Hit: false,
    t3Hit: false,
    qtyRemainingPct: 0,
    lockedBankedPct: Math.max(0, pnl),
    trailStage: 'T3_COMPLETE',
    status: 'CLOSED',
    exitReason: 'T3_COMPLETE',
    regimeTag: regime,
    openedAtIso: `${date}T04:15:00Z`,
    closedAtIso: `${date}T06:00:00Z`,
  });

  const positions: PaperAlgoPosition[] = [
    ...Array.from({ length: 5 }, (_, i) => mk(`b${i}`, `2026-12-0${i + 1}`, 'BEARISH', 12)),
    ...Array.from({ length: 5 }, (_, i) => mk(`u${i}`, `2026-12-1${i}`, 'BULLISH', 10)),
    mk('l1', '2026-12-18', 'BULLISH', -10),
    mk('l2', '2026-12-19', 'BEARISH', -8),
  ];
  const tr = computeTrackRecordSummary(positions);
  assert.equal(tr.tradingDaysLogged, 12);
  assert.equal(tr.regimesProven, 2);
  assert.equal(tr.longestLosingStreak, 2);
  assert.equal(tr.maxDrawdownPct, 18);
  assert.ok(tr.profitFactor > 5);
  assert.equal(tr.graduationStatus, 'COLLECTING_DATA'); // < 30 days
});

test('monitorOpenPositionsFromDesk fires Telegram alerts on T1, T2, T3_COMPLETE, HARD_SL, and MANUAL_SQUARE_OFF', () => {
  const alerts: string[] = [];
  setTelegramAlertSenderForTests((msg) => alerts.push(msg));
  const prevPreset = applyOrchestratorPreset('BALANCED');
  assert.equal(prevPreset.ok, true);
  updateOrchestratorConfig({ telegramAlertsEnabled: true, exitSplitPreset: 'EVEN_THIRDS', beAfterT1: true, lockT1AfterT2: true });

  const mkDesk = (ticker: string, gain: number, peak: number): ApexDeskSetup => ({
    id: `desk_${ticker}`,
    ticker,
    sector: 'IT',
    timeframe: '15m',
    side: 'LONG',
    status: 'OPEN',
    entryDateIst: '2026-12-24',
    entryTimeIst: '09:45',
    entryTimestampMs: 0,
    entrySignal: 'BREAKOUT',
    stars: 6,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    intelScore: 80,
    vgmGrade: 'A',
    rrgQuadrant: 'LEADING',
    oiBuildup: 'LONG_BUILDUP',
    altronConfluence: true,
    entrySpotPrice: 1000,
    currentSpotPrice: 1010,
    entryOptionPrice: 100,
    currentOptionPrice: 100 + gain,
    optionCurrentGainPct: gain,
    peakOptionGainPct: peak,
    optionPriceStatus: 'LIVE',
    sizingMultiplier: '1.5x',
    sizingReason: 'test',
    rankScore: 90,
    targetLadder: [10, 20, 30],
    defaultSlPct: 12,
    apexGrade: 'A++',
    apexScore: 90,
    rvol: 2,
    vrpPct: 5,
    liveBreadthPct: 60,
    regimeAligned: true,
    recommendedSlPct: 12,
    passedGates: [],
    failedGates: [],
  });

  try {
    // 1) T1 -> T2 -> T3_COMPLETE sequence
    seedPaperPositionForTests({
      idempotencyKey: 'tg_win_1',
      ticker: 'TGWIN',
      timeframe: '15m',
      strategyType: 'OPTION_BUY',
      side: 'LONG',
      stars: 6,
      sizingMultiplier: '1.5x',
      intelScore: 85,
      entryDateIst: '2026-12-24',
      entryTimeIst: '09:45',
      initialSlPct: 12,
      targetsPct: [10, 20, 30],
      entryOptionPrice: 100,
      reason: 'test',
      telegramText: 'entry',
      createdAtIso: '2026-12-24T04:15:00Z',
    });
    monitorOpenPositionsFromDesk([mkDesk('TGWIN', 11, 11)]);
    assert.ok(alerts.some((a) => a.includes('T1 HIT') && a.includes('TGWIN')));

    monitorOpenPositionsFromDesk([mkDesk('TGWIN', 21, 21)]);
    assert.ok(alerts.some((a) => a.includes('T2 HIT') && a.includes('TGWIN')));

    monitorOpenPositionsFromDesk([mkDesk('TGWIN', 31, 31)]);
    assert.ok(alerts.some((a) => a.includes('EXIT SPLIT COMPLETE') && a.includes('TGWIN')));

    // 2) HARD_SL sequence
    seedPaperPositionForTests({
      idempotencyKey: 'tg_sl_1',
      ticker: 'TGSL',
      timeframe: '15m',
      strategyType: 'OPTION_BUY',
      side: 'SHORT',
      stars: 6,
      sizingMultiplier: '1.0x',
      intelScore: 70,
      entryDateIst: '2026-12-24',
      entryTimeIst: '10:00',
      initialSlPct: 12,
      targetsPct: [10, 20, 30],
      entryOptionPrice: 100,
      reason: 'test',
      telegramText: 'entry',
      createdAtIso: '2026-12-24T04:30:00Z',
    });
    monitorOpenPositionsFromDesk([mkDesk('TGSL', -13, 2)]);
    assert.ok(alerts.some((a) => a.includes('STOP-LOSS CLOSED') && a.includes('TGSL')));

    // 3) MANUAL_SQUARE_OFF alert
    seedPaperPositionForTests({
      idempotencyKey: 'tg_man_1',
      ticker: 'TGMAN',
      timeframe: '15m',
      strategyType: 'OPTION_BUY',
      side: 'LONG',
      stars: 6,
      sizingMultiplier: '1.0x',
      intelScore: 70,
      entryDateIst: '2026-12-24',
      entryTimeIst: '10:15',
      initialSlPct: 12,
      targetsPct: [10, 20, 30],
      entryOptionPrice: 100,
      reason: 'test',
      telegramText: 'entry',
      createdAtIso: '2026-12-24T04:45:00Z',
    });
    squareOffAllPaperPositions();
    assert.ok(alerts.some((a) => a.includes('MANUAL SQUARE-OFF') && a.includes('TGMAN')));

    // Verify formatter directly
    const txt = formatTelegramExitAlert({
      event: 'BE_STOP',
      ticker: 'INFY',
      timeframe: '15m',
      side: 'LONG',
      gainPct: 2.83,
      peakGainPct: 12,
      lockedBankedPct: 3.33,
      detail: 'BE stop hit',
    });
    assert.ok(txt.includes('BREAKEVEN STOP CLOSED') && txt.includes('INFY'));
  } finally {
    setTelegramAlertSenderForTests(null);
    squareOffAllPaperPositions();
    resetPaperLedger();
  }
});

test('F&O ban guard and extractEarningsDatesByTicker block risky entries', () => {
  const banRes = evaluateCandidateGate({
    ticker: 'IDEA',
    timeframe: '15m',
    side: 'LONG',
    strategyType: 'OPTION_BUY',
    stars: 6,
    sizingMultiplier: '1.5x',
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    entryTimeIst: '10:00',
    idempotencyKey: 'ban_1',
    killSwitchActive: false,
    openCount: 0,
    dailyPnlPct: 0,
    seenKeys: new Set(),
    isFnoBanned: true,
    config: DEFAULT_ORCHESTRATOR_CONFIG,
  });
  assert.equal(banRes.allowed, false);
  assert.ok(banRes.reason.includes('F&O ban'));

  const earnMap = extractEarningsDatesByTicker([
    { id: 'cal_earn_TCS_2027-01-15', category: 'EARNINGS', ticker: 'TCS', date: '15 Jan 2027' },
    { id: 'cal_macro_1', category: 'MACRO', ticker: 'NIFTY', date: '16 Jan 2027' },
  ]);
  assert.deepEqual(earnMap.get('TCS'), ['2027-01-15']);
  assert.equal(earnMap.get('NIFTY'), undefined);

  const ebRes = evaluateCandidateGate({
    ticker: 'TCS',
    timeframe: '15m',
    side: 'LONG',
    strategyType: 'OPTION_BUY',
    stars: 6,
    sizingMultiplier: '1.5x',
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    entryTimeIst: '10:00',
    entryDateIst: '2027-01-14',
    earningsDatesIst: earnMap.get('TCS'),
    idempotencyKey: 'eb_1',
    killSwitchActive: false,
    openCount: 0,
    dailyPnlPct: 0,
    seenKeys: new Set(),
    config: DEFAULT_ORCHESTRATOR_CONFIG,
  });
  assert.equal(ebRes.allowed, false);
});

test('monitorOpenShortSpreads and handleLiveOptionTick enforce IV/expiry/intra-bar stops', () => {
  const alerts: string[] = [];
  setTelegramAlertSenderForTests((msg) => alerts.push(msg));
  updateOrchestratorConfig({ telegramAlertsEnabled: true, exitSplitPreset: 'EVEN_THIRDS', roundTripCostPct: 0.5 });

  const mkIv = (ticker: string, currentIvPct: number): IvScannerRow => ({
    ticker,
    obsCount: 10,
    latestDateIst: '2026-12-28',
    latestExpiry: '2027-01-28',
    latestDte: 31,
    latestSpot: 1000,
    latestStrike: 1000,
    latestOptType: 'CE',
    currentIvPct,
    ivpPct: 80,
    ivRankPct: 75,
    ivLowPct: 15,
    ivHighPct: 50,
    ivTrendDeltaPct: 0,
    ivSeries: [currentIvPct],
    suggestedWingStrike: 1050,
    hv20Pct: 20,
    vrpPct: 15,
    ivHvRatio: 1.5,
    vrpRegime: 'RICH',
    sellerWinRatePct: 70,
    avgFullDayDecayPct: 5,
    avgNoonDecayPct: 3,
    heat30PlusPct: 10,
    verdict: 'SELL_CANDIDATE',
    verdictReason: 'test',
    ivSource: 'BROKER',
    activeIvPct: currentIvPct,
    activeVrpPct: 15,
  });

  try {
    // 1) Credit spread IV spike -> HARD_SL
    seedPaperPositionForTests({
      idempotencyKey: 'sp_sl_1',
      ticker: 'SPSL',
      timeframe: '1d',
      strategyType: 'OPTION_SELL_SPREAD',
      side: 'SHORT',
      stars: 6,
      sizingMultiplier: '1.0x',
      intelScore: 70,
      entryDateIst: '2026-12-28',
      entryTimeIst: '12:00',
      initialSlPct: 40,
      targetsPct: [25, 40, 50],
      entryIvPct: 30,
      expiryDateIst: '2027-01-28',
      reason: 'test',
      telegramText: 'entry',
      createdAtIso: '2026-12-28T06:30:00Z',
    });
    const slClosed = monitorOpenShortSpreads([mkIv('SPSL', 45)], '2026-12-28'); // -50% decay gain -> <= -40% SL
    assert.equal(slClosed, 1);
    assert.ok(alerts.some((a) => a.includes('STOP-LOSS CLOSED') && a.includes('SPSL')));

    // 2) Credit spread expiry date reached -> EXPIRY_CLOSE
    seedPaperPositionForTests({
      idempotencyKey: 'sp_exp_1',
      ticker: 'SPEXP',
      timeframe: '1d',
      strategyType: 'OPTION_SELL_SPREAD',
      side: 'SHORT',
      stars: 6,
      sizingMultiplier: '1.0x',
      intelScore: 70,
      entryDateIst: '2026-12-20',
      entryTimeIst: '12:00',
      initialSlPct: 40,
      targetsPct: [25, 40, 50],
      entryIvPct: 30,
      expiryDateIst: '2026-12-29',
      reason: 'test',
      telegramText: 'entry',
      createdAtIso: '2026-12-20T06:30:00Z',
    });
    const expClosed = monitorOpenShortSpreads([], '2026-12-29');
    assert.equal(expClosed, 1);
    assert.ok(alerts.some((a) => a.includes('EXPIRY DAY CLOSED') && a.includes('SPEXP')));

    // 3) Intra-bar WS option tick -> immediate HARD_SL (and throttle check)
    seedPaperPositionForTests({
      idempotencyKey: 'ws_sl_1',
      ticker: 'WSSL',
      timeframe: '15m',
      strategyType: 'OPTION_BUY',
      side: 'LONG',
      stars: 6,
      sizingMultiplier: '1.5x',
      intelScore: 80,
      entryDateIst: '2026-12-28',
      entryTimeIst: '09:45',
      initialSlPct: 20,
      targetsPct: [10, 20, 30],
      entryOptionPrice: 100,
      contractKey: 'WSSL|CE|1000|2027-01-28',
      reason: 'test',
      telegramText: 'entry',
      createdAtIso: '2026-12-28T04:15:00Z',
    });
    const t0 = Date.parse('2026-12-28T10:00:00+05:30');
    const r1 = handleLiveOptionTick('WSSL|CE|1000|2027-01-28', 112, { bypassMarketHours: true, nowMs: t0 });
    assert.equal(r1.updated, 1);
    assert.equal(r1.closed, 0);
    // Throttled within 2s
    const rThrottle = handleLiveOptionTick('WSSL|CE|1000|2027-01-28', 70, { bypassMarketHours: true, nowMs: t0 + 500 });
    assert.equal(rThrottle.updated, 0);
    // After 2s -> triggers BE_STOP (T1 was already hit at 112!)
    const r2 = handleLiveOptionTick('WSSL|CE|1000|2027-01-28', 99, { bypassMarketHours: true, nowMs: t0 + 2500 });
    assert.equal(r2.closed, 1);
    assert.ok(alerts.some((a) => a.includes('BREAKEVEN STOP CLOSED') && a.includes('WSSL')));

    const readiness = getOrchestratorReadiness();
    assert.equal(typeof readiness.telegramOwnerConfigured, 'boolean');
    const eod = buildDailyEodSummaryText('2026-12-28');
    assert.ok(eod.includes('VectorEdge EOD Summary (2026-12-28)'));
  } finally {
    setTelegramAlertSenderForTests(null);
    squareOffAllPaperPositions();
    resetPaperLedger();
  }
});

test('WHOLE_LOT_TRAIL holds 100% until T3 while trailing SL BE→T1, and sticky caps survive resetPaperLedger', () => {
  const t1 = computeScaledExitSnapshot({
    targetsPct: [10, 20, 30],
    peakGainPct: 12,
    splitPreset: 'WHOLE_LOT_TRAIL',
    beAfterT1: true,
    lockT1AfterT2: true,
    initialSlPct: 20,
    roundTripCostPct: 1.2,
  });
  assert.equal(t1.t1Hit, true);
  assert.equal(t1.t2Hit, false);
  assert.equal(t1.activeSlPct, 0);

  const t2 = computeScaledExitSnapshot({
    targetsPct: [10, 20, 30],
    peakGainPct: 22,
    splitPreset: 'WHOLE_LOT_TRAIL',
    beAfterT1: true,
    lockT1AfterT2: true,
    initialSlPct: 20,
    roundTripCostPct: 1.2,
  });
  assert.equal(t2.t2Hit, true);
  assert.equal(t2.t3Hit, false);
  assert.equal(t2.activeSlPct, 10);

  // Sector concentration & sticky daily entry cap
  const cfg = { ...DEFAULT_ORCHESTRATOR_CONFIG, maxPositionsPerSector: 2, stickyDailyEntryCap: 6 };
  const secBlocked = evaluateCandidateGate({
    ticker: 'HDFCBANK',
    sector: 'Banking',
    openBySector: { BANKING: 2 },
    dailyEntriesCount: 2,
    timeframe: '15m',
    side: 'LONG',
    strategyType: 'OPTION_BUY',
    stars: 6,
    sizingMultiplier: '1.5x',
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    entryTimeIst: '09:45',
    idempotencyKey: 'sec_blk_1',
    killSwitchActive: false,
    openCount: 2,
    dailyPnlPct: 0,
    seenKeys: new Set(),
    config: cfg,
  });
  assert.equal(secBlocked.allowed, false);
  assert.ok(secBlocked.reason.includes('Sector concentration cap'));

  const capBlocked = evaluateCandidateGate({
    ticker: 'INFY',
    sector: 'IT',
    dailyEntriesCount: 6,
    timeframe: '15m',
    side: 'LONG',
    strategyType: 'OPTION_BUY',
    stars: 6,
    sizingMultiplier: '1.5x',
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    entryTimeIst: '09:45',
    idempotencyKey: 'cap_blk_1',
    killSwitchActive: false,
    openCount: 0,
    dailyPnlPct: 0,
    seenKeys: new Set(),
    config: cfg,
  });
  assert.equal(capBlocked.allowed, false);
  assert.ok(capBlocked.reason.includes('Sticky daily entry cap'));

  // Webhook rejects invalid token with 401 and keeps dailyEntriesCount sticky across resetPaperLedger
  const tok = ensureOrchestratorWebhookToken();
  assert.ok(tok.webhookToken.length >= 16);
  const bad = handleTradingViewWebhook({ token: 'wrong', ticker: 'TCS', action: 'buy' });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 401);
  const exitOk = handleTradingViewWebhook({ token: tok.webhookToken, ticker: 'NO_SUCH', action: 'exit' });
  assert.equal(exitOk.ok, true);
  assert.equal(exitOk.status, 200);
  const r = resetPaperLedger();
  assert.equal(r.ok, true);
  assert.equal(typeof r.dailyEntriesCount, 'number');
});

test('requireSameDayEntry blocks stale prior-day signals and minBuyerDte defaults OFF (0) while enforcing when >0', () => {
  const base = {
    ticker: 'RELIANCE',
    timeframe: '15m',
    side: 'LONG' as const,
    strategyType: 'OPTION_BUY' as const,
    stars: 6,
    sizingMultiplier: '1.5x' as const,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    entryDateIst: '2026-12-24',
    currentDateIst: '2026-12-28',
    entryTimeIst: '09:45',
    latestDte: 1,
    idempotencyKey: 'sd_1',
    killSwitchActive: false,
    openCount: 0,
    dailyPnlPct: 0,
    seenKeys: new Set<string>(),
    config: {
      ...DEFAULT_ORCHESTRATOR_CONFIG,
      requireSameDayEntry: true,
      minBuyerDte: 0,
    },
  };
  const stale = evaluateCandidateGate(base);
  assert.equal(stale.allowed, false);
  assert.ok(stale.reason.includes('Stale signal date'));

  // Same-day 1-DTE passes when minBuyerDte === 0 (user default: observe expiry-week trades)
  assert.equal(evaluateCandidateGate({ ...base, entryDateIst: '2026-12-28', idempotencyKey: 'sd_2' }).allowed, true);

  // When user sets minBuyerDte: 2, 1-DTE is blocked and 28-DTE passes
  const dteBlocked = evaluateCandidateGate({
    ...base,
    entryDateIst: '2026-12-28',
    idempotencyKey: 'sd_3',
    config: { ...base.config, minBuyerDte: 2 },
  });
  assert.equal(dteBlocked.allowed, false);
  assert.ok(dteBlocked.reason.includes('Buyer DTE too low'));
  assert.equal(
    evaluateCandidateGate({
      ...base,
      entryDateIst: '2026-12-28',
      latestDte: 28,
      idempotencyKey: 'sd_4',
      config: { ...base.config, minBuyerDte: 2 },
    }).allowed,
    true
  );

  const readiness = getOrchestratorReadiness();
  assert.equal(readiness.dailyEntriesPersisted, true);
  assert.equal(readiness.optionSpreadGuardActive, false);
  assert.equal(readiness.executionScope, 'PAPER_OR_SEMI_AUTO');
});
