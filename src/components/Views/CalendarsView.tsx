import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Briefcase,
  CalendarDays,
  ChevronRight,
  Coins,
  Globe2,
  Landmark,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  CalendarEvent,
  CorporateActionType,
  MacroCountryCode,
  MacroEventCategory,
  PortfolioHolding,
  Reg30Disclosure,
  SectorName,
  StockRecord,
} from '../../types/market';
import { SectorBadge } from '../ui/Badges';
import {
  PortfolioDividendIncomePanel,
  PostEarningsReactionPanel,
} from '../Calendars/DividendAndEarningsIntelPanel';
import { EarningsCommandCenter } from '../Calendars/EarningsCommandCenter';
import { InvestingMacroCalendar } from '../Calendars/InvestingMacroCalendar';

interface CalendarsViewProps {
  events: CalendarEvent[];
  portfolioTickers?: string[];
  stocks?: StockRecord[];
  holdings?: PortfolioHolding[];
  disclosures?: Reg30Disclosure[];
  onInspectStock: (ticker: string) => void;
}

type CalendarSubTab = 'MACRO' | 'EARNINGS' | 'CORP_ACTION' | 'ALL';
type RegionFilter = 'All' | 'India' | 'US & Global';
type ImpactFilter = 'All' | 'High Only' | 'High + Medium';
type MacroCategoryFilter = 'All' | MacroEventCategory;
type CorpActionTypeFilter = 'ALL' | CorporateActionType;
type CorpSectorFilter = 'ALL' | SectorName;

const COUNTRY_STYLES: Record<
  MacroCountryCode,
  { badge: string; label: string }
> = {
  IN: {
    badge: 'bg-nv-accent/15 text-nv-accent border-nv-accent/40',
    label: 'India',
  },
  US: {
    badge: 'bg-nv-info/15 text-nv-info border-nv-info/40',
    label: 'United States',
  },
  CN: {
    badge: 'bg-[#FB7185]/15 text-[#FB7185] border-[#FB7185]/40',
    label: 'China',
  },
  EU: {
    badge: 'bg-[#A78BFA]/15 text-[#A78BFA] border-[#A78BFA]/40',
    label: 'Eurozone',
  },
};

const CORP_ACTION_BADGES: Record<
  CorporateActionType,
  { label: string; cls: string }
> = {
  DIVIDEND: {
    label: 'DIVIDEND',
    cls: 'bg-nv-positive/15 text-nv-positive border-nv-positive/40',
  },
  BONUS: {
    label: 'BONUS ISSUE',
    cls: 'bg-nv-info/15 text-nv-info border-nv-info/40',
  },
  SPLIT: {
    label: 'STOCK SPLIT',
    cls: 'bg-[#A78BFA]/15 text-[#A78BFA] border-[#A78BFA]/40',
  },
  RIGHTS: {
    label: 'RIGHTS ISSUE',
    cls: 'bg-nv-accent/15 text-nv-accent border-nv-accent/40',
  },
  BUYBACK: {
    label: 'BUYBACK',
    cls: 'bg-[#FB7185]/15 text-[#FB7185] border-[#FB7185]/40',
  },
};

const CORP_SECTORS: CorpSectorFilter[] = [
  'ALL',
  'IT',
  'Metals',
  'BFSI',
  'Auto',
  'Pharma',
  'FMCG',
];

function getImpactBadge(impact: CalendarEvent['impact']) {
  if (impact === 'HIGH') {
    return {
      label: 'HIGH',
      cls: 'bg-nv-negative/15 text-nv-negative border-nv-negative/40',
    };
  }
  if (impact === 'MEDIUM') {
    return {
      label: 'MED',
      cls: 'bg-nv-accent/15 text-nv-accent border-nv-accent/40',
    };
  }
  return {
    label: 'LOW',
    cls: 'bg-nv-surface-2 text-nv-ink-muted border-nv-border-strong',
  };
}

function renderDaysToExBadge(daysToEx: number | undefined) {
  if (typeof daysToEx !== 'number') {
    return <span className="num text-nv-ink-subtle">—</span>;
  }
  if (daysToEx < 0) {
    return (
      <span className="num inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-nv-surface-2/70 text-nv-ink-muted border border-nv-border-strong">
        EX-PASSED ({Math.abs(daysToEx)}d ago)
      </span>
    );
  }
  if (daysToEx === 0) {
    return (
      <span className="num inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-nv-negative/15 text-nv-negative border border-nv-negative/40">
        EX-DATE TODAY
      </span>
    );
  }
  if (daysToEx <= 7) {
    return (
      <span className="num inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-nv-accent/15 text-nv-accent border border-nv-accent/40">
        T-{daysToEx}d
      </span>
    );
  }
  return (
    <span className="num inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-nv-positive/15 text-nv-positive border border-nv-positive/35">
      T-{daysToEx}d
    </span>
  );
}

export const CalendarsView: React.FC<CalendarsViewProps> = ({
  events,
  portfolioTickers = [],
  stocks = [],
  holdings = [],
  disclosures = [],
  onInspectStock,
}) => {
  const [subTab, setSubTab] = useState<CalendarSubTab>(() =>
    events.some((e) => e.category === 'EARNINGS') ? 'EARNINGS' : 'MACRO'
  );
  const [regionFilter, setRegionFilter] = useState<RegionFilter>('All');
  const [impactFilter, setImpactFilter] = useState<ImpactFilter>('All');
  const [macroCategoryFilter, setMacroCategoryFilter] =
    useState<MacroCategoryFilter>('All');
  const [selectedMacroEvent, setSelectedMacroEvent] =
    useState<CalendarEvent | null>(null);

  // Corporate Actions filters
  const [corpActionType, setCorpActionType] =
    useState<CorpActionTypeFilter>('ALL');
  const [corpSector, setCorpSector] = useState<CorpSectorFilter>('ALL');
  const [portfolioOnly, setPortfolioOnly] = useState(false);

  const portfolioTickerSet = useMemo(
    () => new Set(portfolioTickers.map((t) => t.toUpperCase())),
    [portfolioTickers]
  );

  useEffect(() => {
    if (!selectedMacroEvent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedMacroEvent(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedMacroEvent]);

  const macroEventsAll = useMemo(
    () => events.filter((e) => e.category === 'MACRO'),
    [events]
  );

  const earningsCount = useMemo(
    () => events.filter((e) => e.category === 'EARNINGS').length,
    [events]
  );

  const corpActionsAll = useMemo(
    () => events.filter((e) => e.category === 'CORP_ACTION'),
    [events]
  );

  const filteredCorpActions = useMemo(() => {
    return corpActionsAll.filter((ev) => {
      if (corpActionType !== 'ALL' && ev.corporateActionType !== corpActionType) {
        return false;
      }
      if (corpSector !== 'ALL' && ev.sector !== corpSector) {
        return false;
      }
      if (
        portfolioOnly &&
        (!ev.ticker || !portfolioTickerSet.has(ev.ticker.toUpperCase()))
      ) {
        return false;
      }
      return true;
    });
  }, [corpActionsAll, corpActionType, corpSector, portfolioOnly, portfolioTickerSet]);

  const corpActionSummary = useMemo(() => {
    const dividends = corpActionsAll.filter(
      (c) => c.corporateActionType === 'DIVIDEND'
    ).length;
    const bonusSplit = corpActionsAll.filter(
      (c) => c.corporateActionType === 'BONUS' || c.corporateActionType === 'SPLIT'
    ).length;
    const buybacksRights = corpActionsAll.filter(
      (c) => c.corporateActionType === 'BUYBACK' || c.corporateActionType === 'RIGHTS'
    ).length;
    const myBookHits = corpActionsAll.filter(
      (c) => c.ticker && portfolioTickerSet.has(c.ticker.toUpperCase())
    ).length;
    return {
      total: corpActionsAll.length,
      dividends,
      bonusSplit,
      buybacksRights,
      myBookHits,
    };
  }, [corpActionsAll, portfolioTickerSet]);

  const filteredEvents = useMemo(() => {
    let base =
      subTab === 'ALL'
        ? events
        : events.filter((e) => e.category === subTab);

    if (subTab === 'MACRO') {
      base = base.filter((ev) => {
        if (regionFilter === 'India' && ev.region !== 'INDIA') return false;
        if (regionFilter === 'US & Global' && ev.region === 'INDIA') return false;

        if (impactFilter === 'High Only' && ev.impact !== 'HIGH') return false;
        if (impactFilter === 'High + Medium' && ev.impact === 'LOW') return false;

        if (
          macroCategoryFilter !== 'All' &&
          ev.macroCategory !== macroCategoryFilter
        ) {
          return false;
        }
        return true;
      });
    }

    return base;
  }, [events, subTab, regionFilter, impactFilter, macroCategoryFilter]);

  const macroSummary = useMemo(() => {
    const highCount = macroEventsAll.filter((e) => e.impact === 'HIGH').length;
    const released = macroEventsAll.filter((e) => e.releaseStatus === 'RELEASED');
    const beats = released.filter((e) => e.surpriseDirection === 'BEAT').length;
    const misses = released.filter((e) => e.surpriseDirection === 'MISS').length;
    const upcoming = macroEventsAll.length - released.length;
    const indiaCount = macroEventsAll.filter((e) => e.region === 'INDIA').length;
    return {
      total: macroEventsAll.length,
      highCount,
      beats,
      misses,
      upcoming,
      indiaCount,
      globalCount: macroEventsAll.length - indiaCount,
    };
  }, [macroEventsAll]);

  const macroCategoryChartData = useMemo(() => {
    const map = new Map<
      string,
      { category: string; released: number; scheduled: number }
    >();
    for (const ev of macroEventsAll) {
      const cat = ev.macroCategory ?? 'Other';
      const entry = map.get(cat) ?? { category: cat, released: 0, scheduled: 0 };
      if (ev.releaseStatus === 'RELEASED') entry.released += 1;
      else entry.scheduled += 1;
      map.set(cat, entry);
    }
    return Array.from(map.values());
  }, [macroEventsAll]);

  const macroCountryChartData = useMemo(() => {
    const map = new Map<
      string,
      { region: string; beat: number; inLine: number; miss: number; upcoming: number }
    >();
    for (const ev of macroEventsAll) {
      const cc =
        ev.countryCode ??
        (ev.region === 'INDIA' ? 'IN' : ev.region === 'US' ? 'US' : 'GLOBAL');
      const entry = map.get(cc) ?? {
        region: cc,
        beat: 0,
        inLine: 0,
        miss: 0,
        upcoming: 0,
      };
      if (ev.releaseStatus !== 'RELEASED') {
        entry.upcoming += 1;
      } else if (ev.surpriseDirection === 'BEAT') {
        entry.beat += 1;
      } else if (ev.surpriseDirection === 'MISS') {
        entry.miss += 1;
      } else {
        entry.inLine += 1;
      }
      map.set(cc, entry);
    }
    return Array.from(map.values());
  }, [macroEventsAll]);

  const corpActionChartData = useMemo(() => {
    const typeMap = new Map<string, { type: string; count: number; bookHits: number }>();
    for (const ev of filteredCorpActions) {
      const t = ev.corporateActionType ?? 'DIVIDEND';
      const entry = typeMap.get(t) ?? { type: t, count: 0, bookHits: 0 };
      entry.count += 1;
      if (ev.ticker && portfolioTickerSet.has(ev.ticker.toUpperCase())) {
        entry.bookHits += 1;
      }
      typeMap.set(t, entry);
    }
    return Array.from(typeMap.values());
  }, [filteredCorpActions, portfolioTickerSet]);

  const topYieldCorpData = useMemo(() => {
    return filteredCorpActions
      .filter((ev) => typeof ev.dividendYieldPct === 'number' && ev.dividendYieldPct > 0 && ev.ticker)
      .sort((a, b) => (b.dividendYieldPct ?? 0) - (a.dividendYieldPct ?? 0))
      .slice(0, 8)
      .map((ev) => ({
        ticker: ev.ticker!,
        yieldPct: Number((ev.dividendYieldPct ?? 0).toFixed(2)),
      }));
  }, [filteredCorpActions]);

  const handleRowClick = (ev: CalendarEvent) => {
    if (ev.transmission) {
      setSelectedMacroEvent(ev);
    } else if (ev.ticker) {
      onInspectStock(ev.ticker);
    }
  };

  return (
    <div className="space-y-2" data-testid="calendars-view">
      {/* Top Sub-Tab Bar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'MACRO' as const, label: `Macro & Policy (${macroEventsAll.length})` },
            { id: 'CORP_ACTION' as const, label: `Corporate Actions (${corpActionsAll.length})` },
            { id: 'EARNINGS' as const, label: `Earnings & Investor Days (${earningsCount})` },
            { id: 'ALL' as const, label: `All Events (${events.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-testid={`calendar-tab-${tab.id.toLowerCase()}`}
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                subTab === tab.id
                  ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/40'
                  : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border border-nv-border'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs text-nv-ink-muted whitespace-nowrap">
          <CalendarDays className="w-3.5 h-3.5 text-nv-accent" />
          All release times normalized to IST (UTC+5:30)
        </span>
      </div>

      {/* Macro & Policy Summary Strip + Filter Bar */}
      {subTab === 'MACRO' && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
                Tracked Macro Releases
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num text-lg font-bold text-nv-ink">
                  {macroSummary.total}
                </span>
                <span className="num text-[11px] text-nv-ink-muted">
                  {macroSummary.indiaCount} IN · {macroSummary.globalCount} Global
                </span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
                High-Impact Policy &amp; Prints
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num text-lg font-bold text-nv-negative">
                  {macroSummary.highCount}
                </span>
                <span className="text-[11px] text-nv-ink-muted">
                  RBI · FOMC · CPI · GDP
                </span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
                Recent Surprise Scorecard
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num text-lg font-bold text-nv-positive">
                  {macroSummary.beats} Beats
                </span>
                <span className="num text-[11px] text-nv-negative">
                  {macroSummary.misses} Misses
                </span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
                Upcoming Scheduled Prints
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num text-lg font-bold text-nv-accent">
                  {macroSummary.upcoming}
                </span>
                <span className="text-[11px] text-nv-ink-muted">
                  Click row for transmission
                </span>
              </div>
            </div>
          </div>

          <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {/* Region Filter */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
                  Region
                </span>
                <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
                  {(['All', 'India', 'US & Global'] as const).map((reg) => (
                    <button
                      key={reg}
                      type="button"
                      data-testid={`macro-region-${reg.toLowerCase().replace(/[^a-z]/g, '-')}`}
                      onClick={() => setRegionFilter(reg)}
                      className={`px-2.5 py-1 text-[11px] rounded transition-colors cursor-pointer whitespace-nowrap ${
                        regionFilter === reg
                          ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                          : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {reg}
                    </button>
                  ))}
                </div>
              </div>

              {/* Impact Filter */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
                  Impact
                </span>
                <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
                  {(['All', 'High Only', 'High + Medium'] as const).map((imp) => (
                    <button
                      key={imp}
                      type="button"
                      data-testid={`macro-impact-${imp.toLowerCase().replace(/[^a-z]/g, '-')}`}
                      onClick={() => setImpactFilter(imp)}
                      className={`px-2.5 py-1 text-[11px] rounded transition-colors cursor-pointer whitespace-nowrap ${
                        impactFilter === imp
                          ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                          : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {imp}
                    </button>
                  ))}
                </div>
              </div>

              {/* Category Filter */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
                  Category
                </span>
                <div className="flex flex-wrap items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
                  {(
                    [
                      'All',
                      'Rates & Policy',
                      'Inflation',
                      'Growth & Output',
                      'Labor & Trade',
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      data-testid={`macro-cat-${cat.toLowerCase().replace(/[^a-z]/g, '-')}`}
                      onClick={() => setMacroCategoryFilter(cat)}
                      className={`px-2 py-1 text-[11px] rounded transition-colors cursor-pointer whitespace-nowrap ${
                        macroCategoryFilter === cat
                          ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                          : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="num text-[11px] text-nv-ink-muted whitespace-nowrap">
              Showing <span className="text-nv-ink font-semibold">{filteredEvents.length}</span> of{' '}
              {macroEventsAll.length} releases
            </div>
          </div>

          {/* Macro Release Status & Country Surprise Charts */}
          {macroEventsAll.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5" data-testid="macro-analytics-charts">
              <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                    Macro Coverage by Category
                  </h3>
                  <span className="text-[11px] font-mono text-nv-ink-subtle">
                    Released vs. Scheduled
                  </span>
                </div>
                <div className="h-[165px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={macroCategoryChartData} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                      <XAxis
                        dataKey="category"
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 9.5, fontFamily: 'JetBrains Mono' }}
                        axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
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
                      />
                      <Legend wrapperStyle={{ fontSize: 10.5, fontFamily: 'Plus Jakarta Sans, sans-serif' }} />
                      <Bar dataKey="released" name="Released" stackId="cat" fill="#10B981" maxBarSize={32} />
                      <Bar
                        dataKey="scheduled"
                        name="Upcoming"
                        stackId="cat"
                        fill="#F59E0B"
                        radius={[3, 3, 0, 0]}
                        maxBarSize={32}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                    Country Surprise Breakdown
                  </h3>
                  <span className="text-[11px] font-mono text-nv-ink-subtle">
                    Beat / In-Line / Miss
                  </span>
                </div>
                <div className="h-[165px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={macroCountryChartData} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                      <XAxis
                        dataKey="region"
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                        axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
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
                      />
                      <Legend wrapperStyle={{ fontSize: 10.5, fontFamily: 'Plus Jakarta Sans, sans-serif' }} />
                      <Bar dataKey="beat" name="Beat" stackId="reg" fill="#10B981" maxBarSize={30} />
                      <Bar dataKey="inLine" name="In-Line" stackId="reg" fill="#64748B" maxBarSize={30} />
                      <Bar dataKey="miss" name="Miss" stackId="reg" fill="#EF4444" maxBarSize={30} />
                      <Bar
                        dataKey="upcoming"
                        name="Scheduled"
                        stackId="reg"
                        fill="#38BDF8"
                        radius={[3, 3, 0, 0]}
                        maxBarSize={30}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Corporate Actions Dedicated View */}
      {subTab === 'CORP_ACTION' ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
                Tracked Corporate Actions
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num text-lg font-bold text-nv-ink">
                  {corpActionSummary.total}
                </span>
                <span className="text-[11px] text-nv-ink-muted">Nifty 500 Tape</span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
                Dividends Scheduled
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num text-lg font-bold text-nv-positive">
                  {corpActionSummary.dividends}
                </span>
                <span className="text-[11px] text-nv-ink-muted">Interim · Final · Special</span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
                Bonus / Splits / Buybacks
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num text-lg font-bold text-nv-info">
                  {corpActionSummary.bonusSplit + corpActionSummary.buybacksRights}
                </span>
                <span className="num text-[11px] text-nv-ink-muted">
                  {corpActionSummary.bonusSplit} B/S · {corpActionSummary.buybacksRights} BB/Rts
                </span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-medium">
                My Portfolio / Watchlist Hits
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num text-lg font-bold text-nv-accent">
                  {corpActionSummary.myBookHits}
                </span>
                <span className="text-[11px] text-nv-ink-muted">Active holdings &amp; watch</span>
              </div>
            </div>
          </div>

          {holdings.length > 0 && stocks.length > 0 && (
            <PortfolioDividendIncomePanel
              holdings={holdings}
              stocks={stocks}
              events={events}
              onInspectStock={onInspectStock}
            />
          )}

          {/* Corporate Actions Filter Bar */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
                  Action
                </span>
                <div className="flex flex-wrap items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
                  {(
                    [
                      { id: 'ALL', label: 'All' },
                      { id: 'DIVIDEND', label: 'Dividend' },
                      { id: 'BONUS', label: 'Bonus' },
                      { id: 'SPLIT', label: 'Split' },
                      { id: 'RIGHTS', label: 'Rights' },
                      { id: 'BUYBACK', label: 'Buyback' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`corp-action-type-${opt.id.toLowerCase()}`}
                      onClick={() => setCorpActionType(opt.id)}
                      className={`px-2.5 py-1 text-[11px] rounded transition-colors cursor-pointer whitespace-nowrap ${
                        corpActionType === opt.id
                          ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                          : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-1.5 text-[11px] text-nv-ink-muted">
                <span className="uppercase tracking-wider text-nv-ink-subtle font-semibold text-[11px]">
                  Sector
                </span>
                <select
                  value={corpSector}
                  onChange={(e) => setCorpSector(e.target.value as CorpSectorFilter)}
                  aria-label="Filter corporate actions by sector"
                  className="h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink focus:outline-none focus:border-nv-accent"
                >
                  {CORP_SECTORS.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec === 'ALL' ? 'All Sectors' : sec}
                    </option>
                  ))}
                </select>
              </label>

              <label
                data-testid="corp-action-portfolio-only"
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded border text-xs cursor-pointer whitespace-nowrap transition-colors ${
                  portfolioOnly
                    ? 'bg-nv-accent/15 border-nv-accent/40 text-nv-accent'
                    : 'bg-nv-canvas border-nv-border text-nv-ink-2'
                }`}
              >
                <input
                  type="checkbox"
                  checked={portfolioOnly}
                  onChange={(e) => setPortfolioOnly(e.target.checked)}
                  className="accent-nv-accent"
                />
                <Briefcase className="w-3.5 h-3.5" />
                <span>My Portfolio / Watchlist Only</span>
              </label>
            </div>

            <div className="num text-[11px] text-nv-ink-muted whitespace-nowrap">
              Showing <span className="text-nv-ink font-semibold">{filteredCorpActions.length}</span> of{' '}
              {corpActionsAll.length} actions
            </div>
          </div>

          {/* Corporate Actions Analytics Strip */}
          {filteredCorpActions.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5" data-testid="corp-action-analytics-charts">
              <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                    Corporate Actions by Type
                  </h3>
                  <span className="text-[11px] font-mono text-nv-ink-subtle">
                    Total vs. Book Holdings
                  </span>
                </div>
                <div className="h-[160px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={corpActionChartData} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                      <XAxis
                        dataKey="type"
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                        axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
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
                      />
                      <Legend wrapperStyle={{ fontSize: 10.5, fontFamily: 'Plus Jakarta Sans, sans-serif' }} />
                      <Bar dataKey="count" name="All Actions" fill="#38BDF8" radius={[3, 3, 0, 0]} maxBarSize={26} />
                      <Bar dataKey="bookHits" name="My Book Hits" fill="#F59E0B" radius={[3, 3, 0, 0]} maxBarSize={26} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                    Highest Implied Dividend Yields (%)
                  </h3>
                  <span className="text-[11px] font-mono text-nv-ink-subtle">
                    Click bar to inspect
                  </span>
                </div>
                {topYieldCorpData.length === 0 ? (
                  <div className="h-[160px] flex items-center justify-center text-[11px] text-nv-ink-muted">
                    No dividend yield actions in current filter.
                  </div>
                ) : (
                  <div className="h-[160px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={topYieldCorpData} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                        <XAxis
                          dataKey="ticker"
                          tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                          axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={(v) => `${v}%`}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--nv-chart-tooltip-bg)',
                            borderColor: 'var(--nv-chart-tooltip-border)',
                            borderRadius: 6,
                            fontSize: 11,
                            fontFamily: 'JetBrains Mono, monospace',
                          }}
                          formatter={(val) => [`${Number(val).toFixed(2)}%`, 'Implied Yield']}
                        />
                        <Bar
                          dataKey="yieldPct"
                          name="Yield %"
                          fill="#10B981"
                          radius={[3, 3, 0, 0]}
                          maxBarSize={28}
                          cursor="pointer"
                          onClick={(entry: unknown) => {
                            const tk = (entry as { ticker?: string })?.ticker;
                            if (tk) onInspectStock(tk);
                          }}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Corporate Actions Institutional Table */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs" data-testid="corporate-actions-table">
                <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                  <tr>
                    <th className="text-left px-4 py-2.5 font-medium whitespace-nowrap">Ex-Date</th>
                    <th className="text-left px-3 py-2.5 font-medium whitespace-nowrap">Record Date</th>
                    <th className="text-left px-3 py-2.5 font-medium whitespace-nowrap">Ticker</th>
                    <th className="text-left px-3 py-2.5 font-medium">Company Name</th>
                    <th className="text-center px-3 py-2.5 font-medium whitespace-nowrap">Action Badge</th>
                    <th className="text-left px-3 py-2.5 font-medium">Terms / Ratio</th>
                    <th className="text-right px-4 py-2.5 font-medium whitespace-nowrap">Days-to-Ex</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {filteredCorpActions.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-xs text-nv-ink-subtle">
                        No corporate actions match the active Action Type, Sector, or Portfolio/Watchlist filters.
                      </td>
                    </tr>
                  ) : (
                    filteredCorpActions.map((ev) => {
                      const badge = ev.corporateActionType
                        ? CORP_ACTION_BADGES[ev.corporateActionType]
                        : CORP_ACTION_BADGES.DIVIDEND;
                      const inBook =
                        Boolean(ev.ticker) && portfolioTickerSet.has(ev.ticker!.toUpperCase());

                      return (
                        <tr
                          key={ev.id}
                          data-testid={`corp-action-row-${ev.id}`}
                          onClick={() => ev.ticker && onInspectStock(ev.ticker)}
                          className="hover:bg-nv-surface-hover/80 cursor-pointer transition-colors"
                        >
                          <td className="num px-4 py-2.5 whitespace-nowrap">
                            <div className="text-nv-ink font-semibold">
                              {ev.exDate ?? ev.date}
                            </div>
                            <div className="text-[11px] text-nv-ink-subtle">{ev.timeIst}</div>
                          </td>
                          <td className="num px-3 py-2.5 text-nv-ink-2 whitespace-nowrap">
                            {ev.recordDate ?? ev.exDate ?? ev.date}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (ev.ticker) onInspectStock(ev.ticker);
                                }}
                                className="num font-semibold text-nv-accent hover:underline cursor-pointer"
                              >
                                {ev.ticker}
                              </button>
                              {inBook && (
                                <span
                                  title="Held in My Portfolio or Watchlist"
                                  className="text-[11px] font-mono font-semibold px-1 py-0.2 rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/35"
                                >
                                  BOOK
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2">
                              <span className="text-nv-ink font-medium">
                                {ev.companyName ?? ev.title}
                              </span>
                              {ev.sector && <SectorBadge sector={ev.sector} />}
                            </div>
                            <div className="text-[11px] text-nv-ink-subtle mt-0.5">
                              {ev.title}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                            <span
                              className={`num inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded border ${badge.cls}`}
                            >
                              {ev.corporateActionType === 'DIVIDEND' && (
                                <Coins className="w-3 h-3" />
                              )}
                              {badge.label}
                              {ev.dividendSubtype ? ` · ${ev.dividendSubtype.toUpperCase()}` : ''}
                            </span>
                          </td>
                          <td className="num px-3 py-2.5 text-nv-ink">
                            <div className="font-medium">
                              {ev.termsOrRatio ?? ev.consensus}
                            </div>
                            {typeof ev.dividendYieldPct === 'number' && (
                              <div className="text-[11px] text-nv-positive">
                                Implied Yield: {ev.dividendYieldPct.toFixed(2)}%
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            {renderDaysToExBadge(ev.daysToEx)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        /* Institutional Macro / Earnings / All Schedule Table */
        <>
          {subTab === 'MACRO' ? (
            <InvestingMacroCalendar events={events} />
          ) : (
            <>
              {subTab === 'EARNINGS' && (
                <EarningsCommandCenter
                  portfolioTickers={portfolioTickers}
                  onInspectStock={onInspectStock}
                />
              )}
              {subTab === 'EARNINGS' && stocks.length > 0 && (
                <PostEarningsReactionPanel
                  events={events}
                  stocks={stocks}
                  disclosures={disclosures}
                  portfolioTickers={portfolioTickers}
                  onInspectStock={onInspectStock}
                />
              )}
              <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                <tr>
                  <th className="text-left px-4 py-2.5 font-medium whitespace-nowrap">
                    Date &amp; Time (IST)
                  </th>
                  <th className="text-center px-3 py-2.5 font-medium whitespace-nowrap">
                    Country / Ticker
                  </th>
                  <th className="text-left px-3 py-2.5 font-medium">Event Name</th>
                  <th className="text-center px-3 py-2.5 font-medium whitespace-nowrap">
                    Impact
                  </th>
                  <th className="text-right px-3 py-2.5 font-medium whitespace-nowrap">
                    Previous
                  </th>
                  <th className="text-right px-3 py-2.5 font-medium whitespace-nowrap">
                    Consensus Forecast
                  </th>
                  <th className="text-right px-3 py-2.5 font-medium whitespace-nowrap">
                    Actual Print
                  </th>
                  <th className="text-right px-4 py-2.5 font-medium whitespace-nowrap">
                    Surprise Delta
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/60">
                {filteredEvents.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-xs text-nv-ink-subtle">
                      No economic releases match the active Region, Impact, and Category filters.
                    </td>
                  </tr>
                ) : (
                  filteredEvents.map((ev) => {
                    const impBadge = getImpactBadge(ev.impact);
                    const cc: MacroCountryCode =
                      ev.countryCode ??
                      (ev.region === 'INDIA' ? 'IN' : ev.region === 'US' ? 'US' : 'CN');
                    const countryMeta = COUNTRY_STYLES[cc];
                    const isClickable = Boolean(ev.transmission || ev.ticker);

                    return (
                      <tr
                        key={ev.id}
                        data-testid={`calendar-row-${ev.id}`}
                        onClick={() => handleRowClick(ev)}
                        className={`transition-colors ${
                          isClickable
                            ? 'hover:bg-nv-surface-hover/80 cursor-pointer'
                            : 'hover:bg-nv-surface-hover/50'
                        } ${selectedMacroEvent?.id === ev.id ? 'bg-nv-surface-2' : ''}`}
                      >
                        <td className="num px-4 py-2.5 whitespace-nowrap">
                          <div className="text-nv-ink font-medium flex items-center gap-1.5">
                            <span>{ev.date}</span>
                            {ev.isToday && (
                              <span className="text-[11px] font-semibold px-1 py-0.2 bg-nv-accent/15 text-nv-accent border border-nv-accent/35 rounded">
                                TODAY
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-nv-ink-subtle">{ev.timeIst}</div>
                        </td>

                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          {ev.ticker ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectStock(ev.ticker!);
                              }}
                              className="num font-semibold text-nv-accent hover:underline cursor-pointer"
                            >
                              {ev.ticker}
                            </button>
                          ) : (
                            <span
                              title={countryMeta.label}
                              className={`num inline-flex items-center justify-center px-2 py-0.5 text-[11px] font-bold rounded border ${countryMeta.badge}`}
                            >
                              {cc}
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <div className="text-nv-ink font-medium leading-snug">
                                {ev.title}
                              </div>
                              <div className="text-[11px] text-nv-ink-subtle flex items-center gap-1.5 mt-0.5">
                                <span>
                                  {ev.macroCategory ?? ev.category.replace('_', ' ')}
                                </span>
                                {ev.sourceAgency && (
                                  <>
                                    <span>·</span>
                                    <span>{ev.sourceAgency}</span>
                                  </>
                                )}
                              </div>
                            </div>
                            {ev.transmission && (
                              <ChevronRight className="w-3.5 h-3.5 text-nv-ink-subtle shrink-0" />
                            )}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          <span
                            className={`num text-[11px] font-semibold px-1.5 py-0.5 rounded border ${impBadge.cls}`}
                          >
                            {impBadge.label}
                          </span>
                        </td>

                        <td className="num text-right px-3 py-2.5 text-nv-ink-muted whitespace-nowrap">
                          {ev.prior}
                        </td>

                        <td className="num text-right px-3 py-2.5 text-nv-ink-2 font-medium whitespace-nowrap">
                          {ev.consensus}
                        </td>

                        <td className="num text-right px-3 py-2.5 whitespace-nowrap">
                          {ev.actual ? (
                            <span className="font-semibold text-nv-ink">{ev.actual}</span>
                          ) : (
                            <span className="text-[11px] text-nv-ink-subtle">Scheduled</span>
                          )}
                        </td>

                        <td className="num text-right px-4 py-2.5 whitespace-nowrap">
                          {ev.surpriseDelta ? (
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-semibold border ${
                                ev.surpriseDirection === 'BEAT'
                                  ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/35'
                                  : ev.surpriseDirection === 'MISS'
                                  ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/35'
                                  : 'bg-nv-surface-2 text-nv-ink-2 border-nv-border-strong'
                              }`}
                            >
                              {ev.surpriseDirection === 'BEAT' && (
                                <ArrowUpRight className="w-3 h-3" />
                              )}
                              {ev.surpriseDirection === 'MISS' && (
                                <ArrowDownRight className="w-3 h-3" />
                              )}
                              {ev.surpriseDelta}
                            </span>
                          ) : (
                            <span className="text-nv-ink-subtle">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
            </>
          )}
        </>
      )}

      {/* Macro-to-Market Transmission Side Detail Drawer */}
      {selectedMacroEvent && selectedMacroEvent.transmission && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[1px]"
          onClick={() => setSelectedMacroEvent(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Macro transmission detail drawer"
          data-testid="macro-transmission-drawer"
        >
          <div
            className="w-full max-w-[560px] h-full bg-nv-surface border-l border-nv-border overflow-y-auto flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="sticky top-0 z-10 bg-nv-chrome border-b border-nv-border px-5 py-4 flex items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedMacroEvent.countryCode && (
                    <span
                      className={`num px-2 py-0.5 text-[11px] font-bold rounded border ${
                        COUNTRY_STYLES[selectedMacroEvent.countryCode].badge
                      }`}
                    >
                      {selectedMacroEvent.countryCode}
                    </span>
                  )}
                  <span
                    className={`num text-[11px] font-semibold px-1.5 py-0.5 rounded border ${
                      getImpactBadge(selectedMacroEvent.impact).cls
                    }`}
                  >
                    {getImpactBadge(selectedMacroEvent.impact).label} IMPACT
                  </span>
                  {selectedMacroEvent.macroCategory && (
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-2">
                      {selectedMacroEvent.macroCategory}
                    </span>
                  )}
                </div>
                <h3 className="text-sm font-semibold text-nv-ink leading-snug font-display">
                  {selectedMacroEvent.title}
                </h3>
                <div className="num text-[11px] text-nv-ink-muted">
                  {selectedMacroEvent.date} · {selectedMacroEvent.timeIst}
                  {selectedMacroEvent.sourceAgency
                    ? ` · ${selectedMacroEvent.sourceAgency}`
                    : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMacroEvent(null)}
                aria-label="Close macro transmission drawer"
                className="p-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Release Numbers Strip */}
              <div className="grid grid-cols-4 gap-2">
                <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                  <div className="text-[11px] uppercase text-nv-ink-subtle">Previous</div>
                  <div className="num text-xs font-semibold text-nv-ink-2 mt-1">
                    {selectedMacroEvent.prior}
                  </div>
                </div>
                <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                  <div className="text-[11px] uppercase text-nv-ink-subtle">Consensus</div>
                  <div className="num text-xs font-semibold text-nv-ink mt-1">
                    {selectedMacroEvent.consensus}
                  </div>
                </div>
                <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                  <div className="text-[11px] uppercase text-nv-ink-subtle">Actual</div>
                  <div className="num text-xs font-semibold text-nv-accent mt-1">
                    {selectedMacroEvent.actual ?? 'Upcoming'}
                  </div>
                </div>
                <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
                  <div className="text-[11px] uppercase text-nv-ink-subtle">Surprise</div>
                  <div
                    className={`num text-xs font-semibold mt-1 ${
                      selectedMacroEvent.surpriseDirection === 'BEAT'
                        ? 'text-nv-positive'
                        : selectedMacroEvent.surpriseDirection === 'MISS'
                        ? 'text-nv-negative'
                        : 'text-nv-ink-subtle'
                    }`}
                  >
                    {selectedMacroEvent.surpriseDelta ?? 'Pending'}
                  </div>
                </div>
              </div>

              {/* Macro-to-Market Transmission Channel */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-semibold text-nv-accent">
                  <Activity className="w-3.5 h-3.5" />
                  Macro-to-Market Transmission Channel
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="bg-nv-canvas border border-nv-border rounded-md p-3">
                    <div className="flex items-center justify-between text-[11px] uppercase text-nv-ink-muted">
                      <span>Nifty 50 Sensitivity</span>
                      <TrendingUp className="w-3.5 h-3.5 text-nv-positive" />
                    </div>
                    <p className="num text-xs text-nv-ink font-medium mt-1.5 leading-relaxed">
                      {selectedMacroEvent.transmission.nifty50Impact}
                    </p>
                  </div>

                  <div className="bg-nv-canvas border border-nv-border rounded-md p-3">
                    <div className="flex items-center justify-between text-[11px] uppercase text-nv-ink-muted">
                      <span>Bank Nifty Sensitivity</span>
                      <Landmark className="w-3.5 h-3.5 text-nv-info" />
                    </div>
                    <p className="num text-xs text-nv-ink font-medium mt-1.5 leading-relaxed">
                      {selectedMacroEvent.transmission.bankNiftyImpact}
                    </p>
                  </div>

                  <div className="bg-nv-canvas border border-nv-border rounded-md p-3">
                    <div className="flex items-center justify-between text-[11px] uppercase text-nv-ink-muted">
                      <span>India 10Y G-Sec Yield</span>
                      <Activity className="w-3.5 h-3.5 text-nv-accent" />
                    </div>
                    <p className="num text-xs text-nv-ink font-medium mt-1.5 leading-relaxed">
                      {selectedMacroEvent.transmission.india10yGsecImpact}
                    </p>
                  </div>

                  <div className="bg-nv-canvas border border-nv-border rounded-md p-3">
                    <div className="flex items-center justify-between text-[11px] uppercase text-nv-ink-muted">
                      <span>USD / INR FX Sensitivity</span>
                      <Globe2 className="w-3.5 h-3.5 text-[#A78BFA]" />
                    </div>
                    <p className="num text-xs text-nv-ink font-medium mt-1.5 leading-relaxed">
                      {selectedMacroEvent.transmission.usdInrImpact}
                    </p>
                  </div>
                </div>
              </div>

              {/* Nifty 500 Beneficiary vs Vulnerable Sectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-nv-positive/5 border border-nv-positive/30 rounded-md p-3.5 space-y-2.5">
                  <div className="text-[11px] uppercase tracking-wider font-semibold text-nv-positive flex items-center gap-1.5">
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    Top Beneficiary Sectors
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedMacroEvent.transmission.beneficiarySectors.map((sec) => (
                      <SectorBadge key={sec} sector={sec} />
                    ))}
                  </div>
                  <div className="pt-1 border-t border-nv-positive/20">
                    <div className="text-[11px] uppercase text-nv-ink-muted mb-1.5">
                      Nifty 500 Beneficiaries (Click to Inspect)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedMacroEvent.transmission.beneficiaryTickers.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => {
                            setSelectedMacroEvent(null);
                            onInspectStock(t);
                          }}
                          className="num px-2 py-0.5 text-[11px] font-semibold text-nv-positive bg-nv-canvas hover:bg-nv-positive/15 border border-nv-positive/35 rounded cursor-pointer"
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="bg-nv-negative/5 border border-nv-negative/30 rounded-md p-3.5 space-y-2.5">
                  <div className="text-[11px] uppercase tracking-wider font-semibold text-nv-negative flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Vulnerable / Headwind Sectors
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedMacroEvent.transmission.vulnerableSectors.map((sec) => (
                      <SectorBadge key={sec} sector={sec} />
                    ))}
                  </div>
                  <div className="pt-1 border-t border-nv-negative/20">
                    <div className="text-[11px] uppercase text-nv-ink-muted mb-1.5">
                      Watch for Downside Sensitivity
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedMacroEvent.transmission.vulnerableTickers.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => {
                            setSelectedMacroEvent(null);
                            onInspectStock(t);
                          }}
                          className="num px-2 py-0.5 text-[11px] font-semibold text-nv-negative bg-nv-canvas hover:bg-nv-negative/15 border border-nv-negative/35 rounded cursor-pointer"
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Transmission Narrative & Desk Playbook */}
              <div className="bg-nv-canvas border border-nv-border rounded-md p-3.5 space-y-2.5">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-semibold">
                    Transmission Mechanism
                  </div>
                  <p className="text-xs text-nv-ink-2 leading-relaxed mt-1">
                    {selectedMacroEvent.transmission.transmissionMechanism}
                  </p>
                </div>
                <div className="pt-2.5 border-t border-nv-border">
                  <div className="text-[11px] uppercase tracking-wider text-nv-accent font-semibold">
                    Institutional Desk Playbook
                  </div>
                  <p className="text-xs text-nv-ink leading-relaxed mt-1">
                    {selectedMacroEvent.transmission.deskPlaybook}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
