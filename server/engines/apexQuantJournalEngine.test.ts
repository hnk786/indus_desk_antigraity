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
  assert.equal(summary.maxDrawdownPct, 30);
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
  assert.equal(equityCurve[equityCurve.length - 1].cumEquityPct, 20);
  assert.equal(daily[0].dateIst, '2026-12-24'); // desc

  const insights = generateJournalInsights({ summary, timeOfDay: tod, matrices });
  assert.ok(insights.length >= 3);
  assert.ok(insights.some((i) => i.title.includes('Golden Slot')));
  assert.ok(insights.some((i) => i.title.includes('Touch Illusion')));
});
