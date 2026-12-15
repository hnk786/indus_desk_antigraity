import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateTechnoFundaGateForStock,
  evaluateTechnoFundaUniverse,
} from './technoFundaGateEngine.ts';
import type { StockRecord } from '../../src/types/market.ts';

function makeStock(overrides: Partial<StockRecord> = {}): StockRecord {
  return {
    ticker: 'QUALITY',
    docId: 'QUALITY',
    name: 'Quality Ltd',
    sector: 'Capital Goods',
    cmp: 500,
    change1dPct: 1.5,
    change5dPct: 3.2,
    change10dPct: 5.0,
    change1mPct: 8.0,
    change3mPct: 14.0,
    change6mPct: 22.0,
    change1yPct: 35.0,
    high52w: 520,
    low52w: 320,
    marketCapCr: 25000,
    trailingPe: 22,
    fwdPe: 19,
    pbRatio: 3.5,
    evEbitda: 14,
    earningsYieldPct: 4.5,
    roePct: 21,
    rocePct: 24,
    opmPct: 18,
    revGrowthPct: 16,
    revenueCagr3yPct: 18,
    revenueCagr5yPct: 15,
    patCagr3yPct: 22,
    epsGrowthPct: 20,
    epsRevisionTrendPct: 5,
    dividendYieldPct: 0.8,
    deliveryPct: 58,
    dma50: 460,
    dma200: 410,
    above50Dma: true,
    above200Dma: true,
    beta: 1.0,
    promoterHoldingPct: 55,
    promoterPledgePct: 0,
    fiiHoldingPct: 18,
    diiHoldingPct: 14,
    mfHoldingPct: 11,
    vGrade: 'B',
    gGrade: 'A',
    mGrade: 'A',
    vgmGrade: 'A',
    vgmScore: 86,
    vgmBreakdown: {} as StockRecord['vgmBreakdown'],
    forensics: {} as StockRecord['forensics'],
    piotroskiFScore: 7,
    beneishMScore: -2.4,
    beneishRiskFlag: 'CLEAN',
    forensicFlags: [],
    thesisSummary: 'Strong quality compounder',
    priceHistory: [],
    priceHistory12m: [],
    updatedAtIso: new Date().toISOString(),
    ...overrides,
  } as StockRecord;
}

test('rejects fundamental junk (weak VGM, Beneish high risk, high pledge, LAGGING sector)', () => {
  const junk = makeStock({
    ticker: 'JUNKCO',
    vgmGrade: 'D',
    vgmScore: 28,
    piotroskiFScore: 3,
    beneishRiskFlag: 'HIGH RISK',
    promoterPledgePct: 22,
  });

  const res = evaluateTechnoFundaGateForStock({
    stock: junk,
    preset: 'BALANCED_QUALITY',
    rrgQuadrant: 'LAGGING',
  });

  assert.equal(res.fundamentalPassed, false);
  assert.ok(res.fundamentalBlockers.length >= 4);
  assert.ok(res.fundamentalScore < 30);
});

test('accepts high-quality institutional leader in STRICT_INSTITUTIONAL preset', () => {
  const leader = makeStock({ ticker: 'BEL', vgmGrade: 'A', vgmScore: 90, piotroskiFScore: 8 });

  const res = evaluateTechnoFundaGateForStock({
    stock: leader,
    preset: 'STRICT_INSTITUTIONAL',
    rrgQuadrant: 'LEADING',
  });

  assert.equal(res.fundamentalPassed, true);
  assert.equal(res.fundamentalBlockers.length, 0);
  assert.ok(res.fundamentalScore >= 80);
});

test('strict preset blocks WEAKENING sector while balanced allows it', () => {
  const stock = makeStock({ ticker: 'TESTEQ', vgmGrade: 'B', vgmScore: 70 });

  const strictRes = evaluateTechnoFundaGateForStock({
    stock,
    preset: 'STRICT_INSTITUTIONAL',
    rrgQuadrant: 'WEAKENING',
  });
  const balancedRes = evaluateTechnoFundaGateForStock({
    stock,
    preset: 'BALANCED_QUALITY',
    rrgQuadrant: 'WEAKENING',
  });

  assert.equal(strictRes.fundamentalPassed, false);
  assert.equal(balancedRes.fundamentalPassed, true);
});

test('OFF preset passes all stocks for pure price-action mode', () => {
  const weak = makeStock({ ticker: 'WEAK', vgmGrade: 'F', vgmScore: 12, beneishRiskFlag: 'HIGH RISK' });
  const out = evaluateTechnoFundaUniverse({ stocks: [weak], preset: 'OFF' });
  assert.deepEqual(out.passedTickers, ['WEAK']);
});
