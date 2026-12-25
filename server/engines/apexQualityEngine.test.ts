import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeApexQualityScore,
  evaluateChronologicalFirstHit,
} from './apexQualityEngine.ts';

test('computeApexQualityScore awards A++ to regime-aligned morning ORB + high-RVOL setups', () => {
  const res = computeApexQualityScore({
    timeframe: '15m',
    side: 'SHORT',
    stars: 6,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    altronConfluence: true,
    rrgQuadrant: 'LAGGING',
    entryTimeIst: '09:45',
    liveBreadthPct: 28,
    rvol: 2.2,
    vrpPct: 2.5,
  });
  assert.equal(res.grade, 'A++');
  assert.equal(res.recommendedSlPct, 20);
  assert.equal(res.regimeAligned, true);
  assert.ok(res.score >= 85);
});

test('computeApexQualityScore blocks counter-regime setups from A++ and marks AVOID', () => {
  const res = computeApexQualityScore({
    timeframe: '15m',
    side: 'LONG',
    stars: 6,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    altronConfluence: true,
    rrgQuadrant: 'LEADING',
    entryTimeIst: '09:45',
    liveBreadthPct: 25, // bearish tape!
    rvol: 2.0,
    vrpPct: 1,
  });
  assert.equal(res.grade, 'AVOID');
  assert.equal(res.regimeAligned, false);
  assert.ok(res.failedGates.some((g) => g.includes('Counter-Regime')));
});

test('evaluateChronologicalFirstHit checks SL before T1 conservatively', () => {
  const t0 = Date.parse('2026-12-24T09:45:00+05:30');
  const bars = [
    // Intrabar bar drops to 85 (-15%) AND spikes to 112 (+12%) -> SL -12% triggers FIRST!
    { timestamp: t0 + 15 * 60_000, high: 112, low: 85, close: 110 },
  ];
  const r12 = evaluateChronologicalFirstHit({
    bars,
    entryTsMs: t0,
    entryPx: 100,
    slPct: 12,
    costPct: 0.5,
  });
  assert.equal(r12?.slFirst, true);
  assert.equal(r12?.t1First, false);
  assert.equal(r12?.touch10, true);
  assert.equal(r12?.realizedNetPct, -12.5);

  // With -20% noise-buffered SL, the exact same bar survives and hits T1 (+10%)!
  const r20 = evaluateChronologicalFirstHit({
    bars,
    entryTsMs: t0,
    entryPx: 100,
    slPct: 20,
    costPct: 0.5,
  });
  assert.equal(r20?.t1First, true);
  assert.equal(r20?.slFirst, false);
});
