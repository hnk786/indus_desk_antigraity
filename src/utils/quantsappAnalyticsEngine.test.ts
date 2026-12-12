import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyOptionBuildup,
  computeExpiryCockpit,
  computeOptionFlowAndTriggers,
  computePutCallParityArbitrage,
  computeRiskSizedLots,
  computeScenarioMatrixAndRepairs,
  computeSessionStrikeMigration,
  computeStrategyDecayAndTouch,
  computeVolLabMetrics,
  optimizeOptionsStrategies,
  recordDetailedChainSnapshot,
  type AnalyticOptionChain,
} from './quantsappAnalyticsEngine';
import { analyzeStrategyPayoff } from './optionsPricingEngine';

function buildTestChain(): AnalyticOptionChain {
  const spot = 24000;
  const rows = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((offset) => {
    const strike = 24000 + offset * 100;
    const isAtm = offset === 0;
    const dist = Math.abs(offset);
    return {
      strike,
      isAtm,
      ce: {
        ltp: Number(Math.max(8, 220 - offset * 55 + dist * 6).toFixed(2)),
        oi: offset === 2 ? 4_800_000 : 1_800_000 - dist * 180_000,
        chgOi: offset === 2 ? -320_000 : 210_000,
        volume: 1_200_000,
        iv: Number((14.2 + (offset < 0 ? -offset * 0.6 : offset * 0.35)).toFixed(2)),
        delta: Number(Math.max(0.06, Math.min(0.92, 0.5 - offset * 0.1)).toFixed(3)),
        gamma: Number((0.0012 * Math.exp(-0.2 * dist)).toFixed(4)),
        theta: -18.5,
        vega: 11.4,
      },
      pe: {
        ltp: Number(Math.max(8, 210 + offset * 52 + dist * 6).toFixed(2)),
        oi: offset === -2 ? 5_200_000 : 1_950_000 - dist * 160_000,
        chgOi: offset === -2 ? 480_000 : 190_000,
        volume: 1_350_000,
        iv: Number((14.6 + (offset < 0 ? -offset * 0.85 : offset * 0.25)).toFixed(2)),
        delta: Number(Math.min(-0.06, Math.max(-0.92, -0.5 - offset * 0.1)).toFixed(3)),
        gamma: Number((0.0012 * Math.exp(-0.2 * dist)).toFixed(4)),
        theta: -17.8,
        vega: 11.4,
      },
    };
  });

  return {
    symbol: 'NIFTY',
    canonicalSymbol: 'NIFTY',
    spotPrice: spot,
    indiaVix: 14.3,
    hv20Pct: 11.8,
    atmIvPct: 14.4,
    ivRank: 54,
    strikeStep: 100,
    lotSize: 75,
    atmStrike: 24000,
    selectedExpiry: '2026-12-24',
    expiries: ['2026-12-24', '2026-12-31'],
    dteDays: 12,
    pcrOi: 1.18,
    maxPainStrike: 24000,
    expectedMove1Sigma: { lower: 23450, upper: 24550, movePct: 2.29 },
    sourceMode: 'BROKER_LIVE',
    updatedAtIso: new Date().toISOString(),
    rows,
  };
}

test('classifyOptionBuildup classifies all 4 F&O quadrants accurately', () => {
  assert.equal(classifyOptionBuildup(5000, 12), 'LONG_BUILDUP');
  assert.equal(classifyOptionBuildup(5000, -12), 'SHORT_BUILDUP');
  assert.equal(classifyOptionBuildup(-5000, 12), 'SHORT_COVERING');
  assert.equal(classifyOptionBuildup(-5000, -12), 'LONG_UNWINDING');
  assert.equal(classifyOptionBuildup(0, 10), 'NEUTRAL');
});

test('computeOptionFlowAndTriggers detects trapped writers and flow breakdown', () => {
  const chain = buildTestChain();
  // Spot pushed close to 24200 CE wall with massive OI
  const stressedChain: AnalyticOptionChain = {
    ...chain,
    spotPrice: 24295,
  };
  const snaps = recordDetailedChainSnapshot(stressedChain, 1_700_000_000_000);
  const flow = computeOptionFlowAndTriggers(stressedChain, 'SESSION', snaps);

  assert.equal(flow.rows.length, chain.rows.length);
  assert.ok(flow.trappedWriters.length > 0, 'Should flag trapped writers near spot');
  assert.equal(flow.trappedWriters[0].strike, 24200);
  assert.equal(flow.trappedWriters[0].side, 'CE');
  assert.equal(flow.trappedWriters[0].status, 'DANGER');
});

test('computeVolLabMetrics calculates 25D skew, VRP, Vanna/Charm, and Dealer GEX regime', () => {
  const chain = buildTestChain();
  const vol = computeVolLabMetrics(chain);

  assert.equal(vol.skewPoints.length, chain.rows.length);
  assert.ok(vol.riskReversal25d > 0, 'Put skew should be positive when OTM puts carry higher IV');
  assert.equal(vol.volCone.length, 4);
  assert.ok(vol.vrpSpreadPct > 0, 'ATM IV 14.4 > HV20 11.8 gives positive VRP');
  assert.ok(Number.isFinite(vol.netTotalVannaCr));
  assert.ok(Number.isFinite(vol.netTotalCharmCr));
  assert.ok(['POSITIVE_GAMMA', 'NEGATIVE_GAMMA'].includes(vol.dealerRegime));
});

test('optimizeOptionsStrategies ranks Calendar spreads and calculates decay, touch & risk sizing', () => {
  const chain = buildTestChain();
  const nextExpiryChain: AnalyticOptionChain = {
    ...chain,
    selectedExpiry: '2026-12-31',
    dteDays: 19,
    rows: chain.rows.map((r) => ({
      ...r,
      ce: { ...r.ce, ltp: Number((r.ce.ltp * 1.25).toFixed(2)), iv: r.ce.iv + 0.6 },
      pe: { ...r.pe, ltp: Number((r.pe.ltp * 1.25).toFixed(2)), iv: r.pe.iv + 0.6 },
    })),
  };

  const neutralCandidates = optimizeOptionsStrategies({
    chain,
    nextExpiryChain,
    outlook: 'NEUTRAL',
    targetSpot: 24000,
    ivShiftPct: -1,
  });

  assert.ok(neutralCandidates.length >= 6);
  assert.ok(neutralCandidates.some((c) => c.archetype.includes('Calendar')));

  const topLegs = neutralCandidates[0].legs;
  const payoff = analyzeStrategyPayoff({
    legs: topLegs,
    spotPrice: chain.spotPrice,
    baseIvPct: chain.atmIvPct,
    strikeStep: chain.strikeStep,
  });
  const matrix = computeScenarioMatrixAndRepairs({
    legs: topLegs,
    chain,
    payoffAnalysis: payoff,
    horizon: 'MID',
  });

  assert.equal(matrix.rows.length, 5);
  assert.equal(matrix.rows[0].length, 5);

  const decay = computeStrategyDecayAndTouch({ legs: topLegs, chain, payoffAnalysis: payoff });
  assert.ok(decay.decayTimeline.length >= 2);
  assert.ok(decay.maxShortTouchProbPct > 0 && decay.maxShortTouchProbPct <= 100);

  const sized = computeRiskSizedLots({
    accountCapitalInr: 1_000_000,
    maxRiskPct: 2,
    payoffAnalysis: payoff,
  });
  assert.ok(sized.recommendedLots >= 1);

  const parity = computePutCallParityArbitrage(chain);
  assert.equal(parity.length, chain.rows.length);

  const snaps = recordDetailedChainSnapshot(chain, 1_700_000_050_000);
  const mig = computeSessionStrikeMigration(chain, snaps);
  assert.ok(mig.length > 0);

  const cockpit = computeExpiryCockpit(chain);
  assert.ok(cockpit.straddleLtp > 0);
  assert.ok(cockpit.dailyThetaDecayInr > 0);
});
