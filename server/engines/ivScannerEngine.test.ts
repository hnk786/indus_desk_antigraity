import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCreditSpreadBlueprint,
  classifySellerVerdict,
  classifyVrpRegime,
  computeApproxAtmIvPct,
  computeBlackScholesIvPct,
  computeDteBucketStats,
  computeHv20AnnualizedPct,
  computeIvpPct,
  computeIvRankPct,
  computeShortSlSweepRows,
  estimateOptionStrikeStep,
} from './ivScannerEngine.ts';

test('computeHv20AnnualizedPct returns annualized volatility for valid closes', () => {
  const closes = Array.from({ length: 25 }, (_, i) => 100 * (i % 2 === 0 ? 1.01 : 0.99));
  const hv = computeHv20AnnualizedPct(closes);
  assert.ok(hv !== null && hv > 15 && hv < 45);
  assert.equal(computeHv20AnnualizedPct([100, 101]), null);
});

test('computeApproxAtmIvPct computes reasonable Brenner-Subrahmanyam IV', () => {
  const iv = computeApproxAtmIvPct({ optionPrice: 30, spotPrice: 1000, dte: 20 });
  assert.ok(iv !== null && iv > 25 && iv < 40);
  assert.equal(computeApproxAtmIvPct({ optionPrice: 0, spotPrice: 1000, dte: 20 }), null);
});

test('classifyVrpRegime and classifySellerVerdict enforce DTE and VRP guardrails', () => {
  assert.equal(classifyVrpRegime(15), 'VERY_RICH');
  assert.equal(classifyVrpRegime(8), 'RICH');
  assert.equal(classifyVrpRegime(2), 'FAIR');
  assert.equal(classifyVrpRegime(-3), 'CHEAP');

  assert.equal(
    classifySellerVerdict({ vrpPct: 20, heat30PlusPct: 10, obsCount: 10, latestDte: 5 }),
    'AVOID'
  );
  assert.equal(
    classifySellerVerdict({ vrpPct: 18, heat30PlusPct: 18, obsCount: 12, latestDte: 18 }),
    'SELL_CANDIDATE'
  );
  assert.equal(
    classifySellerVerdict({ vrpPct: -4, heat30PlusPct: 10, obsCount: 12, latestDte: 18 }),
    'AVOID'
  );
});

test('computeShortSlSweepRows caps adverse heat and deducts cost drag', () => {
  const res = computeShortSlSweepRows(
    [
      { sellerFullDayPct: 10, maxHeatFullDayPct: 5 },
      { sellerFullDayPct: -60, maxHeatFullDayPct: 70 },
    ],
    { includeCosts: true, costPct: 0.5 }
  );
  const sl20 = res.rows.find((r) => r.slPct === 20)!;
  assert.equal(sl20.cappedCount, 1);
  assert.equal(sl20.worstLossPct, -20.5);
});

test('computeIvpPct and computeIvRankPct compute accurate percentiles', () => {
  const hist = [20, 22, 25, 28, 30, 35, 40, 42, 45, 50];
  assert.equal(computeIvpPct(hist, 45), 80);
  assert.equal(computeIvpPct(hist, 20), 0);
  assert.equal(computeIvRankPct(hist, 35), 50);
  assert.equal(computeIvRankPct(hist, 50), 100);
});

test('estimateOptionStrikeStep and buildCreditSpreadBlueprint compute OTM hedge wings', () => {
  assert.equal(estimateOptionStrikeStep(180), 2.5);
  assert.equal(estimateOptionStrikeStep(750), 10);
  assert.equal(estimateOptionStrikeStep(1500), 20);
  assert.equal(estimateOptionStrikeStep(3200), 50);

  const ce = buildCreditSpreadBlueprint({
    ticker: 'RELIANCE',
    expiry: '2026-12-31',
    dte: 12,
    spotPrice: 1500,
    shortStrike: 1500,
    optType: 'CE',
    currentIvPct: 32,
    ivpPct: 82,
    hv20Pct: 18,
    vrpPct: 14,
  });
  assert.equal(ce.strikeStep, 20);
  assert.equal(ce.wing2Strike, 1540);
  assert.equal(ce.wing3Strike, 1560);
  assert.equal(ce.dteSafe, true);
  assert.match(ce.telegramText, /Bear Call Credit Spread/);

  const pe = buildCreditSpreadBlueprint({
    ticker: 'INFY',
    expiry: '2026-12-28',
    dte: 5,
    spotPrice: 1600,
    shortStrike: 1600,
    optType: 'PE',
    currentIvPct: 28,
    ivpPct: 75,
    hv20Pct: 15,
    vrpPct: 13,
  });
  assert.equal(pe.wing2Strike, 1560);
  assert.equal(pe.wing3Strike, 1540);
  assert.equal(pe.dteSafe, false);
  assert.match(pe.telegramText, /GAMMA WEEK/);
});

test('computeBlackScholesIvPct recovers accurate IV for ATM and OTM options', () => {
  const atm = computeBlackScholesIvPct({
    optionPrice: 30,
    spotPrice: 1000,
    strike: 1000,
    dte: 20,
    optType: 'CE',
  });
  assert.ok(atm !== null && atm > 28 && atm < 36);

  const otmPut = computeBlackScholesIvPct({
    optionPrice: 18,
    spotPrice: 1000,
    strike: 960,
    dte: 20,
    optType: 'PE',
  });
  assert.ok(otmPut !== null && otmPut > 30 && otmPut < 55);
  assert.equal(
    computeBlackScholesIvPct({ optionPrice: 0, spotPrice: 1000, strike: 1000, dte: 20, optType: 'CE' }),
    null
  );
});

test('computeDteBucketStats groups observations into 4 DTE bands', () => {
  const buckets = computeDteBucketStats([
    { dte: 2, approxIvPct: 40, vrpPct: 10, sellerFullDayPct: -12, maxHeatFullDayPct: 45 },
    { dte: 6, approxIvPct: 34, vrpPct: 9, sellerFullDayPct: -4, maxHeatFullDayPct: 35 },
    { dte: 10, approxIvPct: 30, vrpPct: 14, sellerFullDayPct: 5, maxHeatFullDayPct: 12 },
    { dte: 20, approxIvPct: 26, vrpPct: 12, sellerFullDayPct: 4, maxHeatFullDayPct: 8 },
  ]);
  assert.equal(buckets.length, 4);
  assert.equal(buckets[0].isGammaTrap, true);
  assert.equal(buckets[0].obs, 1);
  assert.equal(buckets[2].isGammaTrap, false);
  assert.equal(buckets[2].fullDayWinPct, 100);
});
