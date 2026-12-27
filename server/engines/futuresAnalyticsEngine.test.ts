import test from 'node:test';
import assert from 'node:assert/strict';
import type { FuturesBarRow } from '../db/futuresWarehouseDb.ts';
import {
  classifyBasisRegime,
  classifyDteBucket,
  compareCashVsOptionsVsFutures,
  computeFuturesJournalSummary,
  computeFuturesRoundTripCostsInr,
  evaluateFuturesTradeFromBars,
} from './futuresAnalyticsEngine.ts';

function makeBar(tsIso: string, o: number, h: number, l: number, c: number, oi = 100000, spot = o): FuturesBarRow {
  const tsMs = Date.parse(tsIso);
  return {
    contractKey: 'RELIANCE|2026-12-29',
    interval: '15m',
    tsMs,
    tradeDateIst: new Date(tsMs + 5.5 * 3600_000).toISOString().slice(0, 10),
    open: o,
    high: h,
    low: l,
    close: c,
    volume: 1000,
    oi,
    spotClose: spot,
    basisInr: c - spot,
    basisPct: Number((((c - spot) / spot) * 100).toFixed(3)),
    annualizedBasisPct: 8.5,
    oiChangePct: 2.5,
    buildupTag: 'LONG_BUILDUP',
    source: 'UPSTOX_LIVE',
  };
}

test('computeFuturesRoundTripCostsInr computes exact Indian NSE futures statutory charges + slippage', () => {
  const c = computeFuturesRoundTripCostsInr({
    entryPx: 1000,
    exitPx: 1010,
    lotSize: 500,
    side: 'LONG',
    config: { slippageBpsPerSide: 2 },
  });
  // Buy 500,000, Sell 505,000, Total 1,005,000
  assert.equal(c.brokerageInr, 40);
  assert.equal(c.sttInr, 101); // 0.02% of 505,000
  assert.equal(c.stampDutyInr, 10); // 0.002% of 500,000
  assert.equal(c.slippageInr, 201); // 2 bps of 1,005,000
  assert.ok(c.totalInr > 370 && c.totalInr < 400);
});

test('evaluateFuturesTradeFromBars enforces strict same-day entry bar (no cross-day leakage) and calculates RoM/R/INR', () => {
  const nextDayOnly = [
    makeBar('2026-12-24T09:15:00+05:30', 1000, 1020, 995, 1010),
  ];
  assert.equal(
    evaluateFuturesTradeFromBars({
      bars: nextDayOnly,
      timeframe: '15m',
      side: 'LONG',
      entryDateIst: '2026-12-23',
      entryTsMs: Date.parse('2026-12-23T11:00:00+05:30'),
      expiryDateIst: '2026-12-29',
      lotSize: 500,
      marginPct: 20,
    }),
    null
  );

  const sameDay = [
    makeBar('2026-12-23T11:00:00+05:30', 998, 1002, 996, 1000, 100000, 996),
    makeBar('2026-12-23T11:15:00+05:30', 1000, 1012, 999, 1010, 102000, 1005), // +1% (+1.25R)
    makeBar('2026-12-23T11:30:00+05:30', 1010, 1028, 1008, 1020, 105000, 1014), // +2% (hits 2R & 3R at 1024!)
  ];
  const res = evaluateFuturesTradeFromBars({
    bars: sameDay,
    timeframe: '15m',
    side: 'LONG',
    entryDateIst: '2026-12-23',
    entryTsMs: Date.parse('2026-12-23T11:00:00+05:30'),
    expiryDateIst: '2026-12-29',
    lotSize: 500,
    marginPct: 20,
    stopLossPct: 0.8,
  });
  assert.ok(res !== null);
  assert.equal(res!.entryFutPx, 1000);
  assert.equal(res!.exitReason, 'T3_3R');
  assert.equal(res!.exitFutPx, 1024);
  assert.equal(res!.rupeePnlPerLot, 12000);
  assert.equal(res!.marginRetPct, 12); // 12,000 / 100,000 margin = +12%
  assert.equal(res!.hit1r, true);
  assert.equal(res!.hit2r, true);
  assert.equal(res!.hit3r, true);
  assert.equal(res!.rMultiple, 3);
  assert.equal(res!.dteAtEntry, 6);
  assert.ok(res!.netPnlPerLotInr < res!.rupeePnlPerLot);

  // 0 post-entry bars -> PENDING_NEXT_BAR (never counts as a fee-burn loss!)
  const pendingRes = evaluateFuturesTradeFromBars({
    bars: [makeBar('2026-12-24T15:15:00+05:30', 998, 1002, 996, 1000)],
    timeframe: '15m',
    side: 'LONG',
    entryDateIst: '2026-12-24',
    entryTsMs: Date.parse('2026-12-24T15:15:00+05:30'),
    expiryDateIst: '2026-12-29',
    lotSize: 500,
    marginPct: 20,
  });
  assert.ok(pendingRes !== null);
  assert.equal(pendingRes!.exitReason, 'PENDING_NEXT_BAR');

  // WHOLE_LOT_TRAIL: hits T1 (1008) then reverses to entry (1000) -> BE_STOP (not HARD_SL!)
  const trailBe = evaluateFuturesTradeFromBars({
    bars: [
      makeBar('2026-12-23T10:00:00+05:30', 1000, 1002, 998, 1000),
      makeBar('2026-12-23T10:15:00+05:30', 1000, 1010, 999, 1009), // hits T1 (+0.8% = 1008)
      makeBar('2026-12-23T10:30:00+05:30', 1009, 1009, 995, 996), // reverses through BE (1000) -> BE_STOP
    ],
    timeframe: '15m',
    side: 'LONG',
    entryDateIst: '2026-12-23',
    entryTsMs: Date.parse('2026-12-23T10:00:00+05:30'),
    expiryDateIst: '2026-12-29',
    lotSize: 500,
    marginPct: 20,
    stopLossPct: 0.8,
    exitMode: 'WHOLE_LOT_TRAIL',
  });
  assert.ok(trailBe !== null);
  assert.equal(trailBe!.exitReason, 'BE_STOP');
  // Default +0.10% fee-buffer BE stop covers ~0.073% NSE charges (1000 * 1.001 = 1001)
  assert.equal(trailBe!.exitFutPx, 1001);

  // 1h holds multi-day (up to 5 trading days) instead of chopping at same-day EOD
  const h1Multi = evaluateFuturesTradeFromBars({
    bars: [
      { ...makeBar('2026-12-22T14:15:00+05:30', 1000, 1002, 998, 1000), interval: '1h' },
      { ...makeBar('2026-12-23T10:15:00+05:30', 1000, 1050, 999, 1046), interval: '1h' }, // hits 3R next day!
    ],
    timeframe: '1h',
    side: 'LONG',
    entryDateIst: '2026-12-22',
    entryTsMs: Date.parse('2026-12-22T14:15:00+05:30'),
    expiryDateIst: '2026-12-29',
    lotSize: 500,
    marginPct: 20,
    stopLossPct: 1.5,
  });
  assert.ok(h1Multi !== null);
  assert.equal(h1Multi!.exitReason, 'T3_3R');
  assert.equal(h1Multi!.exitDateIst, '2026-12-23');
});

test('computeFuturesJournalSummary builds equal-weight daily equity curve and attributions', () => {
  const mk = (id: string, date: string, net: number, rom: number, buildup: 'LONG_BUILDUP' | 'SHORT_COVERING') => ({
    id,
    engine: 'EDGE_APEX' as const,
    ticker: 'RELIANCE',
    timeframe: '15m',
    side: 'LONG' as const,
    contractKey: 'RELIANCE|2026-12-29',
    lotSize: 500,
    entryDateIst: date,
    entryTimeIst: '10:30',
    entryTsMs: Date.parse(`${date}T10:30:00+05:30`),
    entryFutPx: 1000,
    entrySpotPx: 996,
    entryBasisPct: 0.4,
    entryOi: 100000,
    entryOiChgPct: 2,
    entryBuildupTag: buildup,
    stopLossFut: 992,
    exitDateIst: date,
    exitTimeIst: '15:15',
    exitFutPx: 1010,
    exitReason: 'EOD_MARK',
    rawRetPct: 1,
    marginRetPct: rom,
    rupeePnlPerLot: net + 400,
    chargesSlippageInr: 400,
    netPnlPerLotInr: net,
    netMarginRetPct: rom,
    mfePct: 1.5,
    maePct: -0.3,
    mfeInrPerLot: 7500,
    maeInrPerLot: -1500,
    rMultiple: net > 0 ? 1.5 : -1,
    hit1r: net > 0,
    hit2r: false,
    hit3r: false,
    dteAtEntry: 10,
    rolloverCount: 0,
    qualityGrade: 'A++',
    priceStatus: 'LIVE' as const,
    quoteReason: null,
    updatedAtIso: new Date().toISOString(),
  });

  const j = computeFuturesJournalSummary([
    mk('1', '2026-12-22', 4000, 4, 'LONG_BUILDUP'),
    mk('2', '2026-12-23', -2000, -2, 'SHORT_COVERING'),
    mk('3', '2026-12-24', 6000, 6, 'LONG_BUILDUP'),
  ]);
  assert.equal(j.summary.totalTrades, 3);
  assert.equal(j.summary.wins, 2);
  assert.equal(j.summary.profitFactor, 5);
  assert.equal(j.summary.totalNetPnlPerLotInr, 8000);
  // Each trade: entry 1000 * lot 500 * 20% NRML = ₹1,00,000; 1 trade/day -> Gross = Peak Conc = ₹1,00,000; ROC = 8%
  assert.equal(j.summary.peakDailyGrossCapitalInr, 100_000);
  assert.equal(j.summary.peakConcurrentCapitalInr, 100_000);
  assert.equal(j.summary.returnOnPeakCapitalPct, 8);
  assert.equal(j.equityCurve[0].grossCapitalInr, 100_000);
  // Less than 10 trading days -> Sharpe/Sortino honestly withheld as null
  assert.equal(j.summary.sharpeRatio, null);
  assert.equal(j.summary.sortinoRatio, null);
  assert.equal(j.summary.sampleWarning, 'LOW_SAMPLE_3D');
  assert.equal(j.matrices.OI_BUILDUP[0].key, 'LONG_BUILDUP');
  assert.equal(classifyBasisRegime(-0.2), 'DISCOUNT');
  assert.equal(classifyDteBucket(3), 'EXPIRY_WEEK_LE_5D');

  const cmp = compareCashVsOptionsVsFutures({
    cashRetsPct: [1, -0.5, 2],
    optionRetsPct: [15, -20, 35],
    futuresMarginRetsPct: [5, -2.5, 10],
    avgCashNotionalInr: 500000,
    avgOptionPremiumInr: 15000,
    avgFuturesMarginInr: 100000,
  });
  assert.equal(cmp.length, 3);
  assert.equal(cmp[2].instrument, 'NEAR_FUTURES');
});
