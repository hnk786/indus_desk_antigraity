import fs from 'node:fs';
import path from 'node:path';
import type {
  FundOverlapComparisonResult,
  MutualFundHoldingItem,
  MutualFundScheme,
  PortfolioTracker4MResult,
  RollingReturnsResult,
  SipXirrResult,
  StockMfOwnership,
  StockRecord,
} from '../../src/types/market.ts';
import {
  computeCategoryAverages,
  computeFundOverlapComparison,
  computeHistoricalSipXirr,
  computeInvertedStockMfOwnership,
  computeMutualFundStarRatings,
  computePortfolioTracker4M,
  computeRollingReturns,
} from '../engines/mfEngine.ts';
import {
  fetchRupeevestNavHistory,
  fetchRupeevestPortfolioTracker,
  fetchRupeevestScreenerSchemes,
  getCachedRupeevestHoldingsMap,
  getCachedRupeevestStockMfMap,
  validateRupeevestSchemeCode,
} from './rupeevestService.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const MASTER_CACHE_FILE = path.join(CACHE_DIR, 'mf-master-snapshot.json');
const BUNDLED_MASTER_FILE = path.resolve(process.cwd(), 'server', 'data', 'mf-master-snapshot.json');
const ANALYTICS_CACHE_FILE = path.join(CACHE_DIR, 'mf-analytics-cache.json');
const BUNDLED_ANALYTICS_FILE = path.resolve(process.cwd(), 'server', 'data', 'mf-analytics-precomputed.json');

export const MF_BI_MONTHLY_TTL_MS = 15 * 24 * 60 * 60 * 1000; // 15 days

export interface PrecomputedMfMasterSnapshot {
  fetchedAt: number;
  lastSyncedIso: string;
  nextSyncDueIso: string;
  disclosureMonth?: string;
  isStale?: boolean;
  source: string;
  usedFallbackCache?: boolean;
  liveError?: string;
  schemes: MutualFundScheme[];
  categoryAverages: ReturnType<typeof computeCategoryAverages>;
  stockMfOwnership: Record<string, StockMfOwnership>;
  cacheHit: boolean;
}

interface AnalyticsCacheStore {
  updatedAt: number;
  rolling: Record<string, { fetchedAt: number; data: RollingReturnsResult }>;
  sipXirr: Record<string, { fetchedAt: number; data: SipXirrResult }>;
  overlap: Record<string, { fetchedAt: number; data: FundOverlapComparisonResult }>;
  holdings4m: Record<
    string,
    { fetchedAt: number; topHoldings: MutualFundHoldingItem[]; data: PortfolioTracker4MResult }
  >;
}

let memoryMaster: Omit<PrecomputedMfMasterSnapshot, 'cacheHit'> | null = null;
let inFlightMaster: Promise<PrecomputedMfMasterSnapshot> | null = null;
let memoryAnalytics: AnalyticsCacheStore | null = null;

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function emptyAnalyticsStore(): AnalyticsCacheStore {
  return {
    updatedAt: Date.now(),
    rolling: {},
    sipXirr: {},
    overlap: {},
    holdings4m: {},
  };
}

function loadAnalyticsStore(): AnalyticsCacheStore {
  if (memoryAnalytics) return memoryAnalytics;
  for (const filePath of [ANALYTICS_CACHE_FILE, BUNDLED_ANALYTICS_FILE]) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<AnalyticsCacheStore>;
      if (parsed && typeof parsed === 'object') {
        const now = Date.now();
        const isBundled = filePath === BUNDLED_ANALYTICS_FILE;
        const refreshTimestamps = <T extends { fetchedAt: number }>(
          rec?: Record<string, T>
        ): Record<string, T> => {
          if (!rec) return {};
          if (!isBundled) return rec;
          const fallbackTs = parsed.updatedAt ?? 0;
          const out: Record<string, T> = {};
          for (const [k, v] of Object.entries(rec)) {
            if (v) out[k] = { ...v, fetchedAt: v.fetchedAt || fallbackTs };
          }
          return out;
        };
        memoryAnalytics = {
          updatedAt: parsed.updatedAt ?? 0,
          rolling: refreshTimestamps(parsed.rolling),
          sipXirr: refreshTimestamps(parsed.sipXirr),
          overlap: refreshTimestamps(parsed.overlap),
          holdings4m: refreshTimestamps(parsed.holdings4m),
        };
        return memoryAnalytics;
      }
    } catch {
      // try next fallback
    }
  }
  memoryAnalytics = emptyAnalyticsStore();
  return memoryAnalytics;
}

function persistAnalyticsStore() {
  if (!memoryAnalytics) return;
  try {
    ensureCacheDir();
    memoryAnalytics.updatedAt = Date.now();
    fs.writeFileSync(ANALYTICS_CACHE_FILE, JSON.stringify(memoryAnalytics), 'utf8');
  } catch {
    // non-fatal
  }
}

export function clearMfAnalyticsCache() {
  memoryAnalytics = emptyAnalyticsStore();
  try {
    if (fs.existsSync(ANALYTICS_CACHE_FILE)) {
      fs.unlinkSync(ANALYTICS_CACHE_FILE);
    }
  } catch {
    // non-fatal
  }
}

function ensureRatedSchemesLocal(schemes: MutualFundScheme[]): MutualFundScheme[] {
  if (schemes.length === 0) return schemes;
  if (schemes[0]?.dataSource === 'rupeevest') return schemes;
  if (schemes.some((s) => s.ratingStatus === undefined)) {
    return computeMutualFundStarRatings(schemes);
  }
  return schemes;
}

function hydratePrecomputedHoldingsIntoSchemes(schemes: MutualFundScheme[]): void {
  const holdingsMap = getCachedRupeevestHoldingsMap();
  if (!holdingsMap || Object.keys(holdingsMap).length === 0) return;
  for (const s of schemes) {
    const h = holdingsMap[s.schemeCode];
    if (!h) continue;
    const needsEquity = !s.holdings4m || s.holdings4m.length === 0;
    const needsNonEq =
      (h.debtHoldings4m?.length ?? 0) > 0 && (!s.debtHoldings4m || s.debtHoldings4m.length === 0) ||
      (h.miscHoldings4m?.length ?? 0) > 0 && (!s.miscHoldings4m || s.miscHoldings4m.length === 0) ||
      (h.cashHoldings4m?.length ?? 0) > 0 && (!s.cashHoldings4m || s.cashHoldings4m.length === 0);
    if (!needsEquity && !needsNonEq) continue;
    s.disclosureMonths = h.disclosureMonths;
    if (needsEquity) {
      s.holdings4m = h.holdings4m;
      s.topHoldings = h.topHoldings;
      s.monthlyAllocations = h.monthlyAllocations;
    }
    if (h.debtHoldings4m) s.debtHoldings4m = h.debtHoldings4m;
    if (h.miscHoldings4m) s.miscHoldings4m = h.miscHoldings4m;
    if (h.cashHoldings4m) s.cashHoldings4m = h.cashHoldings4m;
    if (h.monthwiseAumCr) s.monthwiseAumCr = h.monthwiseAumCr;
    if (h.aumCr !== null && h.aumCr > 0) {
      s.aumCr = h.aumCr;
    }
  }
}

function detectDisclosureMonth(schemes: MutualFundScheme[]): string {
  for (const s of schemes) {
    const m = s.disclosureMonths?.[3];
    if (m && m !== 'Latest') return m;
  }
  return 'Latest';
}

export function mergeStockMfOwnership(
  stocks: StockRecord[],
  schemes: MutualFundScheme[],
  existingMap?: Record<string, StockMfOwnership>
): Record<string, StockMfOwnership> {
  const inverted =
    stocks.length > 0 && schemes.length > 0
      ? computeInvertedStockMfOwnership(stocks, schemes)
      : {};
  const rupeevestCached = getCachedRupeevestStockMfMap();
  return {
    ...inverted,
    ...(existingMap ?? {}),
    ...rupeevestCached,
  };
}

/**
 * Computes and caches rated schemes, category averages, and stock-to-MF ownership once
 * on a 15-day bi-monthly cadence (matching RupeeVest's monthly/bi-monthly refresh).
 */
export async function getPrecomputedMfMaster(options?: {
  forceRefresh?: boolean;
  stocks?: StockRecord[];
  fallbackSchemes?: MutualFundScheme[];
}): Promise<PrecomputedMfMasterSnapshot> {
  const forceRefresh = Boolean(options?.forceRefresh);
  const stocks = options?.stocks ?? [];
  const now = Date.now();

  if (!forceRefresh && memoryMaster && now - memoryMaster.fetchedAt < MF_BI_MONTHLY_TTL_MS) {
    // Enrich stockMfOwnership with any newly cached RupeeVest stock-MF entries without recomputing ratings
    const mergedOwnership =
      Object.keys(memoryMaster.stockMfOwnership).length > 0 || stocks.length === 0
        ? { ...memoryMaster.stockMfOwnership, ...getCachedRupeevestStockMfMap() }
        : mergeStockMfOwnership(stocks, memoryMaster.schemes);
    return {
      ...memoryMaster,
      stockMfOwnership: mergedOwnership,
      cacheHit: true,
    };
  }

  if (!forceRefresh) {
    for (const filePath of [MASTER_CACHE_FILE, BUNDLED_MASTER_FILE]) {
      if (!fs.existsSync(filePath)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Omit<
          PrecomputedMfMasterSnapshot,
          'cacheHit'
        >;
        const isBundled = filePath === BUNDLED_MASTER_FILE;
        if (
          parsed &&
          Array.isArray(parsed.schemes) &&
          parsed.schemes.length > 100 &&
          (isBundled || now - parsed.fetchedAt < MF_BI_MONTHLY_TTL_MS)
        ) {
          const syncedAt = parsed.fetchedAt || 0;
          hydratePrecomputedHoldingsIntoSchemes(parsed.schemes);
          const disclosureMonth = parsed.disclosureMonth || detectDisclosureMonth(parsed.schemes);
          const isStale = syncedAt <= 0 || now - syncedAt >= MF_BI_MONTHLY_TTL_MS;
          const hydrated: Omit<PrecomputedMfMasterSnapshot, 'cacheHit'> = {
            ...parsed,
            fetchedAt: syncedAt,
            disclosureMonth,
            isStale,
            lastSyncedIso: parsed.lastSyncedIso || (syncedAt > 0 ? new Date(syncedAt).toISOString() : ''),
            nextSyncDueIso:
              parsed.nextSyncDueIso ||
              (syncedAt > 0 ? new Date(syncedAt + MF_BI_MONTHLY_TTL_MS).toISOString() : ''),
            stockMfOwnership: mergeStockMfOwnership(
              stocks,
              parsed.schemes,
              parsed.stockMfOwnership
            ),
          };
          memoryMaster = hydrated;
          return { ...hydrated, cacheHit: true };
        }
      } catch {
        // try next source
      }
    }
  }

  if (inFlightMaster && !forceRefresh) {
    return inFlightMaster;
  }

  inFlightMaster = (async (): Promise<PrecomputedMfMasterSnapshot> => {
    if (forceRefresh) {
      clearMfAnalyticsCache();
    }

    const rv = await fetchRupeevestScreenerSchemes(forceRefresh);
    const rawSchemes =
      rv.schemes.length > 0 ? rv.schemes : options?.fallbackSchemes ?? [];
    const rated = ensureRatedSchemesLocal(rawSchemes);
    hydratePrecomputedHoldingsIntoSchemes(rated);
    const categoryAverages = computeCategoryAverages(rated);
    const stockMfOwnership = mergeStockMfOwnership(stocks, rated);

    const fetchedAt = Date.now();
    const lastSyncedIso = new Date(fetchedAt).toISOString();
    const nextSyncDueIso = new Date(fetchedAt + MF_BI_MONTHLY_TTL_MS).toISOString();
    const source =
      rated[0]?.dataSource === 'rupeevest'
        ? 'RupeeVest Precomputed (Bi-Monthly Cache)'
        : 'AMFI Fallback Precomputed';

    const snapshot: Omit<PrecomputedMfMasterSnapshot, 'cacheHit'> = {
      fetchedAt,
      lastSyncedIso,
      nextSyncDueIso,
      disclosureMonth: detectDisclosureMonth(rated),
      isStale: Boolean(rv.fromCache),
      source: rv.fromCache ? `${source} (Fallback Cache)` : source,
      usedFallbackCache: Boolean(rv.fromCache),
      liveError: rv.liveError,
      schemes: rated,
      categoryAverages,
      stockMfOwnership,
    };

    if (rated.length > 0) {
      memoryMaster = snapshot;
      try {
        ensureCacheDir();
        fs.writeFileSync(MASTER_CACHE_FILE, JSON.stringify(snapshot), 'utf8');
      } catch {
        // non-fatal
      }
    }

    return { ...snapshot, cacheHit: false };
  })().finally(() => {
    inFlightMaster = null;
  });

  return inFlightMaster;
}

export async function getOrComputeRollingReturns(
  schemes: MutualFundScheme[],
  targetCodes: string[],
  windowYears: 1 | 3 | 5
): Promise<{ result: RollingReturnsResult; cacheHit: boolean }> {
  const store = loadAnalyticsStore();
  const key = `${[...targetCodes].sort().join(',')}|${windowYears}`;
  const existing = store.rolling[key];
  if (existing && Date.now() - existing.fetchedAt < MF_BI_MONTHLY_TTL_MS) {
    return { result: existing.data, cacheHit: true };
  }

  const selectedSchemes = targetCodes
    .map((code) => schemes.find((s) => s.schemeCode === code))
    .filter((s): s is MutualFundScheme => Boolean(s));

  const hydratedSchemes = await Promise.all(
    selectedSchemes.map(async (scheme) => {
      if (scheme.navHistory60m.length >= 24) return scheme;
      if (!validateRupeevestSchemeCode(scheme.schemeCode)) return scheme;
      const navData = await fetchRupeevestNavHistory(scheme.schemeCode, scheme.assetClass);
      if (!navData || navData.navHistory.length < 12) return scheme;
      scheme.navHistory60m = navData.navHistory;
      scheme.change1dPct = navData.change1dPct;
      return scheme;
    })
  );

  const result = computeRollingReturns(hydratedSchemes, targetCodes, windowYears);
  store.rolling[key] = { fetchedAt: Date.now(), data: result };
  persistAnalyticsStore();
  return { result, cacheHit: false };
}

export async function getOrComputeSipXirr(
  scheme: MutualFundScheme,
  monthlySipInr: number,
  tenureYears: number,
  annualStepUpPct: number
): Promise<{ result: SipXirrResult; cacheHit: boolean }> {
  const store = loadAnalyticsStore();
  const key = `${scheme.schemeCode}|${monthlySipInr}|${tenureYears}|${annualStepUpPct}`;
  const existing = store.sipXirr[key];
  if (existing && Date.now() - existing.fetchedAt < MF_BI_MONTHLY_TTL_MS) {
    return { result: existing.data, cacheHit: true };
  }

  if (scheme.navHistory60m.length < 24 && validateRupeevestSchemeCode(scheme.schemeCode)) {
    const navData = await fetchRupeevestNavHistory(scheme.schemeCode, scheme.assetClass);
    if (navData && navData.navHistory.length >= 12) {
      scheme.navHistory60m = navData.navHistory;
      scheme.change1dPct = navData.change1dPct;
    }
  }

  const result = computeHistoricalSipXirr(scheme, monthlySipInr, tenureYears, annualStepUpPct);
  store.sipXirr[key] = { fetchedAt: Date.now(), data: result };
  persistAnalyticsStore();
  return { result, cacheHit: false };
}

export async function getOrComputeOverlapMatrix(
  schemes: MutualFundScheme[],
  uniqueCodes: string[],
  stocks: StockRecord[]
): Promise<{ result: FundOverlapComparisonResult; cacheHit: boolean }> {
  const store = loadAnalyticsStore();
  const key = [...uniqueCodes].sort().join(',');
  const existing = store.overlap[key];
  if (existing && Date.now() - existing.fetchedAt < MF_BI_MONTHLY_TTL_MS) {
    return { result: existing.data, cacheHit: true };
  }

  const targetSchemes = uniqueCodes
    .map((code) => schemes.find((m) => m.schemeCode === code))
    .filter((s): s is MutualFundScheme => Boolean(s));

  await Promise.all(
    targetSchemes.map(async (scheme) => {
      const validRvCode = validateRupeevestSchemeCode(scheme.schemeCode);
      if (!validRvCode || scheme.holdings4m.length > 0) return;
      const hydrated = await fetchRupeevestPortfolioTracker(validRvCode, stocks);
      if (hydrated) {
        scheme.disclosureMonths = hydrated.disclosureMonths;
        scheme.holdings4m = hydrated.holdings4m;
        scheme.topHoldings = hydrated.topHoldings;
        scheme.monthlyAllocations = hydrated.monthlyAllocations;
        if (hydrated.aumCr !== null && hydrated.aumCr > 0) {
          scheme.aumCr = hydrated.aumCr;
        }
      }
    })
  );

  const result = computeFundOverlapComparison(schemes, uniqueCodes);
  store.overlap[key] = { fetchedAt: Date.now(), data: result };
  persistAnalyticsStore();
  return { result, cacheHit: false };
}

export async function getOrComputeHoldings4M(
  scheme: MutualFundScheme,
  stocks: StockRecord[],
  forceRefresh = false
): Promise<{
  topHoldings: MutualFundHoldingItem[];
  tracker: PortfolioTracker4MResult;
  cacheHit: boolean;
}> {
  const store = loadAnalyticsStore();
  const key = scheme.schemeCode.toUpperCase();
  const existing = store.holdings4m[key];
  if (!forceRefresh && existing && Date.now() - existing.fetchedAt < MF_BI_MONTHLY_TTL_MS) {
    return {
      topHoldings: existing.topHoldings,
      tracker: existing.data,
      cacheHit: true,
    };
  }

  const validRvCode = validateRupeevestSchemeCode(scheme.schemeCode);
  const needsNonEqRefresh =
    validRvCode &&
    (scheme.assetClass === 'Debt' || scheme.assetClass === 'Hybrid') &&
    !(scheme.debtHoldings4m?.length || scheme.miscHoldings4m?.length || scheme.cashHoldings4m?.length);
  if (validRvCode && (forceRefresh || scheme.holdings4m.length === 0 || needsNonEqRefresh)) {
    const hydrated = await fetchRupeevestPortfolioTracker(validRvCode, stocks, forceRefresh);
    if (hydrated) {
      scheme.disclosureMonths = hydrated.disclosureMonths;
      scheme.holdings4m = hydrated.holdings4m;
      scheme.topHoldings = hydrated.topHoldings;
      scheme.monthlyAllocations = hydrated.monthlyAllocations;
      if (hydrated.debtHoldings4m) scheme.debtHoldings4m = hydrated.debtHoldings4m;
      if (hydrated.miscHoldings4m) scheme.miscHoldings4m = hydrated.miscHoldings4m;
      if (hydrated.cashHoldings4m) scheme.cashHoldings4m = hydrated.cashHoldings4m;
      if (hydrated.monthwiseAumCr) scheme.monthwiseAumCr = hydrated.monthwiseAumCr;
      if (hydrated.aumCr !== null && hydrated.aumCr > 0) {
        scheme.aumCr = hydrated.aumCr;
      }
    }
  }

  const tracker = computePortfolioTracker4M(scheme);
  store.holdings4m[key] = {
    fetchedAt: Date.now(),
    topHoldings: scheme.topHoldings,
    data: tracker,
  };
  persistAnalyticsStore();
  return {
    topHoldings: scheme.topHoldings,
    tracker,
    cacheHit: false,
  };
}
