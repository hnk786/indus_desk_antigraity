import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  BarChart3,
  Building2,
  Calculator,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Database,
  Filter,
  GitCompareArrows,
  Layers,
  Loader2,
  PieChart as PieIcon,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Star,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import {
  computeCategoryAverages,
  computeHistoricalSipXirr,
  computeMutualFundStarRatings,
  computeRollingReturns,
} from '../../../server/engines/mfEngine';
import type {
  MutualFundCategory,
  MutualFundHoldingItem,
  MutualFundScheme,
  RollingReturnsResult,
  SipXirrResult,
  StockMfOwnership,
  StockRecord,
} from '../../types/market';
import { formatInrCr, formatSignedPct } from '../../utils/analytics';
import { MfPortfolioTrackerTab } from './MutualFunds/MfPortfolioTrackerTab';
import { StocksHeldByMfsTab } from './MutualFunds/StocksHeldByMfsTab';
import { FundOverlapCompareTab } from './MutualFunds/FundOverlapCompareTab';
import { ManagerFlowsTab } from './MutualFunds/ManagerFlowsTab';
import { DebtHeldByMfsTab } from './MutualFunds/DebtHeldByMfsTab';

interface MutualFundsViewProps {
  schemes: MutualFundScheme[];
  stocks: StockRecord[];
  ownershipMap: Record<string, StockMfOwnership>;
  onInspectStock: (ticker: string) => void;
  onMfDataSynced?: (
    schemes: MutualFundScheme[],
    stockMfOwnership?: Record<string, StockMfOwnership>
  ) => void;
}

type SubTabId =
  | 'screener'
  | 'rolling-sip'
  | '4m-tracker'
  | 'stocks-held'
  | 'debt-held'
  | 'manager-flows'
  | 'overlap-compare';
type ColumnGroupId = 'basic' | 'returns' | 'portfolio' | 'risk';
type MinStarFilter = 'ALL' | '5' | '4' | '3';
type SortDirection = 'asc' | 'desc';

const CATEGORY_OPTIONS: Array<'ALL' | MutualFundCategory> = [
  'ALL',
  'Large Cap',
  'Large & Mid Cap',
  'Flexi Cap',
  'Multi Cap',
  'Mid Cap',
  'Small Cap',
  'Focused',
  'Value / Contra',
  'Sectoral / Thematic',
  'ELSS',
  'Hybrid',
  'Long - Short (SIF)',
  'Corporate Bond',
  'Debt - Duration',
  'Gilt',
  'Liquid',
  'Index/ETF',
  'FoF / Commodity',
];

const MAX_TER_OPTIONS: Array<{ label: string; value: number | null }> = [
  { label: 'Any TER', value: null },
  { label: '≤ 0.50%', value: 0.5 },
  { label: '≤ 1.00%', value: 1.0 },
  { label: '≤ 1.50%', value: 1.5 },
  { label: '≤ 2.00%', value: 2.0 },
];

const PAGE_SIZE = 50;

const FUND_LINE_COLORS = ['#F59E0B', '#10B981', '#38BDF8'] as const;

const SIP_AMOUNT_PRESETS = [10000, 25000, 50000, 100000] as const;
const STEP_UP_PRESETS = [0, 5, 10, 15, 20] as const;

function formatInrAmount(amount: number): string {
  const abs = Math.abs(Math.round(amount));
  const formatted = abs.toLocaleString('en-IN');
  return amount < 0 ? `-₹${formatted}` : `₹${formatted}`;
}

function formatInrCompact(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 10_000_000) {
    return `${sign}₹${(abs / 10_000_000).toFixed(2)} Cr`;
  }
  if (abs >= 100_000) {
    return `${sign}₹${(abs / 100_000).toFixed(2)} L`;
  }
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

const StarRatingBadge: React.FC<{ scheme: MutualFundScheme }> = ({ scheme }) => {
  if (scheme.ratingStatus === 'UNRATED' || scheme.starRating === null) {
    return (
      <span
        title={scheme.unratedReason ?? 'AUM < ₹100 Cr or track record < 3Y'}
        className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono font-medium bg-nv-surface-2/80 text-nv-ink-muted border border-nv-border-strong"
      >
        Unrated
      </span>
    );
  }

  const stars = scheme.starRating;
  const colorClass =
    stars === 5
      ? 'text-nv-accent bg-nv-accent/12 border-nv-accent/40'
      : stars === 4
      ? 'text-nv-positive bg-nv-positive/12 border-nv-positive/35'
      : stars === 3
      ? 'text-nv-info bg-nv-info/10 border-nv-info/30'
      : 'text-nv-ink-muted bg-nv-surface-2/60 border-nv-border-strong';

  return (
    <span
      title={`Intra-category percentile: ${scheme.categoryPercentile ?? 50}th · Composite Score ${scheme.rupeeVestScore}/100`}
      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[11px] font-mono font-semibold whitespace-nowrap ${colorClass}`}
    >
      <span className="num">{stars}</span>
      <Star className="w-2.5 h-2.5 fill-current" />
      <span className="text-[11px] tracking-tighter ml-0.5 hidden sm:inline">
        {'★'.repeat(stars)}
        <span className="opacity-25">{'★'.repeat(5 - stars)}</span>
      </span>
    </span>
  );
};

export const MutualFundsView: React.FC<MutualFundsViewProps> = ({
  schemes: propSchemes,
  stocks,
  ownershipMap,
  onInspectStock,
  onMfDataSynced,
}) => {
  const [liveSchemes, setLiveSchemes] = useState<MutualFundScheme[] | null>(null);
  const [serverCategoryAverages, setServerCategoryAverages] = useState<
    ReturnType<typeof computeCategoryAverages> | null
  >(null);
  const [syncingRupeevest, setSyncingRupeevest] = useState<boolean>(false);
  const [syncFeedback, setSyncFeedback] = useState<{
    type: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);
  const [dataSourceLabel, setDataSourceLabel] = useState<string>(
    propSchemes[0]?.dataSource === 'rupeevest'
      ? `RupeeVest Cached (${propSchemes.length.toLocaleString('en-IN')})`
      : 'RupeeVest Cached'
  );
  const [subTab, setSubTab] = useState<SubTabId>('screener');

  // Screener filter state
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | MutualFundCategory>('ALL');
  const [planFilter, setPlanFilter] = useState<'ALL' | 'Regular Growth' | 'Direct Growth'>('ALL');
  const [fundTypeFilter, setFundTypeFilter] = useState<'ALL' | 'Open Ended' | 'Closed Ended' | 'Interval'>('ALL');
  const [sifOnly, setSifOnly] = useState<boolean>(false);
  const [disclosureMonth, setDisclosureMonth] = useState<string>('Latest');
  const [isDataStale, setIsDataStale] = useState<boolean>(false);
  const [minStarFilter, setMinStarFilter] = useState<MinStarFilter>('ALL');
  const [minAumCr, setMinAumCr] = useState<number>(0);
  const [maxTerPct, setMaxTerPct] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [columnGroup, setColumnGroup] = useState<ColumnGroupId>('basic');
  const [sortKey, setSortKey] = useState<string>('aumCr');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [showMfScreenerCharts, setShowMfScreenerCharts] = useState<boolean>(true);
  const [frontierHorizon, setFrontierHorizon] = useState<'return3yPct' | 'return1yPct'>('return3yPct');

  // Selected scheme inspection, 4M tracker & reverse ownership lookup
  const [selectedCode, setSelectedCode] = useState<string>(propSchemes[0]?.schemeCode ?? '21520');
  const [trackerSchemeCode, setTrackerSchemeCode] = useState<string>(
    propSchemes[0]?.schemeCode ?? '21520'
  );
  const [lookupTicker, setLookupTicker] = useState<string>('HDFCBANK');
  const [stocksHeldTicker, setStocksHeldTicker] = useState<string>('HDFCBANK');

  // Live RupeeVest on-demand dossier holdings & reverse ownership
  const [dossierHoldings, setDossierHoldings] = useState<Record<string, MutualFundHoldingItem[]>>({});
  const [dossierLoading, setDossierLoading] = useState<boolean>(false);
  const [liveReverseOwnership, setLiveReverseOwnership] = useState<Record<string, StockMfOwnership>>({});
  const [reverseLoading, setReverseLoading] = useState<boolean>(false);

  // Rolling returns & SIP XIRR state (live RupeeVest NAV-backed)
  const [rollingCodes, setRollingCodes] = useState<string[]>([]);
  const [rollingWindow, setRollingWindow] = useState<1 | 3 | 5>(3);
  const [liveRollingResult, setLiveRollingResult] = useState<RollingReturnsResult | null>(null);
  const [rollingLoading, setRollingLoading] = useState<boolean>(false);

  const [sipSchemeCode, setSipSchemeCode] = useState<string>(propSchemes[0]?.schemeCode ?? '21520');
  const [monthlySipInr, setMonthlySipInr] = useState<number>(25000);
  const [sipTenureYears, setSipTenureYears] = useState<number>(5);
  const [stepUpEnabled, setStepUpEnabled] = useState<boolean>(false);
  const [annualStepUpPct, setAnnualStepUpPct] = useState<number>(10);
  const [liveSipResult, setLiveSipResult] = useState<SipXirrResult | null>(null);
  const [sipLoading, setSipLoading] = useState<boolean>(false);

  // Hydrate precomputed bi-monthly RupeeVest universe from /api/mutual-funds if needed
  useEffect(() => {
    if (propSchemes.length >= 50 && propSchemes[0]?.dataSource === 'rupeevest') {
      setDataSourceLabel(`RupeeVest Bi-Monthly Cache (${propSchemes.length.toLocaleString('en-IN')})`);
      return;
    }
    let active = true;
    setSyncingRupeevest(true);
    fetch('/api/mutual-funds')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.schemes?.length) return;
        setLiveSchemes(data.schemes as MutualFundScheme[]);
        if (data.categoryAverages) {
          setServerCategoryAverages(data.categoryAverages);
        }
        onMfDataSynced?.(
          data.schemes as MutualFundScheme[],
          data.stockMfOwnership as Record<string, StockMfOwnership> | undefined
        );
        const syncedDay = data.lastSyncedIso ? ` · ${String(data.lastSyncedIso).slice(0, 10)}` : '';
        if (data.disclosureMonth) setDisclosureMonth(String(data.disclosureMonth));
        setIsDataStale(Boolean(data.isStale));
        setDataSourceLabel(
          `${data.source || 'RupeeVest Bi-Monthly Cache'} (${Number(data.totalUniverse || data.schemes.length).toLocaleString('en-IN')}${syncedDay})`
        );
      })
      .catch(() => {
        // Fallback smoothly to propSchemes
      })
      .finally(() => {
        if (active) setSyncingRupeevest(false);
      });
    return () => {
      active = false;
    };
  }, [propSchemes, onMfDataSynced]);

  const handleForceRupeevestSync = async () => {
    setSyncingRupeevest(true);
    setSyncFeedback(null);
    try {
      const res = await fetch('/api/mutual-funds/sync', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSyncFeedback({
          type: 'err',
          text: data?.error || `RupeeVest sync failed (HTTP ${res.status}).`,
        });
        return;
      }
      if (Array.isArray(data.schemes) && data.schemes.length > 0) {
        setLiveSchemes(data.schemes as MutualFundScheme[]);
        if (data.categoryAverages) {
          setServerCategoryAverages(data.categoryAverages);
        }
        onMfDataSynced?.(
          data.schemes as MutualFundScheme[],
          data.stockMfOwnership as Record<string, StockMfOwnership> | undefined
        );
        const countStr = data.schemes.length.toLocaleString('en-IN');
        if (data.disclosureMonth) setDisclosureMonth(String(data.disclosureMonth));
        setIsDataStale(Boolean(data.isStale || data.usedFallbackCache));
        if (data.usedFallbackCache) {
          setDataSourceLabel(`RupeeVest Bi-Monthly Cache (${countStr})`);
          setSyncFeedback({
            type: 'warn',
            text: `RupeeVest live endpoint is currently unreachable from this server (${data.liveError || 'network error'}). Using ${countStr} precomputed bi-monthly cached schemes.`,
          });
        } else {
          setDataSourceLabel(`RupeeVest Live Synced (${countStr})`);
          setSyncFeedback({
            type: 'ok',
            text: `Synced ${countStr} live schemes from RupeeVest and refreshed category averages & ownership.`,
          });
        }
        setDossierHoldings({});
        setLiveReverseOwnership({});
      } else {
        setSyncFeedback({
          type: 'err',
          text: 'RupeeVest sync returned 0 schemes.',
        });
      }
    } catch (err) {
      setSyncFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Network error while syncing RupeeVest.',
      });
    } finally {
      setSyncingRupeevest(false);
    }
  };

  const schemes = useMemo(() => {
    const base = liveSchemes && liveSchemes.length > 0 ? liveSchemes : propSchemes;
    // Preserve precomputed RupeeVest star ratings; only compute synthetic ratings for non-RupeeVest fallback datasets
    if (base.length > 0 && base[0]?.dataSource !== 'rupeevest' && base.some((s) => s.ratingStatus === undefined)) {
      return computeMutualFundStarRatings(base);
    }
    return base;
  }, [liveSchemes, propSchemes]);

  const categoryAverages = useMemo(
    () => serverCategoryAverages ?? computeCategoryAverages(schemes),
    [serverCategoryAverages, schemes]
  );

  // Keep rollingCodes & sipSchemeCode synchronized if dataset updates (prefer top rated equity funds)
  useEffect(() => {
    if (schemes.length === 0) return;
    const validCodes = new Set(schemes.map((s) => s.schemeCode));
    const topEquity = schemes
      .filter((s) => s.assetClass === 'Equity' && s.trackRecordYears >= 5)
      .sort((a, b) => b.aumCr - a.aumCr);
    const defaultTop3 = (topEquity.length >= 3 ? topEquity : schemes).slice(0, 3).map((s) => s.schemeCode);

    setRollingCodes((prev) => {
      const kept = prev.filter((c) => validCodes.has(c));
      if (kept.length > 0) return kept;
      return defaultTop3;
    });
    if (!validCodes.has(sipSchemeCode)) {
      setSipSchemeCode(defaultTop3[0] ?? schemes[0].schemeCode);
    }
    if (!validCodes.has(selectedCode)) {
      setSelectedCode(defaultTop3[0] ?? schemes[0].schemeCode);
    }
    if (!validCodes.has(trackerSchemeCode)) {
      setTrackerSchemeCode(defaultTop3[0] ?? schemes[0].schemeCode);
    }
  }, [schemes, sipSchemeCode, selectedCode, trackerSchemeCode]);

  const handleSort = (key: string) => {
    setCurrentPage(1);
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'schemeName' || key === 'expenseRatio' || key === 'stdDevPct' ? 'asc' : 'desc');
    }
  };

  const resetFilters = () => {
    setCategoryFilter('ALL');
    setPlanFilter('ALL');
    setFundTypeFilter('ALL');
    setSifOnly(false);
    setMinStarFilter('ALL');
    setMinAumCr(0);
    setMaxTerPct(null);
    setSearchQuery('');
    setCurrentPage(1);
  };

  const hasActiveFilters =
    categoryFilter !== 'ALL' ||
    planFilter !== 'ALL' ||
    fundTypeFilter !== 'ALL' ||
    sifOnly ||
    minStarFilter !== 'ALL' ||
    minAumCr > 0 ||
    maxTerPct !== null ||
    searchQuery.trim().length > 0;

  // Reset pagination whenever filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [categoryFilter, planFilter, fundTypeFilter, sifOnly, minStarFilter, minAumCr, maxTerPct, searchQuery]);

  const filteredAndSortedSchemes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = schemes.filter((s) => {
      if (categoryFilter !== 'ALL' && s.category !== categoryFilter) return false;
      if (planFilter !== 'ALL' && s.plan !== planFilter) return false;
      if (fundTypeFilter !== 'ALL' && (s.fundType ?? 'Open Ended') !== fundTypeFilter) return false;
      if (sifOnly && !s.isSif && s.category !== 'Long - Short (SIF)') return false;
      if (minStarFilter !== 'ALL') {
        const minStars = Number(minStarFilter);
        if (s.starRating === null || s.starRating < minStars) return false;
      }
      if (s.aumCr < minAumCr) return false;
      if (maxTerPct !== null && s.expenseRatio > maxTerPct + 1e-6) return false;
      if (
        q &&
        !s.schemeName.toLowerCase().includes(q) &&
        !s.amc.toLowerCase().includes(q) &&
        !s.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    const getVal = (s: MutualFundScheme, key: string): number | string => {
      switch (key) {
        case 'schemeName':
          return s.schemeName;
        case 'starRating':
          return s.starRating ?? -1;
        case 'aumCr':
          return s.aumCr;
        case 'expenseRatio':
          return s.expenseRatio;
        case 'latestNav':
          return s.latestNav;
        case 'change1dPct':
          return s.change1dPct;
        case 'return1mPct':
          return s.return1mPct;
        case 'return3mPct':
          return s.return3mPct;
        case 'return6mPct':
          return s.return6mPct;
        case 'return1yPct':
          return s.return1yPct;
        case 'return2yPct':
          return s.return2yPct ?? -999;
        case 'return3yPct':
          return s.return3yPct;
        case 'return5yPct':
          return s.return5yPct;
        case 'return10yPct':
          return s.return10yPct ?? -999;
        case 'portfolioPe':
          return s.portfolioPe ?? -999;
        case 'portfolioPb':
          return s.portfolioPb ?? -999;
        case 'avgMarketCapCr':
          return s.avgMarketCapCr ?? -999;
        case 'avgMaturityYrs':
          return s.avgMaturityYrs ?? -999;
        case 'turnoverPct':
          return s.turnoverPct;
        case 'ytmPct':
          return s.ytmPct ?? -999;
        case 'alpha':
          return s.alpha;
        case 'beta':
          return s.beta;
        case 'sharpe':
          return s.sharpe;
        case 'sortino':
          return s.sortino;
        case 'stdDevPct':
          return s.stdDevPct;
        case 'infoRatio':
          return s.infoRatio;
        case 'rupeeVestScore':
        default:
          return s.rupeeVestScore;
      }
    };

    return [...filtered].sort((a, b) => {
      const av = getVal(a, sortKey);
      const bv = getVal(b, sortKey);
      if (typeof av === 'string' && typeof bv === 'string') {
        return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
      }
      const diff = Number(av) - Number(bv);
      return sortDir === 'asc' ? diff : -diff;
    });
  }, [
    schemes,
    categoryFilter,
    planFilter,
    fundTypeFilter,
    sifOnly,
    minStarFilter,
    minAumCr,
    maxTerPct,
    searchQuery,
    sortKey,
    sortDir,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSortedSchemes.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedSchemes = useMemo(
    () => filteredAndSortedSchemes.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredAndSortedSchemes, safePage]
  );

  const activeScheme =
    filteredAndSortedSchemes.find((s) => s.schemeCode === selectedCode) ??
    filteredAndSortedSchemes[0] ??
    schemes[0];

  const mfFrontierStats = useMemo(() => {
    const valid = filteredAndSortedSchemes
      .filter(
        (s) =>
          s.stdDevPct > 0 &&
          Number.isFinite(s[frontierHorizon]) &&
          Math.abs(s[frontierHorizon]) < 150
      )
      .sort((a, b) => b.aumCr - a.aumCr)
      .slice(0, 80)
      .map((s) => ({
        schemeCode: s.schemeCode,
        schemeName: s.schemeName,
        amc: s.amc,
        category: s.category,
        starRating: s.starRating,
        aumCr: Math.max(50, Math.round(s.aumCr)),
        stdDevPct: Number(s.stdDevPct.toFixed(2)),
        returnPct: Number(s[frontierHorizon].toFixed(2)),
        sharpe: Number(s.sharpe.toFixed(2)),
        terPct: Number(s.expenseRatio.toFixed(2)),
      }));

    if (valid.length === 0) {
      return { points: valid, medianStd: 14, medianRet: 15 };
    }
    const sortedStd = [...valid].map((p) => p.stdDevPct).sort((a, b) => a - b);
    const sortedRet = [...valid].map((p) => p.returnPct).sort((a, b) => a - b);
    return {
      points: valid,
      medianStd: sortedStd[Math.floor(sortedStd.length / 2)],
      medianRet: sortedRet[Math.floor(sortedRet.length / 2)],
    };
  }, [filteredAndSortedSchemes, frontierHorizon]);

  const mfCategoryBreakdown = useMemo(() => {
    const map = new Map<
      MutualFundCategory,
      { count: number; totalAumCr: number; sumRet3y: number; sumSharpe: number }
    >();
    for (const s of filteredAndSortedSchemes) {
      const prev = map.get(s.category) ?? { count: 0, totalAumCr: 0, sumRet3y: 0, sumSharpe: 0 };
      prev.count += 1;
      prev.totalAumCr += s.aumCr || 0;
      prev.sumRet3y += s.return3yPct || 0;
      prev.sumSharpe += s.sharpe || 0;
      map.set(s.category, prev);
    }
    return Array.from(map.entries())
      .map(([category, agg]) => ({
        category,
        shortLabel: category.length > 14 ? `${category.slice(0, 12)}…` : category,
        count: agg.count,
        avgRet3y: Number((agg.sumRet3y / Math.max(1, agg.count)).toFixed(1)),
        avgSharpe: Number((agg.sumSharpe / Math.max(1, agg.count)).toFixed(2)),
        totalAumKCr: Number((agg.totalAumCr / 1000).toFixed(1)),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [filteredAndSortedSchemes]);

  // Hydrate live Top Holdings for the selected scheme dossier from RupeeVest
  useEffect(() => {
    if (!activeScheme || subTab !== 'screener') return;
    if (activeScheme.topHoldings.length > 0 || dossierHoldings[activeScheme.schemeCode]) return;
    let active = true;
    setDossierLoading(true);
    fetch(`/api/mutual-funds/${encodeURIComponent(activeScheme.schemeCode)}/holdings-4m`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const list = Array.isArray(data.topHoldings) ? (data.topHoldings as MutualFundHoldingItem[]) : [];
        setDossierHoldings((prev) => ({ ...prev, [activeScheme.schemeCode]: list }));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setDossierLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activeScheme, subTab, dossierHoldings]);

  const activeTopHoldings = activeScheme
    ? activeScheme.topHoldings.length > 0
      ? activeScheme.topHoldings
      : dossierHoldings[activeScheme.schemeCode] ?? []
    : [];

  // Hydrate live Reverse Stock-to-MF Ownership on Tab 1 from RupeeVest
  useEffect(() => {
    if (!lookupTicker || subTab !== 'screener') return;
    if (liveReverseOwnership[lookupTicker]) return;
    let active = true;
    setReverseLoading(true);
    fetch(`/api/stocks/${encodeURIComponent(lookupTicker)}/mf-ownership`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.ownership) return;
        setLiveReverseOwnership((prev) => ({
          ...prev,
          [lookupTicker]: data.ownership as StockMfOwnership,
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setReverseLoading(false);
      });
    return () => {
      active = false;
    };
  }, [lookupTicker, subTab, liveReverseOwnership]);

  const reverseOwnership = liveReverseOwnership[lookupTicker] ?? ownershipMap[lookupTicker];

  // Live Rolling Returns computation from RupeeVest full daily NAV history
  const localRollingResult = useMemo(
    () => computeRollingReturns(schemes, rollingCodes, rollingWindow),
    [schemes, rollingCodes, rollingWindow]
  );

  useEffect(() => {
    if (subTab !== 'rolling-sip' || rollingCodes.length === 0) return;
    let active = true;
    setRollingLoading(true);
    fetch('/api/mutual-funds/rolling', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schemeCodes: rollingCodes, windowYears: rollingWindow }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.series) return;
        setLiveRollingResult(data as RollingReturnsResult);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setRollingLoading(false);
      });
    return () => {
      active = false;
    };
  }, [subTab, rollingCodes, rollingWindow]);

  const rollingResult = liveRollingResult ?? localRollingResult;

  const selectedRollingSchemes = useMemo(
    () =>
      rollingCodes
        .map((code) => schemes.find((s) => s.schemeCode === code))
        .filter((s): s is MutualFundScheme => Boolean(s)),
    [schemes, rollingCodes]
  );

  // Top 250 schemes by AUM for snappy native select pickers in Rolling/SIP
  const pickerSchemes = useMemo(
    () => [...schemes].sort((a, b) => b.aumCr - a.aumCr).slice(0, 250),
    [schemes]
  );

  const availableToAddRolling = useMemo(
    () => pickerSchemes.filter((s) => !rollingCodes.includes(s.schemeCode)),
    [pickerSchemes, rollingCodes]
  );

  // Dynamic Y-Axis domain for Rolling Returns chart
  const rollingYDomain = useMemo<[number, number]>(() => {
    const vals: number[] = [];
    for (const pt of rollingResult.series) {
      if (typeof pt.benchmark === 'number') vals.push(pt.benchmark);
      for (const s of selectedRollingSchemes) {
        const v = pt[s.schemeCode];
        if (typeof v === 'number') vals.push(v);
      }
    }
    if (vals.length === 0) return [0, 30];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const pad = Math.max(2, (max - min) * 0.14);
    return [Math.floor(min - pad), Math.ceil(max + pad)];
  }, [rollingResult.series, selectedRollingSchemes]);

  // Historical Monthly SIP XIRR computation (Live RupeeVest NAV-backed)
  const sipScheme = useMemo(
    () => schemes.find((s) => s.schemeCode === sipSchemeCode) ?? schemes[0],
    [schemes, sipSchemeCode]
  );

  const localSipResult = useMemo(() => {
    if (!sipScheme) return null;
    return computeHistoricalSipXirr(
      sipScheme,
      monthlySipInr,
      sipTenureYears,
      stepUpEnabled ? annualStepUpPct : 0
    );
  }, [sipScheme, monthlySipInr, sipTenureYears, stepUpEnabled, annualStepUpPct]);

  useEffect(() => {
    if (subTab !== 'rolling-sip' || !sipScheme) return;
    let active = true;
    setSipLoading(true);
    fetch('/api/mutual-funds/sip-xirr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schemeCode: sipScheme.schemeCode,
        monthlySipInr,
        tenureYears: sipTenureYears,
        annualStepUpPct: stepUpEnabled ? annualStepUpPct : 0,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.timeline) return;
        setLiveSipResult(data as SipXirrResult);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setSipLoading(false);
      });
    return () => {
      active = false;
    };
  }, [subTab, sipScheme, monthlySipInr, sipTenureYears, stepUpEnabled, annualStepUpPct]);

  const sipResult = liveSipResult ?? localSipResult;

  const handleOpenInRollingSip = (schemeCode: string) => {
    setRollingCodes((prev) => {
      if (prev.includes(schemeCode)) return prev;
      return [schemeCode, ...prev.slice(0, 2)];
    });
    setSipSchemeCode(schemeCode);
    setSubTab('rolling-sip');
  };

  const handleOpenInTracker = (schemeCode: string) => {
    setTrackerSchemeCode(schemeCode);
    setSubTab('4m-tracker');
  };

  const handleOpenStockInMfHolders = (ticker: string) => {
    setStocksHeldTicker(ticker);
    setSubTab('stocks-held');
  };

  const renderSortHeader = (label: string, key: string, align: 'left' | 'right' = 'right') => (
    <th className={`${align === 'left' ? 'text-left' : 'text-right'} px-2.5 py-2 font-medium whitespace-nowrap`}>
      <button
        type="button"
        onClick={() => handleSort(key)}
        className={`inline-flex items-center gap-1 uppercase text-[11px] tracking-wider transition-colors cursor-pointer ${
          sortKey === key ? 'text-nv-accent' : 'text-nv-ink-muted hover:text-nv-ink'
        }`}
      >
        {label}
        <ArrowUpDown className="w-2.5 h-2.5 opacity-70" />
      </button>
    </th>
  );

  const renderReturnWithDelta = (val: number | null, catAvg: number | null | undefined, showDelta = false) => {
    if (val === null) {
      return <span className="text-nv-ink-subtle">—</span>;
    }
    const color = val >= 0 ? 'text-nv-positive' : 'text-nv-negative';
    const delta =
      showDelta && typeof catAvg === 'number' ? Math.round((val - catAvg) * 10) / 10 : null;
    return (
      <div className="flex flex-col items-end leading-tight">
        <span className={`num font-semibold ${color}`}>{formatSignedPct(val, 1)}</span>
        {delta !== null && (
          <span
            title={`Category Avg: ${formatSignedPct(catAvg ?? 0, 1)}`}
            className={`num text-[11px] ${
              delta >= 0 ? 'text-nv-positive/80' : 'text-nv-negative/80'
            }`}
          >
            {delta >= 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)} vs cat
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3.5" data-testid="mutual-funds-view">
      {/* Top Sub-Tab Switcher & Data Feed Ribbon */}
      <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="tablist"
          aria-label="Mutual Fund Views"
        >
          {(
            [
              { id: 'screener', label: 'MF Screener', icon: PieIcon, testId: 'mf-subtab-screener' },
              {
                id: 'rolling-sip',
                label: 'Rolling Returns & SIP XIRR',
                icon: TrendingUp,
                testId: 'mf-subtab-rolling-sip',
              },
              {
                id: '4m-tracker',
                label: '4M Portfolio Tracker',
                icon: Layers,
                testId: 'mf-subtab-4m-tracker',
              },
              {
                id: 'stocks-held',
                label: 'Stocks Held by MFs',
                icon: Building2,
                testId: 'mf-subtab-stocks-held',
              },
              {
                id: 'debt-held',
                label: 'Debt Held by MFs',
                icon: Database,
                testId: 'mf-subtab-debt-held',
              },
              {
                id: 'manager-flows',
                label: 'Fund Manager Activity',
                icon: BarChart3,
                testId: 'mf-subtab-manager-flows',
              },
              {
                id: 'overlap-compare',
                label: 'Fund Overlap & Compare',
                icon: GitCompareArrows,
                testId: 'mf-subtab-overlap-compare',
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={tab.testId}
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/40'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border border-nv-border'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono text-nv-ink-muted flex-wrap">
          <Database className="w-3 h-3 text-nv-positive shrink-0" />
          <span className="text-nv-ink-2">{dataSourceLabel}</span>
          {disclosureMonth && disclosureMonth !== 'Latest' && (
            <span className="px-1.5 py-0.5 rounded border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
              {disclosureMonth}
            </span>
          )}
          {isDataStale && (
            <span className="px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
              Update Available — Sync Live
            </span>
          )}
          <button
            type="button"
            onClick={handleForceRupeevestSync}
            disabled={syncingRupeevest}
            data-testid="mf-sync-live-btn"
            title="Fetch fresh live mutual fund data from RupeeVest"
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-nv-canvas border border-nv-border hover:border-nv-border-strong text-[11px] text-nv-ink-2 hover:text-nv-ink disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${syncingRupeevest ? 'animate-spin text-nv-accent' : ''}`} />
            <span>{syncingRupeevest ? 'Syncing...' : 'Sync Live'}</span>
          </button>
        </div>
      </div>

      {syncFeedback && (
        <div
          role="status"
          data-testid="mf-sync-feedback"
          className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${
            syncFeedback.type === 'ok'
              ? 'bg-nv-positive/10 border-nv-positive/30 text-nv-positive'
              : syncFeedback.type === 'warn'
                ? 'bg-nv-warn/10 border-nv-warn/30 text-nv-warn'
                : 'bg-nv-negative/10 border-nv-negative/30 text-nv-negative'
          }`}
        >
          <span>{syncFeedback.text}</span>
          <button
            type="button"
            onClick={() => setSyncFeedback(null)}
            aria-label="Dismiss sync message"
            className="hover:opacity-75 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 1: RUPEEVEST LIVE MF SCREENER
         ===================================================================== */}
      {subTab === 'screener' && (
        <>
          {/* 1-Click User-Friendly Screener Presets */}
          <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-nv-ink-subtle uppercase tracking-wider mr-1">
              Quick Presets:
            </span>
            {[
              {
                id: '5star-equity',
                label: '5★ Equity Leaders',
                apply: () => {
                  resetFilters();
                  setMinStarFilter('5');
                  setMinAumCr(1000);
                  setSortKey('return3yPct');
                  setSortDir('desc');
                },
              },
              {
                id: 'flexi-mid',
                label: 'High-Alpha Flexi & Mid',
                apply: () => {
                  resetFilters();
                  setCategoryFilter('Flexi Cap');
                  setMinStarFilter('4');
                  setSortKey('alphaPct');
                  setSortDir('desc');
                },
              },
              {
                id: 'low-cost-direct',
                label: 'Low-Cost Direct (TER ≤ 0.8%)',
                apply: () => {
                  resetFilters();
                  setPlanFilter('Direct Growth');
                  setMaxTerPct(0.8);
                  setMinAumCr(500);
                  setSortKey('return3yPct');
                  setSortDir('desc');
                },
              },
              {
                id: 'elss-tax',
                label: 'Tax Saver (ELSS)',
                apply: () => {
                  resetFilters();
                  setCategoryFilter('ELSS');
                  setMinStarFilter('4');
                  setSortKey('return5yPct');
                  setSortDir('desc');
                },
              },
            ].map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={preset.apply}
                data-testid={`mf-preset-${preset.id}`}
                className="px-2.5 py-1 rounded-md bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-[11px] font-medium text-nv-ink-2 hover:text-nv-ink transition-colors cursor-pointer"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* Institutional Filter Bar */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
            {/* Row 1: Category selector + Plan Filter */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {CATEGORY_OPTIONS.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    data-testid={`mf-cat-${cat.toLowerCase().replace(/[^a-z0-9]/g, '-')}`}
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                      categoryFilter === cat
                        ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/40'
                        : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border border-nv-border'
                    }`}
                  >
                    {cat === 'ALL' ? `All (${schemes.length.toLocaleString('en-IN')})` : cat}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Filter mutual fund plan type"
                  value={planFilter}
                  onChange={(e) =>
                    setPlanFilter(e.target.value as 'ALL' | 'Regular Growth' | 'Direct Growth')
                  }
                  className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
                >
                  <option value="ALL">Plan: All Growth</option>
                  <option value="Regular Growth">Plan: Regular Growth</option>
                  <option value="Direct Growth">Plan: Direct Growth</option>
                </select>
                <select
                  aria-label="Filter by Fund Type"
                  value={fundTypeFilter}
                  onChange={(e) => setFundTypeFilter(e.target.value as 'ALL' | 'Open Ended' | 'Closed Ended' | 'Interval')}
                  className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
                >
                  <option value="ALL">Type: All</option>
                  <option value="Open Ended">Open Ended</option>
                  <option value="Closed Ended">Closed Ended</option>
                  <option value="Interval">Interval</option>
                </select>
                <button
                  type="button"
                  onClick={() => setSifOnly((v) => !v)}
                  className={`h-7 px-2 rounded border text-[11px] font-mono font-bold cursor-pointer ${
                    sifOnly
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                  }`}
                  title="Filter to SEBI Specialized Investment Funds (Long-Short SIFs)"
                >
                  SIF Only
                </button>
              </div>
            </div>

            {/* Row 2: Min Star Rating pills, AUM Range Slider, Max TER filter, Search */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-nv-border/70 items-center">
              {/* Star rating pills */}
              <div className="md:col-span-3 flex items-center gap-1.5">
                <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted mr-1">
                  Rating
                </span>
                {(
                  [
                    { id: 'ALL', label: 'All' },
                    { id: '5', label: '5★' },
                    { id: '4', label: '4★+' },
                    { id: '3', label: '3★+' },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    data-testid={`mf-star-filter-${pill.id}`}
                    onClick={() => setMinStarFilter(pill.id)}
                    className={`px-2 py-1 rounded text-[11px] font-mono border transition-colors cursor-pointer ${
                      minStarFilter === pill.id
                        ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                        : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              {/* AUM Range Slider */}
              <div className="md:col-span-3 flex items-center gap-2.5">
                <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted whitespace-nowrap">
                  Min AUM
                </span>
                <input
                  type="range"
                  min={0}
                  max={70000}
                  step={1000}
                  value={minAumCr}
                  aria-label="Minimum AUM in INR Crore"
                  onChange={(e) => setMinAumCr(Number(e.target.value))}
                  className="w-full accent-nv-accent cursor-pointer h-1.5"
                />
                <span className="num text-[11px] text-nv-ink whitespace-nowrap w-20 text-right">
                  {minAumCr === 0 ? 'All' : `≥ ₹${(minAumCr / 1000).toFixed(0)}k Cr`}
                </span>
              </div>

              {/* Max Expense Ratio TER filter */}
              <div className="md:col-span-3 flex items-center gap-2">
                <Filter className="w-3.5 h-3.5 text-nv-ink-muted shrink-0" />
                <select
                  aria-label="Maximum Expense Ratio TER"
                  value={maxTerPct === null ? '' : String(maxTerPct)}
                  onChange={(e) => setMaxTerPct(e.target.value ? Number(e.target.value) : null)}
                  className="w-full h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
                >
                  {MAX_TER_OPTIONS.map((opt) => (
                    <option key={opt.label} value={opt.value === null ? '' : String(opt.value)}>
                      Max TER: {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Search & Reset */}
              <div className="md:col-span-3 flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter scheme or AMC..."
                    aria-label="Search mutual fund scheme or AMC"
                    className="w-full h-7 pl-7 pr-2.5 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                  />
                </div>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    title="Reset filters"
                    className="h-7 px-2 bg-nv-canvas border border-nv-border hover:border-nv-accent/40 rounded text-[11px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Collapsible Risk-Return Frontier & Category Spread Strip */}
          {filteredAndSortedSchemes.length > 0 && (
            <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
              <div className="px-3.5 py-2 border-b border-nv-border bg-nv-chrome/70 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-3.5 h-3.5 text-nv-accent" />
                  <h2 className="text-xs font-semibold text-nv-ink font-display">
                    Risk–Return Efficiency Frontier &amp; Category Breakdown
                  </h2>
                  <span className="text-[11px] text-nv-ink-subtle hidden sm:inline">
                    Click any fund bubble to inspect holdings or bar to filter category
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {showMfScreenerCharts && (
                    <div className="inline-flex rounded bg-nv-canvas border border-nv-border p-0.5 text-[11px] font-mono">
                      <button
                        type="button"
                        onClick={() => setFrontierHorizon('return3yPct')}
                        className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                          frontierHorizon === 'return3yPct'
                            ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        3Y CAGR
                      </button>
                      <button
                        type="button"
                        onClick={() => setFrontierHorizon('return1yPct')}
                        className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                          frontierHorizon === 'return1yPct'
                            ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        1Y Return
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowMfScreenerCharts((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-nv-ink-muted hover:text-nv-ink bg-nv-canvas border border-nv-border rounded cursor-pointer"
                  >
                    {showMfScreenerCharts ? (
                      <>
                        <ChevronUp className="w-3 h-3" /> Hide Visuals
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3 h-3" /> Show Visuals
                      </>
                    )}
                  </button>
                </div>
              </div>

              {showMfScreenerCharts && (
                <div className="p-3.5 grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
                  {/* Left 7 Cols: Risk vs Return Frontier ScatterChart */}
                  <div className="xl:col-span-7 bg-nv-canvas border border-nv-border rounded-md p-3 flex flex-col">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <span className="text-[11px] font-medium text-nv-ink-2">
                        Volatility (Std Dev %) vs. {frontierHorizon === 'return3yPct' ? '3Y CAGR %' : '1Y Return %'} · Top {mfFrontierStats.points.length} by AUM
                      </span>
                      <div className="flex items-center gap-2.5 text-[11px] font-mono text-nv-ink-muted">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-[#F59E0B] inline-block" /> 5★
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-[#10B981] inline-block" /> 4★
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-[#38BDF8] inline-block" /> 3★
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-[#94A3B8] inline-block" /> Other
                        </span>
                      </div>
                    </div>
                    <div className="h-[220px] w-full">
                      {mfFrontierStats.points.length === 0 ? (
                        <div className="h-full flex items-center justify-center text-xs text-nv-ink-subtle">
                          No schemes with volatility data in current selection.
                        </div>
                      ) : (
                        <ResponsiveContainer width="100%" height="100%">
                          <ScatterChart margin={{ top: 10, right: 16, left: -8, bottom: 8 }}>
                            <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" />
                            <XAxis
                              type="number"
                              dataKey="stdDevPct"
                              name="Std Dev"
                              unit="%"
                              tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                              tickFormatter={(v) => `${v}%`}
                              axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                            />
                            <YAxis
                              type="number"
                              dataKey="returnPct"
                              name={frontierHorizon === 'return3yPct' ? '3Y CAGR' : '1Y Return'}
                              unit="%"
                              tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                              tickFormatter={(v) => `${v}%`}
                              axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                              width={44}
                            />
                            <ZAxis type="number" dataKey="aumCr" range={[45, 280]} name="AUM" />
                            <ReferenceLine
                              x={mfFrontierStats.medianStd}
                              stroke="var(--nv-border-strong)"
                              strokeDasharray="4 4"
                            />
                            <ReferenceLine
                              y={mfFrontierStats.medianRet}
                              stroke="var(--nv-border-strong)"
                              strokeDasharray="4 4"
                            />
                            <Tooltip
                              cursor={{ strokeDasharray: '3 3', stroke: 'var(--nv-border-strong)' }}
                              content={({ active, payload }) => {
                                if (!active || !payload?.length) return null;
                                const pt = payload[0]?.payload as (typeof mfFrontierStats.points)[number] | undefined;
                                if (!pt) return null;
                                return (
                                  <div className="bg-[var(--nv-chart-tooltip-bg)] border border-[var(--nv-chart-tooltip-border)] rounded-md px-2.5 py-2 text-[11px] font-mono shadow-lg space-y-0.5 max-w-[260px]">
                                    <div className="font-semibold text-nv-ink truncate">{pt.schemeName}</div>
                                    <div className="text-[11px] text-nv-ink-muted">
                                      {pt.category} · {pt.starRating ? `${pt.starRating}★` : 'Unrated'}
                                    </div>
                                    <div className="text-nv-positive">
                                      {frontierHorizon === 'return3yPct' ? '3Y CAGR' : '1Y Ret'}:{' '}
                                      {pt.returnPct >= 0 ? '+' : ''}
                                      {pt.returnPct.toFixed(2)}% · StdDev {pt.stdDevPct.toFixed(2)}%
                                    </div>
                                    <div className="text-nv-ink-2">
                                      Sharpe {pt.sharpe.toFixed(2)} · AUM {formatInrCr(pt.aumCr)}
                                    </div>
                                  </div>
                                );
                              }}
                            />
                            <Scatter
                              data={mfFrontierStats.points}
                              isAnimationActive={false}
                              onClick={(node) => {
                                const pt = node as unknown as { schemeCode?: string };
                                if (pt?.schemeCode) setSelectedCode(pt.schemeCode);
                              }}
                              className="cursor-pointer"
                            >
                              {mfFrontierStats.points.map((pt) => {
                                const isSel = activeScheme?.schemeCode === pt.schemeCode;
                                const fill =
                                  pt.starRating === 5
                                    ? '#F59E0B'
                                    : pt.starRating === 4
                                    ? '#10B981'
                                    : pt.starRating === 3
                                    ? '#38BDF8'
                                    : '#94A3B8';
                                return (
                                  <Cell
                                    key={pt.schemeCode}
                                    fill={fill}
                                    fillOpacity={isSel ? 1 : 0.78}
                                    stroke={isSel ? 'var(--nv-ink)' : 'none'}
                                    strokeWidth={isSel ? 2 : 0}
                                  />
                                );
                              })}
                            </Scatter>
                          </ScatterChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </div>

                  {/* Right 5 Cols: Top Matched Categories Avg 3Y CAGR & Count */}
                  <div className="xl:col-span-5 bg-nv-canvas border border-nv-border rounded-md p-3 flex flex-col">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-medium text-nv-ink-2">
                        Top Matched Categories (Avg 3Y CAGR %)
                      </span>
                      <span className="num text-[11px] text-nv-ink-subtle">
                        {mfCategoryBreakdown.length} active buckets
                      </span>
                    </div>
                    <div className="h-[220px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={mfCategoryBreakdown}
                          layout="vertical"
                          margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                        >
                          <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" horizontal={false} />
                          <XAxis
                            type="number"
                            tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                            tickFormatter={(v) => `${v}%`}
                            axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                          />
                          <YAxis
                            type="category"
                            dataKey="shortLabel"
                            width={88}
                            tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: 'var(--nv-chart-tooltip-bg)',
                              borderColor: 'var(--nv-chart-tooltip-border)',
                              borderRadius: 6,
                              fontSize: 11,
                              fontFamily: 'JetBrains Mono, monospace',
                            }}
                            formatter={(val: unknown, _name: unknown, entry: { payload?: (typeof mfCategoryBreakdown)[number] }) => {
                              const p = entry?.payload;
                              if (!p) return [`${val}%`, 'Avg 3Y CAGR'];
                              return [
                                `${p.avgRet3y.toFixed(1)}% · ${p.count} funds · Sharpe ${p.avgSharpe.toFixed(2)}`,
                                p.category,
                              ];
                            }}
                          />
                          <Bar
                            dataKey="avgRet3y"
                            radius={[0, 3, 3, 0]}
                            maxBarSize={18}
                            isAnimationActive={false}
                            onClick={(data) => {
                              const p = data as unknown as { category?: MutualFundCategory };
                              if (p?.category) {
                                setCategoryFilter((prev) => (prev === p.category ? 'ALL' : p.category!));
                              }
                            }}
                            className="cursor-pointer"
                          >
                            {mfCategoryBreakdown.map((item) => {
                              const isActive = categoryFilter === item.category;
                              return (
                                <Cell
                                  key={item.category}
                                  fill={isActive ? '#F59E0B' : item.avgRet3y >= 15 ? '#10B981' : '#38BDF8'}
                                />
                              );
                            })}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Toggleable Column Group Tabs + Full-Width Screener Table */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2.5 bg-nv-chrome/60">
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Screener Column Groups">
                {(
                  [
                    { id: 'basic', label: 'Basic Details' },
                    { id: 'returns', label: 'Point-to-Point Returns' },
                    { id: 'portfolio', label: 'Portfolio Attributes' },
                    { id: 'risk', label: 'Risk Ratios' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={columnGroup === tab.id}
                    data-testid={`mf-colgroup-${tab.id}`}
                    onClick={() => setColumnGroup(tab.id)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                      columnGroup === tab.id
                        ? 'bg-nv-surface-2 text-nv-ink border border-nv-accent/50'
                        : 'text-nv-ink-muted hover:text-nv-ink border border-transparent hover:border-nv-border'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <span className="num text-[11px] text-nv-ink-muted">
                  Showing{' '}
                  <strong className="text-nv-ink">
                    {filteredAndSortedSchemes.length === 0
                      ? 0
                      : (safePage - 1) * PAGE_SIZE + 1}
                    –{Math.min(safePage * PAGE_SIZE, filteredAndSortedSchemes.length)}
                  </strong>{' '}
                  of {filteredAndSortedSchemes.length.toLocaleString('en-IN')} matched (
                  {schemes.length.toLocaleString('en-IN')} live)
                </span>
                {totalPages > 1 && (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="p-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-2 hover:text-nv-ink disabled:opacity-40 cursor-pointer"
                      aria-label="Previous page"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="num text-[11px] text-nv-ink-muted px-1">
                      {safePage}/{totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="p-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-2 hover:text-nv-ink disabled:opacity-40 cursor-pointer"
                      aria-label="Next page"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs" data-testid="mf-screener-table">
                <thead className="bg-nv-chrome border-b border-nv-border">
                  {columnGroup === 'basic' && (
                    <tr>
                      {renderSortHeader('Scheme Name / AMC', 'schemeName', 'left')}
                      <th className="text-left px-2.5 py-2 text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
                        Category
                      </th>
                      {renderSortHeader('Star Rating', 'starRating', 'left')}
                      {renderSortHeader('AUM (INR Cr)', 'aumCr')}
                      {renderSortHeader('TER %', 'expenseRatio')}
                      {renderSortHeader('Latest NAV', 'latestNav')}
                      {renderSortHeader('1Y %', 'return1yPct')}
                    </tr>
                  )}
                  {columnGroup === 'returns' && (
                    <tr>
                      {renderSortHeader('Scheme Name / Category', 'schemeName', 'left')}
                      {renderSortHeader('1M', 'return1mPct')}
                      {renderSortHeader('3M', 'return3mPct')}
                      {renderSortHeader('6M', 'return6mPct')}
                      {renderSortHeader('1Y (vs Cat)', 'return1yPct')}
                      {renderSortHeader('2Y %', 'return2yPct')}
                      {renderSortHeader('3Y CAGR', 'return3yPct')}
                      {renderSortHeader('5Y CAGR', 'return5yPct')}
                      {renderSortHeader('10Y CAGR', 'return10yPct')}
                    </tr>
                  )}
                  {columnGroup === 'portfolio' && (
                    <tr>
                      {renderSortHeader('Scheme Name / Category', 'schemeName', 'left')}
                      {renderSortHeader('Port. P/E', 'portfolioPe')}
                      {renderSortHeader('Port. P/B', 'portfolioPb')}
                      <th className="text-left px-2.5 py-2 text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
                        Large / Mid / Small Cap Split
                      </th>
                      {renderSortHeader('Turnover %', 'turnoverPct')}
                      {renderSortHeader('Avg MCap (Cr)', 'avgMarketCapCr')}
                      {renderSortHeader('YTM / Mod. Dur. / Mat.', 'ytmPct')}
                    </tr>
                  )}
                  {columnGroup === 'risk' && (
                    <tr>
                      {renderSortHeader('Scheme Name / Category', 'schemeName', 'left')}
                      {renderSortHeader('Alpha', 'alpha')}
                      {renderSortHeader('Beta', 'beta')}
                      {renderSortHeader('Sharpe', 'sharpe')}
                      {renderSortHeader('Sortino', 'sortino')}
                      {renderSortHeader('Std Dev %', 'stdDevPct')}
                      {renderSortHeader('Info Ratio', 'infoRatio')}
                    </tr>
                  )}
                </thead>

                <tbody className="divide-y divide-nv-border/60">
                  {paginatedSchemes.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-xs text-nv-ink-muted">
                        No mutual fund schemes match the active filter criteria.{' '}
                        <button
                          type="button"
                          onClick={resetFilters}
                          className="text-nv-accent underline ml-1 cursor-pointer"
                        >
                          Reset filters
                        </button>
                      </td>
                    </tr>
                  ) : (
                    paginatedSchemes.map((mf) => {
                      const isSelected = activeScheme?.schemeCode === mf.schemeCode;
                      const catAvg = categoryAverages[mf.category];

                      return (
                        <tr
                          key={mf.schemeCode}
                          onClick={() => setSelectedCode(mf.schemeCode)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-nv-surface-2' : 'hover:bg-nv-surface-hover/80'
                          }`}
                        >
                          {/* Column 1: Scheme Name */}
                          <td className="px-2.5 py-2.5 max-w-[270px]">
                            <div className="font-semibold text-nv-ink truncate flex items-center gap-1.5">
                              <span className="truncate">{mf.schemeName}</span>
                              {mf.isSif && (
                                <span className="px-1 py-0 rounded border border-indigo-500/40 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[9px] font-mono font-bold shrink-0">
                                  SIF
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-nv-ink-muted flex items-center gap-1.5">
                              <span className="truncate">{mf.amc}</span>
                              {columnGroup !== 'basic' && (
                                <span className="px-1.5 py-0 rounded bg-nv-canvas border border-nv-border text-[11px] text-nv-ink-2 shrink-0">
                                  {mf.category}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* BASIC DETAILS */}
                          {columnGroup === 'basic' && (
                            <>
                              <td className="px-2.5 py-2.5 text-nv-ink-2 whitespace-nowrap">
                                <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-[11px]">
                                  {mf.category}
                                </span>
                              </td>
                              <td className="px-2.5 py-2.5 whitespace-nowrap">
                                <StarRatingBadge scheme={mf} />
                              </td>
                              <td className="num text-right px-2.5 py-2.5 text-nv-ink whitespace-nowrap">
                                {formatInrCr(mf.aumCr)}
                              </td>
                              <td className="num text-right px-2.5 py-2.5 text-nv-ink-2 whitespace-nowrap">
                                {mf.expenseRatio.toFixed(2)}%
                              </td>
                              <td className="num text-right px-2.5 py-2.5 text-nv-ink whitespace-nowrap">
                                ₹{mf.latestNav.toFixed(2)}
                              </td>
                              <td
                                className={`num text-right px-2.5 py-2.5 font-semibold whitespace-nowrap ${
                                  mf.return1yPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                }`}
                              >
                                {formatSignedPct(mf.return1yPct, 1)}
                              </td>
                            </>
                          )}

                          {/* POINT-TO-POINT RETURNS */}
                          {columnGroup === 'returns' && (
                            <>
                              <td className="px-2.5 py-2.5 whitespace-nowrap">
                                {renderReturnWithDelta(mf.return1mPct, catAvg?.return1mPct, false)}
                              </td>
                              <td className="px-2.5 py-2.5 whitespace-nowrap">
                                {renderReturnWithDelta(mf.return3mPct, catAvg?.return3mPct, false)}
                              </td>
                              <td className="px-2.5 py-2.5 whitespace-nowrap">
                                {renderReturnWithDelta(mf.return6mPct, catAvg?.return6mPct, false)}
                              </td>
                              <td className="px-2.5 py-2.5 whitespace-nowrap">
                                {renderReturnWithDelta(mf.return1yPct, catAvg?.return1yPct, true)}
                              </td>
                              <td className="px-2.5 py-2.5 whitespace-nowrap">
                                {renderReturnWithDelta(mf.return2yPct ?? null, undefined, false)}
                              </td>
                              <td className="px-2.5 py-2.5 whitespace-nowrap">
                                {renderReturnWithDelta(mf.return3yPct, catAvg?.return3yPct, true)}
                              </td>
                              <td className="px-2.5 py-2.5 whitespace-nowrap">
                                {renderReturnWithDelta(mf.return5yPct, catAvg?.return5yPct, true)}
                              </td>
                              <td className="px-2.5 py-2.5 whitespace-nowrap">
                                {renderReturnWithDelta(mf.return10yPct, catAvg?.return10yPct, false)}
                              </td>
                            </>
                          )}

                          {/* PORTFOLIO ATTRIBUTES */}
                          {columnGroup === 'portfolio' && (
                            <>
                              <td className="num text-right px-2.5 py-2.5 text-nv-ink whitespace-nowrap">
                                {mf.portfolioPe !== null ? `${mf.portfolioPe.toFixed(1)}x` : '—'}
                              </td>
                              <td className="num text-right px-2.5 py-2.5 text-nv-ink-2 whitespace-nowrap">
                                {mf.portfolioPb !== null ? `${mf.portfolioPb.toFixed(2)}x` : '—'}
                              </td>
                              <td className="px-2.5 py-2.5 min-w-[200px]">
                                {mf.assetClass === 'Debt' ? (
                                  <span className="text-[11px] font-mono text-nv-ink-muted">
                                    100% Fixed Income / AAA &amp; Sovereign
                                  </span>
                                ) : (
                                  <div className="space-y-1">
                                    <div className="w-full h-1.5 rounded-full bg-nv-canvas overflow-hidden flex">
                                      <div
                                        style={{ width: `${mf.largeCapPct}%` }}
                                        className="bg-nv-positive h-full"
                                        title={`Large Cap ${mf.largeCapPct}%`}
                                      />
                                      <div
                                        style={{ width: `${mf.midCapPct}%` }}
                                        className="bg-nv-accent h-full"
                                        title={`Mid Cap ${mf.midCapPct}%`}
                                      />
                                      <div
                                        style={{ width: `${mf.smallCapPct}%` }}
                                        className="bg-nv-info h-full"
                                        title={`Small Cap ${mf.smallCapPct}%`}
                                      />
                                    </div>
                                    <div className="num text-[11px] text-nv-ink-muted flex items-center gap-2">
                                      <span className="text-nv-positive">L {mf.largeCapPct}%</span>
                                      <span className="text-nv-accent">M {mf.midCapPct}%</span>
                                      <span className="text-nv-info">S {mf.smallCapPct}%</span>
                                    </div>
                                  </div>
                                )}
                              </td>
                              <td className="num text-right px-2.5 py-2.5 text-nv-ink-2 whitespace-nowrap">
                                {mf.turnoverPct > 0 ? `${mf.turnoverPct}%` : '—'}
                              </td>
                              <td className="num text-right px-2.5 py-2.5 text-nv-ink-2 whitespace-nowrap">
                                {mf.avgMarketCapCr != null ? formatInrCr(mf.avgMarketCapCr) : '—'}
                              </td>
                              <td className="num text-right px-2.5 py-2.5 whitespace-nowrap">
                                {mf.ytmPct !== null && mf.modifiedDurationYrs !== null ? (
                                  <span className="text-nv-accent">
                                    {mf.ytmPct.toFixed(2)}% / {mf.modifiedDurationYrs.toFixed(2)}Y
                                    {mf.avgMaturityYrs != null ? ` · Mat ${mf.avgMaturityYrs.toFixed(1)}Y` : ''}
                                  </span>
                                ) : mf.avgMaturityYrs != null ? (
                                  <span className="text-nv-ink-2">Mat {mf.avgMaturityYrs.toFixed(1)}Y</span>
                                ) : (
                                  <span className="text-nv-ink-subtle">—</span>
                                )}
                              </td>
                            </>
                          )}

                          {/* RISK RATIOS */}
                          {columnGroup === 'risk' && (
                            <>
                              <td
                                className={`num text-right px-2.5 py-2.5 font-semibold whitespace-nowrap ${
                                  mf.alpha >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                }`}
                              >
                                {formatSignedPct(mf.alpha, 2)}
                              </td>
                              <td className="num text-right px-2.5 py-2.5 text-nv-ink-2 whitespace-nowrap">
                                {mf.beta.toFixed(2)}
                              </td>
                              <td className="num text-right px-2.5 py-2.5 text-nv-ink font-semibold whitespace-nowrap">
                                {mf.sharpe.toFixed(2)}
                              </td>
                              <td className="num text-right px-2.5 py-2.5 text-nv-accent whitespace-nowrap">
                                {mf.sortino.toFixed(2)}
                              </td>
                              <td className="num text-right px-2.5 py-2.5 text-nv-ink-2 whitespace-nowrap">
                                {mf.stdDevPct.toFixed(2)}%
                              </td>
                              <td
                                className={`num text-right px-2.5 py-2.5 whitespace-nowrap ${
                                  mf.infoRatio >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                }`}
                              >
                                {mf.infoRatio.toFixed(2)}
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Lower Split: Selected Scheme Portfolio Dossier + Reverse Stock-to-MF Ownership */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
            {/* Selected Scheme Dossier */}
            <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-nv-border flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-nv-accent">
                    Selected Scheme Dossier
                  </div>
                  <h3 className="text-[13px] font-semibold text-nv-ink mt-0.5 truncate">
                    {activeScheme?.schemeName}
                  </h3>
                  {activeScheme && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-nv-ink-muted">
                      <StarRatingBadge scheme={activeScheme} />
                      <span className="num">Track {activeScheme.trackRecordYears.toFixed(1)}Y</span>
                      {activeScheme.fundManager && (
                        <span className="truncate max-w-[180px]" title={activeScheme.fundManager}>
                          Mgr: <strong className="text-nv-ink-2">{activeScheme.fundManager}</strong>
                        </span>
                      )}
                      {activeScheme.benchmarkIndex && (
                        <span className="truncate max-w-[180px]" title={activeScheme.benchmarkIndex}>
                          Bench: {activeScheme.benchmarkIndex}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                {activeScheme && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleOpenInTracker(activeScheme.schemeCode)}
                      className="px-2 py-1 rounded bg-[#14B8A6]/12 border border-[#14B8A6]/40 text-teal-700 dark:text-teal-300 hover:bg-[#14B8A6]/20 text-[11px] font-mono cursor-pointer transition-colors whitespace-nowrap"
                    >
                      4M Diff →
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOpenInRollingSip(activeScheme.schemeCode)}
                      className="px-2 py-1 rounded bg-nv-accent/12 border border-nv-accent/40 text-nv-accent hover:bg-nv-accent/20 text-[11px] font-mono cursor-pointer transition-colors whitespace-nowrap"
                    >
                      Rolling / SIP →
                    </button>
                  </div>
                )}
              </div>

              {activeScheme && (
                <div className="divide-y divide-nv-border/60">
                  {dossierLoading && activeTopHoldings.length === 0 ? (
                    <div className="p-4 flex items-center gap-2 text-xs text-nv-ink-muted">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-nv-accent" />
                      Loading live RupeeVest portfolio holdings...
                    </div>
                  ) : activeTopHoldings.length === 0 ? (
                    <div className="p-4 space-y-2 text-xs">
                      <div className="text-nv-ink-2 font-medium">
                        {activeScheme.assetClass === 'Debt'
                          ? 'Fixed Income / Sovereign & AAA Corporate Portfolio'
                          : activeScheme.rupeeVestClassification || activeScheme.category}
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-1">
                        <div className="bg-nv-canvas border border-nv-border rounded p-2">
                          <div className="text-[11px] text-nv-ink-muted">Yield to Maturity</div>
                          <div className="num text-sm font-semibold text-nv-positive mt-0.5">
                            {activeScheme.ytmPct !== null ? `${activeScheme.ytmPct.toFixed(2)}%` : '—'}
                          </div>
                        </div>
                        <div className="bg-nv-canvas border border-nv-border rounded p-2">
                          <div className="text-[11px] text-nv-ink-muted">Mod. Duration</div>
                          <div className="num text-sm font-semibold text-nv-accent mt-0.5">
                            {activeScheme.modifiedDurationYrs !== null
                              ? `${activeScheme.modifiedDurationYrs.toFixed(2)} Yrs`
                              : '—'}
                          </div>
                        </div>
                        <div className="bg-nv-canvas border border-nv-border rounded p-2">
                          <div className="text-[11px] text-nv-ink-muted">Expense TER</div>
                          <div className="num text-sm font-semibold text-nv-ink mt-0.5">
                            {activeScheme.expenseRatio.toFixed(2)}%
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    activeTopHoldings.slice(0, 10).map((h) => (
                      <div
                        key={h.ticker}
                        className="px-4 py-2 flex items-center justify-between gap-2 text-xs hover:bg-nv-surface-hover/60"
                      >
                        <button
                          type="button"
                          onClick={() => onInspectStock(h.ticker)}
                          className="num font-semibold text-nv-ink hover:text-nv-accent cursor-pointer"
                        >
                          {h.ticker}
                        </button>
                        <div className="flex items-center gap-3 num">
                          <span className="text-nv-ink font-semibold">
                            {h.weightPct.toFixed(2)}%
                          </span>
                          <span
                            className={`text-[11px] w-16 text-right ${
                              h.momDeltaBps >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                            }`}
                          >
                            {h.momDeltaBps >= 0 ? `+${h.momDeltaBps}` : h.momDeltaBps} bps
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Reverse Stock -> Mutual Fund Ownership Lookup */}
            <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div>
                  <h2 className="text-[13px] font-semibold text-nv-ink font-display">
                    Reverse Stock-to-MF Ownership (stock_mf_ownership)
                  </h2>
                  <p className="text-[11px] text-nv-ink-muted">
                    Inspect institutional mutual fund accumulation or trimming by NSE ticker
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs">
                    <Search className="w-3.5 h-3.5 text-nv-ink-muted" />
                    <select
                      value={lookupTicker}
                      onChange={(e) => setLookupTicker(e.target.value)}
                      aria-label="Select ticker for MF ownership lookup"
                      className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink focus:outline-none focus:border-nv-accent"
                    >
                      {stocks.map((s) => (
                        <option key={s.ticker} value={s.ticker}>
                          {s.ticker} — {s.name} (MF {s.mfHoldingPct.toFixed(1)}%)
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => handleOpenStockInMfHolders(lookupTicker)}
                    className="px-2 py-1 rounded bg-nv-accent/12 border border-nv-accent/40 text-nv-accent hover:bg-nv-accent/20 text-[11px] font-mono cursor-pointer whitespace-nowrap"
                  >
                    Full 4M View →
                  </button>
                </div>
              </div>

              {reverseLoading && !reverseOwnership ? (
                <div className="p-4 flex items-center gap-2 text-xs text-nv-ink-muted">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-nv-accent" />
                  Loading live RupeeVest mutual fund ownership for {lookupTicker}...
                </div>
              ) : reverseOwnership ? (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="md:col-span-4 bg-nv-canvas border border-nv-border rounded-md p-3">
                    <div className="text-[11px] text-nv-ink-muted">Active MF Schemes</div>
                    <div className="num text-xl font-bold text-nv-ink mt-1">
                      {reverseOwnership.schemeCount.toLocaleString('en-IN')}
                    </div>
                    <div className="num text-[11px] text-nv-ink-2 mt-1">
                      {formatInrCr(reverseOwnership.totalMfValueCr)} ({reverseOwnership.totalMfHoldingPct.toFixed(1)}% MCap)
                    </div>
                    <div
                      className={`num text-[11px] mt-1 ${
                        reverseOwnership.net1mShareDeltaPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      1M Shares: {reverseOwnership.net1mShareDeltaPct >= 0 ? '+' : ''}
                      {reverseOwnership.net1mShareDeltaPct.toFixed(2)}%
                    </div>
                  </div>

                  <div className="md:col-span-8 bg-nv-canvas border border-nv-border rounded-md overflow-hidden">
                    {reverseOwnership.holders.length === 0 ? (
                      <div className="p-3.5 text-xs text-nv-ink-muted">
                        No mutual fund holdings recorded for {lookupTicker} in latest RupeeVest disclosure.
                      </div>
                    ) : (
                      <table className="w-full text-xs">
                        <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                          <tr>
                            <th className="text-left px-3 py-1.5 font-medium">Scheme</th>
                            <th className="text-right px-2.5 py-1.5 font-medium">Wt %</th>
                            <th className="text-right px-3 py-1.5 font-medium">Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-nv-border/60">
                          {reverseOwnership.holders.slice(0, 6).map((h) => (
                            <tr key={h.schemeCode}>
                              <td className="px-3 py-1.5 text-nv-ink truncate max-w-[220px]">
                                {h.schemeName}
                              </td>
                              <td className="num text-right px-2.5 py-1.5 text-nv-ink">
                                {h.weightPct.toFixed(2)}%
                              </td>
                              <td className="num text-right px-3 py-1.5 font-semibold text-nv-ink-2">
                                {formatInrCr(h.holdingValueCr)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </>
      )}

      {/* =====================================================================
          SUB-TAB 2: ROLLING RETURNS & HISTORICAL MONTHLY SIP XIRR CALCULATOR
         ===================================================================== */}
      {subTab === 'rolling-sip' && (
        <div className="space-y-3.5" data-testid="mf-rolling-sip-panel">
          {/* SECTION A: ROLLING RETURNS ANALYZER */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-nv-accent" />
                  <h2 className="text-[14px] font-semibold text-nv-ink font-display">
                    Rolling Annualized Returns vs. Category Benchmark
                  </h2>
                </div>
                <p className="text-[11px] text-nv-ink-muted mt-0.5">
                  Compare consistency across up to 3 Direct Growth schemes over {rollingWindow}-Year rolling windows
                </p>
              </div>

              {/* Rolling Window Selector */}
              <div className="flex items-center gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5">
                {([1, 3, 5] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    data-testid={`mf-rolling-window-${w}y`}
                    onClick={() => setRollingWindow(w)}
                    className={`px-3 py-1 rounded text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                      rollingWindow === w
                        ? 'bg-nv-accent/20 text-nv-accent border border-nv-accent/40'
                        : 'text-nv-ink-muted hover:text-nv-ink border border-transparent'
                    }`}
                  >
                    {w}Y Rolling
                  </button>
                ))}
              </div>
            </div>

            {/* Selected Fund Chips (up to 3) + Add Selector */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {selectedRollingSchemes.map((s, idx) => (
                <div
                  key={s.schemeCode}
                  className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: FUND_LINE_COLORS[idx % FUND_LINE_COLORS.length] }}
                  />
                  <span className="font-medium">{s.schemeName}</span>
                  <span className="text-[11px] font-mono text-nv-ink-muted">({s.category})</span>
                  {selectedRollingSchemes.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove ${s.schemeName}`}
                      onClick={() =>
                        setRollingCodes((prev) => prev.filter((c) => c !== s.schemeCode))
                      }
                      className="text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}

              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-nv-canvas border border-dashed border-nv-border-strong text-[11px] text-nv-ink-muted">
                <span className="w-3 border-t-2 border-dashed border-nv-ink-muted" />
                <span>{rollingResult.benchmarkLabel}</span>
              </div>

              {selectedRollingSchemes.length < 3 && availableToAddRolling.length > 0 && (
                <div className="inline-flex items-center gap-1">
                  <Plus className="w-3.5 h-3.5 text-nv-accent" />
                  <select
                    aria-label="Add mutual fund to rolling comparison"
                    value=""
                    onChange={(e) => {
                      const code = e.target.value;
                      if (code && !rollingCodes.includes(code) && rollingCodes.length < 3) {
                        setRollingCodes((prev) => [...prev, code]);
                      }
                    }}
                    className="h-7 px-2 bg-nv-canvas border border-nv-border hover:border-nv-accent/40 rounded text-[11px] text-nv-ink focus:outline-none focus:border-nv-accent"
                  >
                    <option value="">Add Fund ({selectedRollingSchemes.length}/3)...</option>
                    {availableToAddRolling.map((s) => (
                      <option key={s.schemeCode} value={s.schemeCode}>
                        {s.schemeName} ({s.category})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Multi-line Rolling Returns Chart */}
            <div className="relative h-[290px] w-full bg-nv-canvas border border-nv-border rounded-lg p-3">
              {rollingLoading && (
                <div className="absolute inset-0 z-10 bg-nv-canvas/80 backdrop-blur-[1px] flex items-center justify-center gap-2 text-xs text-nv-ink-muted rounded-lg">
                  <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
                  <span>Loading live RupeeVest historical NAVs...</span>
                </div>
              )}
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={rollingResult.series}
                  margin={{ top: 10, right: 16, left: 4, bottom: 4 }}
                >
                  <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="month"
                    stroke="var(--nv-border-strong)"
                    tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                    minTickGap={28}
                  />
                  <YAxis
                    domain={rollingYDomain}
                    stroke="var(--nv-border-strong)"
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                    width={46}
                  />
                  <ReferenceLine y={12} stroke="var(--nv-chart-grid)" strokeDasharray="2 4" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--nv-chart-tooltip-bg)',
                      borderColor: 'var(--nv-chart-tooltip-border)',
                      borderRadius: 6,
                      fontSize: 11,
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                    formatter={(value: unknown, name: unknown) => {
                      const numVal = typeof value === 'number' ? value : Number(value);
                      const label =
                        name === 'benchmark'
                          ? rollingResult.benchmarkLabel
                          : selectedRollingSchemes.find((s) => s.schemeCode === name)?.schemeName ??
                            String(name);
                      return [`${numVal >= 0 ? '+' : ''}${numVal.toFixed(2)}%`, label];
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey="benchmark"
                    name="benchmark"
                    stroke="#94A3B8"
                    strokeWidth={1.6}
                    strokeDasharray="5 4"
                    dot={false}
                    isAnimationActive={false}
                  />
                  {selectedRollingSchemes.map((s, idx) => (
                    <Line
                      key={s.schemeCode}
                      type="monotone"
                      dataKey={s.schemeCode}
                      name={s.schemeCode}
                      stroke={FUND_LINE_COLORS[idx % FUND_LINE_COLORS.length]}
                      strokeWidth={2.2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>

            {/* Rolling Distribution Summary Table */}
            <div className="bg-nv-canvas border border-nv-border rounded-lg overflow-hidden">
              <div className="px-3.5 py-2 border-b border-nv-border flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
                  {rollingWindow}-Year Rolling Return Distribution Summary
                </span>
                <span className="num text-[11px] text-nv-ink-subtle">
                  {rollingResult.series.length} monthly rolling periods
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs" data-testid="mf-rolling-summary-table">
                  <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                    <tr>
                      <th className="text-left px-3.5 py-2 font-medium">Scheme / Benchmark</th>
                      <th className="text-right px-2.5 py-2 font-medium">Min Return</th>
                      <th className="text-right px-2.5 py-2 font-medium">Max Return</th>
                      <th className="text-right px-2.5 py-2 font-medium">Avg Rolling</th>
                      <th className="text-right px-2.5 py-2 font-medium">% Periods &gt; 12%</th>
                      <th className="text-right px-3.5 py-2 font-medium">% Periods &gt; 15%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/60">
                    {rollingResult.summaries.map((row, idx) => (
                      <tr
                        key={row.schemeCode}
                        className={row.isBenchmark ? 'bg-nv-surface/70' : ''}
                      >
                        <td className="px-3.5 py-2 font-medium text-nv-ink flex items-center gap-2">
                          {row.isBenchmark ? (
                            <span className="w-2.5 border-t-2 border-dashed border-nv-ink-muted shrink-0" />
                          ) : (
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{
                                backgroundColor: FUND_LINE_COLORS[idx % FUND_LINE_COLORS.length],
                              }}
                            />
                          )}
                          <span className={row.isBenchmark ? 'text-nv-ink-muted' : 'text-nv-ink'}>
                            {row.schemeName}
                          </span>
                        </td>
                        <td
                          className={`num text-right px-2.5 py-2 ${
                            row.minPct >= 0 ? 'text-nv-ink-2' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(row.minPct, 1)}
                        </td>
                        <td className="num text-right px-2.5 py-2 text-nv-positive">
                          {formatSignedPct(row.maxPct, 1)}
                        </td>
                        <td className="num text-right px-2.5 py-2 font-semibold text-nv-ink">
                          {formatSignedPct(row.avgPct, 1)}
                        </td>
                        <td className="num text-right px-2.5 py-2 text-nv-accent">
                          {row.pctAbove12.toFixed(1)}%
                        </td>
                        <td className="num text-right px-3.5 py-2 text-nv-positive">
                          {row.pctAbove15.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* SECTION B: INTERACTIVE HISTORICAL MONTHLY SIP XIRR CALCULATOR */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-nv-positive" />
                <h2 className="text-[14px] font-semibold text-nv-ink font-display">
                  Historical Monthly SIP XIRR Calculator
                </h2>
              </div>
              <span className="num text-[11px] text-nv-ink-muted inline-flex items-center gap-1.5">
                {sipLoading && <Loader2 className="w-3 h-3 animate-spin text-nv-accent" />}
                {sipLoading
                  ? 'Loading live RupeeVest historical NAVs...'
                  : 'Newton-Raphson Annualized XIRR · Live RupeeVest NAV Series'}
              </span>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              {/* Left 4 Cols: SIP Inputs */}
              <div className="xl:col-span-4 bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-3.5">
                {/* Scheme picker */}
                <div className="space-y-1">
                  <label
                    htmlFor="sip-scheme-select"
                    className="block text-[11px] uppercase tracking-wider text-nv-ink-muted"
                  >
                    Mutual Fund Scheme
                  </label>
                  <select
                    id="sip-scheme-select"
                    value={sipSchemeCode}
                    onChange={(e) => setSipSchemeCode(e.target.value)}
                    className="w-full h-8 px-2.5 bg-nv-surface border border-nv-border rounded text-xs text-nv-ink focus:outline-none focus:border-nv-accent"
                  >
                    {(sipScheme && !pickerSchemes.some((p) => p.schemeCode === sipScheme.schemeCode)
                      ? [sipScheme, ...pickerSchemes]
                      : pickerSchemes
                    ).map((s) => (
                      <option key={s.schemeCode} value={s.schemeCode}>
                        {s.schemeName} ({s.category})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Monthly SIP Amount */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="sip-amount-input"
                      className="text-[11px] uppercase tracking-wider text-nv-ink-muted"
                    >
                      Monthly SIP Amount (INR)
                    </label>
                    <span className="num text-xs font-semibold text-nv-accent">
                      {formatInrAmount(monthlySipInr)} / mo
                    </span>
                  </div>
                  <input
                    id="sip-amount-input"
                    type="number"
                    min={500}
                    max={5000000}
                    step={500}
                    value={monthlySipInr}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val) && val >= 0) setMonthlySipInr(val);
                    }}
                    className="w-full h-8 px-2.5 bg-nv-surface border border-nv-border rounded num text-xs text-nv-ink focus:outline-none focus:border-nv-accent"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {SIP_AMOUNT_PRESETS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setMonthlySipInr(amt)}
                        className={`px-2 py-0.5 rounded text-[11px] font-mono border cursor-pointer transition-colors ${
                          monthlySipInr === amt
                            ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                            : 'bg-nv-surface text-nv-ink-muted hover:text-nv-ink border-nv-border'
                        }`}
                      >
                        ₹{amt >= 100000 ? `${amt / 100000}L` : `${amt / 1000}K`}
                      </button>
                    ))}
                  </div>
                </div>

                {/* SIP Tenure Slider 1Y - 10Y */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="sip-tenure-slider"
                      className="text-[11px] uppercase tracking-wider text-nv-ink-muted"
                    >
                      SIP Tenure (1Y – 10Y)
                    </label>
                    <span className="num text-xs font-semibold text-nv-ink">
                      {sipTenureYears} {sipTenureYears === 1 ? 'Year' : 'Years'} ({sipTenureYears * 12} mo)
                    </span>
                  </div>
                  <input
                    id="sip-tenure-slider"
                    type="range"
                    min={1}
                    max={10}
                    step={1}
                    value={sipTenureYears}
                    onChange={(e) => setSipTenureYears(Number(e.target.value))}
                    className="w-full accent-[#10B981] cursor-pointer h-1.5"
                  />
                  <div className="flex justify-between num text-[11px] text-nv-ink-subtle">
                    <span>1Y</span>
                    <span>3Y</span>
                    <span>5Y</span>
                    <span>7Y</span>
                    <span>10Y</span>
                  </div>
                </div>

                {/* Annual Step-Up % Toggle */}
                <div className="space-y-2 pt-2 border-t border-nv-border">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                      Annual Step-Up %
                    </span>
                    <button
                      type="button"
                      data-testid="mf-sip-stepup-toggle"
                      onClick={() => setStepUpEnabled((v) => !v)}
                      className={`px-2.5 py-0.5 rounded text-[11px] font-mono border cursor-pointer transition-colors ${
                        stepUpEnabled
                          ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                          : 'bg-nv-surface text-nv-ink-muted border-nv-border'
                      }`}
                    >
                      {stepUpEnabled ? `ON (+${annualStepUpPct}% / yr)` : 'OFF (Flat SIP)'}
                    </button>
                  </div>
                  {stepUpEnabled && (
                    <div className="flex items-center gap-1.5">
                      {STEP_UP_PRESETS.filter((p) => p > 0).map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => setAnnualStepUpPct(pct)}
                          className={`flex-1 py-1 rounded text-[11px] font-mono border cursor-pointer transition-colors ${
                            annualStepUpPct === pct
                              ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                              : 'bg-nv-surface text-nv-ink-muted hover:text-nv-ink border-nv-border'
                          }`}
                        >
                          +{pct}%
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Right 8 Cols: 4 KPI Cards + Wealth Curve */}
              {sipResult && (
                <div className="xl:col-span-8 space-y-3">
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="mf-sip-kpis">
                    <div className="bg-nv-canvas border border-nv-border rounded-lg p-3">
                      <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                        Total Invested
                      </div>
                      <div className="num text-[17px] font-bold text-nv-ink mt-1">
                        {formatInrCompact(sipResult.totalInvested)}
                      </div>
                      <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                        {formatInrAmount(sipResult.totalInvested)}
                      </div>
                    </div>

                    <div className="bg-nv-canvas border border-nv-border rounded-lg p-3">
                      <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                        Current Corpus
                      </div>
                      <div className="num text-[17px] font-bold text-nv-positive mt-1">
                        {formatInrCompact(sipResult.currentCorpus)}
                      </div>
                      <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                        {sipResult.totalUnits.toLocaleString('en-IN')} units @ ₹{sipResult.finalNav.toFixed(2)}
                      </div>
                    </div>

                    <div className="bg-nv-canvas border border-nv-border rounded-lg p-3">
                      <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                        Absolute Gain
                      </div>
                      <div
                        className={`num text-[17px] font-bold mt-1 ${
                          sipResult.absoluteGain >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {sipResult.absoluteGain >= 0 ? '+' : ''}
                        {formatInrCompact(sipResult.absoluteGain)}
                      </div>
                      <div
                        className={`num text-[11px] mt-0.5 ${
                          sipResult.absoluteReturnPct >= 0 ? 'text-nv-positive/80' : 'text-nv-negative/80'
                        }`}
                      >
                        {formatSignedPct(sipResult.absoluteReturnPct, 1)} cumulative
                      </div>
                    </div>

                    <div className="bg-nv-canvas border border-nv-accent/35 rounded-lg p-3">
                      <div className="text-[11px] uppercase tracking-wider text-nv-accent">
                        Annualized XIRR
                      </div>
                      <div className="num text-[20px] font-bold text-nv-accent mt-0.5">
                        {sipResult.xirrPct.toFixed(2)}%
                      </div>
                      <div className="num text-[11px] text-nv-ink-muted mt-0.5">
                        {sipResult.annualStepUpPct > 0
                          ? `+${sipResult.annualStepUpPct}% step-up · ${sipResult.tenureYears}Y`
                          : `Flat monthly · ${sipResult.tenureYears}Y`}
                      </div>
                    </div>
                  </div>

                  {/* Invested Capital vs Corpus Growth AreaChart */}
                  <div className="h-[225px] w-full bg-nv-canvas border border-nv-border rounded-lg p-3">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
                        SIP Wealth Trajectory — {sipResult.schemeName}
                      </span>
                      <div className="flex items-center gap-3 text-[11px] font-mono">
                        <span className="inline-flex items-center gap-1 text-nv-positive">
                          <span className="w-2 h-2 rounded-full bg-nv-positive" /> Corpus Value
                        </span>
                        <span className="inline-flex items-center gap-1 text-nv-ink-muted">
                          <span className="w-2 h-2 rounded-full bg-nv-ink-muted" /> Invested Capital
                        </span>
                      </div>
                    </div>
                    <ResponsiveContainer width="100%" height="90%">
                      <AreaChart
                        data={sipResult.timeline}
                        margin={{ top: 6, right: 12, left: 6, bottom: 2 }}
                      >
                        <defs>
                          <linearGradient id="sipCorpusGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#10B981" stopOpacity={0.32} />
                            <stop offset="95%" stopColor="#10B981" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
                        <XAxis
                          dataKey="month"
                          stroke="var(--nv-border-strong)"
                          tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                          minTickGap={26}
                        />
                        <YAxis
                          stroke="var(--nv-border-strong)"
                          tickFormatter={(v) => formatInrCompact(Number(v))}
                          tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                          width={66}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--nv-chart-tooltip-bg)',
                            borderColor: 'var(--nv-chart-tooltip-border)',
                            borderRadius: 6,
                            fontSize: 11,
                            fontFamily: 'JetBrains Mono, monospace',
                          }}
                          formatter={(value: unknown, name: unknown) => [
                            formatInrAmount(Number(value)),
                            name === 'corpus' ? 'Current Corpus' : 'Total Invested',
                          ]}
                        />
                        <Area
                          type="monotone"
                          dataKey="corpus"
                          stroke="var(--nv-positive)"
                          strokeWidth={2}
                          fill="url(#sipCorpusGrad)"
                          isAnimationActive={false}
                        />
                        <Area
                          type="monotone"
                          dataKey="invested"
                          stroke="var(--nv-border-strong)"
                          strokeWidth={1.6}
                          strokeDasharray="4 4"
                          fill="transparent"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          SUB-TAB 3: 4-MONTH MF PORTFOLIO TRACKER (HOLDINGS DIFF)
         ===================================================================== */}
      {subTab === '4m-tracker' && (
        <MfPortfolioTrackerTab
          schemes={schemes}
          selectedSchemeCode={trackerSchemeCode}
          onSelectScheme={setTrackerSchemeCode}
          onInspectStock={onInspectStock}
          onOpenStockInMfHolders={handleOpenStockInMfHolders}
        />
      )}

      {/* =====================================================================
          SUB-TAB 4: STOCKS HELD BY MUTUAL FUNDS (REVERSE OWNERSHIP)
         ===================================================================== */}
      {subTab === 'stocks-held' && (
        <StocksHeldByMfsTab
          stocks={stocks}
          ownershipMap={ownershipMap}
          selectedTicker={stocksHeldTicker}
          onSelectTicker={setStocksHeldTicker}
          onInspectStock={onInspectStock}
          onOpenSchemeInTracker={handleOpenInTracker}
        />
      )}

      {/* =====================================================================
          SUB-TAB 5: FUND MANAGER ACTIVITY (ATTRACTING VS SELLING PRESSURE)
         ===================================================================== */}
      {subTab === 'debt-held' && <DebtHeldByMfsTab />}

      {subTab === 'manager-flows' && (
        <ManagerFlowsTab
          onInspectStock={onInspectStock}
          onOpenStockInMfTab={(ticker) => {
            setStocksHeldTicker(ticker);
            setSubTab('stocks-held');
          }}
        />
      )}

      {/* =====================================================================
          SUB-TAB 6: FUND COMPARE & WEIGHTED STOCK OVERLAP MATRIX
         ===================================================================== */}
      {subTab === 'overlap-compare' && (
        <FundOverlapCompareTab
          schemes={schemes}
          onInspectStock={onInspectStock}
          onOpenSchemeInTracker={handleOpenInTracker}
        />
      )}
    </div>
  );
};
