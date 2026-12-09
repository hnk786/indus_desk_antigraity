import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyHoldingAction,
  computeCategoryAverages,
  computeFundOverlapComparison,
  computeHistoricalSipXirr,
  computeInvertedStockMfOwnership,
  computeMutualFundStarRatings,
  computePairwiseWeightedOverlap,
  computePortfolioTracker4M,
  computeRollingReturns,
  evaluateRatingEligibility,
  percentileToStarRating,
  solveXirrPct,
} from './mfEngine';
import { buildSeedDataset } from '../../src/data/seedDataset';
import type { MutualFundScheme } from '../../src/types/market';

describe('Mutual Fund Deterministic 1-5 Star Rating Engine', () => {
  it('maps exact bell-curve percentile thresholds (10% / 22.5% / 35% / 22.5% / 10%)', () => {
    assert.equal(percentileToStarRating(100), 5);
    assert.equal(percentileToStarRating(90), 5);
    assert.equal(percentileToStarRating(89.9), 4);
    assert.equal(percentileToStarRating(67.5), 4);
    assert.equal(percentileToStarRating(67.4), 3);
    assert.equal(percentileToStarRating(32.5), 3);
    assert.equal(percentileToStarRating(32.4), 2);
    assert.equal(percentileToStarRating(10), 2);
    assert.equal(percentileToStarRating(9.9), 1);
    assert.equal(percentileToStarRating(0), 1);
  });

  it('automatically marks funds with AUM < INR 100 Cr or track record < 3 years as Unrated', () => {
    const lowAum = evaluateRatingEligibility({ aumCr: 84, trackRecordYears: 5 });
    assert.equal(lowAum.eligible, false);
    assert.ok(lowAum.reason?.includes('100 Cr'));

    const shortTrack = evaluateRatingEligibility({ aumCr: 2500, trackRecordYears: 2.4 });
    assert.equal(shortTrack.eligible, false);
    assert.ok(shortTrack.reason?.includes('3 years'));

    const valid = evaluateRatingEligibility({ aumCr: 100, trackRecordYears: 3 });
    assert.equal(valid.eligible, true);
  });

  it('assigns deterministic 1-5 star ratings across 15 realistic Indian Direct-Growth seed schemes', () => {
    const ds = buildSeedDataset();
    assert.equal(ds.mutualFunds.length, 15);

    const categories = new Set(ds.mutualFunds.map((m) => m.category));
    for (const expected of [
      'Large Cap',
      'Flexi Cap',
      'Mid Cap',
      'Small Cap',
      'ELSS',
      'Corporate Bond',
      'Liquid',
      'Index/ETF',
    ] as const) {
      assert.ok(categories.has(expected), `Missing category ${expected}`);
    }

    for (const mf of ds.mutualFunds) {
      assert.equal(mf.plan, 'Direct Growth');
      assert.equal(mf.navHistory60m.length, 60, `${mf.schemeCode} must have 60 monthly NAV points`);
      assert.equal(mf.ratingStatus, 'RATED');
      assert.ok(mf.starRating !== null && mf.starRating >= 1 && mf.starRating <= 5);
    }

    // Inject an ineligible fund (AUM 65 Cr, 1.8Y track) and verify it is marked Unrated without breaking peers
    const unratedCandidate: MutualFundScheme = {
      ...ds.mutualFunds[0],
      schemeCode: 'NEW_NFO_SMALL',
      schemeName: 'Sample New NFO Fund',
      aumCr: 65,
      trackRecordYears: 1.8,
    };
    const rerated = computeMutualFundStarRatings([...ds.mutualFunds, unratedCandidate]);
    const found = rerated.find((s) => s.schemeCode === 'NEW_NFO_SMALL');
    assert.ok(found);
    assert.equal(found.ratingStatus, 'UNRATED');
    assert.equal(found.starRating, null);
    assert.equal(found.categoryPercentile, null);
  });

  it('computes accurate category return averages for Point-to-Point comparison', () => {
    const ds = buildSeedDataset();
    const avgs = computeCategoryAverages(ds.mutualFunds);
    assert.ok(avgs['Large Cap']);
    assert.equal(avgs['Large Cap'].count, 3);
    assert.ok(avgs['Corporate Bond']);
    assert.equal(avgs['Corporate Bond'].count, 2);
  });
});

describe('Rolling Returns & Historical Monthly SIP XIRR Engine', () => {
  it('computes 1Y, 3Y, and 5Y rolling returns for 3 funds vs benchmark with valid distribution stats', () => {
    const ds = buildSeedDataset();
    const codes = ['PPFAS_FLEXI', 'HDFC_MIDCAP', 'NIPPON_SMALLCAP'];

    for (const windowYears of [1, 3, 5] as const) {
      const res = computeRollingReturns(ds.mutualFunds, codes, windowYears);
      assert.equal(res.windowYears, windowYears);
      assert.ok(res.series.length >= 24, `Expected >=24 rolling observations for ${windowYears}Y`);
      assert.equal(res.summaries.length, 4); // 3 funds + 1 benchmark

      for (const row of res.summaries) {
        assert.ok(row.minPct <= row.avgPct + 0.1);
        assert.ok(row.avgPct <= row.maxPct + 0.1);
        assert.ok(row.pctAbove15 <= row.pctAbove12 + 0.01);
        assert.ok(row.pctAbove12 >= 0 && row.pctAbove12 <= 100);
      }
    }
  });

  it('solves exact annualized XIRR on deterministic cashflows', () => {
    // 1000 invested at day 0 returning 1120 at day 365 -> exactly 12.00% XIRR
    const xirr = solveXirrPct([
      { amount: -1000, dayOffset: 0 },
      { amount: 1120, dayOffset: 365 },
    ]);
    assert.ok(Math.abs(xirr - 12.0) < 0.05, `Expected ~12%, got ${xirr}`);
  });

  it('computes Historical Monthly SIP XIRR with and without Annual Step-Up %', () => {
    const ds = buildSeedDataset();
    const ppfas = ds.mutualFunds.find((m) => m.schemeCode === 'PPFAS_FLEXI')!;

    const flat = computeHistoricalSipXirr(ppfas, 25000, 5, 0);
    assert.equal(flat.totalInvested, 25000 * 60);
    assert.equal(flat.absoluteGain, flat.currentCorpus - flat.totalInvested);
    assert.ok(flat.currentCorpus > flat.totalInvested);
    assert.ok(flat.xirrPct > 8 && flat.xirrPct < 45, `Unexpected flat XIRR: ${flat.xirrPct}`);
    assert.ok(flat.timeline.length >= 12);

    const stepUp = computeHistoricalSipXirr(ppfas, 25000, 5, 10);
    assert.ok(stepUp.totalInvested > flat.totalInvested);
    assert.ok(stepUp.currentCorpus > flat.currentCorpus);
    assert.equal(stepUp.absoluteGain, stepUp.currentCorpus - stepUp.totalInvested);
    assert.ok(stepUp.xirrPct > 8 && stepUp.xirrPct < 45, `Unexpected step-up XIRR: ${stepUp.xirrPct}`);
  });
});

describe('Institutional MF Ownership Engines (4M Tracker, Reverse Stock Ownership & Overlap Matrix)', () => {
  it('classifies monthly holding actions accurately across all 5 tags', () => {
    assert.equal(classifyHoldingAction(0, 150000), 'NEW_ENTRY');
    assert.equal(classifyHoldingAction(200000, 0), 'COMPLETE_EXIT');
    assert.equal(classifyHoldingAction(100000, 108000), 'INCREASED');
    assert.equal(classifyHoldingAction(100000, 92000), 'REDUCED');
    assert.equal(classifyHoldingAction(100000, 100200), 'UNCHANGED');
  });

  it('computes 4-Month Portfolio Tracker diffs, action counts, sector shifts & cash/debt series across all 15 funds', () => {
    const ds = buildSeedDataset();
    const validTickers = new Set(ds.stocks.map((s) => s.ticker));

    for (const scheme of ds.mutualFunds) {
      const tracker = computePortfolioTracker4M(scheme);
      assert.equal(tracker.disclosureMonths.length, 4);
      assert.equal(tracker.monthlyAllocations.length, 4);

      const summedCounts =
        tracker.actionCounts.NEW_ENTRY +
        tracker.actionCounts.INCREASED +
        tracker.actionCounts.REDUCED +
        tracker.actionCounts.COMPLETE_EXIT +
        tracker.actionCounts.UNCHANGED;
      assert.equal(summedCounts, tracker.actionCounts.all);

      if (scheme.assetClass === 'Debt') {
        assert.equal(tracker.holdings.length, 0);
        assert.equal(tracker.monthlyAllocations[3].cashDebtPct, 100);
      } else {
        assert.ok(tracker.holdings.length >= 7, `${scheme.schemeCode} should track >=7 equity holdings`);
        assert.ok(tracker.sectorShifts.length >= 2);
        for (const h of tracker.holdings) {
          assert.ok(validTickers.has(h.ticker), `${h.ticker} must map to a seeded Nifty 500 stock`);
          assert.equal(h.months.length, 4);
        }
      }
    }

    // Verify PPFAS Flexi Cap exhibits realistic NEW_ENTRY, INCREASED, REDUCED & COMPLETE_EXIT moves
    const ppfas = ds.mutualFunds.find((m) => m.schemeCode === 'PPFAS_FLEXI')!;
    const ppfasTracker = computePortfolioTracker4M(ppfas);
    assert.ok(ppfasTracker.actionCounts.NEW_ENTRY >= 1);
    assert.ok(ppfasTracker.actionCounts.INCREASED >= 1);
    assert.ok(ppfasTracker.actionCounts.REDUCED >= 1);
    assert.ok(ppfasTracker.actionCounts.COMPLETE_EXIT >= 1);
  });

  it('computes inverted stock_mf_ownership records with free-float %, exact total shares & 4M trend', () => {
    const ds = buildSeedDataset();
    const inverted = computeInvertedStockMfOwnership(ds.stocks, ds.mutualFunds);
    assert.equal(Object.keys(inverted).length, ds.stocks.length);

    const hdfc = inverted['HDFCBANK'];
    assert.ok(hdfc);
    assert.ok(hdfc.schemeCount >= 4, 'HDFCBANK should be held by multiple schemes');
    assert.ok(hdfc.amcCount >= 3);
    assert.equal(hdfc.trend4m.length, 4);
    assert.ok(hdfc.freeFloatPctOwnedByMfs > 0 && hdfc.freeFloatPctOwnedByMfs <= 100);

    const activeSharesSum = hdfc.holders
      .filter((h) => h.sharesHeld > 0)
      .reduce((acc, h) => acc + h.sharesHeld, 0);
    assert.equal(hdfc.totalMfShares, activeSharesSum);
    assert.equal(hdfc.trend4m[3].totalShares, activeSharesSum);

    const prevSharesSum = hdfc.holders.reduce((acc, h) => acc + h.prevSharesHeld, 0);
    assert.equal(hdfc.net1mShareDelta, activeSharesSum - prevSharesSum);
  });

  it('computes exact pairwise weighted overlap sum(min(wA, wB)) and 2-to-5 fund comparison matrix', () => {
    const ds = buildSeedDataset();
    const base = ds.mutualFunds[0];

    // Synthetic exact check: A holds TCS 10%, INFY 6%, HDFCBANK 4%; B holds TCS 7%, INFY 9%, RELIANCE 5%
    // Exact overlap = min(10, 7) + min(6, 9) = 7 + 6 = 13.0% across 2 shared stocks
    const makeSynthetic = (code: string, weights: Array<[string, number]>): MutualFundScheme => ({
      ...base,
      schemeCode: code,
      holdings4m: weights.map(([ticker, wt]) => ({
        ticker,
        companyName: ticker,
        sector: 'IT',
        actionTag: 'UNCHANGED',
        change1mShares: 0,
        change3mShares: 0,
        change1mSharesPct: 0,
        change3mSharesPct: 0,
        months: [
          { month: 'Aug 26', weightPct: wt, shares: 1000 },
          { month: 'Sep 26', weightPct: wt, shares: 1000 },
          { month: 'Oct 26', weightPct: wt, shares: 1000 },
          { month: 'Nov 26', weightPct: wt, shares: 1000 },
        ],
      })),
    });

    const fundA = makeSynthetic('SYN_A', [
      ['TCS', 10],
      ['INFY', 6],
      ['HDFCBANK', 4],
    ]);
    const fundB = makeSynthetic('SYN_B', [
      ['TCS', 7],
      ['INFY', 9],
      ['RELIANCE', 5],
    ]);

    const ab = computePairwiseWeightedOverlap(fundA, fundB);
    const ba = computePairwiseWeightedOverlap(fundB, fundA);
    assert.equal(ab.overlapPct, 13.0);
    assert.equal(ab.sharedStockCount, 2);
    assert.equal(ba.overlapPct, ab.overlapPct);

    const selfOverlap = computePairwiseWeightedOverlap(fundA, fundA);
    assert.equal(selfOverlap.overlapPct, 100.0);

    // Real 4-fund comparison matrix check (4 x 4 = 16 cells)
    const cmp = computeFundOverlapComparison(ds.mutualFunds, [
      'PPFAS_FLEXI',
      'HDFC_FLEXI',
      'ICICI_BLUECHIP',
      'MIRAE_LARGECAP',
    ]);
    assert.equal(cmp.schemes.length, 4);
    assert.equal(cmp.matrix.length, 16);
    assert.equal(cmp.sectorComparison.length, 6);
    assert.ok(cmp.overlappingStocks.some((r) => r.heldByCount >= 3));
  });
});
