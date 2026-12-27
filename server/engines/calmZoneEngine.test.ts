import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCalmZoneScoreForStock } from './calmZoneEngine.ts';

test('computeCalmZoneScoreForStock rewards calm low-vol rangebound stocks and penalizes earnings/ban', () => {
  const calmBars = [];
  const nifty = new Map<string, number>();
  for (let i = 0; i < 260; i++) {
    const d = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
    const wave = Math.sin(i / 6) * 1.5;
    const c = 100 + wave;
    calmBars.push({ dateIst: d, high: c + 0.8, low: c - 0.8, close: c });
    nifty.set(d, 20000 + Math.sin(i / 5) * 400);
  }
  const clean = computeCalmZoneScoreForStock({
    ticker: 'ITC',
    sector: 'FMCG',
    bars: calmBars,
    niftyCloseByDate: nifty,
    atmIvPct: 16,
    lotSize: 1600,
    resultsDateIst: '2025-11-20',
    activeExpiryIst: '2025-10-30',
    isFnoBanned: false,
  })!;
  assert.ok(clean.calmScore >= 85, `Expected calm ITC score >= 85, got ${clean.calmScore}`);
  assert.equal(clean.inRangePct, 100);
  assert.equal(clean.resultsTiming, 'AFTER_EXPIRY');

  const penalized = computeCalmZoneScoreForStock({
    ticker: 'ITC',
    sector: 'FMCG',
    bars: calmBars,
    niftyCloseByDate: nifty,
    atmIvPct: 16,
    lotSize: 1600,
    resultsDateIst: calmBars[calmBars.length - 1].dateIst,
    activeExpiryIst: '2025-10-30',
    isFnoBanned: true,
  })!;
  assert.equal(penalized.resultsTiming, 'BEFORE_EXPIRY');
  assert.equal(penalized.calmScore, Math.max(0, clean.calmScore - 55));
});
