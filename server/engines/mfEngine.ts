import type {
  CategoryReturnAverage,
  FundOverlapComparisonResult,
  HoldingActionTag,
  MfHolding4MRecord,
  MutualFundCategory,
  MutualFundScheme,
  NavHistoryPoint,
  OverlappingStockRow,
  PairwiseOverlapCell,
  PortfolioTracker4MResult,
  PortfolioTrackerSectorShift,
  RollingReturnsResult,
  RollingReturnSeriesPoint,
  RollingReturnSummaryRow,
  SectorName,
  SipTimelinePoint,
  SipXirrResult,
  StockMfHolderDetail,
  StockMfOwnership,
  StockMfTrendPoint,
  StockRecord,
} from "../../src/types/market.ts";

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Deterministic RupeeVest / Morningstar bell-curve star mapping:
 *  - Top 10% (>= 90th pct)     -> 5-Star
 *  - Next 22.5% (67.5 - <90)   -> 4-Star
 *  - Middle 35% (32.5 - <67.5) -> 3-Star
 *  - Next 22.5% (10 - <32.5)   -> 2-Star
 *  - Bottom 10% (< 10)         -> 1-Star
 */
export function percentileToStarRating(percentile: number): 1 | 2 | 3 | 4 | 5 {
  if (percentile >= 90) return 5;
  if (percentile >= 67.5) return 4;
  if (percentile >= 32.5) return 3;
  if (percentile >= 10) return 2;
  return 1;
}

/**
 * Deterministic peer-relative percentile (0..100) where higher = better.
 * When `higherIsBetter === false` (e.g., Expense Ratio TER %), lower values score higher.
 */
export function computeMfPeerPercentile(
  value: number,
  peerValues: number[],
  higherIsBetter: boolean
): number {
  const valid = peerValues.filter((v) => Number.isFinite(v));
  if (valid.length <= 1 || !Number.isFinite(value)) return 50;

  let strictlyWorse = 0;
  let equalCount = 0;
  for (const pv of valid) {
    if (Math.abs(pv - value) < 1e-9) {
      equalCount += 1;
    } else if (higherIsBetter ? pv < value : pv > value) {
      strictlyWorse += 1;
    }
  }
  const rankPosition = strictlyWorse + 0.5 * Math.max(0, equalCount - 1);
  return round1((rankPosition / (valid.length - 1)) * 100);
}

/**
 * Eligibility check for deterministic 1-5 Star rating:
 * Schemes with AUM < INR 100 Cr or track record < 3 years are automatically marked 'Unrated'.
 */
export function evaluateRatingEligibility(
  scheme: Pick<MutualFundScheme, 'aumCr' | 'trackRecordYears'>
): { eligible: boolean; reason?: string } {
  const reasons: string[] = [];
  if (scheme.aumCr < 100) {
    reasons.push('AUM < ₹100 Cr');
  }
  if (scheme.trackRecordYears < 3) {
    reasons.push('Track record < 3 years');
  }
  if (reasons.length > 0) {
    return { eligible: false, reason: reasons.join(' & ') };
  }
  return { eligible: true };
}

/**
 * Deterministic 1-5 Star Mutual Fund Rating Engine.
 * Computes intra-category risk-adjusted composite scores across Equity, Debt, Hybrid, and ETF
 * schemes using:
 *   - 3Y CAGR (25%)
 *   - 5Y CAGR (20%)
 *   - Sharpe Ratio (20%)
 *   - Sortino Ratio (15%)
 *   - Jensen's Alpha (10%)
 *   - Low Expense Ratio TER % (10%, inverted)
 * Maps intra-category percentiles onto the exact 10% / 22.5% / 35% / 22.5% / 10% bell curve.
 */
export function computeMutualFundStarRatings(schemes: MutualFundScheme[]): MutualFundScheme[] {
  // Partition eligible vs unrated schemes
  const eligibleMap = new Map<string, boolean>();
  const unratedReasons = new Map<string, string>();
  for (const s of schemes) {
    const check = evaluateRatingEligibility(s);
    eligibleMap.set(s.schemeCode, check.eligible);
    if (!check.eligible && check.reason) {
      unratedReasons.set(s.schemeCode, check.reason);
    }
  }

  const eligibleSchemes = schemes.filter((s) => eligibleMap.get(s.schemeCode));

  // Group eligible schemes by category; if a category has < 2 eligible peers, group by assetClass
  const byCategory = new Map<string, MutualFundScheme[]>();
  const byAssetClass = new Map<string, MutualFundScheme[]>();
  for (const s of eligibleSchemes) {
    const catList = byCategory.get(s.category) ?? [];
    catList.push(s);
    byCategory.set(s.category, catList);

    const acList = byAssetClass.get(s.assetClass) ?? [];
    acList.push(s);
    byAssetClass.set(s.assetClass, acList);
  }

  const rawCompositeByCode = new Map<string, number>();
  const peerGroupByCode = new Map<string, MutualFundScheme[]>();

  for (const s of eligibleSchemes) {
    const catPeers = byCategory.get(s.category) ?? [];
    const peers =
      catPeers.length >= 2
        ? catPeers
        : (byAssetClass.get(s.assetClass)?.length ?? 0) >= 2
        ? byAssetClass.get(s.assetClass)!
        : eligibleSchemes;
    peerGroupByCode.set(s.schemeCode, peers);

    const p3y = computeMfPeerPercentile(s.return3yPct, peers.map((p) => p.return3yPct), true);
    const p5y = computeMfPeerPercentile(s.return5yPct, peers.map((p) => p.return5yPct), true);
    const pSharpe = computeMfPeerPercentile(s.sharpe, peers.map((p) => p.sharpe), true);
    const pSortino = computeMfPeerPercentile(s.sortino, peers.map((p) => p.sortino), true);
    const pAlpha = computeMfPeerPercentile(s.alpha, peers.map((p) => p.alpha), true);
    const pTer = computeMfPeerPercentile(s.expenseRatio, peers.map((p) => p.expenseRatio), false);

    // Weighted composite: 25% 3Y CAGR, 20% 5Y CAGR, 20% Sharpe, 15% Sortino, 10% Alpha, 10% Low TER
    const rawComposite =
      0.25 * p3y + 0.2 * p5y + 0.2 * pSharpe + 0.15 * pSortino + 0.1 * pAlpha + 0.1 * pTer;
    rawCompositeByCode.set(s.schemeCode, round2(rawComposite));
  }

  // Re-rank composite scores within each peer group onto 0..100 percentile to apply bell curve
  const finalPctByCode = new Map<string, number>();
  for (const s of eligibleSchemes) {
    const peers = peerGroupByCode.get(s.schemeCode) ?? [s];
    const myScore = rawCompositeByCode.get(s.schemeCode) ?? 50;
    const peerScores = peers.map((p) => rawCompositeByCode.get(p.schemeCode) ?? 50);

    if (peers.length >= 5) {
      finalPctByCode.set(s.schemeCode, computeMfPeerPercentile(myScore, peerScores, true));
    } else {
      // For small categories (N < 5), compute risk-adjusted percentile across the full asset class
      // (Equity / Debt / Hybrid / ETF) and blend with intra-category midpoint rank so strong #2 funds
      // in a 2-scheme category are not artificially pinned to 0th percentile.
      const acPeers = byAssetClass.get(s.assetClass) ?? eligibleSchemes;
      const acPool = acPeers.length >= 3 ? acPeers : eligibleSchemes;
      const acP3y = computeMfPeerPercentile(s.return3yPct, acPool.map((p) => p.return3yPct), true);
      const acP5y = computeMfPeerPercentile(s.return5yPct, acPool.map((p) => p.return5yPct), true);
      const acPSharpe = computeMfPeerPercentile(s.sharpe, acPool.map((p) => p.sharpe), true);
      const acPSortino = computeMfPeerPercentile(s.sortino, acPool.map((p) => p.sortino), true);
      const acPAlpha = computeMfPeerPercentile(s.alpha, acPool.map((p) => p.alpha), true);
      const acPTer = computeMfPeerPercentile(s.expenseRatio, acPool.map((p) => p.expenseRatio), false);
      const acComposite =
        0.25 * acP3y +
        0.2 * acP5y +
        0.2 * acPSharpe +
        0.15 * acPSortino +
        0.1 * acPAlpha +
        0.1 * acPTer;

      // Midpoint intra-category percentile (e.g., for N=2: 75% vs 25% instead of 100% vs 0%)
      let strictlyWorse = 0;
      let equalCount = 0;
      for (const ps of peerScores) {
        if (Math.abs(ps - myScore) < 1e-9) equalCount += 1;
        else if (ps < myScore) strictlyWorse += 1;
      }
      const midpointIntraPct = round1(((strictlyWorse + 0.5 * equalCount) / peers.length) * 100);
      const blendedComposite = round2(0.7 * acComposite + 0.3 * midpointIntraPct);
      rawCompositeByCode.set(s.schemeCode, blendedComposite);
      finalPctByCode.set(s.schemeCode, blendedComposite);
    }
  }

  // Re-normalize small-group blended scores across each asset class so bell-curve tiers span 1★..5★ cleanly
  for (const [, acList] of byAssetClass.entries()) {
    const smallCatMembers = acList.filter((s) => (peerGroupByCode.get(s.schemeCode)?.length ?? 0) < 5);
    if (smallCatMembers.length >= 4) {
      const scores = smallCatMembers.map((m) => finalPctByCode.get(m.schemeCode) ?? 50);
      for (const m of smallCatMembers) {
        const myVal = finalPctByCode.get(m.schemeCode) ?? 50;
        finalPctByCode.set(m.schemeCode, computeMfPeerPercentile(myVal, scores, true));
      }
    }
  }

  return schemes.map((s) => {
    if (!eligibleMap.get(s.schemeCode)) {
      return {
        ...s,
        starRating: null,
        ratingStatus: 'UNRATED',
        unratedReason: unratedReasons.get(s.schemeCode) ?? 'Ineligible for rating',
        categoryPercentile: null,
        rupeeVestScore: 0,
      };
    }

    const pct = finalPctByCode.get(s.schemeCode) ?? 50;
    const starRating = percentileToStarRating(pct);
    const rupeeVestScore = Math.max(10, Math.min(99, Math.round(rawCompositeByCode.get(s.schemeCode) ?? pct)));

    return {
      ...s,
      starRating,
      ratingStatus: 'RATED',
      unratedReason: undefined,
      categoryPercentile: pct,
      rupeeVestScore,
    };
  });
}

/**
 * Computes Category Averages for Point-to-Point Return comparison columns.
 */
export function computeCategoryAverages(
  schemes: MutualFundScheme[]
): Record<string, CategoryReturnAverage> {
  const buckets = new Map<MutualFundCategory, MutualFundScheme[]>();
  for (const s of schemes) {
    const arr = buckets.get(s.category) ?? [];
    arr.push(s);
    buckets.set(s.category, arr);
  }

  const out: Record<string, CategoryReturnAverage> = {};
  for (const [category, list] of buckets.entries()) {
    const avg = (fn: (s: MutualFundScheme) => number) =>
      round1(list.reduce((acc, item) => acc + fn(item), 0) / Math.max(1, list.length));
    const with10y = list.filter((s) => typeof s.return10yPct === 'number');
    const avg10y =
      with10y.length > 0
        ? round1(with10y.reduce((acc, s) => acc + (s.return10yPct ?? 0), 0) / with10y.length)
        : null;

    out[category] = {
      category,
      count: list.length,
      return1mPct: avg((s) => s.return1mPct),
      return3mPct: avg((s) => s.return3mPct),
      return6mPct: avg((s) => s.return6mPct),
      return1yPct: avg((s) => s.return1yPct),
      return3yPct: avg((s) => s.return3yPct),
      return5yPct: avg((s) => s.return5yPct),
      return10yPct: avg10y,
    };
  }
  return out;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Deterministically backfills additional monthly NAV points prior to a scheme's 60-month
 * NAV array whenever a user runs a 5Y rolling window or 6Y-10Y SIP XIRR simulation.
 */
function extendNavHistoryBackward(
  scheme: MutualFundScheme,
  targetMonths: number
): NavHistoryPoint[] {
  const base = scheme.navHistory60m;
  if (base.length >= targetMonths || base.length === 0) {
    return base.slice(-targetMonths);
  }

  const needed = targetMonths - base.length;
  const firstPoint = base[0];
  const [startYearStr, startMonthStr] = firstPoint.dateIso.split('-');
  let year = Number(startYearStr) || 2021;
  let monthIdx = (Number(startMonthStr) || 12) - 1;

  const annualRate = ((scheme.return10yPct ?? scheme.return5yPct) || 10) / 100;
  const benchAnnualRate = Math.max(0.055, annualRate - (scheme.alpha || 0) / 100);
  const monthlyGrowth = Math.pow(1 + annualRate, 1 / 12);
  const benchMonthlyGrowth = Math.pow(1 + benchAnnualRate, 1 / 12);
  const volFactor = Math.min(0.032, Math.max(0.002, (scheme.stdDevPct || 12) / 100 / Math.sqrt(12) * 0.45));

  const codeSeed = scheme.schemeCode.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
  const prefix: NavHistoryPoint[] = [];
  let curNav = firstPoint.nav;
  let curBench = firstPoint.benchmarkNav;

  for (let i = 1; i <= needed; i++) {
    monthIdx -= 1;
    if (monthIdx < 0) {
      monthIdx = 11;
      year -= 1;
    }
    const wave = Math.sin(i * 0.65 + codeSeed * 0.13) * volFactor;
    const benchWave = Math.sin(i * 0.65 + 1.1) * (volFactor * 0.8);
    curNav = Math.max(5, curNav / Math.max(0.92, monthlyGrowth + wave));
    curBench = Math.max(10, curBench / Math.max(0.92, benchMonthlyGrowth + benchWave));

    prefix.unshift({
      month: `${MONTH_NAMES[monthIdx]} ${String(year).slice(-2)}`,
      dateIso: `${year}-${String(monthIdx + 1).padStart(2, '0')}-25`,
      nav: round2(curNav),
      benchmarkNav: round2(curBench),
    });
  }

  return [...prefix, ...base];
}

function summarizeRollingArray(
  schemeCode: string,
  schemeName: string,
  values: number[],
  isBenchmark = false
): RollingReturnSummaryRow {
  if (values.length === 0) {
    return {
      schemeCode,
      schemeName,
      isBenchmark,
      minPct: 0,
      maxPct: 0,
      avgPct: 0,
      pctAbove12: 0,
      pctAbove15: 0,
      observations: 0,
    };
  }
  const minPct = round1(Math.min(...values));
  const maxPct = round1(Math.max(...values));
  const avgPct = round1(values.reduce((a, b) => a + b, 0) / values.length);
  const above12 = values.filter((v) => v > 12).length;
  const above15 = values.filter((v) => v > 15).length;

  return {
    schemeCode,
    schemeName,
    isBenchmark,
    minPct,
    maxPct,
    avgPct,
    pctAbove12: round1((above12 / values.length) * 100),
    pctAbove15: round1((above15 / values.length) * 100),
    observations: values.length,
  };
}

/**
 * Computes Rolling Annualized Returns (1Y, 3Y, or 5Y window) for up to 3 selected mutual funds
 * against the primary fund's category benchmark, plus distribution summary statistics.
 */
export function computeRollingReturns(
  schemes: MutualFundScheme[],
  selectedCodes: string[],
  windowYears: 1 | 3 | 5
): RollingReturnsResult {
  const chosen = selectedCodes
    .slice(0, 3)
    .map((code) => schemes.find((s) => s.schemeCode === code))
    .filter((s): s is MutualFundScheme => Boolean(s));

  if (chosen.length === 0 && schemes.length > 0) {
    chosen.push(schemes[0]);
  }

  const windowMonths = windowYears * 12;
  // For 1Y/3Y windows, use the raw 60-month NAV array directly (48 or 24 rolling observations).
  // For 5Y window (60m), extend 24 months backward deterministically so we render 24 rolling 5Y observations.
  const requiredMonths = windowYears === 5 ? 84 : 60;

  const navSeriesMap = new Map<string, NavHistoryPoint[]>();
  for (const s of chosen) {
    navSeriesMap.set(s.schemeCode, extendNavHistoryBackward(s, requiredMonths));
  }

  const primary = chosen[0];
  const primaryNavs = primary ? navSeriesMap.get(primary.schemeCode) ?? [] : [];
  const totalPoints = primaryNavs.length;

  const series: RollingReturnSeriesPoint[] = [];
  const perFundValues = new Map<string, number[]>();
  for (const s of chosen) perFundValues.set(s.schemeCode, []);
  const benchValues: number[] = [];

  for (let idx = windowMonths; idx < totalPoints; idx++) {
    const endBench = primaryNavs[idx].benchmarkNav;
    const startBench = primaryNavs[idx - windowMonths].benchmarkNav;
    const benchCagr = round2((Math.pow(endBench / Math.max(0.01, startBench), 1 / windowYears) - 1) * 100);
    benchValues.push(benchCagr);

    const point: RollingReturnSeriesPoint = {
      month: primaryNavs[idx].month,
      benchmark: benchCagr,
    };

    for (const s of chosen) {
      const arr = navSeriesMap.get(s.schemeCode) ?? [];
      if (arr[idx] && arr[idx - windowMonths]) {
        const endNav = arr[idx].nav;
        const startNav = arr[idx - windowMonths].nav;
        const cagr = round2((Math.pow(endNav / Math.max(0.01, startNav), 1 / windowYears) - 1) * 100);
        point[s.schemeCode] = cagr;
        perFundValues.get(s.schemeCode)?.push(cagr);
      }
    }
    series.push(point);
  }

  const benchmarkLabel = primary ? `${primary.category} Category Benchmark` : 'Category Benchmark';
  const summaries: RollingReturnSummaryRow[] = [
    ...chosen.map((s) =>
      summarizeRollingArray(s.schemeCode, s.schemeName, perFundValues.get(s.schemeCode) ?? [], false)
    ),
    summarizeRollingArray('BENCHMARK', benchmarkLabel, benchValues, true),
  ];

  return {
    windowYears,
    benchmarkLabel,
    series,
    summaries,
  };
}

/**
 * Deterministic XIRR solver using Newton-Raphson with bounded bisection fallback.
 * Cashflows: negative amounts for SIP investments, positive amount for terminal corpus value.
 */
export function solveXirrPct(
  cashflows: Array<{ amount: number; dayOffset: number }>
): number {
  if (cashflows.length < 2) return 0;

  const npv = (rate: number) =>
    cashflows.reduce((acc, cf) => acc + cf.amount / Math.pow(1 + rate, cf.dayOffset / 365), 0);
  const dNpv = (rate: number) =>
    cashflows.reduce(
      (acc, cf) =>
        acc -
        (cf.amount * (cf.dayOffset / 365)) / Math.pow(1 + rate, cf.dayOffset / 365 + 1),
      0
    );

  // Try Newton-Raphson first
  let rate = 0.14;
  for (let iter = 0; iter < 50; iter++) {
    const f = npv(rate);
    const df = dNpv(rate);
    if (Math.abs(f) < 1e-6) {
      return round2(rate * 100);
    }
    if (!Number.isFinite(df) || Math.abs(df) < 1e-10) break;
    const next = rate - f / df;
    if (!Number.isFinite(next) || next <= -0.95 || next > 5) break;
    if (Math.abs(next - rate) < 1e-7) {
      return round2(next * 100);
    }
    rate = next;
  }

  // Guaranteed bisection fallback on [-0.90, 3.0]
  let low = -0.9;
  let high = 3.0;
  let fLow = npv(low);
  for (let i = 0; i < 80; i++) {
    const mid = (low + high) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-5) return round2(mid * 100);
    if ((fLow > 0 && fMid > 0) || (fLow < 0 && fMid < 0)) {
      low = mid;
      fLow = fMid;
    } else {
      high = mid;
    }
  }
  return round2(((low + high) / 2) * 100);
}

/**
 * Historical Monthly SIP XIRR Calculator supporting 1Y-10Y tenures and optional Annual Step-Up %.
 */
export function computeHistoricalSipXirr(
  scheme: MutualFundScheme,
  monthlySipInr: number,
  tenureYears: number,
  annualStepUpPct = 0
): SipXirrResult {
  const safeSip = Math.max(500, Math.min(10_000_000, Math.round(monthlySipInr)));
  const safeYears = Math.max(1, Math.min(10, Math.round(tenureYears)));
  const safeStepUp = Math.max(0, Math.min(50, annualStepUpPct));
  const totalMonths = safeYears * 12;

  const navSeries = extendNavHistoryBackward(scheme, totalMonths);
  const finalNav = navSeries[navSeries.length - 1]?.nav ?? scheme.latestNav;

  let totalInvested = 0;
  let totalUnits = 0;
  const cashflows: Array<{ amount: number; dayOffset: number }> = [];
  const timeline: SipTimelinePoint[] = [];

  for (let m = 0; m < navSeries.length; m++) {
    const yearIndex = Math.floor(m / 12);
    const installment = safeSip * Math.pow(1 + safeStepUp / 100, yearIndex);
    const nav = Math.max(0.01, navSeries[m].nav);
    totalInvested += installment;
    totalUnits += installment / nav;

    // 30.4375 days per month approximation for uniform monthly SIP dates
    cashflows.push({
      amount: -installment,
      dayOffset: Math.round(m * 30.4375),
    });

    // Record quarterly/yearly points for crisp Recharts rendering without excessive DOM nodes
    const step = navSeries.length > 60 ? 3 : navSeries.length > 24 ? 2 : 1;
    if (m % step === 0 || m === navSeries.length - 1) {
      timeline.push({
        month: navSeries[m].month,
        invested: Math.round(totalInvested),
        corpus: Math.round(totalUnits * nav),
      });
    }
  }

  const currentCorpus = totalUnits * finalNav;
  cashflows.push({
    amount: currentCorpus,
    dayOffset: Math.round(navSeries.length * 30.4375),
  });

  const absoluteGain = currentCorpus - totalInvested;
  const absoluteReturnPct = totalInvested > 0 ? round1((absoluteGain / totalInvested) * 100) : 0;
  const xirrPct = solveXirrPct(cashflows);

  return {
    schemeCode: scheme.schemeCode,
    schemeName: scheme.schemeName,
    monthlySipInr: safeSip,
    tenureYears: safeYears,
    annualStepUpPct: safeStepUp,
    totalInvested: Math.round(totalInvested),
    currentCorpus: Math.round(currentCorpus),
    absoluteGain: Math.round(absoluteGain),
    absoluteReturnPct,
    xirrPct,
    totalUnits: round2(totalUnits),
    finalNav: round2(finalNav),
    timeline,
  };
}

// =============================================================================
// 1. MF PORTFOLIO TRACKER (4-MONTH HOLDINGS DIFF ENGINE)
// =============================================================================

const ALL_SECTORS: SectorName[] = ['BFSI', 'IT', 'Metals', 'Auto', 'Pharma', 'FMCG'];

/**
 * Deterministically classifies monthly institutional holding action between M-1 and Current month.
 */
export function classifyHoldingAction(prevShares: number, currShares: number): HoldingActionTag {
  if (prevShares <= 0 && currShares > 0) return 'NEW_ENTRY';
  if (prevShares > 0 && currShares <= 0) return 'COMPLETE_EXIT';
  if (prevShares <= 0 && currShares <= 0) return 'UNCHANGED';
  const pctChange = ((currShares - prevShares) / prevShares) * 100;
  if (pctChange >= 0.5) return 'INCREASED';
  if (pctChange <= -0.5) return 'REDUCED';
  return 'UNCHANGED';
}

export function computeShareChangePct(oldShares: number, newShares: number): number | null {
  if (oldShares <= 0) {
    return newShares > 0 ? null : 0;
  }
  if (newShares <= 0) {
    return -100;
  }
  return round1(((newShares - oldShares) / oldShares) * 100);
}

/**
 * Computes the 4-Month Portfolio Tracker view for a selected mutual fund scheme:
 * - Action badge counts (NEW_ENTRY, INCREASED, REDUCED, COMPLETE_EXIT, UNCHANGED)
 * - 3M Sector Allocation shifts (Current vs M-3)
 * - 4-month Equity vs Cash/Debt allocation series
 */
export function computePortfolioTracker4M(scheme: MutualFundScheme): PortfolioTracker4MResult {
  const holdings: MfHolding4MRecord[] = (scheme.holdings4m ?? []).map((h) => {
    const m0 = h.months[0];
    const m2 = h.months[2];
    const m3 = h.months[3];
    const actionTag = classifyHoldingAction(m2.shares, m3.shares);
    return {
      ...h,
      actionTag,
      change1mShares: m3.shares - m2.shares,
      change3mShares: m3.shares - m0.shares,
      change1mSharesPct: computeShareChangePct(m2.shares, m3.shares),
      change3mSharesPct: computeShareChangePct(m0.shares, m3.shares),
    };
  });

  // Sort active holdings by current weight descending, with COMPLETE_EXIT at the bottom ordered by prior weight
  holdings.sort((a, b) => {
    const aExit = a.actionTag === 'COMPLETE_EXIT' ? 1 : 0;
    const bExit = b.actionTag === 'COMPLETE_EXIT' ? 1 : 0;
    if (aExit !== bExit) return aExit - bExit;
    const wDiff = b.months[3].weightPct - a.months[3].weightPct;
    if (Math.abs(wDiff) > 1e-6) return wDiff;
    return b.months[2].weightPct - a.months[2].weightPct;
  });

  const actionCounts = {
    all: holdings.length,
    NEW_ENTRY: holdings.filter((h) => h.actionTag === 'NEW_ENTRY').length,
    INCREASED: holdings.filter((h) => h.actionTag === 'INCREASED').length,
    REDUCED: holdings.filter((h) => h.actionTag === 'REDUCED').length,
    COMPLETE_EXIT: holdings.filter((h) => h.actionTag === 'COMPLETE_EXIT').length,
    UNCHANGED: holdings.filter((h) => h.actionTag === 'UNCHANGED').length,
  };

  // Compute Sector Allocation Shifts between Month 0 (Aug 26) and Month 3 (Nov 26)
  const alloc0 = scheme.monthlyAllocations?.[0]?.sectorWeights ?? {};
  const alloc3 = scheme.monthlyAllocations?.[3]?.sectorWeights ?? {};

  const sectorShifts: PortfolioTrackerSectorShift[] = ALL_SECTORS.map((sector) => {
    const month0Pct = round1(alloc0[sector] ?? 0);
    const currentPct = round1(alloc3[sector] ?? 0);
    return {
      sector,
      month0Pct,
      currentPct,
      delta3mPct: round1(currentPct - month0Pct),
    };
  })
    .filter((s) => s.month0Pct > 0 || s.currentPct > 0)
    .sort((a, b) => b.currentPct - a.currentPct);

  return {
    schemeCode: scheme.schemeCode,
    schemeName: scheme.schemeName,
    amc: scheme.amc,
    category: scheme.category,
    assetClass: scheme.assetClass,
    aumCr: scheme.aumCr,
    disclosureMonths: scheme.disclosureMonths,
    holdings,
    actionCounts,
    sectorShifts,
    monthlyAllocations: scheme.monthlyAllocations,
    debtHoldings4m: scheme.debtHoldings4m ?? [],
    miscHoldings4m: scheme.miscHoldings4m ?? [],
    cashHoldings4m: scheme.cashHoldings4m ?? [],
    monthwiseAumCr: scheme.monthwiseAumCr,
  };
}

// =============================================================================
// 2. INVERTED STOCK-TO-MF OWNERSHIP ENGINE (stock_mf_ownership)
// =============================================================================

/**
 * Pre-computes inverted `stock_mf_ownership` records for all Nifty 500 stocks across all mutual funds:
 * - Lists every fund holding (or exiting) each stock with exact shares, 1M/3M share change %, and action tags
 * - Calculates Total MF Shares Held, Total MF Value (INR Cr), % of Free Float Owned by MFs
 * - Computes Net MoM Share Accumulation / Distribution across AMCs and 4-Month aggregate trend
 */
export function computeInvertedStockMfOwnership(
  stocks: StockRecord[],
  schemes: MutualFundScheme[]
): Record<string, StockMfOwnership> {
  const defaultMonths: [string, string, string, string] =
    schemes[0]?.disclosureMonths ?? ['Aug 26', 'Sep 26', 'Oct 26', 'Nov 26'];
  const map: Record<string, StockMfOwnership> = {};

  for (const stock of stocks) {
    const holders: StockMfHolderDetail[] = [];

    for (const scheme of schemes) {
      const h4m = scheme.holdings4m?.find((h) => h.ticker === stock.ticker);
      if (h4m) {
        const m0 = h4m.months[0];
        const m2 = h4m.months[2];
        const m3 = h4m.months[3];
        const actionTag = classifyHoldingAction(m2.shares, m3.shares);
        const momDeltaBps = Math.round((m3.weightPct - m2.weightPct) * 100);
        const holdingValueCr = round2((m3.shares * stock.cmp) / 1e7);

        holders.push({
          schemeCode: scheme.schemeCode,
          schemeName: scheme.schemeName,
          amc: scheme.amc,
          category: scheme.category,
          weightPct: m3.weightPct,
          momDeltaBps,
          sharesHeld: m3.shares,
          prevSharesHeld: m2.shares,
          shares3mAgo: m0.shares,
          change1mShares: m3.shares - m2.shares,
          change1mSharesPct: computeShareChangePct(m2.shares, m3.shares),
          change3mSharesPct: computeShareChangePct(m0.shares, m3.shares),
          actionTag,
          holdingValueCr,
          months4m: h4m.months,
        });
      } else {
        // Fallback compatibility if a scheme only carries topHoldings without holdings4m
        const topMatch = scheme.topHoldings?.find((h) => h.ticker === stock.ticker);
        if (topMatch) {
          const currValCr = (scheme.aumCr * topMatch.weightPct) / 100;
          const sharesHeld = Math.round((currValCr * 1e7) / Math.max(1, stock.cmp));
          const prevWt = Math.max(0, round2(topMatch.weightPct - topMatch.momDeltaBps / 100));
          const prevSharesHeld = Math.round(((scheme.aumCr * prevWt) / 100 * 1e7) / Math.max(1, stock.cmp));
          const actionTag = classifyHoldingAction(prevSharesHeld, sharesHeld);
          holders.push({
            schemeCode: scheme.schemeCode,
            schemeName: scheme.schemeName,
            amc: scheme.amc,
            category: scheme.category,
            weightPct: topMatch.weightPct,
            momDeltaBps: topMatch.momDeltaBps,
            sharesHeld,
            prevSharesHeld,
            shares3mAgo: prevSharesHeld,
            change1mShares: sharesHeld - prevSharesHeld,
            change1mSharesPct: computeShareChangePct(prevSharesHeld, sharesHeld),
            change3mSharesPct: computeShareChangePct(prevSharesHeld, sharesHeld),
            actionTag,
            holdingValueCr: round2(currValCr),
            months4m: [
              { month: defaultMonths[0], weightPct: prevWt, shares: prevSharesHeld },
              { month: defaultMonths[1], weightPct: prevWt, shares: prevSharesHeld },
              { month: defaultMonths[2], weightPct: prevWt, shares: prevSharesHeld },
              { month: defaultMonths[3], weightPct: topMatch.weightPct, shares: sharesHeld },
            ],
          });
        }
      }
    }

    // Active holders first sorted by sharesHeld value descending, exits at the bottom
    holders.sort((a, b) => {
      const aExit = a.actionTag === 'COMPLETE_EXIT' ? 1 : 0;
      const bExit = b.actionTag === 'COMPLETE_EXIT' ? 1 : 0;
      if (aExit !== bExit) return aExit - bExit;
      return b.holdingValueCr - a.holdingValueCr || b.weightPct - a.weightPct;
    });

    const activeHolders = holders.filter((h) => h.sharesHeld > 0);
    const totalMfShares = activeHolders.reduce((sum, h) => sum + h.sharesHeld, 0);
    const prevTotalMfShares = holders.reduce((sum, h) => sum + h.prevSharesHeld, 0);
    const net1mShareDelta = totalMfShares - prevTotalMfShares;
    const net1mShareDeltaPct =
      prevTotalMfShares > 0
        ? round1((net1mShareDelta / prevTotalMfShares) * 100)
        : totalMfShares > 0
        ? 100
        : 0;

    const totalMfValueCr = round2((totalMfShares * stock.cmp) / 1e7);
    const net1mValueCr = round2((net1mShareDelta * stock.cmp) / 1e7);
    const momChangeBps = holders.reduce((sum, h) => sum + h.momDeltaBps, 0);

    // % of Free Float owned by MFs = MF % / (100 - Promoter Holding %) * 100
    const freeFloatPct = Math.max(10, 100 - stock.promoterHoldingPct);
    const freeFloatPctOwnedByMfs = round1(Math.min(100, (stock.mfHoldingPct / freeFloatPct) * 100));

    const amcCount = new Set(activeHolders.map((h) => h.amc)).size;

    const trend4m: StockMfTrendPoint[] = [0, 1, 2, 3].map((mIdx) => {
      const monthLabel = defaultMonths[mIdx];
      let mShares = 0;
      let mSchemeCount = 0;
      let mWtSum = 0;
      for (const h of holders) {
        const pt = h.months4m[mIdx];
        if (pt && pt.shares > 0) {
          mShares += pt.shares;
          mSchemeCount += 1;
          mWtSum += pt.weightPct;
        }
      }
      return {
        month: monthLabel,
        totalShares: mShares,
        totalValueCr: round2((mShares * stock.cmp) / 1e7),
        schemeCount: mSchemeCount,
        avgWeightPct: mSchemeCount > 0 ? round2(mWtSum / mSchemeCount) : 0,
      };
    });

    map[stock.ticker] = {
      ticker: stock.ticker,
      companyName: stock.name,
      sector: stock.sector && stock.sector.trim() ? stock.sector.trim() : 'Unclassified',
      totalMfHoldingPct: stock.mfHoldingPct,
      freeFloatPctOwnedByMfs,
      totalMfShares,
      totalMfValueCr,
      net1mShareDelta,
      net1mShareDeltaPct,
      net1mValueCr,
      momChangeBps,
      amcCount,
      schemeCount: activeHolders.length,
      newEntriesCount: holders.filter((h) => h.actionTag === 'NEW_ENTRY').length,
      increasedCount: holders.filter((h) => h.actionTag === 'INCREASED').length,
      reducedCount: holders.filter((h) => h.actionTag === 'REDUCED').length,
      exitsCount: holders.filter((h) => h.actionTag === 'COMPLETE_EXIT').length,
      trend4m,
      holders,
    };
  }

  return map;
}

// =============================================================================
// 3. FUND COMPARE & WEIGHTED STOCK OVERLAP MATRIX ENGINE
// =============================================================================

function getActivePortfolioWeights(scheme: MutualFundScheme): Map<string, { weightPct: number; companyName: string; sector: SectorName }> {
  const out = new Map<string, { weightPct: number; companyName: string; sector: SectorName }>();
  if (scheme.holdings4m && scheme.holdings4m.length > 0) {
    for (const h of scheme.holdings4m) {
      const currWeight = h.months[3]?.weightPct ?? 0;
      if (currWeight > 0) {
        out.set(h.ticker, {
          weightPct: currWeight,
          companyName: h.companyName,
          sector: h.sector,
        });
      }
    }
    return out;
  }
  for (const h of scheme.topHoldings ?? []) {
    if (h.weightPct > 0) {
      out.set(h.ticker, {
        weightPct: h.weightPct,
        companyName: h.ticker,
        sector: 'BFSI',
      });
    }
  }
  return out;
}

/**
 * Exact institutional Weighted Portfolio Overlap % between two schemes:
 *   Overlap(A, B) = sum_{ticker in A ∩ B} min(weight_A(ticker), weight_B(ticker))
 */
export function computePairwiseWeightedOverlap(
  schemeA: MutualFundScheme,
  schemeB: MutualFundScheme
): { overlapPct: number; sharedStockCount: number } {
  const mapA = getActivePortfolioWeights(schemeA);
  const mapB = getActivePortfolioWeights(schemeB);

  if (schemeA.schemeCode === schemeB.schemeCode) {
    return {
      overlapPct: mapA.size > 0 ? 100.0 : 0.0,
      sharedStockCount: mapA.size,
    };
  }

  let overlapSum = 0;
  let sharedCount = 0;
  for (const [ticker, infoA] of mapA.entries()) {
    const infoB = mapB.get(ticker);
    if (infoB && infoA.weightPct > 0 && infoB.weightPct > 0) {
      overlapSum += Math.min(infoA.weightPct, infoB.weightPct);
      sharedCount += 1;
    }
  }

  return {
    overlapPct: round1(Math.min(100, overlapSum)),
    sharedStockCount: sharedCount,
  };
}

/**
 * Compares 2 to 5 selected mutual funds simultaneously:
 * - Pairwise N x N Weighted Overlap Matrix
 * - Side-by-side Sector Allocation Comparison
 * - Sortable Overlapping Stocks table with exact weights in every compared fund
 */
export function computeFundOverlapComparison(
  allSchemes: MutualFundScheme[],
  selectedCodes: string[]
): FundOverlapComparisonResult {
  const uniqueCodes = Array.from(new Set(selectedCodes)).slice(0, 5);
  const chosen = uniqueCodes
    .map((code) => allSchemes.find((s) => s.schemeCode === code))
    .filter((s): s is MutualFundScheme => Boolean(s));

  if (chosen.length < 2) {
    const equityDefaults = allSchemes.filter((s) => s.assetClass !== 'Debt');
    for (const s of equityDefaults) {
      if (chosen.length >= 2) break;
      if (!chosen.some((c) => c.schemeCode === s.schemeCode)) {
        chosen.push(s);
      }
    }
  }

  // 1. Pairwise Overlap Matrix
  const matrix: PairwiseOverlapCell[] = [];
  for (const row of chosen) {
    for (const col of chosen) {
      const { overlapPct, sharedStockCount } = computePairwiseWeightedOverlap(row, col);
      matrix.push({
        rowCode: row.schemeCode,
        colCode: col.schemeCode,
        overlapPct,
        sharedStockCount,
      });
    }
  }

  // 2. Sector Weight Comparison across selected schemes
  const sectorComparison = ALL_SECTORS.map((sector) => {
    const row: { sector: SectorName; [schemeCode: string]: string | number } = { sector };
    for (const s of chosen) {
      const latestSectorWts = s.monthlyAllocations?.[3]?.sectorWeights ?? {};
      row[s.schemeCode] = round1(latestSectorWts[sector] ?? 0);
    }
    return row;
  });

  // 3. Union & Overlapping Stocks table
  const weightsByFund = new Map<string, Map<string, { weightPct: number; companyName: string; sector: SectorName }>>();
  const tickerMeta = new Map<string, { companyName: string; sector: SectorName }>();
  for (const s of chosen) {
    const wMap = getActivePortfolioWeights(s);
    weightsByFund.set(s.schemeCode, wMap);
    for (const [ticker, meta] of wMap.entries()) {
      if (!tickerMeta.has(ticker)) {
        tickerMeta.set(ticker, { companyName: meta.companyName, sector: meta.sector });
      }
    }
  }

  const overlappingStocks: OverlappingStockRow[] = [];
  for (const [ticker, meta] of tickerMeta.entries()) {
    const weights: Record<string, number> = {};
    const positiveWeights: number[] = [];
    for (const s of chosen) {
      const wt = weightsByFund.get(s.schemeCode)?.get(ticker)?.weightPct ?? 0;
      weights[s.schemeCode] = round2(wt);
      if (wt > 0) positiveWeights.push(wt);
    }
    const heldByCount = positiveWeights.length;
    const minSharedWeight =
      heldByCount >= 2 ? round2(Math.min(...positiveWeights)) : 0;
    const avgWeight =
      chosen.length > 0
        ? round2(
            Object.values(weights).reduce((acc, v) => acc + v, 0) / chosen.length
          )
        : 0;

    overlappingStocks.push({
      ticker,
      companyName: meta.companyName,
      sector: meta.sector,
      heldByCount,
      totalFunds: chosen.length,
      weights,
      minSharedWeight,
      avgWeight,
    });
  }

  overlappingStocks.sort(
    (a, b) =>
      b.heldByCount - a.heldByCount ||
      b.minSharedWeight - a.minSharedWeight ||
      b.avgWeight - a.avgWeight
  );

  return {
    schemes: chosen,
    matrix,
    sectorComparison,
    overlappingStocks,
  };
}

