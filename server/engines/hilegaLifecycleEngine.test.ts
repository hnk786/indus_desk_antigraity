import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOptionRollover,
  applySignalToOpenPosition,
  classifyHmSignalAction,
  computeScaledExitMetrics,
  computeSignalEdgeMetrics,
  evaluateOptionPathFromBars,
  evaluateOptionTargetHits,
  getOptionTargetsForTimeframe,
  getRecommendedReplayLookback,
  replaySignalsToLifecycleTrades,
  resolveCanonicalSignalTimestamp,
  summarizeLifecycleTrades,
  type HmLifecycleTrade,
  type IncomingLifecycleSignal,
} from './hilegaLifecycleEngine.ts';

function sig(overrides: Partial<IncomingLifecycleSignal>): IncomingLifecycleSignal {
  return {
    id: 't1',
    ticker: 'RELIANCE',
    sector: 'Energy',
    universe: 'NIFTY50',
    timeframe: '15m',
    style: 'INTRADAY',
    mode: 'STATE_MACHINE',
    gateMode: 'STRICT_50',
    signal: 'BUY_ENTRY',
    stars: 5,
    dateIst: '2026-12-20',
    timeIst: '09:30',
    timestampMs: 1_700_000_000_000,
    spotPrice: 1300,
    isFno: true,
    nowIso: '2026-12-20T04:00:00.000Z',
    ...overrides,
  };
}

test('getOptionTargetsForTimeframe returns exact user-specified ladders', () => {
  assert.deepEqual(getOptionTargetsForTimeframe('15m'), [10, 20, 30]);
  assert.deepEqual(getOptionTargetsForTimeframe('1h'), [20, 40, 60]);
  assert.deepEqual(getOptionTargetsForTimeframe('1d'), [30, 60, 90]);
  assert.deepEqual(getOptionTargetsForTimeframe('1w'), [50, 100, 150]);
});

test('classifyHmSignalAction handles exits, longs, shorts, and neutral signals', () => {
  assert.equal(classifyHmSignalAction('BUY_ENTRY'), 'LONG_ENTRY');
  assert.equal(classifyHmSignalAction('TOP_REVERSAL_SHORT'), 'SHORT_ENTRY');
  assert.equal(classifyHmSignalAction('EXIT_LONG'), 'EXIT_LONG');
  assert.equal(classifyHmSignalAction('EXIT_SHORT'), 'EXIT_SHORT');
  assert.equal(classifyHmSignalAction('FULL_EXIT'), 'EXIT_ANY');
  assert.equal(classifyHmSignalAction('EARLY_FULL_EXIT'), 'EXIT_ANY');
  assert.equal(classifyHmSignalAction('NEUTRAL'), 'IGNORE');
});

test('same-direction signal pyramids addCount without duplicating, exit closes flat', () => {
  const openRes = applySignalToOpenPosition(null, sig({ id: 'tr1', signal: 'BUY_ENTRY' }));
  assert.equal(openRes.kind, 'OPEN');
  assert.equal(openRes.opened.side, 'LONG');
  assert.equal(openRes.opened.optionType, 'CE');
  assert.deepEqual([openRes.opened.target1Pct, openRes.opened.target2Pct, openRes.opened.target3Pct], [10, 20, 30]);

  // Same-direction on next day (no EOD close) increments pyramid add count
  const pyrRes = applySignalToOpenPosition(
    openRes.opened,
    sig({
      id: 'tr2',
      signal: 'ADD_STRENGTH',
      dateIst: '2026-12-21',
      timeIst: '10:15',
      timestampMs: 1_700_086_400_000,
      spotPrice: 1326,
    })
  );
  assert.equal(pyrRes.kind, 'PYRAMID');
  assert.equal(pyrRes.updatedOpen.addCount, 1);
  assert.equal(pyrRes.updatedOpen.pyramidAdds.length, 1);
  assert.equal(pyrRes.updatedOpen.barsHeld, 1);

  // Explicit EXIT_LONG closes flat
  const exitRes = applySignalToOpenPosition(
    pyrRes.updatedOpen,
    sig({
      id: 'tr3',
      signal: 'EXIT_LONG',
      dateIst: '2026-12-22',
      timeIst: '11:00',
      timestampMs: 1_700_172_800_000,
      spotPrice: 1339,
    })
  );
  assert.equal(exitRes.kind, 'CLOSE');
  assert.equal(exitRes.closed.status, 'CLOSED');
  assert.equal(exitRes.closed.exitReason, 'EXIT_SIGNAL');
  assert.equal(exitRes.closed.spotExitPct, 3);
});

test('opposite signal closes existing position AND flips immediately', () => {
  const openRes = applySignalToOpenPosition(
    null,
    sig({ id: 'long1', timeframe: '1h', signal: 'BUY_ENTRY', spotPrice: 1000 })
  );
  assert.equal(openRes.kind, 'OPEN');
  assert.equal(openRes.opened.target1Pct, 20);
  assert.equal(openRes.opened.target2Pct, 40);
  assert.equal(openRes.opened.target3Pct, 60);

  const flipRes = applySignalToOpenPosition(
    openRes.opened,
    sig({
      id: 'short_evt',
      flippedId: 'short1',
      timeframe: '1h',
      signal: 'TOP_REVERSAL_SHORT',
      timestampMs: 1_700_003_600_000,
      spotPrice: 1050,
    })
  );
  assert.equal(flipRes.kind, 'CLOSE_AND_FLIP');
  assert.equal(flipRes.closed.status, 'CLOSED');
  assert.equal(flipRes.closed.exitReason, 'OPPOSITE_FLIP');
  assert.equal(flipRes.closed.flippedToTradeId, 'short1');
  assert.equal(flipRes.closed.spotExitPct, 5);

  assert.equal(flipRes.opened.id, 'short1');
  assert.equal(flipRes.opened.side, 'SHORT');
  assert.equal(flipRes.opened.optionType, 'PE');
  assert.equal(flipRes.opened.flippedFromTradeId, 'long1');
});

test('option target checkmarks stay sticky and rollover preserves cumulative gain', () => {
  const openRes = applySignalToOpenPosition(
    null,
    sig({ id: 'w1', timeframe: '1w', signal: 'BUY_ENTRY', spotPrice: 1000 })
  );
  assert.equal(openRes.kind, 'OPEN');

  const withEntry = {
    ...openRes.opened,
    strike: 1000,
    expiry: '2026-12-29',
    entryOptionPrice: 40,
    currentOptionPrice: 40,
    optionPriceStatus: 'LIVE' as const,
  };

  // Hits +55% (T1 = 50% checked)
  const hit1 = evaluateOptionTargetHits(withEntry, {
    highAfterEntry: 62,
    currentOptionPrice: 52,
    hitTimestampIso: '2026-12-23T06:00:00.000Z',
  });
  assert.equal(hit1.t1Hit, true);
  assert.equal(hit1.t2Hit, false);
  assert.equal(hit1.t1HitAtIso, '2026-12-23T06:00:00.000Z');
  assert.equal(hit1.peakOptionGainPct, 55);

  // Pullback does NOT uncheck T1
  const pulled = evaluateOptionTargetHits(hit1, {
    currentOptionPrice: 44,
    hitTimestampIso: '2026-12-24T06:00:00.000Z',
  });
  assert.equal(pulled.t1Hit, true);
  assert.equal(pulled.optionCurrentGainPct, 10);

  // Roll to next month closing leg at 56 (+40% realized)
  const rolled = applyOptionRollover(pulled, {
    rolledAtDateIst: '2026-12-30',
    rolledAtTimeIst: '09:20',
    oldCloseOptionPrice: 56,
    newTradingSymbol: 'RELIANCE 26JAN27 1000 CE',
    newStrike: 1000,
    newExpiry: '2027-01-26',
    newEntryOptionPrice: 50,
  });
  assert.equal(rolled.rollCount, 1);
  assert.equal(rolled.realizedRollPnlPct, 40);

  // New leg gains +65% -> total gain = 105% (T2 = 100% checked!)
  const afterRollHit = evaluateOptionTargetHits(rolled, {
    highAfterEntry: 82.5,
    currentOptionPrice: 80,
    hitTimestampIso: '2027-01-05T06:00:00.000Z',
  });
  assert.equal(afterRollHit.t2Hit, true);
  assert.equal(afterRollHit.t3Hit, false);
  assert.equal(afterRollHit.peakOptionGainPct, 105);

  const summary = summarizeLifecycleTrades([afterRollHit]);
  const wRow = summary.byTimeframe.find((r) => r.timeframe === '1w')!;
  assert.equal(wRow.t1HitCount, 1);
  assert.equal(wRow.t2HitCount, 1);
  assert.equal(wRow.totalRolls, 1);
});

test('computeSignalEdgeMetrics calculates win rate, expectancy, PF, E-ratio, capture, and verdict', () => {
  const makeClosed = (
    id: string,
    signal: string,
    side: 'LONG' | 'SHORT',
    tf: '15m' | '1h' | '1d' | '1w',
    stars: number,
    exitPct: number,
    mfePct: number,
    maePct: number,
    t1Hit: boolean,
    optPeak: number
  ): HmLifecycleTrade => {
    const base = applySignalToOpenPosition(
      null,
      sig({ id, timeframe: tf, signal, stars, spotPrice: 100 })
    );
    assert.equal(base.kind, 'OPEN');
    return {
      ...base.opened,
      side,
      status: 'CLOSED',
      exitReason: 'EXIT_SIGNAL',
      spotExitPct: exitPct,
      spotMfePct: mfePct,
      spotMaePct: maePct,
      barsHeld: 6,
      addCount: 1,
      entryOptionPrice: 10,
      peakOptionGainPct: optPeak,
      optionExitGainPct: optPeak - 5,
      t1Hit,
      t2Hit: false,
      t3Hit: false,
    };
  };

  const trades = [
    makeClosed('e1', 'BOTTOM_REVERSAL_BUY', 'LONG', '15m', 6, 4, 5, -1, true, 18),
    makeClosed('e2', 'BOTTOM_REVERSAL_BUY', 'LONG', '15m', 6, 3, 6, -1, true, 15),
    makeClosed('e3', 'BOTTOM_REVERSAL_BUY', 'LONG', '15m', 5, 2, 4, -2, true, 12),
    makeClosed('e4', 'BOTTOM_REVERSAL_BUY', 'LONG', '15m', 5, 3, 5, -1, true, 14),
    makeClosed('e5', 'BOTTOM_REVERSAL_BUY', 'LONG', '15m', 5, -2, 1, -3, false, 4),
    makeClosed('s1', 'TOP_REVERSAL_SHORT', 'SHORT', '1h', 4, -1.5, 1, -2.5, false, 5),
  ];

  const bundle = computeSignalEdgeMetrics(trades);
  const bottom = bundle.bySignal.find((r) => r.signal === 'BOTTOM_REVERSAL_BUY')!;
  assert.equal(bottom.closedCount, 5);
  assert.equal(bottom.winCount, 4);
  assert.equal(bottom.winRatePct, 80);
  assert.equal(bottom.expectancyPct, 2);
  assert.equal(bottom.profitFactor, 6);
  assert.equal(bottom.t1HitRatePct, 80);
  assert.equal(bottom.verdict, 'STRONG_EDGE');
  assert.ok(bottom.edgeRatio !== null && bottom.edgeRatio > 2);
  assert.ok(bottom.captureRatioPct !== null && bottom.captureRatioPct > 50);

  const topShort = bundle.bySignal.find((r) => r.signal === 'TOP_REVERSAL_SHORT')!;
  assert.equal(topShort.verdict, 'LOW_SAMPLE');
  assert.equal(bundle.bySignalTimeframe.length, 2);
  assert.equal(bundle.bySide.length, 2);
  assert.equal(bundle.byStarTier.length, 3);
});

test('resolveCanonicalSignalTimestamp enforces exact 15m, 1H, 1D EOD, and 1W Friday/Thursday EOD IST rules', () => {
  const istMs = (y: number, m: number, d: number, hh: number, mm: number) =>
    Date.UTC(y, m - 1, d, hh, mm, 0, 0) - 330 * 60_000;

  // 15m snaps to exact 15m IST boundary
  const m15a = resolveCanonicalSignalTimestamp(istMs(2026, 12, 21, 9, 37), '15m');
  assert.equal(m15a.dateIst, '2026-12-21');
  assert.equal(m15a.timeIst, '09:30');

  const m15b = resolveCanonicalSignalTimestamp(istMs(2026, 12, 21, 15, 29), '15m');
  assert.equal(m15b.timeIst, '15:15');

  const m15c = resolveCanonicalSignalTimestamp(istMs(2026, 12, 21, 15, 30), '15m');
  assert.equal(m15c.timeIst, '15:15');

  const m5c = resolveCanonicalSignalTimestamp(istMs(2026, 12, 21, 15, 30), '5m');
  assert.equal(m5c.timeIst, '15:25');

  // 1H anchors to NSE 09:15 IST session open
  assert.equal(resolveCanonicalSignalTimestamp(istMs(2026, 12, 21, 9, 45), '1h').timeIst, '09:15');
  assert.equal(resolveCanonicalSignalTimestamp(istMs(2026, 12, 21, 11, 5), '1h').timeIst, '10:15');
  assert.equal(resolveCanonicalSignalTimestamp(istMs(2026, 12, 21, 14, 55), '1h').timeIst, '14:15');
  assert.equal(resolveCanonicalSignalTimestamp(istMs(2026, 12, 21, 15, 20), '1h').timeIst, '15:15');

  // 1D is always EOD 15:30 IST
  const d1 = resolveCanonicalSignalTimestamp(istMs(2026, 12, 21, 10, 12), '1d');
  assert.equal(d1.dateIst, '2026-12-21');
  assert.equal(d1.timeIst, '15:30');

  // 1W normal week (Mon 2026-12-14 .. Fri 2026-12-18) -> Friday 2026-12-18 15:30 IST
  const wNormal = resolveCanonicalSignalTimestamp(istMs(2026, 12, 16, 11, 0), '1w');
  assert.equal(wNormal.dateIst, '2026-12-18');
  assert.equal(wNormal.timeIst, '15:30');

  // 1W weekend input (Sun 2026-12-20) -> Friday 2026-12-18 15:30 IST
  const wSun = resolveCanonicalSignalTimestamp(istMs(2026, 12, 20, 9, 0), '1w');
  assert.equal(wSun.dateIst, '2026-12-18');
  assert.equal(wSun.timeIst, '15:30');

  // 1W holiday Friday (Christmas 2026-12-25) -> Thursday 2026-12-24 15:30 IST
  const wXmas = resolveCanonicalSignalTimestamp(istMs(2026, 12, 22, 13, 0), '1w');
  assert.equal(wXmas.dateIst, '2026-12-24');
  assert.equal(wXmas.timeIst, '15:30');

  // 1W holiday Friday (Good Friday 2026-04-03) -> Thursday 2026-04-02 15:30 IST
  const wGoodFri = resolveCanonicalSignalTimestamp(istMs(2026, 3, 30, 10, 0), '1w');
  assert.equal(wGoodFri.dateIst, '2026-04-02');
  assert.equal(wGoodFri.timeIst, '15:30');
});

test('evaluateOptionPathFromBars locks entry candle close at T, ignores pre-entry highs, tracks exact peak/target IST times, and never freezes closed trades', () => {
  const istMs = (hh: number, mm: number) =>
    Date.UTC(2026, 11, 21, hh, mm, 0, 0) - 330 * 60_000;

  const entryTs = istMs(13, 15);
  const openRes = applySignalToOpenPosition(
    null,
    sig({
      id: 'opt_path_1',
      timeframe: '15m',
      signal: 'BUY_ENTRY',
      dateIst: '2026-12-21',
      timeIst: '13:15',
      timestampMs: entryTs,
      spotPrice: 1250,
      isFno: true,
    })
  );
  assert.equal(openRes.kind, 'OPEN');

  const bars = [
    // Morning spike BEFORE entry -> must NOT leak into peak or targets
    { timestamp: istMs(9, 30), high: 200, close: 50 },
    // Exact signal candle T -> entryOptionPrice MUST be close=40, and its own high=99 MUST be excluded!
    { timestamp: istMs(13, 15), high: 99, close: 40 },
    // 13:30 hits +12.5% (T1 = 10%!)
    { timestamp: istMs(13, 30), high: 45, close: 44 },
    // 14:00 hits +25% (T2 = 20%!) — even after trade is CLOSED at 13:45
    { timestamp: istMs(14, 0), high: 50, close: 49 },
    // 14:30 hits +45% (T3 = 30%!) and sets peak=58
    { timestamp: istMs(14, 30), high: 58, close: 42 },
  ];

  // Simulate a trade that was ALREADY CLOSED at 13:45 (must NOT freeze peaks/targets!)
  const closedTrade: HmLifecycleTrade = {
    ...openRes.opened,
    status: 'CLOSED',
    exitReason: 'EXIT_SIGNAL',
    exitDateIst: '2026-12-21',
    exitTimeIst: '13:45',
    exitTimestampMs: istMs(13, 45),
    exitOptionPrice: 43,
  };

  const evaluated = evaluateOptionPathFromBars(closedTrade, bars, {
    dataSource: 'UPSTOX_LIVE',
    forceEntryFromBars: true,
  });

  assert.equal(evaluated.entryOptionPrice, 40);
  assert.equal(evaluated.peakOptionPrice, 58); // NOT 200 (09:30) and NOT 99 (entry bar 13:15)!
  assert.equal(evaluated.peakOptionGainPct, 45);
  assert.equal(evaluated.peakOptionAtDateIst, '2026-12-21');
  assert.equal(evaluated.peakOptionAtTimeIst, '14:30');
  assert.equal(evaluated.t1Hit, true);
  assert.equal(evaluated.t1HitTimeIst, '13:30');
  assert.equal(evaluated.t2Hit, true);
  assert.equal(evaluated.t2HitTimeIst, '14:00');
  assert.equal(evaluated.t3Hit, true);
  assert.equal(evaluated.t3HitTimeIst, '14:30');
  assert.equal(evaluated.currentOptionPrice, 42);
  assert.equal(evaluated.exitOptionPrice, 43); // preserves original exit option price
});

test('evaluateOptionPathFromBars excludes 1D entry-day high (POWERINDIA case) and auto-resets tainted peaks/targets', () => {
  const entryTs = Date.UTC(2026, 11, 18, 15, 30, 0, 0) - 330 * 60_000;
  const openRes = applySignalToOpenPosition(
    null,
    sig({
      id: 'powerindia_1d',
      ticker: 'POWERINDIA',
      timeframe: '1d',
      signal: 'HIGH_BREAKOUT_LONG',
      dateIst: '2026-12-18',
      timeIst: '15:30',
      timestampMs: entryTs,
      spotPrice: 32000,
      isFno: true,
    })
  );
  assert.equal(openRes.kind, 'OPEN');

  // Previously saved buggy row with entry-day high (1168.70) and false T1 hit at 2026-12-18 15:30
  const tainted: HmLifecycleTrade = {
    ...openRes.opened,
    entryOptionPrice: 753.05,
    peakOptionPrice: 1168.7,
    peakOptionGainPct: 55.2,
    peakOptionAtDateIst: '2026-12-18',
    peakOptionAtTimeIst: '15:30',
    peakOptionAtTimestampMs: entryTs,
    t1Hit: true,
    t1HitDateIst: '2026-12-18',
    t1HitTimeIst: '15:30',
    t1HitAtIso: new Date(entryTs).toISOString(),
  };

  const dailyBars = [
    { timestamp: entryTs, open: 1007, high: 1168.7, low: 635, close: 753.05 },
  ];

  // With liveLtp below entry (731.45), Latest updates but peak stays at entry (0.0%) awaiting next candle
  const fixedBelow = evaluateOptionPathFromBars(tainted, dailyBars, {
    liveLtp: 731.45,
    dataSource: 'UPSTOX_LIVE',
  });
  assert.equal(fixedBelow.entryOptionPrice, 753.05);
  assert.equal(fixedBelow.currentOptionPrice, 731.45);
  assert.equal(fixedBelow.optionCurrentGainPct, -2.87);
  assert.equal(fixedBelow.peakOptionPrice, 753.05);
  assert.equal(fixedBelow.peakOptionGainPct, 0);
  assert.equal(fixedBelow.peakOptionAtDateIst, null);
  assert.equal(fixedBelow.peakOptionAtTimeIst, null);
  assert.equal(fixedBelow.t1Hit, false);
  assert.equal(fixedBelow.t1HitTimeIst, null);

  // If liveLtp IS above entry (per user preference: keep counting liveLtp outside market hours)
  const fixedAbove = evaluateOptionPathFromBars(tainted, dailyBars, {
    liveLtp: 990,
    dataSource: 'UPSTOX_LIVE',
  });
  assert.equal(fixedAbove.peakOptionPrice, 990);
  assert.equal(fixedAbove.t1Hit, true); // +31.47% >= 30%
  assert.equal(fixedAbove.scaledExitsCount, 1);
  assert.equal(fixedAbove.remainingThirds, 2);
});

test('1/3-1/3-1/3 scaled exits lock gains at T1/T2/T3 while peak tracker keeps running past exit/reversal', () => {
  const istMs = (hh: number, mm: number) =>
    Date.UTC(2026, 11, 21, hh, mm, 0, 0) - 330 * 60_000;

  // Case 1: OPEN trade hits T1 (+10%), T2 (+20%), T3 (+30%), peaks +80%, then pulls back to -25%
  const openRes = applySignalToOpenPosition(
    null,
    sig({
      id: 'scale_open',
      timeframe: '15m',
      signal: 'BUY_ENTRY',
      dateIst: '2026-12-21',
      timeIst: '10:00',
      timestampMs: istMs(10, 0),
      spotPrice: 1000,
      isFno: true,
    })
  );
  assert.equal(openRes.kind, 'OPEN');

  const fullScale = evaluateOptionPathFromBars(
    openRes.opened,
    [
      { timestamp: istMs(10, 0), high: 105, close: 100 }, // Entry close = 100
      { timestamp: istMs(10, 15), high: 112, close: 110 }, // Hits T1 (+10%)
      { timestamp: istMs(10, 30), high: 122, close: 121 }, // Hits T2 (+20%)
      { timestamp: istMs(10, 45), high: 135, close: 132 }, // Hits T3 (+30%) -> 0/3 left!
      { timestamp: istMs(11, 0), high: 180, close: 170 }, // Tracker still sees +80% peak
      { timestamp: istMs(11, 15), high: 90, close: 75 }, // Pullback to -25% does NOT hurt locked +20%
    ],
    { forceEntryFromBars: true }
  );

  assert.equal(fullScale.scaledExitsCount, 3);
  assert.equal(fullScale.remainingThirds, 0);
  assert.equal(fullScale.realizedScaleOutPct, 20); // (10 + 20 + 30) / 3
  assert.equal(fullScale.scaledOptionPnlPct, 20); // Locked even after pullback to -25%
  assert.equal(fullScale.peakOptionGainPct, 80);
  assert.equal(fullScale.currentOptionPrice, 75);

  // Case 2: CLOSED trade hits T1 (+10%) BEFORE reversal at 10:30 (exit gain -15%),
  // then option spikes to +40% AFTER reversal at 11:00.
  const closedTrade: HmLifecycleTrade = {
    ...openRes.opened,
    id: 'scale_closed_rev',
    status: 'CLOSED',
    exitReason: 'OPPOSITE_FLIP',
    exitDateIst: '2026-12-21',
    exitTimeIst: '10:30',
    exitTimestampMs: istMs(10, 30),
    exitOptionPrice: 85,
    optionExitGainPct: -15,
  };

  const revScale = evaluateOptionPathFromBars(
    closedTrade,
    [
      { timestamp: istMs(10, 0), high: 102, close: 100 }, // Entry close = 100
      { timestamp: istMs(10, 15), high: 112, close: 108 }, // Hits T1 (+10%) BEFORE reversal
      { timestamp: istMs(10, 30), high: 106, close: 85 }, // Reversal bar
      { timestamp: istMs(11, 0), high: 140, close: 138 }, // AFTER reversal -> hits T2/T3 on tracker only!
    ],
    { forceEntryFromBars: true }
  );

  const bd = computeScaledExitMetrics(revScale);
  assert.equal(revScale.t1Hit, true);
  assert.equal(revScale.t2Hit, true); // Tracker stays sticky!
  assert.equal(revScale.t3Hit, true);
  assert.equal(revScale.peakOptionGainPct, 40); // Full tracker peak
  assert.equal(revScale.peakBeforeExitGainPct, 12); // Peaked +12% before reversal!
  assert.equal(bd.t1Exited, true);
  assert.equal(bd.t2Exited, false); // Not credited because reversal was already done!
  assert.equal(bd.t3Exited, false);
  assert.equal(revScale.scaledExitsCount, 1);
  assert.equal(revScale.remainingThirds, 0);
  // 1/3 exited at +10%, 2/3 closed at -15% on reversal => (10 + 2 * -15) / 3 = -6.67%
  assert.equal(revScale.scaledOptionPnlPct, -6.67);

  const summary = summarizeLifecycleTrades([fullScale, revScale]);
  const m15 = summary.byTimeframe.find((r) => r.timeframe === '15m')!;
  assert.equal(m15.scaledOutFullCount, 1);
  assert.equal(m15.avgScaledOptionPnlPct, 6.67); // (20 + -6.67) / 2
});

test('getRecommendedReplayLookback returns tuned windows and replaySignalsToLifecycleTrades is transition-only and idempotent', () => {
  assert.equal(getRecommendedReplayLookback('5m').calendarDays, 5);
  assert.equal(getRecommendedReplayLookback('15m').calendarDays, 32);
  assert.equal(getRecommendedReplayLookback('1h').calendarDays, 32);
  assert.equal(getRecommendedReplayLookback('1d').calendarDays, 45);
  assert.equal(getRecommendedReplayLookback('1w').calendarDays, 120);
  assert.equal(getRecommendedReplayLookback('1M').calendarDays, 365);

  const day = 86_400_000;
  const base = Date.UTC(2026, 11, 10, 4, 0, 0, 0);
  const bars = [
    { timestamp: base, close: 100 }, // 8d before end -> outside 7d lookback
    { timestamp: base + 3 * day, close: 105 }, // 5d before end -> BUY_ENTRY starts
    { timestamp: base + 4 * day, close: 108 }, // contiguous BUY_ENTRY -> ignored (no duplicate pyramid)
    { timestamp: base + 5 * day, close: 112 }, // EXIT_LONG -> closes long
    { timestamp: base + 6 * day, close: 110 }, // TOP_REVERSAL_SHORT -> opens short
    { timestamp: base + 8 * day, close: 104 }, // NEUTRAL -> keeps short open and updates spot
  ];
  const makePt = (signal: string, score = 75) => ({ snapshot: { signal, score } });
  const series = [
    makePt('BUY_ENTRY'),
    makePt('BUY_ENTRY'),
    makePt('BUY_ENTRY'),
    makePt('EXIT_LONG'),
    makePt('TOP_REVERSAL_SHORT'),
    makePt('NEUTRAL', 30),
  ];

  const run1 = replaySignalsToLifecycleTrades({
    bars,
    series,
    ticker: 'RELIANCE',
    sector: 'Energy',
    universe: 'NIFTY50',
    timeframe: '15m',
    isFno: true,
    lookbackDays: 7,
    minStars: 4,
  });
  const run2 = replaySignalsToLifecycleTrades({
    bars,
    series,
    ticker: 'RELIANCE',
    sector: 'Energy',
    universe: 'NIFTY50',
    timeframe: '15m',
    isFno: true,
    lookbackDays: 7,
    minStars: 4,
  });

  // Note: bar 0 BUY_ENTRY is before cutoff, so prevSignal is already BUY_ENTRY at bar 1 & 2 (no duplicate entry!)
  // Bar 3 EXIT_LONG with no open trade is ignored; bar 4 opens SHORT; bar 5 keeps SHORT open.
  assert.equal(run1.length, 1);
  assert.equal(run1[0].side, 'SHORT');
  assert.equal(run1[0].status, 'OPEN');
  assert.equal(run1[0].entrySpotPrice, 110);
  assert.equal(run1[0].currentSpotPrice, 104);
  assert.equal(run1[0].id, run2[0].id);

  // If bar 0 was NEUTRAL, bar 1 opens LONG, bar 2 does NOT pyramid, bar 3 closes LONG, bar 4 opens SHORT
  const seriesFresh = [
    makePt('NEUTRAL', 20),
    makePt('BUY_ENTRY'),
    makePt('BUY_ENTRY'),
    makePt('EXIT_LONG'),
    makePt('TOP_REVERSAL_SHORT'),
    makePt('NEUTRAL', 30),
  ];
  const freshTrades = replaySignalsToLifecycleTrades({
    bars,
    series: seriesFresh,
    ticker: 'RELIANCE',
    sector: 'Energy',
    universe: 'NIFTY50',
    timeframe: '15m',
    isFno: true,
    lookbackDays: 7,
    minStars: 4,
  });
  assert.equal(freshTrades.length, 2);
  assert.equal(freshTrades[0].side, 'LONG');
  assert.equal(freshTrades[0].status, 'CLOSED');
  assert.equal(freshTrades[0].addCount, 0);
  assert.equal(freshTrades[0].spotExitPct, 6.67);
  assert.equal(freshTrades[1].side, 'SHORT');
  assert.equal(freshTrades[1].status, 'OPEN');
});

test('evaluateOptionPathFromBars never prices intraday trades from next-day bars (SWIGGY duplicate regression) or historical closed trades from liveLtp', () => {
  const istMs = (day: number, hh: number, mm: number) =>
    Date.UTC(2026, 11, day, hh, mm, 0, 0) - 330 * 60_000;

  const makeClosed = (id: string, hh: number, mm: number): HmLifecycleTrade => {
    const res = applySignalToOpenPosition(
      null,
      sig({
        id,
        ticker: 'SWIGGY',
        timeframe: '15m',
        signal: 'TOP_REVERSAL_SHORT',
        dateIst: '2026-12-23',
        timeIst: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
        timestampMs: istMs(23, hh, mm),
        spotPrice: 205.9,
        isFno: true,
      })
    );
    assert.equal(res.kind, 'OPEN');
    return {
      ...res.opened,
      status: 'CLOSED',
      exitReason: 'OPPOSITE_FLIP',
      exitDateIst: '2026-12-23',
      exitTimeIst: '11:30',
      exitTimestampMs: istMs(23, 11, 30),
    };
  };

  // Only next-day (2026-12-24) bars exist — zero bars on 2026-12-23.
  const nextDayBars = [
    { timestamp: istMs(24, 9, 15), high: 3.56, close: 2.52 },
    { timestamp: istMs(24, 15, 15), high: 3.1, close: 2.64 },
  ];

  const t0915 = evaluateOptionPathFromBars(makeClosed('sw_0915', 9, 15), nextDayBars, {
    liveLtp: 2.64,
    dataSource: 'UPSTOX_LIVE (CACHE)',
  });
  const t1100 = evaluateOptionPathFromBars(makeClosed('sw_1100', 11, 0), nextDayBars, {
    liveLtp: 2.64,
    dataSource: 'UPSTOX_LIVE (CACHE)',
  });

  // Must stay unquoted instead of both inventing ₹2.52 -> ₹2.64 (+4.76%, peak +41.27%).
  assert.equal(t0915.entryOptionPrice, null);
  assert.equal(t0915.optionCurrentGainPct, null);
  assert.equal(t0915.peakOptionGainPct, null);
  assert.equal(t1100.entryOptionPrice, null);
  assert.equal(t1100.optionCurrentGainPct, null);
  assert.equal(t1100.peakOptionGainPct, null);

  // When actual 2026-12-23 bars ARE present, each trigger time gets its own exact close.
  const sameDayBars = [
    { timestamp: istMs(23, 9, 15), high: 4.1, close: 3.8 },
    { timestamp: istMs(23, 11, 0), high: 4.5, close: 4.2 },
    { timestamp: istMs(23, 11, 30), high: 4.4, close: 3.9 },
  ];
  const ok0915 = evaluateOptionPathFromBars(makeClosed('sw_ok_0915', 9, 15), sameDayBars);
  const ok1100 = evaluateOptionPathFromBars(makeClosed('sw_ok_1100', 11, 0), sameDayBars);
  assert.equal(ok0915.entryOptionPrice, 3.8);
  assert.equal(ok1100.entryOptionPrice, 4.2);
  assert.notEqual(ok0915.optionCurrentGainPct, ok1100.optionCurrentGainPct);
});
