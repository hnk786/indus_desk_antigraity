import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAttributionMatrices,
  computeDailyRollup,
  computeJournalSummary,
  computeTimeOfDayHeatmap,
  generateJournalInsights,
  replayChronologicalTradeDetail,
  type JournalTradeRecord,
} from './apexQuantJournalEngine.ts';

function mkTrade(over: Partial<JournalTradeRecord>): JournalTradeRecord {
  return {
    id: over.id ?? 't1',
    ticker: over.ticker ?? 'TCS',
    sector: over.sector ?? 'IT',
    side: over.side ?? 'LONG',
    entryDateIst: over.entryDateIst ?? '2026-12-20',
    entryTimeIst: over.entryTimeIst ?? '09:45',
    entryTsMs: over.entryTsMs ?? Date.parse('2026-12-20T09:45:00+05:30'),
    mins: over.mins ?? 9 * 60 + 45,
    stars: over.stars ?? 6,
    orbConfluence: over.orbConfluence ?? true,
    regimeAligned: over.regimeAligned ?? true,
    convictionTier: over.convictionTier ?? 'DOUBLE_ALIGNED_PLUS',
    grade: over.grade ?? 'A++',
    apexScore: over.apexScore ?? 85,
    rvol: over.rvol ?? 1.8,
    vrpPct: over.vrpPct ?? 4,
    entryPx: over.entryPx ?? 100,
    exitPx: over.exitPx ?? 112,
    exitReason: over.exitReason ?? 'T3_COMPLETE',
    netPct: over.netPct ?? 12,
    mfePct: over.mfePct ?? 32,
    maePct: over.maePct ?? -5,
    rMultiple: over.rMultiple ?? 0.6,
    win: over.win ?? true,
    touch10: over.touch10 ?? true,
    slFirst: over.slFirst ?? false,
    lotSize: over.lotSize,
    netPnlInr: over.netPnlInr,
    exitTsMs: over.exitTsMs,
    capitalRequiredInr: over.capitalRequiredInr,
    marginPctUsed: over.marginPctUsed,
  };
}

test('replayChronologicalTradeDetail checks SL before targets and tracks MFE/MAE', () => {
  const entryMs = Date.parse('2026-12-20T09:45:00+05:30');
  const slFirst = replayChronologicalTradeDetail({
    bars: [
      { timestamp: entryMs, high: 102, low: 50, close: 100 }, // entry bar itself ignored
      { timestamp: entryMs + 15 * 60_000, high: 115, low: 79, close: 90 }, // hits both -20% SL and +10% T1 -> SL wins conservatively
    ],
    entryTsMs: entryMs,
    entryPx: 100,
    slPct: 20,
    costPct: 1.2,
  });
  assert.ok(slFirst);
  assert.equal(slFirst.exitReason, 'HARD_SL');
  assert.equal(slFirst.slFirst, true);
  assert.equal(slFirst.win, false);
  assert.equal(slFirst.realizedNetPct, -21.2);
  assert.equal(slFirst.mfePct, 15);
  assert.equal(slFirst.maePct, -21);

  const winT3 = replayChronologicalTradeDetail({
    bars: [
      { timestamp: entryMs + 15 * 60_000, high: 112, low: 98, close: 111 },
      { timestamp: entryMs + 30 * 60_000, high: 132, low: 110, close: 130 },
    ],
    entryTsMs: entryMs,
    entryPx: 100,
    slPct: 20,
    costPct: 1.2,
  });
  assert.ok(winT3);
  assert.equal(winT3.exitReason, 'T3_COMPLETE');
  assert.equal(winT3.win, true);
  assert.equal(winT3.realizedNetPct, 18.8); // 20 - 1.2
});

test('computeJournalSummary, heatmap, attribution, daily rollup, and insights agree accurately', () => {
  const trades: JournalTradeRecord[] = [
    ...Array.from({ length: 5 }, (_, i) =>
      mkTrade({
        id: `w${i}`,
        entryDateIst: `2026-12-1${i}`,
        entryTimeIst: '09:45',
        entryTsMs: Date.parse(`2026-12-1${i}T09:45:00+05:30`),
        sector: 'IT',
        grade: 'A++',
        netPct: 10,
        win: true,
        exitReason: 'T3_COMPLETE',
      })
    ),
    ...Array.from({ length: 5 }, (_, i) =>
      mkTrade({
        id: `l${i}`,
        entryDateIst: `2026-12-2${i}`,
        entryTimeIst: '14:00',
        entryTsMs: Date.parse(`2026-12-2${i}T14:00:00+05:30`),
        mins: 14 * 60,
        sector: 'Metals',
        grade: 'AVOID',
        orbConfluence: false,
        netPct: -6,
        win: false,
        touch10: true,
        slFirst: true,
        exitReason: 'HARD_SL',
      })
    ),
  ];

  const summary = computeJournalSummary(trades);
  assert.equal(summary.totalTrades, 10);
  assert.equal(summary.tradingDays, 10);
  assert.equal(summary.winRatePct, 50);
  assert.equal(summary.touch10Pct, 100);
  // 5 wins (+10%) -> 1.1^5 = 1.61051, then 5 losses (-6%) -> 1.61051 * 0.94^5 = 1.18195 (+18.20%, geometric DD 26.61%)
  assert.equal(summary.maxDrawdownPct, 26.61);
  assert.equal(summary.maxWinStreak, 5);
  assert.equal(summary.maxLossStreak, 5);
  assert.ok(summary.profitFactor > 1.6);

  const tod = computeTimeOfDayHeatmap(trades);
  assert.equal(tod.find((s) => s.slot15mIst === '09:45')?.tag, 'GOLDEN_HOUR');
  assert.equal(tod.find((s) => s.slot15mIst === '14:00')?.tag, 'CHOP_ZONE');

  const matrices = computeAttributionMatrices(trades);
  assert.equal(matrices.GRADE.length, 2);
  assert.equal(matrices.CONFLUENCE.length, 2);
  assert.equal(matrices.SECTOR.length, 2);
  assert.equal(matrices.SIDE.length, 1);
  assert.equal(matrices.SESSION.length, 2);

  const { daily, equityCurve } = computeDailyRollup(trades);
  assert.equal(daily.length, 10);
  assert.equal(equityCurve[equityCurve.length - 1].cumEquityPct, summary.totalCompoundedPct);
  assert.equal(daily[0].dateIst, '2026-12-24'); // desc

  const insights = generateJournalInsights({ summary, timeOfDay: tod, matrices });
  assert.ok(insights.length >= 3);
  assert.ok(insights.some((i) => i.title.includes('Golden Slot')));
  assert.ok(insights.some((i) => i.title.includes('Touch +10% Illusion')));
  assert.equal(summary.totalNetPnlInr, null);
  assert.equal(daily[0].dayPnlInr, null);
  assert.equal(daily[0].cumulativePnlInr, null);

  // Verify chronological daily & cumulative rupee profit rollups when netPnlInr is present
  const pnlTrades: JournalTradeRecord[] = [
    mkTrade({ id: 'p1', entryDateIst: '2026-12-20', entryTsMs: Date.parse('2026-12-20T09:45:00+05:30'), netPnlInr: 12000 }),
    mkTrade({ id: 'p2', entryDateIst: '2026-12-20', entryTsMs: Date.parse('2026-12-20T10:15:00+05:30'), netPnlInr: -3000 }),
    mkTrade({ id: 'p3', entryDateIst: '2026-12-21', entryTsMs: Date.parse('2026-12-21T09:45:00+05:30'), netPnlInr: 5500 }),
  ];
  const pnlSummary = computeJournalSummary(pnlTrades);
  const pnlRollup = computeDailyRollup(pnlTrades);
  assert.equal(pnlSummary.totalNetPnlInr, 14500);
  // daily is newest-first: [2026-12-21, 2026-12-20]
  assert.equal(pnlRollup.daily[0].dayPnlInr, 5500);
  assert.equal(pnlRollup.daily[0].cumulativePnlInr, 14500);
  assert.equal(pnlRollup.daily[1].dayPnlInr, 9000);
  assert.equal(pnlRollup.daily[1].cumulativePnlInr, 9000);
  assert.equal(pnlRollup.equityCurve[pnlRollup.equityCurve.length - 1].cumulativePnlInr, 14500);

  // Verify sweep-line capital required (recycling + multi-day carry) & ROC @ Peak
  const capTrades: JournalTradeRecord[] = [
    mkTrade({
      id: 'c1',
      entryDateIst: '2026-12-20',
      entryTsMs: Date.parse('2026-12-20T09:30:00+05:30'),
      exitTsMs: Date.parse('2026-12-20T10:30:00+05:30'),
      capitalRequiredInr: 100_000,
      netPnlInr: 10_000,
    }),
    mkTrade({
      id: 'c2',
      entryDateIst: '2026-12-20',
      entryTsMs: Date.parse('2026-12-20T11:00:00+05:30'),
      exitTsMs: Date.parse('2026-12-21T14:00:00+05:30'),
      capitalRequiredInr: 150_000,
      netPnlInr: 15_000,
    }),
    mkTrade({
      id: 'c3',
      entryDateIst: '2026-12-21',
      entryTsMs: Date.parse('2026-12-21T10:00:00+05:30'),
      exitTsMs: Date.parse('2026-12-21T15:00:00+05:30'),
      capitalRequiredInr: 100_000,
      netPnlInr: 5_000,
    }),
  ];
  const capSummary = computeJournalSummary(capTrades);
  const capRollup = computeDailyRollup(capTrades);
  assert.equal(capSummary.peakDailyGrossCapitalInr, 250_000);
  assert.equal(capSummary.peakConcurrentCapitalInr, 250_000); // c2 (150k) + c3 (100k) on 2026-12-21
  assert.equal(capSummary.returnOnPeakCapitalPct, 12); // 30k / 250k
  assert.equal(capRollup.daily[0].carryInTrades, 1); // 2026-12-21
  assert.equal(capRollup.daily[0].grossCapitalInr, 100_000);
  assert.equal(capRollup.daily[0].peakConcurrentCapitalInr, 250_000);
  assert.equal(capRollup.daily[1].peakConcurrentCapitalInr, 150_000); // c1 closed before c2 entered
});

test('replayChronologicalTradeDetail supports custom target ladders and multi-day hold/expiry caps', () => {
  const day1 = Date.parse('2026-12-20T14:15:00+05:30');
  const day2 = Date.parse('2026-12-21T10:15:00+05:30');
  const day3 = Date.parse('2026-12-22T10:15:00+05:30');
  const day4 = Date.parse('2026-12-23T10:15:00+05:30');

  const bars = [
    { timestamp: Date.parse('2026-12-20T15:15:00+05:30'), high: 112, low: 98, close: 110 },
    { timestamp: day2, high: 155, low: 108, close: 150 },
    { timestamp: day3, high: 205, low: 145, close: 200 },
    { timestamp: day4, high: 320, low: 190, close: 300 },
  ];

  // Intraday (maxTradingDays=1) stops at Day 1 with 15/30/50 -> EOD_MARK, not T1
  const intra = replayChronologicalTradeDetail({
    bars,
    entryTsMs: day1,
    entryPx: 100,
    slPct: 20,
    targets: [15, 30, 50],
    costPct: 1.0,
    maxTradingDays: 1,
  });
  assert.ok(intra);
  assert.equal(intra.exitReason, 'EOD_MARK');
  assert.equal(intra.holdDays, 1);
  assert.equal(intra.touchT1, false);

  // Positional 50/100/200 with maxTradingDays=5 reaches T3 on Day 4
  const pos = replayChronologicalTradeDetail({
    bars,
    entryTsMs: day1,
    entryPx: 100,
    slPct: 25,
    targets: [50, 100, 200],
    split: [1 / 3, 1 / 3, 1 / 3],
    costPct: 1.2,
    maxTradingDays: 5,
  });
  assert.ok(pos);
  assert.equal(pos.exitReason, 'T3_COMPLETE');
  assert.equal(pos.holdDays, 4);
  assert.equal(pos.win, true);
  assert.equal(pos.touchT1, true);
  // avg(50,100,200) - 1.2 = 116.67 - 1.2 = 115.47
  assert.equal(pos.realizedNetPct, 115.47);

  // Expiry cap stops before Day 4 -> genuinely completed at expiry -> MAX_HOLD_MARK
  const capped = replayChronologicalTradeDetail({
    bars,
    entryTsMs: day1,
    entryPx: 100,
    slPct: 25,
    targets: [50, 100, 200],
    costPct: 1.2,
    maxTradingDays: 15,
    expiryDateIst: '2026-12-22',
  });
  assert.ok(capped);
  assert.equal(capped.exitReason, 'MAX_HOLD_MARK');
  assert.equal(capped.holdDays, 3);
  assert.equal(capped.exitPx, 200);

  // Dataset ends before maxTradingDays=15 AND before expiry -> still OPEN_MARK!
  const stillOpen = replayChronologicalTradeDetail({
    bars,
    entryTsMs: day1,
    entryPx: 100,
    slPct: 25,
    targets: [300, 400, 500],
    costPct: 1.2,
    maxTradingDays: 15,
    expiryDateIst: '2026-12-29',
  });
  assert.ok(stillOpen);
  assert.equal(stillOpen.exitReason, 'OPEN_MARK');
  assert.equal(stillOpen.holdDays, 4);

  // Verify netWinRatePct vs T1 winRatePct & exitBreakdown reconciliation
  const mixSummary = computeJournalSummary([
    mkTrade({ id: 'm1', exitReason: 'T3_COMPLETE', netPct: 15, win: true, touch10: true }),
    mkTrade({ id: 'm2', exitReason: 'OPEN_MARK', netPct: 8, win: false, touch10: false }),
    mkTrade({ id: 'm3', exitReason: 'HARD_SL', netPct: -20, win: false, touch10: false }),
  ]);
  assert.equal(mixSummary.winRatePct, 33.3); // only 1 hit T1
  assert.equal(mixSummary.netWinRatePct, 66.7); // 2 ended net positive!
  assert.equal(mixSummary.openTrades, 1);
  assert.equal(mixSummary.closedTrades, 2);
  assert.equal(mixSummary.closedWinRatePct, 50); // 1W / 2 closed
  assert.equal(mixSummary.greenMarkMissedT1Count, 1);
  assert.equal(
    Object.values(mixSummary.exitBreakdown).reduce((a, b) => a + b, 0),
    mixSummary.totalTrades
  );
});

test('executable 1-lot exit modes and immediate T1/T2 exits release capital on exact target bar', () => {
  const entryMs = Date.parse('2026-12-20T09:30:00+05:30');
  const b1 = entryMs + 15 * 60_000;
  const b2 = entryMs + 30 * 60_000;
  const b3 = entryMs + 45 * 60_000;

  // ALL_AT_T1 must exit immediately on b1 (NOT linger until b3/T3!)
  const t1Now = replayChronologicalTradeDetail({
    bars: [
      { timestamp: b1, high: 112, low: 98, close: 110 },
      { timestamp: b2, high: 122, low: 108, close: 120 },
      { timestamp: b3, high: 135, low: 118, close: 130 },
    ],
    entryTsMs: entryMs,
    entryPx: 100,
    slPct: 20,
    targets: [10, 20, 30],
    costPct: 1.2,
    exitMode: 'ALL_AT_T1',
  });
  assert.ok(t1Now);
  assert.equal(t1Now.exitReason, 'T1_EXIT');
  assert.equal(t1Now.exitTsMs, b1);
  assert.equal(t1Now.exitPx, 110);
  assert.equal(t1Now.realizedNetPct, 8.8);

  // WHOLE_LOT_TRAIL: hits T1 on b1, stops at BE+costPct (0% net!) on b2
  const trailBe = replayChronologicalTradeDetail({
    bars: [
      { timestamp: b1, high: 112, low: 98, close: 110 },
      { timestamp: b2, high: 108, low: 100, close: 101 }, // dips below BE+1.2% = 101.2
    ],
    entryTsMs: entryMs,
    entryPx: 100,
    slPct: 20,
    targets: [10, 20, 30],
    costPct: 1.2,
    beBufferPct: 1.2,
    exitMode: 'WHOLE_LOT_TRAIL',
  });
  assert.ok(trailBe);
  assert.equal(trailBe.exitReason, 'BE_STOP');
  assert.equal(trailBe.realizedNetPct, 0);
  assert.equal(trailBe.win, true);

  // WHOLE_LOT_T2: hits T1 on b1, exits 100% immediately on b2 at T2
  const wholeT2 = replayChronologicalTradeDetail({
    bars: [
      { timestamp: b1, high: 112, low: 99, close: 111 },
      { timestamp: b2, high: 121, low: 110, close: 120 },
      { timestamp: b3, high: 140, low: 119, close: 135 },
    ],
    entryTsMs: entryMs,
    entryPx: 100,
    slPct: 20,
    targets: [10, 20, 30],
    costPct: 1.2,
    exitMode: 'WHOLE_LOT_T2',
  });
  assert.ok(wholeT2);
  assert.equal(wholeT2.exitReason, 'T2_EXIT');
  assert.equal(wholeT2.exitTsMs, b2);
  assert.equal(wholeT2.realizedNetPct, 18.8);

  // WHOLE_LOT_T3: ignores BE trail after T1, hits HARD_SL on b2
  const wholeT3 = replayChronologicalTradeDetail({
    bars: [
      { timestamp: b1, high: 112, low: 99, close: 110 },
      { timestamp: b2, high: 102, low: 79, close: 85 },
    ],
    entryTsMs: entryMs,
    entryPx: 100,
    slPct: 20,
    targets: [10, 20, 30],
    costPct: 1.2,
    exitMode: 'WHOLE_LOT_T3',
  });
  assert.ok(wholeT3);
  assert.equal(wholeT3.exitReason, 'HARD_SL');
  assert.equal(wholeT3.realizedNetPct, -21.2);
  assert.equal(wholeT3.win, false);
  assert.equal(wholeT3.touchT1, true);

  // TWO_STEP: exits immediately on b2 at T2 (50% @ T1 + 50% @ T2 - cost)
  const twoStep = replayChronologicalTradeDetail({
    bars: [
      { timestamp: b1, high: 112, low: 99, close: 110 },
      { timestamp: b2, high: 121, low: 110, close: 120 },
      { timestamp: b3, high: 140, low: 119, close: 135 },
    ],
    entryTsMs: entryMs,
    entryPx: 100,
    slPct: 20,
    targets: [10, 20, 30],
    costPct: 1.2,
    exitMode: 'TWO_STEP',
  });
  assert.ok(twoStep);
  assert.equal(twoStep.exitReason, 'T2_EXIT');
  assert.equal(twoStep.exitTsMs, b2);
  assert.equal(twoStep.realizedNetPct, 13.8); // 15 - 1.2
});

test('replayChronologicalTradeDetail supports SHORT Futures direction with SL-before-target guard', () => {
  const entryMs = Date.parse('2026-12-21T09:30:00+05:30');

  // Conservative guard: bar spikes above SHORT SL (+0.8% = 1008) AND dips below T1 (-0.5% = 995) -> HARD_SL wins
  const shortSlFirst = replayChronologicalTradeDetail({
    bars: [
      { timestamp: entryMs, high: 1005, low: 995, close: 1000 }, // entry bar ignored
      { timestamp: entryMs + 15 * 60_000, high: 1009, low: 994, close: 997 },
    ],
    entryTsMs: entryMs,
    entryPx: 1000,
    slPct: 0.8,
    targets: [0.5, 1.0, 1.5],
    costPct: 0.08,
    side: 'SHORT',
  });
  assert.ok(shortSlFirst);
  assert.equal(shortSlFirst.exitReason, 'HARD_SL');
  assert.equal(shortSlFirst.slFirst, true);
  assert.equal(shortSlFirst.win, false);
  assert.equal(shortSlFirst.realizedNetPct, -0.88); // -0.8 - 0.08
  assert.equal(shortSlFirst.mfePct, 0.6); // favorable drop to 994
  assert.equal(shortSlFirst.maePct, -0.9); // adverse rise to 1009

  // Clean downward trend hits T1 (-0.5% = 995), T2 (-1.0% = 990), T3 (-1.5% = 985)
  const shortWinT3 = replayChronologicalTradeDetail({
    bars: [
      { timestamp: entryMs + 15 * 60_000, high: 1002, low: 994, close: 995 },
      { timestamp: entryMs + 30 * 60_000, high: 996, low: 984, close: 985 },
    ],
    entryTsMs: entryMs,
    entryPx: 1000,
    slPct: 0.8,
    targets: [0.5, 1.0, 1.5],
    split: [1 / 3, 1 / 3, 1 / 3],
    costPct: 0.08,
    side: 'SHORT',
  });
  assert.ok(shortWinT3);
  assert.equal(shortWinT3.exitReason, 'T3_COMPLETE');
  assert.equal(shortWinT3.win, true);
  assert.equal(shortWinT3.touchT1, true);
  assert.equal(shortWinT3.realizedNetPct, 0.92); // avg(0.5, 1.0, 1.5) - 0.08 = 1.0 - 0.08
  assert.equal(shortWinT3.mfePct, 1.6); // favorable drop to 984
  assert.equal(shortWinT3.maePct, -0.2); // adverse rise to 1002
});
