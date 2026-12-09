import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyReverseDcfVerdict,
  computeFcfDcfEnterpriseValue,
  computeScenarioDcf,
  computeWaccTgrSensitivityGrid,
  runValuationWorkbench,
  solveReverseDcf,
} from './valuationEngine.ts';
import { buildSeedDataset } from '../../src/data/seedDataset.ts';

test('All 24 seeded Nifty 500 stocks include complete Forward Intelligence payloads', () => {
  const dataset = buildSeedDataset();
  assert.equal(dataset.stocks.length, 24);

  const verdicts = new Set<string>();
  const statuses = new Set<string>();
  const catalystCats = new Set<string>();

  for (const stock of dataset.stocks) {
    const fi = stock.forwardIntelligence;
    assert.ok(fi, `Missing forwardIntelligence for ${stock.ticker}`);
    assert.equal(fi.projections5y.length, 5, `${stock.ticker} should have 5Y FCF projections`);
    assert.ok(fi.guidanceRows.length >= 4, `${stock.ticker} should have >=4 guidance rows`);
    assert.ok(fi.catalysts.length >= 3, `${stock.ticker} should have >=3 forward catalysts`);
    assert.ok(fi.consensus.fy1Eps > 0 && fi.consensus.fy2Eps > 0, `${stock.ticker} valid EPS`);
    assert.ok(fi.consensus.consensusTargetPrice > 0, `${stock.ticker} valid consensus target`);

    verdicts.add(fi.reverseDcf.verdict);
    fi.guidanceRows.forEach((g) => statuses.add(g.deliveryStatus));
    fi.catalysts.forEach((c) => catalystCats.add(c.category));
  }

  assert.ok(statuses.has('BEAT'));
  assert.ok(statuses.has('ON TRACK'));
  assert.ok(statuses.has('DELAYED / MISSED'));
  assert.ok(catalystCats.has('Capex Commissioning'));
  assert.ok(catalystCats.has('PLI / Regulatory'));
  assert.ok(catalystCats.has('M&A / Demerger NCLT'));
  assert.ok(catalystCats.has('Anchor Lock-In'));
  assert.ok(catalystCats.has('Credit Rating Review'));
  assert.ok(verdicts.size >= 2, 'Universe should display varied Reverse DCF verdicts');
});

test('Scenario DCF maintains Bear < Base < Bull ordering and slider monotonicity', () => {
  const dataset = buildSeedDataset();
  const hindalco = dataset.stocks.find((s) => s.ticker === 'HINDALCO');
  assert.ok(hindalco?.forwardIntelligence);

  const f = hindalco.forwardIntelligence.fundamentals;
  const baseAssumptions = f.defaultAssumptions;
  const wb = runValuationWorkbench(f, hindalco.cmp, baseAssumptions);

  const [bear, base, bull] = wb.scenarios;
  assert.equal(bear.scenario, 'Bear');
  assert.equal(base.scenario, 'Base');
  assert.equal(bull.scenario, 'Bull');
  assert.ok(bear.fairValuePerShare < base.fairValuePerShare, 'Bear < Base');
  assert.ok(base.fairValuePerShare < bull.fairValuePerShare, 'Base < Bull');

  // Raising Revenue CAGR increases Base Fair Value
  const higherRev = computeScenarioDcf(f, hindalco.cmp, {
    ...baseAssumptions,
    revenueCagr5yPct: baseAssumptions.revenueCagr5yPct + 4,
  });
  assert.ok(higherRev.baseDetail.blendedFairValue > wb.blendedBaseFairValue);

  // Raising Target EBITDA Margin increases Base Fair Value
  const higherMargin = computeScenarioDcf(f, hindalco.cmp, {
    ...baseAssumptions,
    targetEbitdaMarginPct: baseAssumptions.targetEbitdaMarginPct + 3,
  });
  assert.ok(higherMargin.baseDetail.blendedFairValue > wb.blendedBaseFairValue);

  // Raising WACC lowers Base Fair Value
  const higherWacc = computeScenarioDcf(f, hindalco.cmp, {
    ...baseAssumptions,
    waccPct: baseAssumptions.waccPct + 1.5,
  });
  assert.ok(higherWacc.baseDetail.blendedFairValue < wb.blendedBaseFairValue);

  // Raising Exit Multiple increases Base Fair Value
  const higherExit = computeScenarioDcf(f, hindalco.cmp, {
    ...baseAssumptions,
    exitEvEbitdaMultiple: baseAssumptions.exitEvEbitdaMultiple + 3,
  });
  assert.ok(higherExit.baseDetail.blendedFairValue > wb.blendedBaseFairValue);
});

test('5x5 WACC vs TGR sensitivity grid is exact 5x5, matches Base at center, and monotonic', () => {
  const dataset = buildSeedDataset();
  const tcs = dataset.stocks.find((s) => s.ticker === 'TCS');
  assert.ok(tcs?.forwardIntelligence);

  const f = tcs.forwardIntelligence.fundamentals;
  const wb = runValuationWorkbench(f, tcs.cmp, f.defaultAssumptions);
  const matrix = computeWaccTgrSensitivityGrid(f, f.defaultAssumptions);

  assert.equal(matrix.waccSteps.length, 5);
  assert.equal(matrix.tgrSteps.length, 5);
  assert.equal(matrix.grid.length, 5);
  assert.equal(matrix.grid[0].length, 5);
  assert.equal(matrix.grid[2][2], wb.blendedBaseFairValue);

  // Increasing WACC (down rows) decreases fair value
  for (let c = 0; c < 5; c += 1) {
    assert.ok(matrix.grid[0][c] > matrix.grid[4][c], `Lower WACC > Higher WACC at col ${c}`);
  }
  // Increasing TGR (across cols) increases fair value
  for (let r = 0; r < 5; r += 1) {
    assert.ok(matrix.grid[r][4] > matrix.grid[r][0], `Higher TGR > Lower TGR at row ${r}`);
  }
});

test('Reverse DCF bisection solver round-trips accurately back to Market-Implied EV', () => {
  const dataset = buildSeedDataset();
  for (const ticker of ['HINDALCO', 'TCS', 'PERSISTENT', 'TATAMOTORS']) {
    const stock = dataset.stocks.find((s) => s.ticker === ticker);
    assert.ok(stock?.forwardIntelligence);
    const f = stock.forwardIntelligence.fundamentals;
    const rev = solveReverseDcf(
      f,
      stock.cmp,
      f.defaultAssumptions.waccPct,
      f.defaultAssumptions.terminalGrowthPct
    );

    const reconstructedEv = computeFcfDcfEnterpriseValue(
      rev.currentFcfCr,
      rev.implied5yFcfCagrPct,
      rev.waccPct,
      rev.terminalGrowthPct
    );
    const relErr = Math.abs(reconstructedEv - rev.marketImpliedEvCr) / rev.marketImpliedEvCr;
    assert.ok(
      relErr < 0.025,
      `${ticker}: Reverse DCF round-trip error ${(relErr * 100).toFixed(2)}% exceeded 2.5%`
    );
  }
});

test('Reverse DCF verdict classifier handles Underpricing Growth, Fairly Priced, and Priced for Perfection', () => {
  assert.equal(classifyReverseDcfVerdict(10.0, 14.0), 'Underpricing Growth');
  assert.equal(classifyReverseDcfVerdict(12.2, 12.5), 'Fairly Priced');
  assert.equal(classifyReverseDcfVerdict(18.5, 12.0), 'Priced for Perfection');
});
