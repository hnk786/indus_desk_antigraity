import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDailyMetricsSeries,
  computeDailyCapitalMetrics,
  computeDiscreteLotTranches,
  computeQuantExitSnapshot,
  computeRunningCumulativePnlMap,
  computeTradeMarginAndPnl,
  evaluateQuantTrancheOutcome,
  parseContractKey,
} from './paperTradeMetrics.ts';

test('parseContractKey extracts strike, CE/PE, and expiry cleanly', () => {
  const parsed = parseContractKey('MARICO|PE|940|2027-01-25');
  assert.equal(parsed.ticker, 'MARICO');
  assert.equal(parsed.optionType, 'PE');
  assert.equal(parsed.strike, 940);
  assert.equal(parsed.expiryDateIst, '2027-01-25');
  assert.equal(parsed.shortLabel, '940 PE');

  const empty = parseContractKey(null);
  assert.equal(empty.strike, null);
  assert.equal(empty.optionType, null);
  assert.equal(empty.shortLabel, null);
});

test('computeTradeMarginAndPnl computes buyer debit, spread margin, and skips SPOT fallback', () => {
  const buy = computeTradeMarginAndPnl({
    strategyType: 'OPTION_BUY',
    entryOptionPrice: 20,
    qty: 500,
    gainPct: 15,
    priceKind: 'OPTION',
  });
  assert.equal(buy.isSpotFallback, false);
  assert.equal(buy.marginRequiredInr, 10_000);
  assert.equal(buy.pnlInr, 1_500);

  const spread = computeTradeMarginAndPnl({
    strategyType: 'OPTION_SELL_SPREAD',
    entryOptionPrice: 12,
    qty: 750,
    strike: 1000,
    gainPct: 30,
  });
  assert.equal(spread.marginRequiredInr, 135_000); // max(40k, 1000*750*0.18)
  assert.equal(spread.pnlInr, 2_700);

  const spot = computeTradeMarginAndPnl({
    strategyType: 'OPTION_BUY',
    entryOptionPrice: 13_095,
    qty: 1,
    gainPct: -7.57,
    priceKind: 'SPOT',
  });
  assert.equal(spot.isSpotFallback, true);
  assert.equal(spot.marginRequiredInr, null);
  assert.equal(spot.pnlInr, null);
});

test('computeDailyCapitalMetrics handles sequential reuse vs overlapping peak margin accurately', () => {
  const day = '2026-12-30';
  // Two sequential ₹50,000 trades: exit at 11:00 exactly when next enters at 11:00 -> peak margin MUST be ₹50,000
  const seq = computeDailyCapitalMetrics(
    [
      {
        id: 't1',
        dateIst: day,
        status: 'CLOSED',
        openedAtIso: '2026-12-30T04:30:00Z', // 10:00 IST
        closedAtIso: '2026-12-30T05:30:00Z', // 11:00 IST
        marginRequiredInr: 50_000,
        pnlInr: 10_000,
        gainPct: 20,
      },
      {
        id: 't2',
        dateIst: day,
        status: 'CLOSED',
        openedAtIso: '2026-12-30T05:30:00Z', // 11:00 IST
        closedAtIso: '2026-12-30T06:30:00Z', // 12:00 IST
        marginRequiredInr: 50_000,
        pnlInr: -5_000,
        gainPct: -10,
      },
    ],
    day,
  );
  assert.equal(seq.peakMarginInr, 50_000);
  assert.equal(seq.realizedPnlInr, 5_000);
  assert.equal(seq.totalPnlInr, 5_000);
  assert.equal(seq.roiOnPeakMarginPct, 10);
  assert.equal(seq.cumulativeGainPctSum, 10);
  assert.equal(seq.wins, 1);
  assert.equal(seq.losses, 1);

  // Three overlapping trades: ₹40k + ₹60k + ₹25k -> peak ₹125,000 at 10:30 IST
  const overlap = computeDailyCapitalMetrics(
    [
      {
        id: 'a',
        dateIst: day,
        status: 'CLOSED',
        openedAtIso: '2026-12-30T04:30:00Z', // 10:00 IST
        closedAtIso: '2026-12-30T06:00:00Z', // 11:30 IST
        marginRequiredInr: 40_000,
        pnlInr: 8_000,
        gainPct: 20,
      },
      {
        id: 'b',
        dateIst: day,
        status: 'CLOSED',
        openedAtIso: '2026-12-30T04:45:00Z', // 10:15 IST
        closedAtIso: '2026-12-30T05:45:00Z', // 11:15 IST
        marginRequiredInr: 60_000,
        pnlInr: 12_000,
        gainPct: 20,
      },
      {
        id: 'c',
        dateIst: day,
        status: 'OPEN',
        openedAtIso: '2026-12-30T05:00:00Z', // 10:30 IST
        marginRequiredInr: 25_000,
        pnlInr: 5_000,
        gainPct: 20,
      },
      {
        id: 'd_spot',
        dateIst: day,
        status: 'CLOSED',
        openedAtIso: '2026-12-30T05:00:00Z',
        closedAtIso: '2026-12-30T05:20:00Z',
        marginRequiredInr: null,
        pnlInr: null,
        gainPct: -5,
        isSpotFallback: true,
      },
    ],
    day,
  );
  assert.equal(overlap.peakMarginInr, 125_000);
  assert.equal(overlap.peakMarginTimeIst, '10:30 IST');
  assert.equal(overlap.currentMarginInr, 25_000);
  assert.equal(overlap.realizedPnlInr, 20_000);
  assert.equal(overlap.unrealizedPnlInr, 5_000);
  assert.equal(overlap.totalPnlInr, 25_000);
  assert.equal(overlap.roiOnPeakMarginPct, 20);
  assert.equal(overlap.skippedSpotFallbackCount, 1);

  const series = buildDailyMetricsSeries([
    { id: 'x', dateIst: '2026-12-29', status: 'CLOSED', marginRequiredInr: 10_000, pnlInr: 1000, gainPct: 10 },
    { id: 'y', dateIst: '2026-12-30', status: 'CLOSED', marginRequiredInr: 20_000, pnlInr: -500, gainPct: -2.5 },
  ]);
  assert.equal(series[0].dateIst, '2026-12-30');
  assert.equal(series[1].dateIst, '2026-12-29');

  const running = computeRunningCumulativePnlMap([
    { id: 'y', dateIst: '2026-12-30', status: 'CLOSED', openedAtIso: '2026-12-30T05:00:00Z', marginRequiredInr: 10_000, pnlInr: 3000, gainPct: 30 },
    { id: 'x', dateIst: '2026-12-30', status: 'CLOSED', openedAtIso: '2026-12-30T04:00:00Z', marginRequiredInr: 10_000, pnlInr: -1000, gainPct: -10 },
  ]);
  assert.equal(running.x, -1000);
  assert.equal(running.y, 2000);
});

test('discrete lot tranches cover all 7 Quant Journal exit modes with multiplier', () => {
  assert.deepEqual(computeDiscreteLotTranches('WHOLE_LOT_TRAIL', 1), { totalLots: 1, legLots: [0, 0, 1] });
  assert.deepEqual(computeDiscreteLotTranches('ALL_AT_T1', 3), { totalLots: 3, legLots: [3, 0, 0] });
  assert.deepEqual(computeDiscreteLotTranches('WHOLE_LOT_T2', 2), { totalLots: 2, legLots: [0, 2, 0] });
  assert.deepEqual(computeDiscreteLotTranches('WHOLE_LOT_T3', 1), { totalLots: 1, legLots: [0, 0, 1] });
  assert.deepEqual(computeDiscreteLotTranches('TWO_STEP', 2), { totalLots: 4, legLots: [2, 2, 0] });
  assert.deepEqual(computeDiscreteLotTranches('EVEN_THIRDS', 2), { totalLots: 6, legLots: [2, 2, 2] });
  assert.deepEqual(computeDiscreteLotTranches('FRONT_LOADED', 1), { totalLots: 10, legLots: [5, 3, 2] });
});

test('SL=0 (No SL) holds through deep drawdown and locks BE+buffer after T1', () => {
  const openNoSl = computeQuantExitSnapshot({
    targetsPct: [20, 40, 60],
    peakGainPct: 5,
    exitMode: 'WHOLE_LOT_TRAIL',
    beAfterT1: true,
    lockT1AfterT2: true,
    initialSlPct: 0,
    beBufferPct: 2,
    roundTripCostPct: 1.5,
  });
  assert.equal(openNoSl.noInitialSl, true);
  assert.equal(openNoSl.activeSlPct, Number.NEGATIVE_INFINITY);

  // Drawdown -45% with SL=0 stays OPEN
  const ddOutcome = evaluateQuantTrancheOutcome({
    entryOptionPrice: 20,
    currentGrossGainPct: -45,
    peakGrossGainPct: 5,
    targetsPct: [20, 40, 60],
    initialSlPct: 0,
    exitMode: 'EVEN_THIRDS',
    lotMultiplier: 1,
    lotSize: 500,
    beAfterT1: true,
    lockT1AfterT2: true,
    beBufferPct: 2,
    roundTripCostPct: 1.5,
  });
  assert.equal(ddOutcome.status, 'OPEN');
  assert.equal(ddOutcome.activeSlPct, null);

  // After T1 (+20%) then retrace to +1%, remaining 2L stop at BE_BUFFER (+2%)
  const beOutcome = evaluateQuantTrancheOutcome({
    entryOptionPrice: 20,
    currentGrossGainPct: 1,
    peakGrossGainPct: 25,
    targetsPct: [20, 40, 60],
    initialSlPct: 0,
    exitMode: 'EVEN_THIRDS',
    lotMultiplier: 1,
    lotSize: 500,
    beAfterT1: true,
    lockT1AfterT2: true,
    beBufferPct: 2,
    roundTripCostPct: 1.5,
  });
  assert.equal(beOutcome.status, 'CLOSED');
  assert.equal(beOutcome.exitReason, 'BE_STOP');
  assert.equal(beOutcome.trancheLegs.length, 2); // 1L @ T1 (+20%), 2L @ BE_STOP (+2%)
  // Gross blended = (20 + 2 + 2) / 3 = 8%; net = 6.5% on ₹30,000 = ₹1,950
  assert.equal(beOutcome.pnlInr, 1950);
  assert.equal(beOutcome.netGainPct, 6.5);
});

test('WHOLE_LOT_T2 exits 100% at T2 and WHOLE_LOT_T3 holds to T3', () => {
  const t2Hit = computeQuantExitSnapshot({
    targetsPct: [20, 40, 80],
    peakGainPct: 45,
    exitMode: 'WHOLE_LOT_T2',
    beAfterT1: true,
    lockT1AfterT2: true,
    initialSlPct: 20,
    roundTripCostPct: 1.5,
  });
  assert.equal(t2Hit.closedAtTarget, true);
  assert.equal(t2Hit.blendedNetPct, 38.5);

  const t3Hold = computeQuantExitSnapshot({
    targetsPct: [20, 40, 80],
    peakGainPct: 45,
    exitMode: 'WHOLE_LOT_T3',
    beAfterT1: true,
    lockT1AfterT2: true,
    initialSlPct: 20,
    roundTripCostPct: 1.5,
  });
  assert.equal(t3Hold.closedAtTarget, false);
  assert.equal(t3Hold.activeSlPct, -20);
});
