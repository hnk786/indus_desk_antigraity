import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySellerVerdict,
  classifyVrpRegime,
  computeApproxAtmIvPct,
  computeHv20AnnualizedPct,
  computeIvpPct,
  computeIvRankPct,
  computeShortSlSweepRows,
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
