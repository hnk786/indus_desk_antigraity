import {
  aggregateVgmFactorScores,
  applyTierQuintileGrades,
} from '../../server/engines/vgmEngine.ts';
import type {
  NormalizedStockRecord,
  StockForensics,
} from '../lib/stockNormalizer.ts';
import type {
  StockForensicProfile,
  StockRecord,
  VgmBreakdown,
  VgmFactorScores,
} from '../types/market.ts';

export const UNCLASSIFIED_SECTOR = 'Unclassified';

/**
 * Resolves a stock's display sector strictly using `stock.sector ?? 'Unclassified'`
 * without silently defaulting to 'IT' or enforcing a 6-sector cap.
 */
export function getDisplaySector(
  stock: { sector?: string | null } | string | null | undefined
): string {
  const raw = typeof stock === 'string' || stock == null ? stock : stock.sector;
  if (typeof raw !== 'string') return UNCLASSIFIED_SECTOR;
  const trimmed = raw.trim();
  return trimmed ? trimmed : UNCLASSIFIED_SECTOR;
}

/**
 * Resolves the Screener Group tier (`sector > group > industry > stock`).
 */
export function getStockGroup(stock: {
  group?: string | null;
  macroSector?: string | null;
}): string | null {
  const candidate =
    stock.group !== undefined ? stock.group : stock.macroSector ?? null;
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.toLowerCase() === UNCLASSIFIED_SECTOR.toLowerCase()) {
    return null;
  }
  return trimmed;
}

/**
 * Resolves the Screener Industry tier (`sector > group > industry > stock`).
 */
export function getStockIndustry(stock: {
  industry?: string | null;
  basicIndustry?: string | null;
}): string | null {
  const raw = stock.industry ?? stock.basicIndustry ?? null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

/**
 * Returns the Piotroski F-Score (0..9) strictly when computed (`!== null`),
 * never falling back to a silent 6 or 0.
 */
export function getStockPiotroskiScore(
  stock:
    | {
        forensics?: StockForensics | null;
        forensicProfile?: StockForensicProfile | null;
        piotroskiFScore?: number | null;
      }
    | null
    | undefined
): number | null {
  if (!stock) return null;
  if (stock.forensics) {
    const score = stock.forensics.piotroskiScore;
    if (typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 9) {
      return Math.round(score);
    }
    return null;
  }
  const fromProfile = stock.forensicProfile?.piotroski?.score;
  if (
    typeof fromProfile === 'number' &&
    Number.isFinite(fromProfile) &&
    fromProfile >= 0 &&
    fromProfile <= 9
  ) {
    return Math.round(fromProfile);
  }
  const fromFlat = stock.piotroskiFScore;
  if (
    typeof fromFlat === 'number' &&
    Number.isFinite(fromFlat) &&
    fromFlat >= 0 &&
    fromFlat <= 9
  ) {
    return Math.round(fromFlat);
  }
  return null;
}

/**
 * Formats Piotroski F-Score strictly as `F ${score}/9` when available, otherwise `—`.
 */
export function formatPiotroskiScore(score: number | null | undefined): string {
  if (typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 9) {
    return `F ${Math.round(score)}/9`;
  }
  return '—';
}

/**
 * Builds a canonical `StockForensics` object from a deterministic `StockForensicProfile`
 * without ever substituting a silent 6 when Piotroski is unavailable (e.g. BFSI).
 */
export function buildForensicsFromProfile(
  profile?: StockForensicProfile | null,
  legacyFlags?: string[]
): StockForensics {
  if (!profile) {
    return {
      piotroskiScore: null,
      beneishMScore: null,
      beneishFlag: null,
      debtToEquity: null,
      interestCoverage: null,
      cfoToEbitdaPct: null,
      receivableDays: null,
      receivableDaysYoyDelta: null,
      contingentLiabPctNetWorth: null,
      flags: Array.isArray(legacyFlags) ? [...legacyFlags] : [],
    };
  }

  const piotroskiScore =
    profile.piotroski &&
    typeof profile.piotroski.score === 'number' &&
    Number.isFinite(profile.piotroski.score)
      ? Math.round(profile.piotroski.score)
      : null;

  const beneishMScore =
    profile.beneish && Number.isFinite(profile.beneish.score) ? profile.beneish.score : null;

  const beneishFlag: StockForensics['beneishFlag'] = profile.beneish
    ? profile.beneish.zone === 'HIGH RISK'
      ? 'HIGH RISK'
      : profile.beneish.zone === 'GREY ZONE'
      ? 'WATCH'
      : 'CLEAN'
    : null;

  const flags =
    profile.activeRedFlags.length > 0
      ? profile.activeRedFlags.map((f) => f.label)
      : Array.isArray(legacyFlags)
      ? [...legacyFlags]
      : [];

  return {
    piotroskiScore,
    beneishMScore,
    beneishFlag,
    debtToEquity: null,
    interestCoverage: null,
    cfoToEbitdaPct: profile.cashGovernance?.cfoToEbitda3yPct ?? null,
    receivableDays: profile.cashGovernance?.receivableDaysCurrent ?? null,
    receivableDaysYoyDelta: profile.cashGovernance?.receivableDaysDelta ?? null,
    contingentLiabPctNetWorth: profile.cashGovernance?.contingentLiabilitiesPctNetWorth ?? null,
    flags,
  };
}

function buildMinimalVgmBreakdown(): VgmBreakdown {
  return {
    valuePercentile: 50,
    growthPercentile: 50,
    momentumPercentile: 50,
    rawWeightedScore: 50,
    compositeScore: 50,
    vGrade: 'C',
    gGrade: 'C',
    mGrade: 'C',
    vgmGrade: 'C',
    sectorPeerCount: 1,
    valueMetrics: [],
    growthMetrics: [],
    momentumMetrics: [],
  };
}

/**
 * Hydrates a `NormalizedStockRecord` (from `normalizeStockRecord`) into a full `StockRecord`.
 * Strictly preserves `norm.sector` (null stays null -> rendered as 'Unclassified') and
 * `norm.forensics.piotroskiScore` (null stays null -> rendered as '—'), with zero silent
 * 'IT' or 6 fallbacks and zero LLM calls.
 */
export function hydrateNormalizedStock(
  norm: NormalizedStockRecord,
  base?: StockRecord
): StockRecord {
  const synchronizedForensicProfile: StockForensicProfile | undefined = base?.forensicProfile
    ? {
        ...base.forensicProfile,
        piotroski:
          norm.forensics.piotroskiScore === null
            ? null
            : base.forensicProfile.piotroski
            ? {
                ...base.forensicProfile.piotroski,
                score: norm.forensics.piotroskiScore,
                strengthLabel:
                  norm.forensics.piotroskiScore >= 7
                    ? 'Strong (7–9)'
                    : norm.forensics.piotroskiScore >= 4
                    ? 'Moderate (4–6)'
                    : 'Weak (0–3)',
              }
            : null,
      }
    : undefined;

  if (base) {
    return {
      ...base,
      ticker: norm.ticker,
      name: norm.name || base.name,
      sector: norm.sector,
      group: norm.group ?? base.group ?? base.macroSector ?? null,
      macroSector: norm.group ?? base.macroSector,
      industry: norm.industry ?? base.industry,
      marketCapCr: norm.marketCapCr ?? base.marketCapCr,
      cmp: norm.cmp ?? base.cmp,
      trailingPe: norm.pe ?? base.trailingPe,
      fwdPe: norm.pe ?? base.fwdPe,
      pbRatio: norm.pb ?? base.pbRatio,
      roePct: norm.roePct ?? base.roePct,
      rocePct: norm.rocePct ?? base.rocePct,
      piotroskiFScore: norm.piotroskiFScore,
      beneishMScore: norm.beneishMScore,
      beneishRiskFlag: norm.beneishRiskFlag,
      forensics: norm.forensics,
      forensicFlags: norm.forensics.flags.length > 0 ? norm.forensics.flags : base.forensicFlags,
      forensicProfile: synchronizedForensicProfile,
      updatedAtIso: norm.updatedAtIso,
    };
  }

  const cmp = norm.cmp ?? 0;
  const pe = norm.pe ?? 0;
  const pb = norm.pb ?? 0;
  const roePct = norm.roePct ?? 0;
  const rocePct = norm.rocePct ?? 0;

  return {
    ticker: norm.ticker,
    docId: norm.ticker.replace(/[^a-zA-Z0-9_\-]/g, '_'),
    name: norm.name,
    macroSector: norm.group ?? UNCLASSIFIED_SECTOR,
    sector: norm.sector,
    group: norm.group,
    industry: norm.industry ?? '',
    basicIndustry: norm.industry ?? '',
    cmp,
    change1dPct: 0,
    change1mPct: 0,
    change3mPct: 0,
    change6mPct: 0,
    high52w: cmp,
    low52w: cmp,
    marketCapCr: norm.marketCapCr ?? 0,
    trailingPe: pe,
    fwdPe: pe,
    pbRatio: pb,
    evEbitda: 0,
    earningsYieldPct: pe > 0 ? Math.round((100 / pe) * 100) / 100 : 0,
    opmPct: 0,
    roePct,
    rocePct,
    epsGrowthPct: 0,
    revGrowthPct: 0,
    revenueCagr3yPct: 0,
    revenueCagr5yPct: 0,
    patCagr3yPct: 0,
    epsRevisionTrendPct: 0,
    deliveryPct: 0,
    dma50: cmp,
    dma200: cmp,
    above50Dma: false,
    above200Dma: false,
    vGrade: 'C',
    gGrade: 'C',
    mGrade: 'C',
    vgmGrade: 'C',
    vgmScore: 50,
    vgmBreakdown: buildMinimalVgmBreakdown(),
    promoterHoldingPct: 0,
    promoterPledgePct: 0,
    fiiHoldingPct: 0,
    diiHoldingPct: 0,
    mfHoldingPct: 0,
    beta: 1,
    dividendYieldPct: 0,
    forensicFlags: norm.forensics.flags,
    thesisSummary: '',
    priceHistory: [],
    priceHistory12m: [],
    piotroskiFScore: norm.piotroskiFScore,
    beneishMScore: norm.beneishMScore,
    beneishRiskFlag: norm.beneishRiskFlag,
    forensics: norm.forensics,
    updatedAtIso: norm.updatedAtIso,
  };
}

/**
 * Deterministically merges normalized Firestore `stocks_detail` records into the base stock
 * universe without calling any LLM or injecting 'IT' / 6 fallbacks.
 */
export function mergeNormalizedStocksWithBase(
  normalizedList: NormalizedStockRecord[],
  baseStocks: StockRecord[]
): StockRecord[] {
  if (normalizedList.length === 0) return baseStocks;
  const baseByTicker = new Map(baseStocks.map((s) => [s.ticker.toUpperCase(), s]));
  const mergedByTicker = new Map<string, StockRecord>();

  for (const base of baseStocks) {
    mergedByTicker.set(base.ticker.toUpperCase(), base);
  }
  for (const norm of normalizedList) {
    const key = norm.ticker.toUpperCase();
    const hydrated = hydrateNormalizedStock(norm, baseByTicker.get(key));
    mergedByTicker.set(key, hydrated);
  }

  return Array.from(mergedByTicker.values());
}

export interface ScreenerHierarchyAggregate {
  stockCount: number;
  totalMarketCapCr: number;
  avg1dPct: number;
  avg1mPct: number;
  avg3mPct: number;
  avgPe: number | null;
  avgRoePct: number | null;
  breadth50Pct: number;
  breadth200Pct: number;
  leaderTicker: string | null;
  vgm: VgmFactorScores;
}

export interface ScreenerIndustryNode extends ScreenerHierarchyAggregate {
  id: string;
  name: string;
  sectorName: string;
  groupName: string;
  stocks: StockRecord[];
}

export interface ScreenerGroupNode extends ScreenerHierarchyAggregate {
  id: string;
  name: string;
  sectorName: string;
  industryCount: number;
  industries: ScreenerIndustryNode[];
}

export interface ScreenerSectorNode extends ScreenerHierarchyAggregate {
  id: string;
  name: string;
  macroSector: string;
  groupCount: number;
  industryCount: number;
  groups: ScreenerGroupNode[];
}

export interface ScreenerHierarchyTree {
  totalStocks: number;
  sectorCount: number;
  groupCount: number;
  industryCount: number;
  sectors: ScreenerSectorNode[];
}

function summarizeHierarchyStocks(items: StockRecord[]): ScreenerHierarchyAggregate {
  const stockCount = items.length;
  const vgm = aggregateVgmFactorScores(items);
  if (stockCount === 0) {
    return {
      stockCount: 0,
      totalMarketCapCr: 0,
      avg1dPct: 0,
      avg1mPct: 0,
      avg3mPct: 0,
      avgPe: null,
      avgRoePct: null,
      breadth50Pct: 0,
      breadth200Pct: 0,
      leaderTicker: null,
      vgm,
    };
  }

  let totalMarketCapCr = 0;
  let sum1d = 0;
  let sum1m = 0;
  let sum3m = 0;
  let sumPe = 0;
  let countPe = 0;
  let sumRoe = 0;
  let countRoe = 0;
  let above50 = 0;
  let above200 = 0;

  let leader: StockRecord | null = null;
  for (const s of items) {
    totalMarketCapCr += Number.isFinite(s.marketCapCr) ? s.marketCapCr : 0;
    sum1d += Number.isFinite(s.change1dPct) ? s.change1dPct : 0;
    sum1m += Number.isFinite(s.change1mPct) ? s.change1mPct : 0;
    sum3m += Number.isFinite(s.change3mPct) ? s.change3mPct : 0;
    if (Number.isFinite(s.fwdPe) && s.fwdPe > 0 && s.fwdPe < 500) {
      sumPe += s.fwdPe;
      countPe += 1;
    }
    if (Number.isFinite(s.roePct) && s.roePct !== 0) {
      sumRoe += s.roePct;
      countRoe += 1;
    }
    if (s.above50Dma) above50 += 1;
    if (s.above200Dma) above200 += 1;
    if (!leader || s.marketCapCr > leader.marketCapCr) {
      leader = s;
    }
  }

  const r1 = (v: number) => Math.round(v * 10) / 10;
  const r2 = (v: number) => Math.round(v * 100) / 100;

  return {
    stockCount,
    totalMarketCapCr: Math.round(totalMarketCapCr),
    avg1dPct: r2(sum1d / stockCount),
    avg1mPct: r2(sum1m / stockCount),
    avg3mPct: r2(sum3m / stockCount),
    avgPe: countPe > 0 ? r1(sumPe / countPe) : null,
    avgRoePct: countRoe > 0 ? r1(sumRoe / countRoe) : null,
    breadth50Pct: r1((above50 / stockCount) * 100),
    breadth200Pct: r1((above200 / stockCount) * 100),
    leaderTicker: leader?.ticker ?? null,
    vgm,
  };
}

/**
 * Deterministically nests all stocks into the exact Screener.in 4-level tree:
 * Sectors -> Groups (inside Sectors) -> Industries (inside Groups) -> Stocks (inside Industries).
 * Zero LLM calls, zero silent fallbacks to 'IT', and strict conservation of stock counts.
 */
export function buildScreenerHierarchyTree(stocks: StockRecord[]): ScreenerHierarchyTree {
  const sectorMap = new Map<
    string,
    {
      macroCounts: Map<string, number>;
      allStocks: StockRecord[];
      groups: Map<
        string,
        {
          allStocks: StockRecord[];
          industries: Map<string, StockRecord[]>;
        }
      >;
    }
  >();

  for (const s of stocks) {
    const sectorName = getDisplaySector(s);
    const groupName = getStockGroup(s) ?? UNCLASSIFIED_SECTOR;
    const industryName = getStockIndustry(s) ?? UNCLASSIFIED_SECTOR;
    const macroName =
      typeof s.macroSector === 'string' && s.macroSector.trim()
        ? s.macroSector.trim()
        : UNCLASSIFIED_SECTOR;

    let secBucket = sectorMap.get(sectorName);
    if (!secBucket) {
      secBucket = {
        macroCounts: new Map(),
        allStocks: [],
        groups: new Map(),
      };
      sectorMap.set(sectorName, secBucket);
    }
    secBucket.allStocks.push(s);
    secBucket.macroCounts.set(macroName, (secBucket.macroCounts.get(macroName) ?? 0) + 1);

    let grpBucket = secBucket.groups.get(groupName);
    if (!grpBucket) {
      grpBucket = { allStocks: [], industries: new Map() };
      secBucket.groups.set(groupName, grpBucket);
    }
    grpBucket.allStocks.push(s);

    let indList = grpBucket.industries.get(industryName);
    if (!indList) {
      indList = [];
      grpBucket.industries.set(industryName, indList);
    }
    indList.push(s);
  }

  let totalGroups = 0;
  let totalIndustries = 0;

  const sectors: ScreenerSectorNode[] = [];
  for (const [sectorName, secBucket] of sectorMap.entries()) {
    let dominantMacro = UNCLASSIFIED_SECTOR;
    let dominantMacroCount = -1;
    for (const [mName, cnt] of secBucket.macroCounts.entries()) {
      if (cnt > dominantMacroCount) {
        dominantMacro = mName;
        dominantMacroCount = cnt;
      }
    }

    const groups: ScreenerGroupNode[] = [];
    let sectorIndustryCount = 0;

    for (const [groupName, grpBucket] of secBucket.groups.entries()) {
      const industries: ScreenerIndustryNode[] = [];

      for (const [industryName, indStocks] of grpBucket.industries.entries()) {
        const sortedStocks = [...indStocks].sort(
          (a, b) => b.marketCapCr - a.marketCapCr || a.ticker.localeCompare(b.ticker)
        );
        industries.push({
          id: `ind:${sectorName}::${groupName}::${industryName}`,
          name: industryName,
          sectorName,
          groupName,
          stocks: sortedStocks,
          ...summarizeHierarchyStocks(sortedStocks),
        });
      }

      industries.sort(
        (a, b) => b.totalMarketCapCr - a.totalMarketCapCr || a.name.localeCompare(b.name)
      );
      sectorIndustryCount += industries.length;
      totalIndustries += industries.length;

      groups.push({
        id: `grp:${sectorName}::${groupName}`,
        name: groupName,
        sectorName,
        industryCount: industries.length,
        industries,
        ...summarizeHierarchyStocks(grpBucket.allStocks),
      });
    }

    groups.sort(
      (a, b) => b.totalMarketCapCr - a.totalMarketCapCr || a.name.localeCompare(b.name)
    );
    totalGroups += groups.length;

    sectors.push({
      id: `sec:${sectorName}`,
      name: sectorName,
      macroSector: dominantMacro,
      groupCount: groups.length,
      industryCount: sectorIndustryCount,
      groups,
      ...summarizeHierarchyStocks(secBucket.allStocks),
    });
  }

  sectors.sort(
    (a, b) => b.totalMarketCapCr - a.totalMarketCapCr || a.name.localeCompare(b.name)
  );

  // Apply tier-relative quintile VGM grades across all Sectors, all Groups, and all Industries
  // so every hierarchy tier exposes uniform Top-20% Grade A..F badges matching computeHierarchyRankings.
  const allIndustries = sectors.flatMap((s) => s.groups.flatMap((g) => g.industries));
  const gradedIndustryById = new Map(
    applyTierQuintileGrades(
      allIndustries,
      (ind) => ind.vgm,
      (ind, vgm) => ({ ...ind, vgm })
    ).map((ind) => [ind.id, ind.vgm])
  );

  const allGroups = sectors.flatMap((s) => s.groups);
  const gradedGroupById = new Map(
    applyTierQuintileGrades(
      allGroups,
      (grp) => grp.vgm,
      (grp, vgm) => ({ ...grp, vgm })
    ).map((grp) => [grp.id, grp.vgm])
  );

  const gradedSectors = applyTierQuintileGrades(
    sectors,
    (sec) => sec.vgm,
    (sec, vgm) => ({ ...sec, vgm })
  ).map((sec) => ({
    ...sec,
    groups: sec.groups.map((grp) => ({
      ...grp,
      vgm: gradedGroupById.get(grp.id) ?? grp.vgm,
      industries: grp.industries.map((ind) => ({
        ...ind,
        vgm: gradedIndustryById.get(ind.id) ?? ind.vgm,
      })),
    })),
  }));

  return {
    totalStocks: stocks.length,
    sectorCount: gradedSectors.length,
    groupCount: totalGroups,
    industryCount: totalIndustries,
    sectors: gradedSectors,
  };
}
