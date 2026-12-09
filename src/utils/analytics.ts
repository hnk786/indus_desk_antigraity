import type {
  DeskAlert,
  FiiDiiSession,
  Grade,
  MomentumHorizonId,
  MutualFundScheme,
  PortfolioHolding,
  RrgQuadrant,
  SectorName,
  SectorRotationItem,
  StockMfOwnership,
  StockRecord,
  VgmWeights,
} from '../types/market.ts';
import {
  computeHierarchyRankings,
  computeWeightedVgmScore,
  DEFAULT_VGM_WEIGHTS,
  extractStockVgmFactors,
  getStockIntradayRvol,
  getStockMomentumForHorizon,
  getStockSwingRvol,
} from '../../server/engines/vgmEngine.ts';
import { computeInvertedStockMfOwnership } from '../../server/engines/mfEngine.ts';
import {
  getDisplaySector,
  getStockGroup,
  getStockIndustry,
} from './stockDisplay.ts';

export function toFirestoreDocId(raw: string): string {
  return raw
    .trim()
    .replace(/&/g, '_')
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, 120);
}

export function scoreToGrade(score: number): Grade {
  if (score >= 82) return 'A';
  if (score >= 68) return 'B';
  if (score >= 52) return 'C';
  if (score >= 38) return 'D';
  return 'F';
}

export function classifyRrgQuadrant(rsRatio: number, rsMomentum: number): RrgQuadrant {
  if (rsRatio >= 100 && rsMomentum >= 100) return 'LEADING';
  if (rsRatio >= 100 && rsMomentum < 100) return 'WEAKENING';
  if (rsRatio < 100 && rsMomentum < 100) return 'LAGGING';
  return 'IMPROVING';
}

export interface MarketBreadthMetrics {
  total: number;
  above50Count: number;
  above50Pct: number;
  above200Count: number;
  above200Pct: number;
  advancers: number;
  decliners: number;
  unchanged: number;
  adRatio: number;
}

export function computeMarketBreadth(stocks: StockRecord[]): MarketBreadthMetrics {
  const total = stocks.length;
  if (total === 0) {
    return {
      total: 0,
      above50Count: 0,
      above50Pct: 0,
      above200Count: 0,
      above200Pct: 0,
      advancers: 0,
      decliners: 0,
      unchanged: 0,
      adRatio: 0,
    };
  }
  const above50Count = stocks.filter((s) => s.above50Dma).length;
  const above200Count = stocks.filter((s) => s.above200Dma).length;
  const advancers = stocks.filter((s) => s.change1dPct > 0).length;
  const decliners = stocks.filter((s) => s.change1dPct < 0).length;
  const unchanged = total - advancers - decliners;

  return {
    total,
    above50Count,
    above50Pct: Math.round((above50Count / total) * 1000) / 10,
    above200Count,
    above200Pct: Math.round((above200Count / total) * 1000) / 10,
    advancers,
    decliners,
    unchanged,
    adRatio: decliners === 0 ? advancers : Math.round((advancers / decliners) * 100) / 100,
  };
}

export interface FlowSummary {
  latestDate: string;
  latestFiiCr: number;
  latestDiiCr: number;
  latestNetCr: number;
  mtdFiiCr: number;
  mtdDiiCr: number;
  mtdNetCr: number;
  last5NetCr: number;
  regime: 'Net Institutional Buyer' | 'Net Institutional Seller';
}

export function computeFlowSummary(flows: FiiDiiSession[]): FlowSummary {
  if (flows.length === 0) {
    return {
      latestDate: '--',
      latestFiiCr: 0,
      latestDiiCr: 0,
      latestNetCr: 0,
      mtdFiiCr: 0,
      mtdDiiCr: 0,
      mtdNetCr: 0,
      last5NetCr: 0,
      regime: 'Net Institutional Buyer',
    };
  }
  const latest = flows[flows.length - 1];
  const mtdFiiCr = Math.round(flows.reduce((sum, f) => sum + f.fiiNetCr, 0));
  const mtdDiiCr = Math.round(flows.reduce((sum, f) => sum + f.diiNetCr, 0));
  const mtdNetCr = mtdFiiCr + mtdDiiCr;
  const last5 = flows.slice(-5);
  const last5NetCr = Math.round(last5.reduce((sum, f) => sum + f.fiiNetCr + f.diiNetCr, 0));

  return {
    latestDate: latest.label,
    latestFiiCr: latest.fiiNetCr,
    latestDiiCr: latest.diiNetCr,
    latestNetCr: latest.fiiNetCr + latest.diiNetCr,
    mtdFiiCr,
    mtdDiiCr,
    mtdNetCr,
    last5NetCr,
    regime: last5NetCr >= 0 ? 'Net Institutional Buyer' : 'Net Institutional Seller',
  };
}

const CORE_SECTORS: SectorName[] = ['IT', 'Metals', 'BFSI', 'Auto', 'Pharma', 'FMCG'];

export function computeSectorRankings(
  stocks: StockRecord[],
  benchmark1mPct = 3.1
): SectorRotationItem[] {
  const hierarchy = computeHierarchyRankings(stocks, {
    change1mPct: benchmark1mPct,
    change3mPct: 6.4,
    change6mPct: 11.8,
  });

  const bucketBySector = new Map(hierarchy.sector.map((b) => [b.name, b]));
  const dynamicSectors = new Set<string>(stocks.map((s) => getDisplaySector(s)));
  if (dynamicSectors.size === 0) {
    for (const core of CORE_SECTORS) dynamicSectors.add(core);
  }
  const orderedSectors = Array.from(dynamicSectors);

  const results: SectorRotationItem[] = orderedSectors.map((sector) => {
    const group = stocks.filter((s) => getDisplaySector(s) === sector);
    const bucket = bucketBySector.get(sector);
    if (!bucket || group.length === 0) {
      return {
        sector,
        change1dPct: 0,
        change1mPct: 0,
        change3mPct: 0,
        relativeReturn1mPct: -benchmark1mPct,
        rsRatio: 98,
        rsMomentum: 98,
        rankScore: 50,
        quadrant: 'LAGGING',
        stockCount: 0,
        advancers: 0,
        decliners: 0,
        breadthPct: 0,
        avgPe: 0,
        avgEpsGrowthPct: 0,
        leaderTicker: '--',
        avgVgmScore: 50,
      };
    }

    const avgVgm = group.reduce((sum, s) => sum + s.vgmScore, 0) / group.length;
    return {
      sector,
      change1dPct: bucket.change1dPct,
      change1mPct: bucket.change1mPct,
      change3mPct: bucket.change3mPct,
      relativeReturn1mPct: bucket.relativeReturn1mPct,
      rsRatio: bucket.rsRatio,
      rsMomentum: bucket.rsMomentum,
      rankScore: Math.round(bucket.compositeScore),
      quadrant: bucket.quadrant,
      stockCount: bucket.stockCount,
      advancers: group.filter((s) => s.change1dPct > 0).length,
      decliners: group.filter((s) => s.change1dPct < 0).length,
      breadthPct: bucket.breadthPct,
      avgPe: bucket.avgPe,
      avgEpsGrowthPct: bucket.avgEpsGrowthPct,
      leaderTicker: bucket.leaderTicker,
      avgVgmScore: Math.round(avgVgm),
    };
  });

  return results.sort((a, b) => b.rankScore - a.rankScore || b.rsRatio - a.rsRatio);
}

export type MoverTab = 'vgm' | 'gainers' | 'losers' | 'delivery';

export function getInstitutionalMovers(
  stocks: StockRecord[],
  tab: MoverTab,
  limit = 8
): StockRecord[] {
  const copy = [...stocks];
  switch (tab) {
    case 'vgm':
      return copy
        .sort((a, b) => {
          const ca = extractStockVgmFactors(a).compositeVgm ?? -1;
          const cb = extractStockVgmFactors(b).compositeVgm ?? -1;
          return cb - ca || b.vgmScore - a.vgmScore || b.roePct - a.roePct;
        })
        .slice(0, limit);
    case 'gainers':
      return copy.sort((a, b) => b.change1dPct - a.change1dPct).slice(0, limit);
    case 'losers':
      return copy.sort((a, b) => a.change1dPct - b.change1dPct).slice(0, limit);
    case 'delivery':
      return copy.sort((a, b) => b.deliveryPct - a.deliveryPct).slice(0, limit);
  }
}

export type ScreenerSortKey =
  | 'ticker'
  | 'cmp'
  | 'change1dPct'
  | 'change1mPct'
  | 'change3mPct'
  | 'vgmScore'
  | 'vScore'
  | 'gScore'
  | 'mScore'
  | 'mLongTermScore'
  | 'mMediumTermScore'
  | 'mSwingScore'
  | 'mIntradayScore'
  | 'compositeVgm'
  | 'weightedVgm'
  | 'marketCapCr'
  | 'trailingPe'
  | 'fwdPe'
  | 'evEbitda'
  | 'roePct'
  | 'patCagr3yPct'
  | 'deliveryPct'
  | 'swingRvol'
  | 'intradayRvol';

export interface ScreenerFilters {
  query: string;
  sector: string; // 'ALL' or sector name (including 'Unclassified')
  group?: string; // 'ALL' or Screener group
  industry?: string; // 'ALL' or Screener industry
  vgmGrade: Grade | 'ALL';
  vgmWeights?: VgmWeights;
  momentumHorizon?: MomentumHorizonId;
  minDeliveryPct: number;
  above200Only: boolean;
  sortBy: ScreenerSortKey;
  sortDir: 'asc' | 'desc';
}

export function filterAndSortStocks(stocks: StockRecord[], filters: ScreenerFilters): StockRecord[] {
  const q = filters.query.trim().toLowerCase();
  const groupFilter = filters.group && filters.group !== 'ALL' ? filters.group : null;
  const industryFilter = filters.industry && filters.industry !== 'ALL' ? filters.industry : null;

  const filtered = stocks.filter((s) => {
    const displaySector = getDisplaySector(s);
    const stockGroup = getStockGroup(s) ?? '';
    const stockIndustry = getStockIndustry(s) ?? '';

    if (
      q &&
      !s.ticker.toLowerCase().includes(q) &&
      !s.name.toLowerCase().includes(q) &&
      !displaySector.toLowerCase().includes(q) &&
      !stockGroup.toLowerCase().includes(q) &&
      !stockIndustry.toLowerCase().includes(q) &&
      !(s.basicIndustry ?? '').toLowerCase().includes(q)
    ) {
      return false;
    }
    if (filters.sector !== 'ALL' && displaySector !== filters.sector) return false;
    if (groupFilter && stockGroup !== groupFilter) return false;
    if (industryFilter && stockIndustry !== industryFilter) return false;
    if (filters.vgmGrade !== 'ALL' && s.vgmGrade !== filters.vgmGrade) return false;
    if (s.deliveryPct < filters.minDeliveryPct) return false;
    if (filters.above200Only && !s.above200Dma) return false;
    return true;
  });

  return filtered.sort((a, b) => {
    if (filters.sortBy === 'ticker') {
      const cmp = a.ticker.localeCompare(b.ticker);
      return filters.sortDir === 'desc' ? -cmp : cmp;
    }
    const va = getSortableMetricValue(
      a,
      filters.sortBy,
      filters.vgmWeights,
      filters.momentumHorizon
    );
    const vb = getSortableMetricValue(
      b,
      filters.sortBy,
      filters.vgmWeights,
      filters.momentumHorizon
    );
    if (va === null && vb === null) return a.ticker.localeCompare(b.ticker);
    if (va === null) return 1; // always push missing ('—') rows to the bottom
    if (vb === null) return -1;
    const delta = va - vb;
    return filters.sortDir === 'desc' ? -delta : delta;
  });
}

function getSortableMetricValue(
  s: StockRecord,
  key: Exclude<ScreenerSortKey, 'ticker'>,
  vgmWeights?: VgmWeights,
  momentumHorizon: MomentumHorizonId = 'canonical'
): number | null {
  switch (key) {
    case 'vScore':
      return extractStockVgmFactors(s, momentumHorizon).vScore;
    case 'gScore':
      return extractStockVgmFactors(s, momentumHorizon).gScore;
    case 'mScore':
      return extractStockVgmFactors(s, momentumHorizon).mScore;
    case 'mLongTermScore':
      return getStockMomentumForHorizon(s, 'longTerm').score;
    case 'mMediumTermScore':
      return getStockMomentumForHorizon(s, 'mediumTerm').score;
    case 'mSwingScore':
      return getStockMomentumForHorizon(s, 'swing').score;
    case 'mIntradayScore':
      return getStockMomentumForHorizon(s, 'intraday').score;
    case 'swingRvol':
      return getStockSwingRvol(s);
    case 'intradayRvol':
      return getStockIntradayRvol(s);
    case 'compositeVgm':
      return extractStockVgmFactors(s, momentumHorizon).compositeVgm;
    case 'weightedVgm':
      return computeWeightedVgmScore(
        extractStockVgmFactors(s, momentumHorizon),
        vgmWeights ?? DEFAULT_VGM_WEIGHTS
      );
    case 'evEbitda': {
      const isBfsi =
        Boolean(s.forensicProfile?.isBfsi) ||
        (s.sector ?? '').toLowerCase() === 'financial services';
      if (isBfsi) {
        const pAbv = s.forensicProfile?.bfsiMetrics?.pAbv;
        if (typeof pAbv === 'number' && pAbv > 0) return pAbv;
        return s.pbRatio > 0 ? s.pbRatio : null;
      }
      if (s.evEbitda > 0) return s.evEbitda;
      return s.pbRatio > 0 ? s.pbRatio : null;
    }
    case 'patCagr3yPct': {
      if (s.patCagr3yPct !== 0) return s.patCagr3yPct;
      return s.epsGrowthPct !== 0 ? s.epsGrowthPct : null;
    }
    case 'fwdPe':
    case 'trailingPe':
    case 'marketCapCr':
    case 'deliveryPct':
    case 'cmp':
      return s[key] > 0 ? s[key] : null;
    case 'roePct':
      return s.roePct !== 0 ? s.roePct : null;
    default:
      return Number.isFinite(s[key]) ? s[key] : null;
  }
}

export function buildStockMfOwnership(
  stocks: StockRecord[],
  schemes: MutualFundScheme[]
): Record<string, StockMfOwnership> {
  return computeInvertedStockMfOwnership(stocks, schemes);
}

export interface PortfolioAnalytics {
  totalWeightPct: number;
  totalInvestedInr: number;
  currentValueInr: number;
  unrealizedPnlInr: number;
  unrealizedPnlPct: number;
  portfolioXirrPct: number;
  weightedVgmScore: number;
  weightedVgmGrade: Grade;
  weightedReturn1dPct: number;
  weightedReturn1mPct: number;
  weightedFwdPe: number;
  weightedRoePct: number;
  portfolioBeta: number;
  estimatedSharpe: number;
  maxDrawdownEstPct: number;
  sectorExposure: { sector: string; weightPct: number; valueInr: number }[];
}

function computePortfolioXirr(
  cashflows: { amount: number; dateMs: number }[],
  terminalValue: number,
  asOfMs: number
): number {
  if (cashflows.length === 0 || terminalValue <= 0) return 0;
  const totalOutflow = cashflows.reduce((sum, cf) => sum + Math.abs(cf.amount), 0);
  if (totalOutflow <= 0) return 0;

  const allFlows = [...cashflows, { amount: terminalValue, dateMs: asOfMs }];
  const t0 = Math.min(...allFlows.map((f) => f.dateMs));
  const yearFracs = allFlows.map((f) => (f.dateMs - t0) / (365.25 * 24 * 3600 * 1000));
  const maxSpanYears = Math.max(...yearFracs);
  if (maxSpanYears < 0.05) {
    return Math.round(((terminalValue - totalOutflow) / totalOutflow) * 10000) / 100;
  }

  let rate = 0.16;
  for (let iter = 0; iter < 50; iter += 1) {
    let npv = 0;
    let dNpv = 0;
    for (let i = 0; i < allFlows.length; i += 1) {
      const t = yearFracs[i];
      const base = Math.max(0.05, 1 + rate);
      const disc = Math.pow(base, t);
      npv += allFlows[i].amount / disc;
      dNpv -= (t * allFlows[i].amount) / (disc * base);
    }
    if (Math.abs(dNpv) < 1e-10) break;
    const nextRate = rate - npv / dNpv;
    if (!Number.isFinite(nextRate)) break;
    const bounded = Math.max(-0.85, Math.min(3.5, nextRate));
    if (Math.abs(bounded - rate) < 1e-6) {
      rate = bounded;
      break;
    }
    rate = bounded;
  }

  return Math.round(rate * 10000) / 100;
}

export function computePortfolioAnalytics(
  holdings: PortfolioHolding[],
  stocks: StockRecord[],
  asOfIso = '2026-11-25T15:45:00+05:30'
): PortfolioAnalytics {
  const stockMap = new Map(stocks.map((s) => [s.ticker, s]));
  if (holdings.length === 0) {
    return {
      totalWeightPct: 0,
      totalInvestedInr: 0,
      currentValueInr: 0,
      unrealizedPnlInr: 0,
      unrealizedPnlPct: 0,
      portfolioXirrPct: 0,
      weightedVgmScore: 0,
      weightedVgmGrade: 'C',
      weightedReturn1dPct: 0,
      weightedReturn1mPct: 0,
      weightedFwdPe: 0,
      weightedRoePct: 0,
      portfolioBeta: 0,
      estimatedSharpe: 0,
      maxDrawdownEstPct: 0,
      sectorExposure: [],
    };
  }

  const asOfMs = Date.parse(asOfIso) || Date.parse('2026-11-25T15:45:00+05:30');
  const defaultBuyMs = asOfMs - 410 * 24 * 3600 * 1000;

  let totalInvestedInr = 0;
  let currentValueInr = 0;
  const resolved: {
    holding: PortfolioHolding;
    stock: StockRecord;
    investedInr: number;
    currentInr: number;
  }[] = [];

  for (const h of holdings) {
    const s = stockMap.get(h.ticker);
    if (!s) continue;
    const qty =
      Number.isFinite(h.quantity) && h.quantity > 0
        ? h.quantity
        : Math.max(1, Math.round(((h.weightPct || 10) * 25000) / Math.max(1, h.avgCost || s.cmp)));
    const avgCost = Number.isFinite(h.avgCost) && h.avgCost > 0 ? h.avgCost : s.cmp;
    const investedInr = qty * avgCost;
    const currentInr = qty * s.cmp;
    totalInvestedInr += investedInr;
    currentValueInr += currentInr;
    resolved.push({ holding: h, stock: s, investedInr, currentInr });
  }

  if (resolved.length === 0 || currentValueInr <= 0) {
    return {
      totalWeightPct: 0,
      totalInvestedInr: 0,
      currentValueInr: 0,
      unrealizedPnlInr: 0,
      unrealizedPnlPct: 0,
      portfolioXirrPct: 0,
      weightedVgmScore: 0,
      weightedVgmGrade: 'C',
      weightedReturn1dPct: 0,
      weightedReturn1mPct: 0,
      weightedFwdPe: 0,
      weightedRoePct: 0,
      portfolioBeta: 0,
      estimatedSharpe: 0,
      maxDrawdownEstPct: 0,
      sectorExposure: [],
    };
  }

  let r1d = 0;
  let r1m = 0;
  let pe = 0;
  let roe = 0;
  let beta = 0;
  let vgmWeighted = 0;
  const sectorMap = new Map<string, { valueInr: number; weightPct: number }>();
  const xirrCashflows: { amount: number; dateMs: number }[] = [];

  for (const item of resolved) {
    const w = item.currentInr / currentValueInr;
    const s = item.stock;
    r1d += w * s.change1dPct;
    r1m += w * s.change1mPct;
    pe += w * s.fwdPe;
    roe += w * s.roePct;
    beta += w * s.beta;
    vgmWeighted += w * s.vgmScore;

    const sectorKey = s.sector ?? 'Unclassified';
    const prevSec = sectorMap.get(sectorKey) ?? { valueInr: 0, weightPct: 0 };
    sectorMap.set(sectorKey, {
      valueInr: prevSec.valueInr + item.currentInr,
      weightPct: prevSec.weightPct + w * 100,
    });

    const parsedBuyMs = item.holding.buyDateIso ? Date.parse(item.holding.buyDateIso) : NaN;
    xirrCashflows.push({
      amount: -item.investedInr,
      dateMs: Number.isFinite(parsedBuyMs) ? parsedBuyMs : defaultBuyMs,
    });
  }

  const unrealizedPnlInr = currentValueInr - totalInvestedInr;
  const unrealizedPnlPct =
    totalInvestedInr > 0 ? (unrealizedPnlInr / totalInvestedInr) * 100 : 0;
  const portfolioXirrPct = computePortfolioXirr(xirrCashflows, currentValueInr, asOfMs);
  const weightedVgmScore = Math.round(vgmWeighted);
  const weightedVgmGrade = scoreToGrade(weightedVgmScore);

  const annualVol = Math.max(9.5, beta * 14.2);
  const expectedAnnualReturn = Math.max(6, portfolioXirrPct > 0 ? portfolioXirrPct : r1m * 2.4 + 11.5);
  const estimatedSharpe = Math.round(((expectedAnnualReturn - 6.75) / annualVol) * 100) / 100;
  const maxDrawdownEstPct = Math.round(-(beta * 11.4) * 10) / 10;

  const sectorExposure = Array.from(sectorMap.entries())
    .map(([sector, meta]) => ({
      sector,
      weightPct: Math.round(meta.weightPct * 10) / 10,
      valueInr: Math.round(meta.valueInr),
    }))
    .sort((a, b) => b.weightPct - a.weightPct);

  return {
    totalWeightPct: 100,
    totalInvestedInr: Math.round(totalInvestedInr),
    currentValueInr: Math.round(currentValueInr),
    unrealizedPnlInr: Math.round(unrealizedPnlInr),
    unrealizedPnlPct: Math.round(unrealizedPnlPct * 100) / 100,
    portfolioXirrPct,
    weightedVgmScore,
    weightedVgmGrade,
    weightedReturn1dPct: Math.round(r1d * 100) / 100,
    weightedReturn1mPct: Math.round(r1m * 100) / 100,
    weightedFwdPe: Math.round(pe * 10) / 10,
    weightedRoePct: Math.round(roe * 10) / 10,
    portfolioBeta: Math.round(beta * 100) / 100,
    estimatedSharpe,
    maxDrawdownEstPct,
    sectorExposure,
  };
}

export function countAlertsByCategory(alerts: DeskAlert[], todayEarningsCount: number) {
  return {
    thesisBreaks: alerts.filter((a) => a.category === 'THESIS_BREAK').length,
    forensicFlags: alerts.filter((a) => a.category === 'FORENSIC').length,
    todayEarnings: todayEarningsCount,
    total: alerts.length + todayEarningsCount,
  };
}

export function formatInr(value: number, decimals = 2): string {
  return `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatInrCr(value: number, showSign = false): string {
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('en-IN', {
    maximumFractionDigits: 0,
  });
  if (showSign) {
    return `${value >= 0 ? '+' : '-'}₹${formatted} Cr`;
  }
  return `₹${value < 0 ? '-' : ''}${formatted} Cr`;
}

export function formatSignedPct(value: number, decimals = 2): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(decimals)}%`;
}
