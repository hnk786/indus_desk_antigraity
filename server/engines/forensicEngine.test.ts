import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAltmanZScore,
  computeBeneishMScore,
  computeBfsiValuation,
  computeCashGovernanceChecks,
  computePiotroskiFScore,
  computeValuationBandStats,
  generateValuationBands60m,
  isBfsiStock,
  buildShareholding4Q,
} from './forensicEngine.ts';
import { buildSeedDataset } from '../../src/data/seedDataset.ts';

describe('Accounting Forensics & Earnings Quality Engine', () => {
  it('computes exact 8-variable Beneish M-Score and classifies HIGH RISK, GREY ZONE, and CLEAN zones', () => {
    const clean = computeBeneishMScore({
      dsri: 0.96,
      gmi: 0.98,
      aqi: 0.99,
      sgi: 1.07,
      depi: 1.0,
      sgai: 0.98,
      tata: -0.025,
      lvgi: 0.96,
    });
    assert.equal(clean.variables.length, 8);
    assert.equal(clean.zone, 'CLEAN');
    assert.ok(clean.score <= -2.22, `Expected <= -2.22, got ${clean.score}`);

    const grey = computeBeneishMScore({
      dsri: 1.18,
      gmi: 1.06,
      aqi: 1.1,
      sgi: 1.14,
      depi: 1.05,
      sgai: 1.01,
      tata: 0.032,
      lvgi: 1.02,
    });
    assert.equal(grey.zone, 'GREY ZONE');
    assert.ok(grey.score > -2.22 && grey.score <= -1.78, `Expected Grey Zone, got ${grey.score}`);

    const highRisk = computeBeneishMScore({
      dsri: 1.32,
      gmi: 1.18,
      aqi: 1.24,
      sgi: 1.26,
      depi: 1.15,
      sgai: 0.95,
      tata: 0.085,
      lvgi: 1.12,
    });
    assert.equal(highRisk.zone, 'HIGH RISK');
    assert.ok(highRisk.score > -1.78, `Expected > -1.78, got ${highRisk.score}`);
    assert.ok(highRisk.flaggedCount >= 4);
  });

  it('computes deterministic 9-signal Piotroski F-Score across all 3 fundamental pillars', () => {
    const strong = computePiotroskiFScore({
      roaPct: 18.5,
      cfoCr: 14500,
      priorRoaPct: 17.2,
      patCr: 11200,
      leverageCurrent: 0.05,
      leveragePrior: 0.08,
      currentRatioCurrent: 2.4,
      currentRatioPrior: 2.1,
      sharesIssuedYoY: false,
      grossMarginCurrentPct: 42.0,
      grossMarginPriorPct: 40.5,
      assetTurnoverCurrent: 1.35,
      assetTurnoverPrior: 1.28,
    });
    assert.equal(strong.score, 9);
    assert.equal(strong.maxScore, 9);
    assert.equal(strong.strengthLabel, 'Strong (7–9)');
    assert.equal(strong.signals.length, 9);
    assert.equal(strong.signals.filter((s) => s.group === 'Profitability' && s.passed).length, 4);
    assert.equal(strong.signals.filter((s) => s.group === 'Leverage & Liquidity' && s.passed).length, 3);
    assert.equal(strong.signals.filter((s) => s.group === 'Operating Efficiency' && s.passed).length, 2);

    const weak = computePiotroskiFScore({
      roaPct: -2.0,
      cfoCr: -350,
      priorRoaPct: 3.1,
      patCr: 120,
      leverageCurrent: 0.42,
      leveragePrior: 0.31,
      currentRatioCurrent: 0.92,
      currentRatioPrior: 1.15,
      sharesIssuedYoY: true,
      grossMarginCurrentPct: 18.0,
      grossMarginPriorPct: 22.0,
      assetTurnoverCurrent: 0.72,
      assetTurnoverPrior: 0.85,
    });
    assert.equal(weak.score, 0);
    assert.equal(weak.strengthLabel, 'Weak (0–3)');
  });

  it('computes Altman Z-Score distress gauge boundaries (Safe > 2.99, Grey 1.81-2.99, Distress < 1.81)', () => {
    const safe = computeAltmanZScore({
      x1WorkingCapitalToAssets: 0.34,
      x2RetainedEarningsToAssets: 0.48,
      x3EbitToAssets: 0.28,
      x4MarketCapToLiabilities: 6.5,
      x5SalesToAssets: 1.2,
    });
    assert.equal(safe.zone, 'Safe');
    assert.ok(safe.score > 2.99);

    const grey = computeAltmanZScore({
      x1WorkingCapitalToAssets: 0.12,
      x2RetainedEarningsToAssets: 0.22,
      x3EbitToAssets: 0.14,
      x4MarketCapToLiabilities: 1.15,
      x5SalesToAssets: 0.75,
    });
    assert.equal(grey.zone, 'Grey');
    assert.ok(grey.score >= 1.81 && grey.score <= 2.99, `Expected Grey 1.81-2.99, got ${grey.score}`);

    const distress = computeAltmanZScore({
      x1WorkingCapitalToAssets: 0.02,
      x2RetainedEarningsToAssets: 0.06,
      x3EbitToAssets: 0.07,
      x4MarketCapToLiabilities: 0.52,
      x5SalesToAssets: 0.48,
    });
    assert.equal(distress.zone, 'Distress');
    assert.ok(distress.score < 1.81);
  });

  it('flags Cash Conversion (<70%), Receivable Days (+15d), Contingent Liab (>20% NW), and Pledge (>15%)', () => {
    const checks = computeCashGovernanceChecks({
      cfoToEbitda3yPct: 64.5,
      receivableDaysCurrent: 92,
      receivableDaysPrior: 72,
      contingentLiabilitiesPctNetWorth: 24.8,
      promoterPledgePct: 38.2,
    });
    assert.equal(checks.cfoFlagged, true);
    assert.equal(checks.receivableDaysDelta, 20);
    assert.equal(checks.receivableFlagged, true);
    assert.equal(checks.contingentFlagged, true);
    assert.equal(checks.pledgeFlagged, true);

    const clean = computeCashGovernanceChecks({
      cfoToEbitda3yPct: 92.1,
      receivableDaysCurrent: 64,
      receivableDaysPrior: 66,
      contingentLiabilitiesPctNetWorth: 4.5,
      promoterPledgePct: 0,
    });
    assert.equal(clean.cfoFlagged, false);
    assert.equal(clean.receivableFlagged, false);
    assert.equal(clean.contingentFlagged, false);
    assert.equal(clean.pledgeFlagged, false);
  });
});

describe('BFSI Polymorphic Switch, Valuation Bands & 4Q Shareholding Integration', () => {
  const dataset = buildSeedDataset('2026-11-26T09:15:00.000Z');

  it('attaches forensic profiles to all 24 Nifty 500 stocks and enforces BFSI polymorphic separation', () => {
    assert.equal(dataset.stocks.length, 24);
    const bfsiStocks = dataset.stocks.filter((s) => isBfsiStock(s));
    const nonBfsiStocks = dataset.stocks.filter((s) => !isBfsiStock(s));

    assert.equal(bfsiStocks.length, 4);
    assert.deepEqual(
      bfsiStocks.map((s) => s.ticker).sort(),
      ['BAJFINANCE', 'HDFCBANK', 'ICICIBANK', 'SBIN']
    );
    assert.equal(nonBfsiStocks.length, 20);

    for (const bank of bfsiStocks) {
      const fp = bank.forensicProfile;
      assert.ok(fp, `Missing forensicProfile on ${bank.ticker}`);
      assert.equal(fp.isBfsi, true);
      assert.equal(fp.beneish, null, `BFSI stock ${bank.ticker} must not use Beneish M-Score`);
      assert.equal(fp.piotroski, null);
      assert.equal(fp.altman, null);
      assert.ok(fp.bfsiMetrics, `BFSI stock ${bank.ticker} must have banking metrics`);
      assert.ok(fp.bfsiValuation, `BFSI stock ${bank.ticker} must have P/B-RoE & Excess Return valuation`);
      assert.ok(fp.bfsiMetrics.nimPct > 2.5);
      assert.ok(fp.bfsiMetrics.pcrPct >= 50);
      assert.ok(fp.bfsiMetrics.carPct >= 14);
      assert.equal(fp.bfsiValuation.peerComparison.length, 4);
    }

    for (const corp of nonBfsiStocks) {
      const fp = corp.forensicProfile;
      assert.ok(fp, `Missing forensicProfile on ${corp.ticker}`);
      assert.equal(fp.isBfsi, false);
      assert.ok(fp.beneish, `Non-BFSI ${corp.ticker} must have Beneish M-Score`);
      assert.ok(fp.piotroski, `Non-BFSI ${corp.ticker} must have Piotroski F-Score`);
      assert.ok(fp.altman, `Non-BFSI ${corp.ticker} must have Altman Z-Score`);
      assert.equal(fp.bfsiMetrics, null);
      assert.equal(fp.bfsiValuation, null);
    }

    const vedl = dataset.stocks.find((s) => s.ticker === 'VEDL')!;
    assert.equal(vedl.forensicProfile?.beneish?.zone, 'HIGH RISK');
    assert.equal(vedl.forensicProfile?.cashGovernance.pledgeFlagged, true);
    assert.ok((vedl.forensicProfile?.activeRedFlags.length ?? 0) >= 3);

    const tcs = dataset.stocks.find((s) => s.ticker === 'TCS')!;
    assert.equal(tcs.forensicProfile?.beneish?.zone, 'CLEAN');
    assert.equal(tcs.forensicProfile?.altman?.zone, 'Safe');
    assert.equal(tcs.forensicProfile?.activeRedFlags.length, 0);

    assert.ok(
      dataset.alerts.some((a) => a.category === 'FORENSIC' && a.trigger.includes('M-Score')),
      'Expected Beneish M-Score alert in Morning Desk Briefing feed'
    );
  });

  it('recomputes BFSI Excess Return & P/B-RoE valuation monotonically when RoE or Ke sliders change', () => {
    const icici = dataset.stocks.find((s) => s.ticker === 'ICICIBANK')!;
    const metrics = icici.forensicProfile!.bfsiMetrics!;
    const base = computeBfsiValuation(icici, metrics, dataset.stocks);
    const higherRoe = computeBfsiValuation(icici, metrics, dataset.stocks, {
      sustainableRoePct: metrics.sustainableRoePct + 2.0,
    });
    const higherKe = computeBfsiValuation(icici, metrics, dataset.stocks, {
      costOfEquityPct: base.costOfEquityPct + 1.5,
    });

    assert.ok(
      higherRoe.excessReturnFairValue > base.excessReturnFairValue,
      'Higher Sustainable RoE must increase Excess Return intrinsic value'
    );
    assert.ok(
      higherKe.excessReturnFairValue < base.excessReturnFairValue,
      'Higher Cost of Equity (Ke) must reduce Excess Return intrinsic value'
    );
    assert.ok(base.regressionSlope > 0, 'P/B vs RoE OLS regression slope must be positive');
  });

  it('generates 60-month Valuation Bands (±1σ/±2σ) and 4Q Shareholding for every stock', () => {
    for (const stock of dataset.stocks) {
      const bands = generateValuationBands60m(stock);
      assert.equal(bands.length, 60, `Expected 60 monthly points for ${stock.ticker}`);
      const peStats = computeValuationBandStats(bands, 'PE');
      const pbStats = computeValuationBandStats(bands, 'PB');
      assert.ok(peStats.plus2Sd > peStats.plus1Sd && peStats.plus1Sd > peStats.mean);
      assert.ok(peStats.mean > peStats.minus1Sd && peStats.minus1Sd > peStats.minus2Sd);
      assert.ok(pbStats.plus2Sd > pbStats.plus1Sd && pbStats.plus1Sd > pbStats.mean);

      const sh = buildShareholding4Q(stock);
      assert.equal(sh.quarters.length, 4);
      for (const q of sh.quarters) {
        const total = q.promoterPct + q.fiiPct + q.diiPct + q.publicPct;
        assert.ok(Math.abs(total - 100) <= 0.25, `Shareholding must sum to ~100% for ${stock.ticker}, got ${total}`);
      }
    }
  });
});
