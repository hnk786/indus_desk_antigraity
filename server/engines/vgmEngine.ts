import type {
  Grade,
  HeatmapBaselineMode,
  HierarchyBucketRanking,
  HierarchyLevel,
  HierarchyRankingsResult,
  MomentumAlignmentTag,
  MomentumHorizonFeedSource,
  MomentumHorizonId,
  MomentumHorizonReading,
  MomentumHorizonsBreakdown,
  PeerCompareResponse,
  RebasedPricePoint,
  RrgQuadrant,
  StockRecord,
  VgmBreakdown,
  VgmFactorFilterState,
  VgmFactorScores,
  VgmMetricPercentile,
  VgmRangeFilter,
  VgmWeights,
} from "../../src/types/market.ts";

export interface Nifty500Benchmark {
  change1mPct: number;
  change3mPct: number;
  change6mPct: number;
}

export const DEFAULT_NIFTY500_BENCHMARK: Nifty500Benchmark = {
  change1mPct: 3.1,
  change3mPct: 6.4,
  change6mPct: 11.8,
};

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Zacks-inspired percentile-to-grade mapping:
 * A = Top 20% (>= 80), B = 20-40% (>= 60), C = 40-60% (>= 40),
 * D = 60-80% (>= 20), F = Bottom 20% (< 20).
 */
export function percentileToGrade(percentile: number): Grade {
  if (percentile >= 80) return 'A';
  if (percentile >= 60) return 'B';
  if (percentile >= 40) return 'C';
  if (percentile >= 20) return 'D';
  return 'F';
}

export function classifyRrgQuadrant(rsRatio: number, rsMomentum: number): RrgQuadrant {
  if (rsRatio >= 100 && rsMomentum >= 100) return 'LEADING';
  if (rsRatio >= 100 && rsMomentum < 100) return 'WEAKENING';
  if (rsRatio < 100 && rsMomentum < 100) return 'LAGGING';
  return 'IMPROVING';
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? round2((sorted[mid - 1] + sorted[mid]) / 2)
    : round2(sorted[mid]);
}

/**
 * Tie-aware sector-relative percentile rank in [0, 100].
 * Higher output ALWAYS means better institutional quality.
 */
export function computePeerPercentile(
  value: number,
  peerValues: number[],
  direction: 'lower_better' | 'higher_better'
): number {
  const n = peerValues.length;
  if (n <= 1) return 50;

  let strictlyWorse = 0;
  let equalCount = 0;

  for (const pv of peerValues) {
    if (pv === value) {
      equalCount += 1;
    } else if (direction === 'higher_better' ? pv < value : pv > value) {
      strictlyWorse += 1;
    }
  }

  // Average rank position for ties, scaled to [0, 100]
  const avgRank = strictlyWorse + Math.max(0, equalCount - 1) * 0.5;
  return round1(clamp((avgRank / (n - 1)) * 100, 0, 100));
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function toValidScore(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  return round1(clamp(val, 0, 100));
}

export const DEFAULT_VGM_WEIGHTS: VgmWeights = {
  value: 100 / 3,
  growth: 100 / 3,
  momentum: 100 / 3,
};

export function createDefaultVgmFilterState(): VgmFactorFilterState {
  return {
    weights: { ...DEFAULT_VGM_WEIGHTS },
    momentumHorizon: 'canonical',
    compositeGrade: 'ALL',
    compositeRange: { min: null, max: null },
    weightedRange: { min: null, max: null },
    vRange: { min: null, max: null },
    gRange: { min: null, max: null },
    mRange: { min: null, max: null },
  };
}

export function normalizeVgmWeights(raw: VgmWeights): VgmWeights {
  const v = Number.isFinite(raw.value) ? Math.max(0, raw.value) : 0;
  const g = Number.isFinite(raw.growth) ? Math.max(0, raw.growth) : 0;
  const m = Number.isFinite(raw.momentum) ? Math.max(0, raw.momentum) : 0;
  const total = v + g + m;
  if (total <= 0) {
    return { ...DEFAULT_VGM_WEIGHTS };
  }
  return {
    value: (v / total) * 100,
    growth: (g / total) * 100,
    momentum: (m / total) * 100,
  };
}

export function isDefaultVgmWeights(weights: VgmWeights): boolean {
  const norm = normalizeVgmWeights(weights);
  const target = 100 / 3;
  return (
    Math.abs(norm.value - target) < 0.2 &&
    Math.abs(norm.growth - target) < 0.2 &&
    Math.abs(norm.momentum - target) < 0.2
  );
}

/**
 * Adjusts one VGM factor weight (0..100) and proportionally auto-normalizes
 * the remaining two factors so all three always sum to exactly 100%.
 */
export function adjustVgmWeight(
  current: VgmWeights,
  factor: keyof VgmWeights,
  nextRawValue: number
): VgmWeights {
  const target = Math.round(clamp(Number.isFinite(nextRawValue) ? nextRawValue : 0, 0, 100));
  const remaining = 100 - target;
  const allKeys: Array<keyof VgmWeights> = ['value', 'growth', 'momentum'];
  const [otherA, otherB] = allKeys.filter((k) => k !== factor);

  const norm = normalizeVgmWeights(current);
  const sumOthers = norm[otherA] + norm[otherB];

  let nextA: number;
  let nextB: number;
  if (remaining <= 0) {
    nextA = 0;
    nextB = 0;
  } else if (sumOthers > 0.0001) {
    nextA = Math.round((norm[otherA] / sumOthers) * remaining);
    nextB = remaining - nextA;
  } else {
    nextA = Math.floor(remaining / 2);
    nextB = remaining - nextA;
  }

  return {
    value: factor === 'value' ? target : otherA === 'value' ? nextA : nextB,
    growth: factor === 'growth' ? target : otherA === 'growth' ? nextA : nextB,
    momentum: factor === 'momentum' ? target : otherA === 'momentum' ? nextA : nextB,
  };
}

export function getStockMomentumForHorizon(
  stock: Pick<StockRecord, 'vgmBreakdown' | 'mGrade'>,
  horizon: MomentumHorizonId = 'canonical'
): {
  score: number | null;
  grade: Grade | null;
  source: MomentumHorizonFeedSource;
} {
  const b = stock.vgmBreakdown;
  if (horizon === 'canonical') {
    const score = toValidScore(b?.momentumPercentile);
    return {
      score,
      grade: score !== null ? b?.mGrade ?? stock.mGrade ?? percentileToGrade(score) : null,
      source: 'UNIVERSE',
    };
  }
  const reading = b?.momentumHorizons?.[horizon];
  if (!reading) {
    return { score: null, grade: null, source: 'UNAVAILABLE' };
  }
  const score = toValidScore(reading.score);
  return {
    score,
    grade: score !== null ? reading.grade ?? percentileToGrade(score) : null,
    source: reading.source,
  };
}

export function isEligibleIntradayStock(
  s: Pick<
    StockRecord,
    | 'intradayFeedSource'
    | 'cmp'
    | 'intradayOpen'
    | 'intradayHigh'
    | 'intradayLow'
    | 'intradayPrevClose'
  >
): boolean {
  return (
    (s.intradayFeedSource === 'YAHOO_REALTIME' || s.intradayFeedSource === 'BROKER_FYERS') &&
    s.cmp > 0 &&
    typeof s.intradayOpen === 'number' &&
    s.intradayOpen > 0 &&
    typeof s.intradayHigh === 'number' &&
    s.intradayHigh > 0 &&
    typeof s.intradayLow === 'number' &&
    s.intradayLow > 0 &&
    typeof s.intradayPrevClose === 'number' &&
    s.intradayPrevClose > 0
  );
}

export function getStockSwingRvol(
  s: Pick<StockRecord, 'swingVolRatio20d'>
): number | null {
  return typeof s.swingVolRatio20d === 'number' &&
    Number.isFinite(s.swingVolRatio20d) &&
    s.swingVolRatio20d > 0
    ? round2(s.swingVolRatio20d)
    : null;
}

export function getStockIntradayRvol(
  s: Pick<
    StockRecord,
    | 'intradayFeedSource'
    | 'cmp'
    | 'intradayOpen'
    | 'intradayHigh'
    | 'intradayLow'
    | 'intradayPrevClose'
    | 'intradayVolume'
    | 'avgVolume10d'
  >
): number | null {
  if (!isEligibleIntradayStock(s)) return null;
  if (
    typeof s.intradayVolume !== 'number' ||
    !Number.isFinite(s.intradayVolume) ||
    s.intradayVolume <= 0 ||
    typeof s.avgVolume10d !== 'number' ||
    !Number.isFinite(s.avgVolume10d) ||
    s.avgVolume10d <= 0
  ) {
    return null;
  }
  return round2(s.intradayVolume / s.avgVolume10d);
}

/**
 * Extracts individual Valuation (V), Growth (G), Momentum (M) and equal-weighted
 * Composite VGM score for a single stock, safely treating missing/NaN fields as null.
 * When `horizon` is `'canonical'` (default), preserves the uniform baseline VGM parity.
 */
export function extractStockVgmFactors(
  stock: Pick<StockRecord, 'vgmBreakdown' | 'vGrade' | 'gGrade' | 'mGrade' | 'vgmGrade'>,
  horizon: MomentumHorizonId = 'canonical'
): VgmFactorScores {
  const b = stock.vgmBreakdown;
  const vScore = toValidScore(b?.valuePercentile);
  const gScore = toValidScore(b?.growthPercentile);
  const mResolved = getStockMomentumForHorizon(stock, horizon);
  const mScore = mResolved.score;

  const present = [vScore, gScore, mScore].filter((x): x is number => x !== null);
  const compositeVgm = present.length > 0 ? round1(mean(present)) : null;

  // Uniform baseline parity when on canonical horizon and all 3 factors are populated
  const canonicalGrade =
    horizon === 'canonical' && present.length === 3 && (b?.vgmGrade ?? stock.vgmGrade)
      ? b?.vgmGrade ?? stock.vgmGrade
      : compositeVgm !== null
      ? percentileToGrade(compositeVgm)
      : null;

  return {
    vScore,
    gScore,
    mScore,
    compositeVgm,
    vGrade: vScore !== null ? percentileToGrade(vScore) : null,
    gGrade: gScore !== null ? percentileToGrade(gScore) : null,
    mGrade: mResolved.grade,
    vgmGrade: canonicalGrade,
    validVCount: vScore !== null ? 1 : 0,
    validGCount: gScore !== null ? 1 : 0,
    validMCount: mScore !== null ? 1 : 0,
  };
}

/**
 * Assigns peer-relative quintile VGM grades (Top 20% = A .. Bottom 20% = F) across sibling
 * buckets in a hierarchy tier (e.g., all Sectors, all Groups, or all Industries) while keeping
 * each bucket's numeric V, G, M, and equal-weighted Composite VGM score completely transparent.
 */
export function applyTierQuintileGrades<T>(
  items: T[],
  getVgm: (item: T) => VgmFactorScores,
  setVgm: (item: T, next: VgmFactorScores) => T
): T[] {
  const validScores = items
    .map((item) => getVgm(item).compositeVgm)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  if (validScores.length < 5) {
    return items;
  }

  return items.map((item) => {
    const vgm = getVgm(item);
    if (vgm.compositeVgm === null) return item;
    const peerPct = computePeerPercentile(vgm.compositeVgm, validScores, 'higher_better');
    const nextGrade = percentileToGrade(peerPct);
    if (nextGrade === vgm.vgmGrade) return item;
    return setVgm(item, {
      ...vgm,
      vgmGrade: nextGrade,
    });
  });
}

/**
 * Aggregates Sector, Group, or Industry VGM factor scores from constituent stocks,
 * ignoring null/missing factor values independently per dimension so incomplete data
 * never skews averages. Composite VGM is the equal-weighted baseline mean of available V, G, M.
 */
export function aggregateVgmFactorScores(
  stocks: Array<Pick<StockRecord, 'vgmBreakdown' | 'vGrade' | 'gGrade' | 'mGrade' | 'vgmGrade'>>
): VgmFactorScores {
  const vVals: number[] = [];
  const gVals: number[] = [];
  const mVals: number[] = [];

  for (const s of stocks) {
    const f = extractStockVgmFactors(s);
    if (f.vScore !== null) vVals.push(f.vScore);
    if (f.gScore !== null) gVals.push(f.gScore);
    if (f.mScore !== null) mVals.push(f.mScore);
  }

  const vScore = vVals.length > 0 ? round1(mean(vVals)) : null;
  const gScore = gVals.length > 0 ? round1(mean(gVals)) : null;
  const mScore = mVals.length > 0 ? round1(mean(mVals)) : null;

  const present = [vScore, gScore, mScore].filter((x): x is number => x !== null);
  const compositeVgm = present.length > 0 ? round1(mean(present)) : null;

  return {
    vScore,
    gScore,
    mScore,
    compositeVgm,
    vGrade: vScore !== null ? percentileToGrade(vScore) : null,
    gGrade: gScore !== null ? percentileToGrade(gScore) : null,
    mGrade: mScore !== null ? percentileToGrade(mScore) : null,
    vgmGrade: compositeVgm !== null ? percentileToGrade(compositeVgm) : null,
    validVCount: vVals.length,
    validGCount: gVals.length,
    validMCount: mVals.length,
  };
}

/**
 * Computes the custom-weighted VGM score (0..100) using auto-normalized weights,
 * re-normalizing across non-null factors so missing data never introduces a zero-bias.
 */
export function computeWeightedVgmScore(
  scores: Pick<VgmFactorScores, 'vScore' | 'gScore' | 'mScore'>,
  weights: VgmWeights
): number | null {
  const norm = normalizeVgmWeights(weights);
  let weightedSum = 0;
  let activeWeight = 0;

  if (scores.vScore !== null && norm.value > 0) {
    weightedSum += scores.vScore * norm.value;
    activeWeight += norm.value;
  }
  if (scores.gScore !== null && norm.growth > 0) {
    weightedSum += scores.gScore * norm.growth;
    activeWeight += norm.growth;
  }
  if (scores.mScore !== null && norm.momentum > 0) {
    weightedSum += scores.mScore * norm.momentum;
    activeWeight += norm.momentum;
  }

  if (activeWeight <= 0) return null;
  return round1(clamp(weightedSum / activeWeight, 0, 100));
}

function matchesRange(val: number | null, range: VgmRangeFilter): boolean {
  const hasMin = range.min !== null && Number.isFinite(range.min);
  const hasMax = range.max !== null && Number.isFinite(range.max);
  if (!hasMin && !hasMax) return true;
  if (val === null) return false;
  if (hasMin && val < (range.min as number)) return false;
  if (hasMax && val > (range.max as number)) return false;
  return true;
}

export function hasActiveVgmFilters(state: VgmFactorFilterState): boolean {
  const hasRange = (r: VgmRangeFilter) =>
    (r.min !== null && Number.isFinite(r.min)) || (r.max !== null && Number.isFinite(r.max));
  return (
    state.compositeGrade !== 'ALL' ||
    hasRange(state.compositeRange) ||
    hasRange(state.weightedRange) ||
    hasRange(state.vRange) ||
    hasRange(state.gRange) ||
    hasRange(state.mRange)
  );
}

export function countActiveVgmFilters(state: VgmFactorFilterState): number {
  const hasRange = (r: VgmRangeFilter) =>
    (r.min !== null && Number.isFinite(r.min)) || (r.max !== null && Number.isFinite(r.max));
  let count = 0;
  if (state.compositeGrade !== 'ALL') count += 1;
  if (hasRange(state.compositeRange)) count += 1;
  if (hasRange(state.weightedRange)) count += 1;
  if (hasRange(state.vRange)) count += 1;
  if (hasRange(state.gRange)) count += 1;
  if (hasRange(state.mRange)) count += 1;
  return count;
}

export function matchesVgmFilters(
  scores: VgmFactorScores,
  weightedScore: number | null,
  state: VgmFactorFilterState
): boolean {
  if (state.compositeGrade !== 'ALL' && scores.vgmGrade !== state.compositeGrade) {
    return false;
  }
  if (!matchesRange(scores.compositeVgm, state.compositeRange)) return false;
  if (!matchesRange(weightedScore, state.weightedRange)) return false;
  if (!matchesRange(scores.vScore, state.vRange)) return false;
  if (!matchesRange(scores.gScore, state.gRange)) return false;
  if (!matchesRange(scores.mScore, state.mRange)) return false;
  return true;
}

export function isBfsiStock(
  s: Pick<StockRecord, 'sector' | 'group' | 'industry' | 'forensicProfile'>
): boolean {
  if (s.forensicProfile?.isBfsi) return true;
  const combined = `${s.sector ?? ''} ${s.group ?? ''} ${s.industry ?? ''}`.toLowerCase();
  return (
    combined.includes('financial') ||
    combined.includes('bank') ||
    combined.includes('nbfc') ||
    combined.includes('insurance') ||
    combined.includes('capital market')
  );
}

interface MetricSpec {
  key: string;
  label: string;
  unit: string;
  direction: 'lower_better' | 'higher_better';
  weight: number;
  extractor: (s: StockRecord) => number;
  isValid: (val: number, s: StockRecord) => boolean;
  /** Optional transform (e.g. winsorization) used ONLY for ranking & median, preserving rawValue for UI */
  rankTransform?: (val: number) => number;
  /** Skip this metric for BFSI companies (e.g., EV/EBITDA, OPM, ROCE) */
  skipBfsi?: boolean;
  /** Require >= 70% coverage in-sector or universe so partial deep-cache never distorts rankings */
  requireHighCoverage?: boolean;
  /** Optional explicit penalty percentile when stock is priced but fails fundamental validity (e.g. negative P/E) */
  penaltyIf?: (s: StockRecord) => { rawValue: number; percentile: number } | null;
}

interface InternalMetricEntry extends VgmMetricPercentile {
  _weight: number;
}

/**
 * Deterministic Zero-Gap Hybrid VGM Matrix Engine.
 * - Value (V): Forward P/E, Trailing P/E (with explicit loss-maker penalty), Price/Book,
 *   P/B-to-ROE Efficiency, Dividend Yield, plus EV/EBITDA (non-BFSI when >=70% covered).
 * - Growth & Quality (G): Forward EPS Growth (winsorized), ROE, Operating Margin % (non-BFSI),
 *   plus 3Y PAT CAGR, 3Y/5Y Revenue CAGR & ROCE when >=70% covered.
 * - Momentum & Conviction (M): Tapered 6M/3M/1M Rel Return vs Nifty 500, Beta Risk-Adj 6M RS,
 *   52W High Proximity, 200-DMA Trend Extension, BSE Delivery Conviction %, plus EPS Revision when >=70% covered.
 * - Small-sector shrinkage (n < 6) blends sector rank with universe rank to eliminate 2-stock ties.
 * - Composite VGM: Weighted sub-metrics -> cross-sectional V, G, M percentiles -> (V+G+M)/3 -> quintile A..F.
 */
export function computeVgmRankings(
  stocks: StockRecord[],
  benchmark: Nifty500Benchmark = DEFAULT_NIFTY500_BENCHMARK
): StockRecord[] {
  const bySector = new Map<string, StockRecord[]>();
  for (const stock of stocks) {
    const sectorKey = stock.sector && stock.sector.trim() ? stock.sector.trim() : 'Unclassified';
    const list = bySector.get(sectorKey) ?? [];
    list.push(stock);
    bySector.set(sectorKey, list);
  }

  const isPositiveFinite = (v: number): boolean => Number.isFinite(v) && v > 0;
  const isNonZeroFinite = (v: number): boolean => Number.isFinite(v) && v !== 0;
  const isAnyFinite = (v: number): boolean => Number.isFinite(v);
  const isNonNegativeFinite = (v: number): boolean => Number.isFinite(v) && v >= 0;

  const valueSpecs = (isBfsi: boolean): MetricSpec[] => [
    {
      key: 'fwdPe',
      label: 'Forward P/E',
      unit: 'x',
      direction: 'lower_better',
      weight: isBfsi ? 40 : 35,
      extractor: (s) => s.fwdPe,
      isValid: isPositiveFinite,
      penaltyIf: (s) =>
        s.fwdPe <= 0 && s.trailingPe <= 0 && s.cmp > 0 && s.pbRatio > 0
          ? { rawValue: round2(s.fwdPe), percentile: 8 }
          : null,
    },
    {
      key: 'trailingPe',
      label: 'Trailing P/E',
      unit: 'x',
      direction: 'lower_better',
      weight: 15,
      extractor: (s) => s.trailingPe,
      isValid: isPositiveFinite,
      penaltyIf: (s) =>
        s.trailingPe <= 0 && s.cmp > 0 && s.pbRatio > 0
          ? { rawValue: round2(s.trailingPe), percentile: 10 }
          : null,
    },
    {
      key: 'pbRatio',
      label: 'Price / Book',
      unit: 'x',
      direction: 'lower_better',
      weight: isBfsi ? 30 : 20,
      extractor: (s) => s.pbRatio,
      isValid: isPositiveFinite,
    },
    {
      key: 'pbToRoe',
      label: 'P/B ÷ ROE',
      unit: 'x',
      direction: 'lower_better',
      weight: 15,
      extractor: (s) => (s.pbRatio > 0 && s.roePct > 0 ? s.pbRatio / Math.max(s.roePct, 1) : Number.NaN),
      isValid: isPositiveFinite,
      penaltyIf: (s) =>
        s.pbRatio > 0 && s.roePct < 0 ? { rawValue: 0, percentile: 10 } : null,
    },
    {
      key: 'dividendYieldPct',
      label: 'Dividend Yield',
      unit: '%',
      direction: 'higher_better',
      weight: 10,
      extractor: (s) => s.dividendYieldPct,
      isValid: isNonNegativeFinite,
      rankTransform: (v) => clamp(v, 0, 12),
    },
    {
      key: 'evEbitda',
      label: 'EV / EBITDA',
      unit: 'x',
      direction: 'lower_better',
      weight: 20,
      extractor: (s) => s.evEbitda,
      isValid: isPositiveFinite,
      penaltyIf: (s) =>
        s.evEbitda <= 0 && s.cmp > 0
          ? { rawValue: round2(s.evEbitda), percentile: 8 }
          : null,
      skipBfsi: true,
      requireHighCoverage: true,
    },
  ];

  const growthSpecs = (isBfsi: boolean): MetricSpec[] => [
    {
      key: 'epsGrowthPct',
      label: 'Forward EPS Growth',
      unit: '%',
      direction: 'higher_better',
      weight: isBfsi ? 45 : 35,
      extractor: (s) => s.epsGrowthPct,
      isValid: isAnyFinite,
      rankTransform: (v) => clamp(v, -50, 120),
    },
    {
      key: 'roePct',
      label: 'Return on Equity',
      unit: '%',
      direction: 'higher_better',
      weight: isBfsi ? 55 : 30,
      extractor: (s) => s.roePct,
      isValid: isAnyFinite,
      rankTransform: (v) => clamp(v, -40, 80),
    },
    {
      key: 'opmPct',
      label: 'Operating Margin %',
      unit: '%',
      direction: 'higher_better',
      weight: 20,
      extractor: (s) => s.opmPct,
      isValid: isAnyFinite,
      skipBfsi: true,
      rankTransform: (v) => clamp(v, -25, 70),
    },
    {
      key: 'patCagr3yPct',
      label: '3Y PAT CAGR',
      unit: '%',
      direction: 'higher_better',
      weight: 20,
      extractor: (s) => s.patCagr3yPct,
      isValid: isAnyFinite,
      requireHighCoverage: true,
      rankTransform: (v) => clamp(v, -40, 100),
    },
    {
      key: 'revenueCagr3yPct',
      label: '3Y Revenue CAGR',
      unit: '%',
      direction: 'higher_better',
      weight: 15,
      extractor: (s) => s.revenueCagr3yPct,
      isValid: isNonZeroFinite,
      requireHighCoverage: true,
      rankTransform: (v) => clamp(v, -30, 80),
    },
    {
      key: 'revenueCagr5yPct',
      label: '5Y Revenue CAGR',
      unit: '%',
      direction: 'higher_better',
      weight: 10,
      extractor: (s) => s.revenueCagr5yPct,
      isValid: isNonZeroFinite,
      requireHighCoverage: true,
      rankTransform: (v) => clamp(v, -25, 60),
    },
    {
      key: 'rocePct',
      label: 'Return on Capital',
      unit: '%',
      direction: 'higher_better',
      weight: 15,
      extractor: (s) => s.rocePct,
      isValid: isNonZeroFinite,
      skipBfsi: true,
      requireHighCoverage: true,
      rankTransform: (v) => clamp(v, -30, 80),
    },
  ];

  const momentumSpecs: MetricSpec[] = [
    {
      key: 'rel6mPct',
      label: '6M Rel vs Nifty 500',
      unit: '%',
      direction: 'higher_better',
      weight: 20,
      extractor: (s) => s.change6mPct - benchmark.change6mPct,
      isValid: isAnyFinite,
    },
    {
      key: 'rel3mPct',
      label: '3M Rel vs Nifty 500',
      unit: '%',
      direction: 'higher_better',
      weight: 15,
      extractor: (s) => s.change3mPct - benchmark.change3mPct,
      isValid: isAnyFinite,
    },
    {
      key: 'rel1mPct',
      label: '1M Rel vs Nifty 500',
      unit: '%',
      direction: 'higher_better',
      weight: 10,
      extractor: (s) => s.change1mPct - benchmark.change1mPct,
      isValid: isAnyFinite,
    },
    {
      key: 'riskAdjRel6m',
      label: 'Risk-Adj 6M RS',
      unit: '%',
      direction: 'higher_better',
      weight: 15,
      extractor: (s) => {
        const betaFloor = Math.max(Number.isFinite(s.beta) && s.beta > 0 ? s.beta : 1, 0.5);
        return (s.change6mPct - benchmark.change6mPct) / betaFloor;
      },
      isValid: isAnyFinite,
    },
    {
      key: 'range52wPos',
      label: '52W High Proximity',
      unit: '%',
      direction: 'higher_better',
      weight: 15,
      extractor: (s) =>
        s.high52w > s.low52w && s.cmp > 0
          ? clamp(((s.cmp - s.low52w) / (s.high52w - s.low52w)) * 100, 0, 100)
          : Number.NaN,
      isValid: isAnyFinite,
    },
    {
      key: 'dma200DistPct',
      label: '200-DMA Trend',
      unit: '%',
      direction: 'higher_better',
      weight: 10,
      extractor: (s) =>
        s.dma200 > 0 && s.cmp > 0 ? ((s.cmp - s.dma200) / s.dma200) * 100 : Number.NaN,
      isValid: isAnyFinite,
      rankTransform: (v) => clamp(v, -50, 45),
    },
    {
      key: 'deliveryPct',
      label: 'BSE Delivery %',
      unit: '%',
      direction: 'higher_better',
      weight: 15,
      extractor: (s) => s.deliveryPct,
      isValid: isPositiveFinite,
      rankTransform: (v) => clamp(v, 5, 85),
    },
    {
      key: 'epsRevisionTrendPct',
      label: 'EPS Revision Trend',
      unit: '%',
      direction: 'higher_better',
      weight: 10,
      extractor: (s) => s.epsRevisionTrendPct,
      isValid: isNonZeroFinite,
      requireHighCoverage: true,
    },
  ];

  // Uses shared top-level isEligibleIntradayStock() helper above

  const longTermSpecs: MetricSpec[] = [
    {
      key: 'lt_rel6mPct',
      label: '6M Rel vs Nifty 500',
      unit: '%',
      direction: 'higher_better',
      weight: 30,
      extractor: (s) => s.change6mPct - benchmark.change6mPct,
      isValid: isAnyFinite,
    },
    {
      key: 'lt_change1yPct',
      label: '1Y Price Return',
      unit: '%',
      direction: 'higher_better',
      weight: 20,
      extractor: (s) =>
        typeof s.change1yPct === 'number' && Number.isFinite(s.change1yPct)
          ? s.change1yPct
          : s.priceHistory.length >= 2 && s.priceHistory[0].close > 0 && s.cmp > 0
          ? ((s.cmp - s.priceHistory[0].close) / s.priceHistory[0].close) * 100
          : Number.NaN,
      isValid: isAnyFinite,
    },
    {
      key: 'lt_riskAdjRel6m',
      label: 'Risk-Adj 6M RS',
      unit: '%',
      direction: 'higher_better',
      weight: 15,
      extractor: (s) => {
        const betaFloor = Math.max(Number.isFinite(s.beta) && s.beta > 0 ? s.beta : 1, 0.5);
        return (s.change6mPct - benchmark.change6mPct) / betaFloor;
      },
      isValid: isAnyFinite,
    },
    {
      key: 'lt_range52wPos',
      label: '52W High Proximity',
      unit: '%',
      direction: 'higher_better',
      weight: 15,
      extractor: (s) =>
        s.high52w > s.low52w && s.cmp > 0
          ? clamp(((s.cmp - s.low52w) / (s.high52w - s.low52w)) * 100, 0, 100)
          : Number.NaN,
      isValid: isAnyFinite,
    },
    {
      key: 'lt_dma200DistPct',
      label: '200-DMA Extension',
      unit: '%',
      direction: 'higher_better',
      weight: 20,
      extractor: (s) =>
        s.dma200 > 0 && s.cmp > 0 ? ((s.cmp - s.dma200) / s.dma200) * 100 : Number.NaN,
      isValid: isAnyFinite,
      rankTransform: (v) => clamp(v, -50, 45),
    },
  ];

  const mediumTermSpecs: MetricSpec[] = [
    {
      key: 'mt_rel3mPct',
      label: '3M Rel vs Nifty 500',
      unit: '%',
      direction: 'higher_better',
      weight: 30,
      extractor: (s) => s.change3mPct - benchmark.change3mPct,
      isValid: isAnyFinite,
    },
    {
      key: 'mt_rel1mPct',
      label: '1M Rel vs Nifty 500',
      unit: '%',
      direction: 'higher_better',
      weight: 25,
      extractor: (s) => s.change1mPct - benchmark.change1mPct,
      isValid: isAnyFinite,
    },
    {
      key: 'mt_dma50DistPct',
      label: '50-DMA Extension',
      unit: '%',
      direction: 'higher_better',
      weight: 20,
      extractor: (s) =>
        s.dma50 > 0 && s.cmp > 0 ? ((s.cmp - s.dma50) / s.dma50) * 100 : Number.NaN,
      isValid: isAnyFinite,
      rankTransform: (v) => clamp(v, -35, 35),
    },
    {
      key: 'mt_deliveryPct',
      label: 'BSE Delivery %',
      unit: '%',
      direction: 'higher_better',
      weight: 15,
      extractor: (s) => s.deliveryPct,
      isValid: isPositiveFinite,
      rankTransform: (v) => clamp(v, 5, 85),
    },
    {
      key: 'mt_epsRevisionTrendPct',
      label: 'EPS Revision Trend',
      unit: '%',
      direction: 'higher_better',
      weight: 10,
      extractor: (s) => s.epsRevisionTrendPct,
      isValid: isNonZeroFinite,
      requireHighCoverage: true,
    },
  ];

  const swingSpecs: MetricSpec[] = [
    {
      key: 'sw_change10dPct',
      label: '10D Price Return',
      unit: '%',
      direction: 'higher_better',
      weight: 25,
      extractor: (s) => (typeof s.change10dPct === 'number' ? s.change10dPct : Number.NaN),
      isValid: isAnyFinite,
    },
    {
      key: 'sw_change5dPct',
      label: '5D Price Return',
      unit: '%',
      direction: 'higher_better',
      weight: 25,
      extractor: (s) => (typeof s.change5dPct === 'number' ? s.change5dPct : Number.NaN),
      isValid: isAnyFinite,
    },
    {
      key: 'sw_ema20DistPct',
      label: '20-EMA Extension',
      unit: '%',
      direction: 'higher_better',
      weight: 20,
      extractor: (s) =>
        typeof s.swingEma20 === 'number' && s.swingEma20 > 0 && s.cmp > 0
          ? ((s.cmp - s.swingEma20) / s.swingEma20) * 100
          : Number.NaN,
      isValid: isAnyFinite,
      rankTransform: (v) => clamp(v, -12, 16),
    },
    {
      key: 'sw_rsi14',
      label: 'Daily RSI (14)',
      unit: '',
      direction: 'higher_better',
      weight: 15,
      extractor: (s) => (typeof s.swingRsi14 === 'number' ? s.swingRsi14 : Number.NaN),
      isValid: isPositiveFinite,
      // Reward swing sweet-spot momentum (50–70) and taper >72 overbought chase
      rankTransform: (rsi) => (rsi <= 70 ? rsi : Math.max(25, 70 - (rsi - 70) * 1.5)),
    },
    {
      key: 'sw_volRatio20d',
      label: 'Rel Volume (vs Avg)',
      unit: 'x',
      direction: 'higher_better',
      weight: 15,
      extractor: (s) => (typeof s.swingVolRatio20d === 'number' ? s.swingVolRatio20d : Number.NaN),
      isValid: isPositiveFinite,
      rankTransform: (v) => clamp(v, 0.2, 4.0),
    },
  ];

  const intradaySpecs: MetricSpec[] = [
    {
      key: 'id_chgPct',
      label: 'Intraday vs Prev Close',
      unit: '%',
      direction: 'higher_better',
      weight: 25,
      extractor: (s) =>
        isEligibleIntradayStock(s)
          ? ((s.cmp - s.intradayPrevClose!) / s.intradayPrevClose!) * 100
          : Number.NaN,
      isValid: isAnyFinite,
    },
    {
      key: 'id_openDrivePct',
      label: 'Open Drive (CMP vs Open)',
      unit: '%',
      direction: 'higher_better',
      weight: 25,
      extractor: (s) =>
        isEligibleIntradayStock(s)
          ? ((s.cmp - s.intradayOpen!) / s.intradayOpen!) * 100
          : Number.NaN,
      isValid: isAnyFinite,
    },
    {
      key: 'id_rangePosPct',
      label: 'Session Range Position',
      unit: '%',
      direction: 'higher_better',
      weight: 25,
      extractor: (s) =>
        isEligibleIntradayStock(s)
          ? s.intradayHigh! > s.intradayLow!
            ? clamp(
                ((s.cmp - s.intradayLow!) / (s.intradayHigh! - s.intradayLow!)) * 100,
                0,
                100
              )
            : 50
          : Number.NaN,
      isValid: isAnyFinite,
    },
    {
      key: 'id_vwapDistPct',
      label: 'Price vs Session VWAP',
      unit: '%',
      direction: 'higher_better',
      weight: 20,
      extractor: (s) =>
        isEligibleIntradayStock(s) && typeof s.intradayVwap === 'number' && s.intradayVwap > 0
          ? ((s.cmp - s.intradayVwap) / s.intradayVwap) * 100
          : Number.NaN,
      isValid: isAnyFinite,
      rankTransform: (v) => clamp(v, -6, 6),
    },
    {
      key: 'id_relVol',
      label: 'Session Relative Volume',
      unit: 'x',
      direction: 'higher_better',
      weight: 20,
      extractor: (s) =>
        isEligibleIntradayStock(s) &&
        typeof s.intradayVolume === 'number' &&
        s.intradayVolume > 0 &&
        typeof s.avgVolume10d === 'number' &&
        s.avgVolume10d > 0
          ? s.intradayVolume / s.avgVolume10d
          : Number.NaN,
      isValid: isPositiveFinite,
      rankTransform: (v) => clamp(v, 0.1, 5.0),
    },
  ];

  // Precompute universe & per-sector valid value arrays once per metric key -> O(N * M) instead of O(N^2 * M)
  const allSpecsMap = new Map<string, MetricSpec>();
  for (const spec of [
    ...valueSpecs(false),
    ...growthSpecs(false),
    ...momentumSpecs,
    ...longTermSpecs,
    ...mediumTermSpecs,
    ...swingSpecs,
    ...intradaySpecs,
  ]) {
    allSpecsMap.set(spec.key, spec);
  }

  const universeValidCache = new Map<string, number[]>();
  const sectorValidCache = new Map<string, number[]>();

  const getPoolValues = (spec: MetricSpec, pool: StockRecord[]): number[] => {
    const out: number[] = [];
    for (const s of pool) {
      if (spec.skipBfsi && isBfsiStock(s)) continue;
      const val = spec.extractor(s);
      if (spec.isValid(val, s)) {
        out.push(spec.rankTransform ? spec.rankTransform(val) : val);
      }
    }
    return out;
  };

  for (const [key, spec] of allSpecsMap.entries()) {
    universeValidCache.set(key, getPoolValues(spec, stocks));
    for (const [sectorKey, peers] of bySector.entries()) {
      sectorValidCache.set(`${sectorKey}::${key}`, getPoolValues(spec, peers));
    }
  }

  const finalizePillarMetrics = (entries: InternalMetricEntry[]): VgmMetricPercentile[] => {
    const totalWeight = entries.reduce((acc, m) => acc + m._weight, 0);
    return entries.map(({ _weight, ...rest }) => ({
      ...rest,
      weightPct: totalWeight > 0 ? round1((_weight / totalWeight) * 100) : 0,
    }));
  };

  const weightedMean = (entries: InternalMetricEntry[]): number | null => {
    if (entries.length === 0) return null;
    let sumW = 0;
    let sumWP = 0;
    for (const m of entries) {
      sumW += m._weight;
      sumWP += m.percentile * m._weight;
    }
    return sumW > 0 ? round2(sumWP / sumW) : null;
  };

  const stagedRaw = stocks.map((stock) => {
    const sectorKey = stock.sector && stock.sector.trim() ? stock.sector.trim() : 'Unclassified';
    const peers = bySector.get(sectorKey) ?? [stock];
    const bfsi = isBfsiStock(stock);

    const buildMetric = (spec: MetricSpec): InternalMetricEntry | null => {
      if (spec.skipBfsi && bfsi) return null;

      const validUnivVals = universeValidCache.get(spec.key) ?? [];
      const validPeerVals = sectorValidCache.get(`${sectorKey}::${spec.key}`) ?? [];

      // Zero-gap adaptive rule: skip deep-hydrated metrics unless >=70% of eligible peers OR universe carry them
      if (spec.requireHighCoverage) {
        const nonBfsiPeerDenom = spec.skipBfsi
          ? Math.max(1, peers.filter((p) => !isBfsiStock(p)).length)
          : Math.max(1, peers.length);
        const nonBfsiUnivDenom = spec.skipBfsi
          ? Math.max(1, stocks.filter((p) => !isBfsiStock(p)).length)
          : Math.max(1, stocks.length);

        const peerCov = validPeerVals.length / nonBfsiPeerDenom;
        const univCov = validUnivVals.length / nonBfsiUnivDenom;
        const passes = peers.length <= 3 ? univCov >= 0.7 : peerCov >= 0.7 || univCov >= 0.7;
        if (!passes) return null;
      }

      const rawExtracted = spec.extractor(stock);
      const effectiveVals = validPeerVals.length >= 2 ? validPeerVals : validUnivVals;
      const sectorMedian = effectiveVals.length > 0 ? computeMedian(effectiveVals) : 0;

      if (!spec.isValid(rawExtracted, stock)) {
        const penalty = spec.penaltyIf?.(stock) ?? null;
        if (!penalty) return null;
        return {
          key: spec.key,
          label: spec.label,
          rawValue: penalty.rawValue,
          unit: spec.unit,
          sectorMedian,
          percentile: penalty.percentile,
          direction: spec.direction,
          _weight: spec.weight,
        };
      }

      const rankVal = spec.rankTransform ? spec.rankTransform(rawExtracted) : rawExtracted;
      let percentile: number;
      if (validPeerVals.length >= 6) {
        percentile = computePeerPercentile(rankVal, validPeerVals, spec.direction);
      } else if (validPeerVals.length >= 2 && validUnivVals.length >= 2) {
        // Empirical-Bayes small-sector shrinkage toward full universe when peer count < 6
        const secPct = computePeerPercentile(rankVal, validPeerVals, spec.direction);
        const univPct = computePeerPercentile(rankVal, validUnivVals, spec.direction);
        const alpha = validPeerVals.length / 6;
        percentile = round1(alpha * secPct + (1 - alpha) * univPct);
      } else {
        percentile = computePeerPercentile(rankVal, validUnivVals, spec.direction);
      }

      return {
        key: spec.key,
        label: spec.label,
        rawValue: round2(rawExtracted),
        unit: spec.unit,
        sectorMedian,
        percentile,
        direction: spec.direction,
        _weight: spec.weight,
      };
    };

    const rawValueEntries = valueSpecs(bfsi)
      .map(buildMetric)
      .filter((m): m is InternalMetricEntry => m !== null);
    const rawGrowthEntries = growthSpecs(bfsi)
      .map(buildMetric)
      .filter((m): m is InternalMetricEntry => m !== null);
    const rawMomentumEntries = momentumSpecs
      .map(buildMetric)
      .filter((m): m is InternalMetricEntry => m !== null);

    const rawLongTermEntries = longTermSpecs
      .map(buildMetric)
      .filter((m): m is InternalMetricEntry => m !== null);
    const rawMediumTermEntries = mediumTermSpecs
      .map(buildMetric)
      .filter((m): m is InternalMetricEntry => m !== null);
    const rawSwingEntries = swingSpecs
      .map(buildMetric)
      .filter((m): m is InternalMetricEntry => m !== null);
    const rawIntradayEntries = isEligibleIntradayStock(stock)
      ? intradaySpecs.map(buildMetric).filter((m): m is InternalMetricEntry => m !== null)
      : [];

    const rawValueAvg = weightedMean(rawValueEntries);
    const rawGrowthAvg = weightedMean(rawGrowthEntries);
    const rawMomentumAvg = weightedMean(rawMomentumEntries);

    const rawLongTermAvg = rawLongTermEntries.length >= 2 ? weightedMean(rawLongTermEntries) : null;
    const rawMediumTermAvg =
      rawMediumTermEntries.length >= 2 ? weightedMean(rawMediumTermEntries) : null;
    const rawSwingAvg = rawSwingEntries.length >= 2 ? weightedMean(rawSwingEntries) : null;
    const rawIntradayAvg =
      rawIntradayEntries.length >= 2 ? weightedMean(rawIntradayEntries) : null;

    return {
      stock,
      peerCount: peers.length,
      rawValueAvg,
      rawGrowthAvg,
      rawMomentumAvg,
      rawLongTermAvg,
      rawMediumTermAvg,
      rawSwingAvg,
      rawIntradayAvg,
      valueMetrics: finalizePillarMetrics(rawValueEntries),
      growthMetrics: finalizePillarMetrics(rawGrowthEntries),
      momentumMetrics: finalizePillarMetrics(rawMomentumEntries),
      longTermMetrics: finalizePillarMetrics(rawLongTermEntries),
      mediumTermMetrics: finalizePillarMetrics(rawMediumTermEntries),
      swingMetrics: finalizePillarMetrics(rawSwingEntries),
      intradayMetrics: finalizePillarMetrics(rawIntradayEntries),
    };
  });

  // Cross-sectionally normalize V, G, and M to full 0..100 percentiles so each factor
  // eliminates double-averaging compression and spans the full A..F grade range.
  const allRawV = stagedRaw
    .map((item) => item.rawValueAvg)
    .filter((v): v is number => v !== null);
  const allRawG = stagedRaw
    .map((item) => item.rawGrowthAvg)
    .filter((v): v is number => v !== null);
  const allRawM = stagedRaw
    .map((item) => item.rawMomentumAvg)
    .filter((v): v is number => v !== null);

  const allRawLt = stagedRaw
    .map((item) => item.rawLongTermAvg)
    .filter((v): v is number => v !== null);
  const allRawMt = stagedRaw
    .map((item) => item.rawMediumTermAvg)
    .filter((v): v is number => v !== null);
  const allRawSw = stagedRaw
    .map((item) => item.rawSwingAvg)
    .filter((v): v is number => v !== null);
  const allRawId = stagedRaw
    .map((item) => item.rawIntradayAvg)
    .filter((v): v is number => v !== null);

  const classifyMomentumAlignment = (params: {
    lt: number | null;
    mt: number | null;
    sw: number | null;
    id: number | null;
    rsi14: number | null | undefined;
  }): { tag: MomentumAlignmentTag; label: string; summary: string } => {
    const { lt, mt, sw, id, rsi14 } = params;
    if (
      lt !== null &&
      mt !== null &&
      sw !== null &&
      lt >= 70 &&
      mt >= 70 &&
      sw >= 70 &&
      (id === null || id >= 60)
    ) {
      return {
        tag: 'ALL_HORIZON_LEADER',
        label: 'All-Horizon Leader',
        summary: 'Structural uptrend aligned across 6M–12M, 1M–3M, and Swing horizons.',
      };
    }
    if ((lt ?? 0) >= 65 && (mt ?? 0) >= 60 && sw !== null && sw < 45) {
      return {
        tag: 'PULLBACK_IN_UPTREND',
        label: 'Pullback in Uptrend',
        summary: 'Strong 1M–12M primary trend undergoing a short-term swing pullback.',
      };
    }
    if (
      lt !== null &&
      lt < 45 &&
      ((sw !== null && sw >= 65) || (mt !== null && mt >= 60 && (sw ?? 0) >= 55))
    ) {
      return {
        tag: 'EARLY_TURNAROUND',
        label: 'Early Turnaround',
        summary: 'Swing / Medium-Term momentum inflecting upward ahead of lagging 6M–12M base.',
      };
    }
    if (
      sw !== null &&
      sw >= 80 &&
      ((lt !== null && lt >= 60 && ((typeof rsi14 === 'number' && rsi14 >= 75) || (id !== null && id >= 85))) ||
        (id !== null && id >= 85 && lt !== null && lt < 55))
    ) {
      return {
        tag: 'OVEREXTENDED_CLIMAX',
        label: 'Overextended / Spike',
        summary: 'Extreme short-term stretch / intraday surge — watch exhaustion risk.',
      };
    }
    if (
      (lt ?? 100) < 35 &&
      (mt ?? 100) < 35 &&
      (sw === null || sw < 40)
    ) {
      return {
        tag: 'DOWNTREND_WEAKNESS',
        label: 'Downtrend Weakness',
        summary: 'Broad multi-horizon underperformance across Long, Medium, and Swing frames.',
      };
    }
    return {
      tag: 'MIXED_DRIFT',
      label: 'Mixed / Consolidation',
      summary: 'Mixed momentum signals across Long-Term, Medium-Term, and Swing timeframes.',
    };
  };

  const staged = stagedRaw.map((item) => {
    const valuePercentile =
      item.rawValueAvg !== null
        ? computePeerPercentile(item.rawValueAvg, allRawV, 'higher_better')
        : 50;
    const growthPercentile =
      item.rawGrowthAvg !== null
        ? computePeerPercentile(item.rawGrowthAvg, allRawG, 'higher_better')
        : 50;
    const momentumPercentile =
      item.rawMomentumAvg !== null
        ? computePeerPercentile(item.rawMomentumAvg, allRawM, 'higher_better')
        : 50;

    // Uniform equal-weighted baseline (33.3% Value / 33.3% Growth / 33.3% Momentum)
    const rawWeightedScore = round1(
      (valuePercentile + growthPercentile + momentumPercentile) / 3
    );

    const longTermScore =
      item.rawLongTermAvg !== null
        ? computePeerPercentile(item.rawLongTermAvg, allRawLt, 'higher_better')
        : null;
    const mediumTermScore =
      item.rawMediumTermAvg !== null
        ? computePeerPercentile(item.rawMediumTermAvg, allRawMt, 'higher_better')
        : null;
    const swingScore =
      item.rawSwingAvg !== null
        ? computePeerPercentile(item.rawSwingAvg, allRawSw, 'higher_better')
        : null;
    const intradayScore =
      item.rawIntradayAvg !== null
        ? allRawId.length >= 2
          ? computePeerPercentile(item.rawIntradayAvg, allRawId, 'higher_better')
          : round1(clamp(item.rawIntradayAvg, 0, 100))
        : null;

    const longTermReading: MomentumHorizonReading = {
      horizon: 'longTerm',
      label: 'Long-Term',
      timeframeLabel: '6M–12M',
      score: longTermScore,
      grade: longTermScore !== null ? percentileToGrade(longTermScore) : null,
      source: longTermScore !== null ? 'UNIVERSE' : 'UNAVAILABLE',
      metrics: item.longTermMetrics,
    };

    const mediumTermReading: MomentumHorizonReading = {
      horizon: 'mediumTerm',
      label: 'Medium-Term',
      timeframeLabel: '1M–3M',
      score: mediumTermScore,
      grade: mediumTermScore !== null ? percentileToGrade(mediumTermScore) : null,
      source: mediumTermScore !== null ? 'UNIVERSE' : 'UNAVAILABLE',
      metrics: item.mediumTermMetrics,
    };

    const swingReading: MomentumHorizonReading = {
      horizon: 'swing',
      label: 'Swing',
      timeframeLabel: '2D–15D',
      score: swingScore,
      grade: swingScore !== null ? percentileToGrade(swingScore) : null,
      source: swingScore !== null ? 'DAILY_BARS' : 'UNAVAILABLE',
      metrics: item.swingMetrics,
    };

    const intradayFeed = item.stock.intradayFeedSource ?? 'UNAVAILABLE';
    const intradayReading: MomentumHorizonReading = {
      horizon: 'intraday',
      label: 'Intraday',
      timeframeLabel: 'Session',
      score: intradayScore,
      grade: intradayScore !== null ? percentileToGrade(intradayScore) : null,
      source:
        intradayScore !== null && (intradayFeed === 'YAHOO_REALTIME' || intradayFeed === 'BROKER_FYERS')
          ? intradayFeed
          : 'UNAVAILABLE',
      asOfIso: item.stock.intradayQuoteTimeIso ?? undefined,
      metrics: intradayScore !== null ? item.intradayMetrics : [],
    };

    const align = classifyMomentumAlignment({
      lt: longTermScore,
      mt: mediumTermScore,
      sw: swingScore,
      id: intradayScore,
      rsi14: item.stock.swingRsi14,
    });

    const dataQualityNote =
      intradayReading.source === 'UNAVAILABLE'
        ? item.stock.intradayDelayMinutes && item.stock.intradayDelayMinutes > 0
          ? `Yahoo intraday delayed (${item.stock.intradayDelayMinutes}m) — connect Fyers Broker for real-time Intraday Momentum.`
          : 'Real-time session feed unavailable — connect Fyers Broker for live Intraday Momentum.'
        : intradayReading.source === 'BROKER_FYERS'
        ? 'Yahoo delayed — automatically switched to Fyers real-time Broker feed.'
        : 'Real-time Yahoo session feed active.';

    const momentumHorizons: MomentumHorizonsBreakdown = {
      longTerm: longTermReading,
      mediumTerm: mediumTermReading,
      swing: swingReading,
      intraday: intradayReading,
      alignmentTag: align.tag,
      alignmentLabel: align.label,
      alignmentSummary: align.summary,
      dataQualityNote,
    };

    return {
      ...item,
      valuePercentile,
      growthPercentile,
      momentumPercentile,
      rawWeightedScore,
      momentumHorizons,
    };
  });

  const allRawCompositeScores = staged.map((item) => item.rawWeightedScore);

  return staged.map((item) => {
    // Universe percentile rank (0..100) drives the uniform quintile Grade A..F (Top 20% = A)
    const compositeScore = computePeerPercentile(
      item.rawWeightedScore,
      allRawCompositeScores,
      'higher_better'
    );
    const vGrade = percentileToGrade(item.valuePercentile);
    const gGrade = percentileToGrade(item.growthPercentile);
    const mGrade = percentileToGrade(item.momentumPercentile);
    const vgmGrade = percentileToGrade(compositeScore);

    const vgmBreakdown: VgmBreakdown = {
      valuePercentile: item.valuePercentile,
      growthPercentile: item.growthPercentile,
      momentumPercentile: item.momentumPercentile,
      rawWeightedScore: item.rawWeightedScore,
      compositeScore,
      vGrade,
      gGrade,
      mGrade,
      vgmGrade,
      sectorPeerCount: item.peerCount,
      valueMetrics: item.valueMetrics,
      growthMetrics: item.growthMetrics,
      momentumMetrics: item.momentumMetrics,
      momentumHorizons: item.momentumHorizons,
    };

    return {
      ...item.stock,
      vGrade,
      gGrade,
      mGrade,
      vgmGrade,
      vgmScore: Math.round(compositeScore),
      vgmBreakdown,
    };
  });
}

/**
 * NSE 4-Tier Hierarchy & Relative Rotation Graph (RRG) Engine.
 * Aggregates stocks across: Macro-Economic Sector -> Sector -> Industry -> Basic Industry.
 * Composite Score = 40% Relative Strength vs Nifty 500 + 30% Breadth % (50/200 DMA) + 30% YoY Earnings Growth.
 */
function aggregateHierarchyLevel(
  stocks: StockRecord[],
  level: HierarchyLevel,
  benchmark: Nifty500Benchmark
): HierarchyBucketRanking[] {
  const groups = new Map<
    string,
    { displayName: string; parentLabel: string; items: StockRecord[] }
  >();

  for (const s of stocks) {
    const macroLabel =
      s.macroSector && s.macroSector.trim() ? s.macroSector.trim() : 'Unclassified';
    let sectorLabel = s.sector && s.sector.trim() ? s.sector.trim() : 'Unclassified';
    if (level === 'sector') {
      const lowerSec = sectorLabel.toLowerCase();
      if (lowerSec.includes('financ') || lowerSec.includes('bank') || lowerSec.includes('bfsi')) {
        const upperTicker = (s.ticker ?? '').trim().toUpperCase();
        const upperName = (s.name ?? '').trim().toUpperCase();
        const upperIndustry = (s.industry ?? s.basicIndustry ?? '').toUpperCase();
        const isPsu =
          upperTicker === 'SBIN' ||
          upperTicker === 'PNB' ||
          upperTicker === 'BANKBARODA' ||
          upperTicker === 'CANBK' ||
          upperTicker === 'UNIONBANK' ||
          upperTicker === 'BANKINDIA' ||
          upperTicker === 'INDIANB' ||
          upperTicker === 'UCOBANK' ||
          upperTicker === 'CENTRALBK' ||
          upperTicker === 'MAHABANK' ||
          upperTicker === 'IOB' ||
          upperTicker === 'PSB' ||
          upperName.includes('STATE BANK') ||
          upperName.includes('PUNJAB NATIONAL') ||
          upperName.includes('CANARA') ||
          upperName.includes('BARODA') ||
          upperName.includes('UNION BANK') ||
          upperIndustry.includes('PUBLIC SECTOR') ||
          upperIndustry.includes('PSU');

        const isPrivate =
          upperTicker === 'HDFCBANK' ||
          upperTicker === 'ICICIBANK' ||
          upperTicker === 'AXISBANK' ||
          upperTicker === 'KOTAKBANK' ||
          upperTicker === 'INDUSINDBK' ||
          upperTicker === 'FEDERALBNK' ||
          upperTicker === 'IDFCFIRSTB' ||
          upperTicker === 'AUBANK' ||
          upperTicker === 'BANDHANBNK' ||
          upperTicker === 'RBLBANK' ||
          upperTicker === 'CSBBANK' ||
          upperName.includes('HDFC') ||
          upperName.includes('ICICI') ||
          upperName.includes('AXIS') ||
          upperName.includes('KOTAK') ||
          upperName.includes('INDUSIND') ||
          upperIndustry.includes('PRIVATE SECTOR');

        if (isPsu) {
          sectorLabel = 'PSU Bank';
        } else if (isPrivate) {
          sectorLabel = 'Private Bank';
        } else {
          sectorLabel = 'Financial Services';
        }
      }
    }
    const groupLabel =
      s.group !== undefined
        ? s.group && s.group.trim()
          ? s.group.trim()
          : 'Unclassified'
        : s.industry && s.industry.trim()
        ? s.industry.trim()
        : 'Unclassified';
    const industryLabel =
      s.group !== undefined
        ? (s.industry && s.industry.trim()) ||
          (s.basicIndustry && s.basicIndustry.trim()) ||
          'Unclassified'
        : (s.basicIndustry && s.basicIndustry.trim()) ||
          (s.industry && s.industry.trim()) ||
          'Unclassified';

    const displayName =
      level === 'macroSector'
        ? macroLabel
        : level === 'sector'
        ? sectorLabel
        : level === 'industry'
        ? groupLabel
        : industryLabel;

    const bucketKey =
      level === 'macroSector'
        ? macroLabel
        : level === 'sector'
        ? sectorLabel
        : level === 'industry'
        ? `${sectorLabel}::${groupLabel}`
        : `${sectorLabel}::${groupLabel}::${industryLabel}`;

    const parentLabel =
      level === 'macroSector'
        ? 'NSE Nifty 500'
        : level === 'sector'
        ? macroLabel
        : level === 'industry'
        ? `${macroLabel} › ${sectorLabel}`
        : `${sectorLabel} › ${groupLabel}`;

    const existing = groups.get(bucketKey);
    if (existing) {
      existing.items.push(s);
    } else {
      groups.set(bucketKey, { displayName, parentLabel, items: [s] });
    }
  }

  const buckets: HierarchyBucketRanking[] = [];

  for (const [bucketKey, { displayName: name, parentLabel, items }] of groups.entries()) {
    const count = items.length;
    const avg1d = mean(items.map((s) => s.change1dPct));
    const avg1m = mean(items.map((s) => s.change1mPct));
    const avg3m = mean(items.map((s) => s.change3mPct));
    const avgPe = mean(items.map((s) => s.fwdPe));
    const avgEpsGrowth = mean(items.map((s) => s.epsGrowthPct));

    const breadth50Pct = round1((items.filter((s) => s.above50Dma).length / count) * 100);
    const breadth200Pct = round1((items.filter((s) => s.above200Dma).length / count) * 100);
    const breadthPct = round1((breadth50Pct + breadth200Pct) / 2);

    const rel1m = avg1m - benchmark.change1mPct;
    const rel3m = avg3m - benchmark.change3mPct;
    const blendedRelReturn = 0.6 * rel1m + 0.4 * rel3m;

    // 40% Relative Strength vs Nifty 500, 30% Breadth (50/200 DMA), 30% Aggregate YoY Earnings Growth
    const relativeStrengthScore = round1(clamp(50 + blendedRelReturn * 4.5, 0, 100));
    const breadthScore = round1(clamp(breadthPct, 0, 100));
    const earningsGrowthScore = round1(clamp(38 + avgEpsGrowth * 2.2, 0, 100));

    const compositeScore = round1(
      0.4 * relativeStrengthScore + 0.3 * breadthScore + 0.3 * earningsGrowthScore
    );

    // JdK RS-Ratio (X-axis) & RS-Momentum (Y-axis) centered at 100.0
    const rsRatio = round1(clamp(100 + blendedRelReturn * 0.72, 91.5, 108.5));
    const rsMomentum = round1(clamp(100 + avg1d * 2.0 + (rel1m - rel3m * 0.42) * 0.65, 91.5, 108.5));
    const quadrant = classifyRrgQuadrant(rsRatio, rsMomentum);

    const sortedConstituents = [...items].sort(
      (a, b) => b.vgmScore - a.vgmScore || b.change1mPct - a.change1mPct
    );
    const vgm = aggregateVgmFactorScores(items);

    buckets.push({
      id: `${level}:${bucketKey.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      level,
      name,
      parentLabel,
      rank: 0,
      compositeScore,
      relativeStrengthScore,
      breadthScore,
      earningsGrowthScore,
      change1dPct: round2(avg1d),
      change1mPct: round2(avg1m),
      change3mPct: round2(avg3m),
      relativeReturn1mPct: round2(rel1m),
      breadth50Pct,
      breadth200Pct,
      breadthPct,
      avgPe: round1(avgPe),
      avgEpsGrowthPct: round1(avgEpsGrowth),
      rsRatio,
      rsMomentum,
      quadrant,
      stockCount: count,
      leaderTicker: sortedConstituents[0]?.ticker ?? '--',
      constituentTickers: sortedConstituents.map((s) => s.ticker),
      vgm,
    });
  }

  const gradedBuckets = applyTierQuintileGrades(
    buckets,
    (b) => b.vgm,
    (b, nextVgm) => ({ ...b, vgm: nextVgm })
  );

  gradedBuckets.sort((a, b) => b.compositeScore - a.compositeScore || b.rsRatio - a.rsRatio);
  return gradedBuckets.map((b, idx) => ({ ...b, rank: idx + 1 }));
}

export function computeHierarchyRankings(
  stocks: StockRecord[],
  benchmark: Nifty500Benchmark = DEFAULT_NIFTY500_BENCHMARK
): HierarchyRankingsResult {
  return {
    benchmark1mPct: benchmark.change1mPct,
    benchmark3mPct: benchmark.change3mPct,
    macroSector: aggregateHierarchyLevel(stocks, 'macroSector', benchmark),
    sector: aggregateHierarchyLevel(stocks, 'sector', benchmark),
    industry: aggregateHierarchyLevel(stocks, 'industry', benchmark),
    basicIndustry: aggregateHierarchyLevel(stocks, 'basicIndustry', benchmark),
  };
}

/**
 * Rebase 12-month monthly close prices to 100.0 at index 0 for clean peer benchmarking.
 */
export function buildRebasedPriceSeries12m(basket: StockRecord[]): RebasedPricePoint[] {
  if (basket.length === 0) return [];
  const baseMonths = basket[0].priceHistory12m.map((p) => p.month);

  return baseMonths.map((month, idx) => {
    const point: RebasedPricePoint = { month };
    for (const stock of basket) {
      const series = stock.priceHistory12m;
      const startClose = series[0]?.close || stock.cmp || 1;
      const closeAtIdx = series[idx]?.close ?? stock.cmp;
      point[stock.ticker] = idx === 0 ? 100 : round2((closeAtIdx / startClose) * 100);
    }
    return point;
  });
}

export type PeerCompareValidationResult =
  | { ok: true; data: PeerCompareResponse }
  | { ok: false; status: number; error: string };

/**
 * Strict Same-Sector Peer Compare Guard (shared by Express API & React frontend).
 * Rejects any cross-sector comparison (and cross-industry when sameIndustryOnly is true).
 */
export function validateAndBuildPeerComparison(
  stocks: StockRecord[],
  primaryTickerRaw: string,
  peerTickersRaw: string[] = [],
  sameIndustryOnly = false
): PeerCompareValidationResult {
  const primaryTicker = primaryTickerRaw.trim().toUpperCase();
  const primary = stocks.find((s) => s.ticker === primaryTicker);

  if (!primary) {
    return {
      ok: false,
      status: 400,
      error: `Primary ticker "${primaryTicker || 'empty'}" was not found in the Nifty 500 universe.`,
    };
  }

  const eligibleStocks = stocks
    .filter(
      (s) =>
        s.ticker !== primary.ticker &&
        s.sector === primary.sector &&
        (!sameIndustryOnly || s.industry === primary.industry)
    )
    .sort((a, b) => b.vgmScore - a.vgmScore || b.marketCapCr - a.marketCapCr);

  const normalizedPeers = Array.from(
    new Set(
      peerTickersRaw
        .map((t) => t.trim().toUpperCase())
        .filter((t) => t.length > 0 && t !== primary.ticker)
    )
  );

  if (normalizedPeers.length > 3) {
    return {
      ok: false,
      status: 400,
      error: 'You can compare a maximum of 4 stocks side-by-side (Primary + up to 3 peers).',
    };
  }

  const resolvedPeers: StockRecord[] = [];
  for (const ticker of normalizedPeers) {
    const candidate = stocks.find((s) => s.ticker === ticker);
    if (!candidate) {
      return {
        ok: false,
        status: 400,
        error: `Comparison peer "${ticker}" was not found in the Nifty 500 universe.`,
      };
    }
    if (candidate.sector !== primary.sector) {
      return {
        ok: false,
        status: 400,
        error: `Cross-sector comparison blocked: ${candidate.ticker} (${candidate.sector}) cannot be compared against ${primary.ticker} (${primary.sector}). Select same-sector peers only.`,
      };
    }
    if (sameIndustryOnly && candidate.industry !== primary.industry) {
      return {
        ok: false,
        status: 400,
        error: `Exact-industry filter active: ${candidate.ticker} (${candidate.industry}) does not match ${primary.ticker} (${primary.industry}).`,
      };
    }
    resolvedPeers.push(candidate);
  }

  // If no explicit peers were supplied, auto-populate top 2 eligible same-sector peers (up to 3 total)
  const finalPeers =
    resolvedPeers.length > 0 ? resolvedPeers : eligibleStocks.slice(0, Math.min(2, eligibleStocks.length));

  const basket = [primary, ...finalPeers];
  const rebasedSeries12m = buildRebasedPriceSeries12m(basket);

  return {
    ok: true,
    data: {
      primary,
      peers: finalPeers,
      eligiblePeers: eligibleStocks.map((s) => ({
        ticker: s.ticker,
        name: s.name,
        sector: s.sector ?? 'Unclassified',
        industry: s.industry,
        basicIndustry: s.basicIndustry,
        vgmGrade: s.vgmGrade,
        cmp: s.cmp,
      })),
      sector: primary.sector ?? 'Unclassified',
      industry: primary.industry,
      sameIndustryOnly,
      rebasedSeries12m,
    },
  };
}

/**
 * Highlights the best metric value in each Peer Compare row.
 */
export function findBestPeerTickers(
  basket: StockRecord[],
  extractor: (s: StockRecord) => number,
  mode: 'max' | 'min_positive',
  isValid?: (s: StockRecord, val: number) => boolean
): Set<string> {
  if (basket.length === 0) return new Set();
  const candidates = basket.filter((s) => {
    const val = extractor(s);
    if (!Number.isFinite(val)) return false;
    if (mode === 'min_positive' && val <= 0) return false;
    if (isValid && !isValid(s, val)) return false;
    return true;
  });

  if (candidates.length === 0) return new Set();

  const bestVal =
    mode === 'min_positive'
      ? Math.min(...candidates.map(extractor))
      : Math.max(...candidates.map(extractor));

  return new Set(
    candidates.filter((s) => Math.abs(extractor(s) - bestVal) < 1e-6).map((s) => s.ticker)
  );
}

export interface SectorIntradayConstituentItem {
  ticker: string;
  name: string;
  sector: string;
  marketCapCr: number;
  cmp: number;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  vwap: number | null;
  feedSource: MomentumHorizonFeedSource;
  isLiveIntraday: boolean;
  prevCloseReturnPct: number | null;
  openReturnPct: number | null;
  overnightGapPct: number | null;
  activeReturnPct: number | null;
  dayRangePosPct: number | null;
  intradayRvol: number | null;
  quoteTimeIso: string | null;
}

export interface SectorIntradayBucket {
  sector: string;
  totalStockCount: number;
  eligibleCount: number;
  yahooRealtimeCount: number;
  brokerFyersCount: number;
  unavailableCount: number;
  totalMarketCapCr: number;
  eligibleMarketCapCr: number;
  capWeightedReturnPct: number | null;
  equalWeightedReturnPct: number | null;
  prevCloseWeightedPct: number | null;
  openWeightedPct: number | null;
  avgGapPct: number | null;
  avgIntradayRvol: number | null;
  advancers: number;
  decliners: number;
  flatCount: number;
  leader: SectorIntradayConstituentItem | null;
  laggard: SectorIntradayConstituentItem | null;
  constituents: SectorIntradayConstituentItem[];
}

export interface SectorIntradayHeatmapResult {
  baseline: HeatmapBaselineMode;
  totalStocks: number;
  eligibleStocks: number;
  yahooRealtimeCount: number;
  brokerFyersCount: number;
  unavailableCount: number;
  advancingSectors: number;
  decliningSectors: number;
  sectors: SectorIntradayBucket[];
}

/**
 * Pure, zero-hallucination Daily Intraday Sector Heatmap aggregator.
 * Computes cap-weighted & equal-weighted sector moves strictly from verified
 * real-time feeds (YAHOO_REALTIME or BROKER_FYERS) with valid Open & Prev Close,
 * switching cleanly between Previous Day Close and Today's Open baselines.
 */
export function buildSectorIntradayHeatmap(
  stocks: StockRecord[],
  baseline: HeatmapBaselineMode = 'PREV_CLOSE'
): SectorIntradayHeatmapResult {
  const bySector = new Map<string, StockRecord[]>();
  for (const s of stocks) {
    const sector = s.sector && s.sector.trim() ? s.sector.trim() : 'Unclassified';
    const arr = bySector.get(sector);
    if (arr) arr.push(s);
    else bySector.set(sector, [s]);
  }

  let yahooRealtimeTotal = 0;
  let brokerFyersTotal = 0;
  let unavailableTotal = 0;
  let eligibleTotal = 0;

  const sectors: SectorIntradayBucket[] = [];

  for (const [sector, members] of bySector.entries()) {
    let eligibleCount = 0;
    let yahooCount = 0;
    let fyersCount = 0;
    let unavailableCount = 0;
    let totalMarketCapCr = 0;
    let eligibleMarketCapCr = 0;

    let prevCloseWeightedSum = 0;
    let openWeightedSum = 0;
    let capWeightDenom = 0;

    let prevCloseEqSum = 0;
    let openEqSum = 0;
    let gapSum = 0;
    const rvols: number[] = [];

    let advancers = 0;
    let decliners = 0;
    let flatCount = 0;

    const constituents: SectorIntradayConstituentItem[] = [];

    for (const s of members) {
      const mcap = s.marketCapCr > 0 ? s.marketCapCr : 0;
      totalMarketCapCr += mcap;
      const live = isEligibleIntradayStock(s);

      if (live) {
        eligibleCount += 1;
        eligibleTotal += 1;
        eligibleMarketCapCr += mcap;

        const feed: MomentumHorizonFeedSource =
          s.intradayFeedSource === 'BROKER_FYERS' ? 'BROKER_FYERS' : 'YAHOO_REALTIME';
        if (feed === 'BROKER_FYERS') {
          fyersCount += 1;
          brokerFyersTotal += 1;
        } else {
          yahooCount += 1;
          yahooRealtimeTotal += 1;
        }

        const prevClose = s.intradayPrevClose!;
        const open = s.intradayOpen!;
        const high = s.intradayHigh!;
        const low = s.intradayLow!;
        const hasSyntheticFlatOpen =
          Math.abs(open - s.cmp) < 0.005 &&
          Math.abs(high - s.cmp) < 0.005 &&
          Math.abs(low - s.cmp) < 0.005 &&
          Math.abs(s.cmp - prevClose) > 0.01;

        const prevCloseReturnPct = round2(((s.cmp - prevClose) / prevClose) * 100);
        const openReturnPct = hasSyntheticFlatOpen
          ? 0
          : round2(((s.cmp - open) / open) * 100);
        const overnightGapPct = round2(((open - prevClose) / prevClose) * 100);
        const activeReturnPct =
          baseline === 'PREV_CLOSE' ? prevCloseReturnPct : openReturnPct;
        const dayRangePosPct =
          high > low ? round1(Math.max(0, Math.min(100, ((s.cmp - low) / (high - low)) * 100))) : 50;
        const intradayRvol = getStockIntradayRvol(s);

        const weight = mcap > 0 ? mcap : 1;
        capWeightDenom += weight;
        prevCloseWeightedSum += prevCloseReturnPct * weight;
        openWeightedSum += openReturnPct * weight;

        prevCloseEqSum += prevCloseReturnPct;
        openEqSum += openReturnPct;
        gapSum += overnightGapPct;
        if (intradayRvol !== null) rvols.push(intradayRvol);

        if (activeReturnPct > 0.005) advancers += 1;
        else if (activeReturnPct < -0.005) decliners += 1;
        else flatCount += 1;

        constituents.push({
          ticker: s.ticker,
          name: s.name,
          sector,
          marketCapCr: mcap,
          cmp: s.cmp,
          open,
          high,
          low,
          prevClose,
          vwap: typeof s.intradayVwap === 'number' && s.intradayVwap > 0 ? s.intradayVwap : null,
          feedSource: feed,
          isLiveIntraday: true,
          prevCloseReturnPct,
          openReturnPct,
          overnightGapPct,
          activeReturnPct,
          dayRangePosPct,
          intradayRvol,
          quoteTimeIso: s.intradayQuoteTimeIso ?? null,
        });
      } else {
        unavailableCount += 1;
        unavailableTotal += 1;
        constituents.push({
          ticker: s.ticker,
          name: s.name,
          sector,
          marketCapCr: mcap,
          cmp: s.cmp,
          open: null,
          high: null,
          low: null,
          prevClose: null,
          vwap: null,
          feedSource: 'UNAVAILABLE',
          isLiveIntraday: false,
          prevCloseReturnPct: null,
          openReturnPct: null,
          overnightGapPct: null,
          activeReturnPct: null,
          dayRangePosPct: null,
          intradayRvol: null,
          quoteTimeIso: s.intradayQuoteTimeIso ?? null,
        });
      }
    }

    constituents.sort((a, b) => {
      if (a.isLiveIntraday !== b.isLiveIntraday) return a.isLiveIntraday ? -1 : 1;
      if (a.activeReturnPct !== null && b.activeReturnPct !== null) {
        const diff = b.activeReturnPct - a.activeReturnPct;
        if (Math.abs(diff) > 1e-6) return diff;
      }
      return b.marketCapCr - a.marketCapCr;
    });

    const prevCloseWeightedPct =
      eligibleCount > 0 && capWeightDenom > 0
        ? round2(prevCloseWeightedSum / capWeightDenom)
        : null;
    const openWeightedPct =
      eligibleCount > 0 && capWeightDenom > 0
        ? round2(openWeightedSum / capWeightDenom)
        : null;
    const capWeightedReturnPct =
      baseline === 'PREV_CLOSE' ? prevCloseWeightedPct : openWeightedPct;
    const equalWeightedReturnPct =
      eligibleCount > 0
        ? round2((baseline === 'PREV_CLOSE' ? prevCloseEqSum : openEqSum) / eligibleCount)
        : null;
    const avgGapPct = eligibleCount > 0 ? round2(gapSum / eligibleCount) : null;
    const avgIntradayRvol = rvols.length > 0 ? round2(mean(rvols)) : null;

    const liveConstituents = constituents.filter((c) => c.isLiveIntraday);
    const leader = liveConstituents[0] ?? null;
    const laggard =
      liveConstituents.length > 0 ? liveConstituents[liveConstituents.length - 1] : null;

    sectors.push({
      sector,
      totalStockCount: members.length,
      eligibleCount,
      yahooRealtimeCount: yahooCount,
      brokerFyersCount: fyersCount,
      unavailableCount,
      totalMarketCapCr: Math.round(totalMarketCapCr),
      eligibleMarketCapCr: Math.round(eligibleMarketCapCr),
      capWeightedReturnPct,
      equalWeightedReturnPct,
      prevCloseWeightedPct,
      openWeightedPct,
      avgGapPct,
      avgIntradayRvol,
      advancers,
      decliners,
      flatCount,
      leader,
      laggard,
      constituents,
    });
  }

  sectors.sort((a, b) => {
    const aHas = a.capWeightedReturnPct !== null;
    const bHas = b.capWeightedReturnPct !== null;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (aHas && bHas) {
      const diff = (b.capWeightedReturnPct ?? 0) - (a.capWeightedReturnPct ?? 0);
      if (Math.abs(diff) > 1e-6) return diff;
    }
    return b.totalMarketCapCr - a.totalMarketCapCr;
  });

  const advancingSectors = sectors.filter(
    (s) => s.capWeightedReturnPct !== null && s.capWeightedReturnPct > 0.005
  ).length;
  const decliningSectors = sectors.filter(
    (s) => s.capWeightedReturnPct !== null && s.capWeightedReturnPct < -0.005
  ).length;

  return {
    baseline,
    totalStocks: stocks.length,
    eligibleStocks: eligibleTotal,
    yahooRealtimeCount: yahooRealtimeTotal,
    brokerFyersCount: brokerFyersTotal,
    unavailableCount: unavailableTotal,
    advancingSectors,
    decliningSectors,
    sectors,
  };
}
