import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMarketRegime } from './marketRegimeEngine.ts';
import { computeMacroTransmission } from './macroTransmissionEngine.ts';
import {
  classifyWeinsteinStage,
  computeVolumeAtPrice,
  detectRsNewHighBeforePrice,
  scoreMtfConfluence,
} from './mtfStageEngine.ts';
import { evaluateFundamentalAlpha } from './fundamentalAlphaEngine.ts';
import { synthesizeFourPillars } from './crossPillarSynthesisEngine.ts';

test('marketRegimeEngine classifies bull, chop, and capitulation accurately', () => {
  assert.equal(classifyMarketRegime({ pctAbove50Dma: 76, pctAbove200Dma: 72, indiaVix: 13 }).regime, 'STRONG_BULL_TREND');
  assert.equal(classifyMarketRegime({ pctAbove50Dma: 45, pctAbove200Dma: 50, indiaVix: 14 }).regime, 'SIDEWAYS_CHOP');
  assert.equal(classifyMarketRegime({ pctAbove50Dma: 18, pctAbove200Dma: 22, indiaVix: 26 }).regime, 'CAPITULATION');
});

test('macroTransmissionEngine translates Nasdaq, Brent & USD/INR into Indian sector impacts', () => {
  const res = computeMacroTransmission([
    { key: 'NASDAQ', changePct: 1.8, level: 21500 },
    { key: 'USDINR', changePct: 0.4, level: 85.2 },
    { key: 'BRENT', changePct: -2.2, level: 72.1 },
  ]);
  assert.equal(res.tailwindSectors.includes('Information Technology'), true);
  assert.equal(res.tailwindSectors.includes('Paints & Chemicals'), true);
  assert.equal(res.openImpactBullets.length >= 3, true);
});

test('mtfStageEngine detects Stage 2, RS new high, VAP POC & MTF confluence', () => {
  const rising = Array.from({ length: 170 }, (_, i) => 100 + i * 0.8);
  assert.equal(classifyWeinsteinStage(rising).stage, 2);

  const bench = Array.from({ length: 70 }, (_, i) => 100 - i * 0.2);
  const stock = Array.from({ length: 70 }, (_, i) => (i === 69 ? 115 : i === 40 ? 120 : 100));
  assert.equal(detectRsNewHighBeforePrice(stock, bench, 60), true);

  const bars = Array.from({ length: 20 }, (_, i) => ({ close: 100 + (i % 5), volume: i % 5 === 2 ? 1000 : 100 }));
  const vap = computeVolumeAtPrice(bars, 10);
  assert.ok(vap);
  assert.ok(vap!.pocPrice >= 101 && vap!.pocPrice <= 103);

  assert.equal(scoreMtfConfluence(['BULL', 'BULL', 'BULL', 'BULL', 'NEUTRAL']).bias, 'STRONG_BULL');
});

test('fundamentalAlphaEngine & crossPillarSynthesisEngine compute honest scores', () => {
  const f = evaluateFundamentalAlpha({
    quarterlyPatYoYPct: 35,
    patCagr3yPct: 18,
    rocePct: 24,
    revCagr3yPct: 16,
    promoterPledgePct: 0,
    fcfPositive: true,
  });
  assert.equal(f.earningsAccelerationTag, 'ACCELERATING');
  assert.equal(f.compounderTag, 'COMPOUNDER');
  assert.ok(f.score >= 80);

  const trap = evaluateFundamentalAlpha({ fwdPe: 8, rocePct: 6, promoterPledgePct: 25, fcfPositive: false });
  assert.equal(trap.compounderTag, 'VALUE_TRAP');
  assert.ok(trap.redFlags.length >= 2);

  const syn = synthesizeFourPillars({ technicalScore: 85, fundamentalScore: 90, macroScore: 70, globalScore: 65 });
  assert.equal(syn.verdict, 'STRONG_BULLISH');
  assert.ok(syn.deskIntelligenceScore >= 78);
});
