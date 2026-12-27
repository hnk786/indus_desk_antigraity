import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Layers, Loader2, Search, ShieldCheck } from 'lucide-react';
import { computePortfolioTracker4M } from '../../../../server/engines/mfEngine';
import type {
  HoldingActionTag,
  MutualFundScheme,
  PortfolioTracker4MResult,
} from '../../../types/market';
import { formatInrCr } from '../../../utils/analytics';

interface MfPortfolioTrackerTabProps {
  schemes: MutualFundScheme[];
  selectedSchemeCode: string;
  onSelectScheme: (schemeCode: string) => void;
  onInspectStock: (ticker: string) => void;
  onOpenStockInMfHolders: (ticker: string) => void;
}

type ActionFilter = 'ALL' | 'NEW_ENTRY' | 'INCREASED' | 'REDUCED' | 'COMPLETE_EXIT';
type TrackerSortKey = 'ticker' | 'actionTag' | 'currWeight' | 'currShares' | 'change1mPct' | 'change3mPct';

export const ACTION_BADGE_STYLES: Record<
  HoldingActionTag,
  { label: string; badgeClass: string; pillActiveClass: string }
> = {
  NEW_ENTRY: {
    label: 'NEW ENTRY',
    badgeClass: 'bg-nv-positive/15 text-nv-positive border-nv-positive/40',
    pillActiveClass: 'bg-nv-positive/18 text-nv-positive border-nv-positive/50',
  },
  INCREASED: {
    label: 'INCREASED',
    badgeClass: 'bg-[#14B8A6]/15 text-[#14B8A6] border-[#14B8A6]/40',
    pillActiveClass: 'bg-[#14B8A6]/18 text-[#14B8A6] border-[#14B8A6]/50',
  },
  REDUCED: {
    label: 'REDUCED',
    badgeClass: 'bg-nv-accent/15 text-nv-accent border-nv-accent/40',
    pillActiveClass: 'bg-nv-accent/18 text-nv-accent border-nv-accent/50',
  },
  COMPLETE_EXIT: {
    label: 'COMPLETE EXIT',
    badgeClass: 'bg-nv-negative/15 text-nv-negative border-nv-negative/40',
    pillActiveClass: 'bg-nv-negative/18 text-nv-negative border-nv-negative/50',
  },
  UNCHANGED: {
    label: 'UNCHANGED',
    badgeClass: 'bg-nv-surface-2/70 text-nv-ink-muted border-nv-border-strong',
    pillActiveClass: 'bg-nv-surface-2 text-nv-ink border-nv-border-strong',
  },
};

export const HoldingActionBadge: React.FC<{ tag: HoldingActionTag }> = ({ tag }) => {
  const cfg = ACTION_BADGE_STYLES[tag];
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[11px] font-mono font-semibold tracking-wide whitespace-nowrap ${cfg.badgeClass}`}
    >
      {cfg.label}
    </span>
  );
};

function formatSharesExact(shares: number): string {
  if (shares <= 0) return '0';
  return Math.round(shares).toLocaleString('en-IN');
}

function formatShareDeltaPct(val: number | null, tag: HoldingActionTag): { text: string; className: string } {
  if (val === null) {
    if (tag === 'NEW_ENTRY') {
      return { text: 'NEW', className: 'text-nv-positive' };
    }
    return { text: 'NEW', className: 'text-nv-positive' };
  }
  if (val <= -99.9) {
    return { text: '-100.0%', className: 'text-nv-negative' };
  }
  if (val > 0) {
    return { text: `+${val.toFixed(1)}%`, className: 'text-nv-positive' };
  }
  if (val < 0) {
    return { text: `${val.toFixed(1)}%`, className: 'text-nv-negative' };
  }
  return { text: '0.0%', className: 'text-nv-ink-muted' };
}

export const MfPortfolioTrackerTab: React.FC<MfPortfolioTrackerTabProps> = ({
  schemes,
  selectedSchemeCode,
  onSelectScheme,
  onInspectStock,
  onOpenStockInMfHolders,
}) => {
  const [actionFilter, setActionFilter] = useState<ActionFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [schemeSearch, setSchemeSearch] = useState('');
  const [sortKey, setSortKey] = useState<TrackerSortKey>('currWeight');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [liveTracker, setLiveTracker] = useState<PortfolioTracker4MResult | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const selectedScheme = useMemo(
    () => schemes.find((s) => s.schemeCode === selectedSchemeCode) ?? schemes[0],
    [schemes, selectedSchemeCode]
  );

  const schemeOptions = useMemo(() => {
    const q = schemeSearch.trim().toLowerCase();
    const base = q
      ? schemes.filter(
          (s) =>
            s.schemeName.toLowerCase().includes(q) ||
            s.amc.toLowerCase().includes(q) ||
            s.category.toLowerCase().includes(q)
        )
      : [...schemes].sort((a, b) => b.aumCr - a.aumCr);
    const sliced = base.slice(0, 200);
    if (selectedScheme && !sliced.some((s) => s.schemeCode === selectedScheme.schemeCode)) {
      return [selectedScheme, ...sliced];
    }
    return sliced;
  }, [schemes, schemeSearch, selectedScheme]);

  useEffect(() => {
    if (!selectedScheme) return;
    let active = true;
    setLoading(true);
    fetch(`/api/mutual-funds/${encodeURIComponent(selectedScheme.schemeCode)}/holdings-4m`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.holdings) return;
        setLiveTracker(data as PortfolioTracker4MResult);
      })
      .catch(() => {
        if (active) setLiveTracker(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedScheme]);

  const localTracker = useMemo(
    () => (selectedScheme ? computePortfolioTracker4M(selectedScheme) : null),
    [selectedScheme]
  );

  const tracker =
    liveTracker && selectedScheme && liveTracker.schemeCode === selectedScheme.schemeCode
      ? liveTracker
      : localTracker;

  const handleSort = (key: TrackerSortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'ticker' ? 'asc' : 'desc');
    }
  };

  const filteredHoldings = useMemo(() => {
    if (!tracker) return [];
    const q = searchQuery.trim().toLowerCase();
    const list = tracker.holdings.filter((h) => {
      if (actionFilter !== 'ALL' && h.actionTag !== actionFilter) return false;
      if (
        q &&
        !h.ticker.toLowerCase().includes(q) &&
        !h.companyName.toLowerCase().includes(q) &&
        !h.sector.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    const actionOrder: Record<HoldingActionTag, number> = {
      NEW_ENTRY: 4,
      INCREASED: 3,
      UNCHANGED: 2,
      REDUCED: 1,
      COMPLETE_EXIT: 0,
    };

    return [...list].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'ticker':
          cmp = a.ticker.localeCompare(b.ticker);
          break;
        case 'actionTag':
          cmp = actionOrder[a.actionTag] - actionOrder[b.actionTag];
          break;
        case 'currShares':
          cmp = a.months[3].shares - b.months[3].shares;
          break;
        case 'change1mPct': {
          const av = a.change1mSharesPct ?? 9999;
          const bv = b.change1mSharesPct ?? 9999;
          cmp = av - bv;
          break;
        }
        case 'change3mPct': {
          const av = a.change3mSharesPct ?? 9999;
          const bv = b.change3mSharesPct ?? 9999;
          cmp = av - bv;
          break;
        }
        case 'currWeight':
        default:
          cmp = a.months[3].weightPct - b.months[3].weightPct || a.months[2].weightPct - b.months[2].weightPct;
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [tracker, actionFilter, searchQuery, sortKey, sortDir]);

  if (!tracker || !selectedScheme) return null;

  const latestAlloc = tracker.monthlyAllocations[3];
  const firstAlloc = tracker.monthlyAllocations[0];
  const cashDelta3m =
    latestAlloc && firstAlloc
      ? Math.round((latestAlloc.cashDebtPct - firstAlloc.cashDebtPct) * 10) / 10
      : 0;

  return (
    <div className="space-y-3.5" data-testid="mf-4m-tracker-panel">
      {/* Top Scheme Selector + Metadata Ribbon */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-4 h-4 text-nv-accent shrink-0" />
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold text-nv-ink font-display truncate">
                4-Month AMFI Portfolio Diff Tracker
              </h2>
              <p className="text-[11px] text-nv-ink-muted">
                Monthly equity holdings progression ({tracker.disclosureMonths.join(' → ')}) · % AUM &amp; exact share count diff
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3 h-3 text-nv-ink-subtle absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={schemeSearch}
                onChange={(e) => setSchemeSearch(e.target.value)}
                placeholder="Find fund..."
                aria-label="Search schemes in 4M tracker"
                className="h-8 w-36 pl-6 pr-2 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
              />
            </div>
            <select
              aria-label="Select Mutual Fund Scheme for 4M Portfolio Tracker"
              data-testid="mf-tracker-scheme-select"
              value={selectedScheme.schemeCode}
              onChange={(e) => {
                onSelectScheme(e.target.value);
                setActionFilter('ALL');
              }}
              className="h-8 px-2.5 bg-nv-canvas border border-nv-border hover:border-nv-accent/40 rounded text-xs text-nv-ink focus:outline-none focus:border-nv-accent min-w-[260px] max-w-[360px]"
            >
              {schemeOptions.map((s) => (
                <option key={s.schemeCode} value={s.schemeCode}>
                  {s.schemeName} ({s.category})
                </option>
              ))}
            </select>
            {loading && (
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-accent">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Live RupeeVest...
              </span>
            )}
            <div className="text-[11px] font-mono text-nv-ink-muted whitespace-nowrap">
              AUM <strong className="num text-nv-ink">{formatInrCr(selectedScheme.aumCr)}</strong> · TER{' '}
              <strong className="num text-nv-ink-2">{selectedScheme.expenseRatio.toFixed(2)}%</strong>
            </div>
          </div>
        </div>

        {/* Top Summary Strip: Sector Allocation Shifts (3M) + Cash / Debt % over 4 Months */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 pt-2.5 border-t border-nv-border">
          {/* Left 7 Cols: Sector Allocation Shifts */}
          <div className="xl:col-span-7 bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
                Sector Allocation Shifts ({tracker.disclosureMonths[0]} → {tracker.disclosureMonths[3]})
              </span>
              <span className="num text-[11px] text-nv-ink-subtle">
                {tracker.sectorShifts.length} active NSE sectors
              </span>
            </div>

            {tracker.sectorShifts.length === 0 ? (
              <div className="text-xs text-nv-ink-muted py-2">
                100% Fixed Income &amp; Cash mandate — no equity sector exposure.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {tracker.sectorShifts.map((s) => (
                  <div
                    key={s.sector}
                    className="bg-nv-surface border border-nv-border rounded px-2.5 py-1.5"
                  >
                    <div className="text-[11px] text-nv-ink-muted font-medium truncate">{s.sector}</div>
                    <div className="num text-[13px] font-bold text-nv-ink mt-0.5">
                      {s.currentPct.toFixed(1)}%
                    </div>
                    <div
                      className={`num text-[11px] font-semibold ${
                        s.delta3mPct > 0.1
                          ? 'text-nv-positive'
                          : s.delta3mPct < -0.1
                          ? 'text-nv-negative'
                          : 'text-nv-ink-subtle'
                      }`}
                    >
                      {s.delta3mPct > 0 ? `+${s.delta3mPct.toFixed(1)}` : s.delta3mPct.toFixed(1)}% 3M
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right 5 Cols: Cash / Debt % vs Equity % across 4 Disclosure Cycles */}
          <div className="xl:col-span-5 bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
                Cash / Debt % &amp; Equity Deployment (4M)
              </span>
              <span
                className={`num text-[11px] font-semibold ${
                  cashDelta3m > 0 ? 'text-nv-accent' : cashDelta3m < 0 ? 'text-nv-positive' : 'text-nv-ink-muted'
                }`}
              >
                Cash Δ3M: {cashDelta3m > 0 ? `+${cashDelta3m.toFixed(1)}` : cashDelta3m.toFixed(1)}%
              </span>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {tracker.monthlyAllocations.map((m, idx) => (
                <div
                  key={m.month}
                  className={`rounded px-2 py-1.5 border ${
                    idx === 3
                      ? 'bg-nv-surface-2 border-nv-accent/40'
                      : 'bg-nv-surface border-nv-border'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-mono text-nv-ink-muted">
                    <span>{m.month}</span>
                  </div>
                  <div className="mt-1 space-y-1">
                    <div className="w-full h-1.5 rounded-full bg-nv-canvas overflow-hidden flex">
                      <div
                        style={{ width: `${Math.min(100, m.equityPct)}%` }}
                        className="bg-nv-positive h-full"
                      />
                      <div
                        style={{ width: `${Math.min(100, m.cashDebtPct)}%` }}
                        className="bg-nv-accent h-full"
                      />
                    </div>
                    <div className="flex items-center justify-between num text-[11px]">
                      <span className="text-nv-positive" title="Equity %">
                        Eq {m.equityPct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="num text-[11px] font-semibold text-nv-accent" title="Cash & Debt %">
                      Cash {m.cashDebtPct.toFixed(1)}%
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Action Filter Pills + Search + 4-Month Holdings Diff Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-nv-border bg-nv-chrome/60 flex flex-wrap items-center justify-between gap-2.5">
          {/* Action Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter holdings by action">
            {(
              [
                { id: 'ALL', label: 'All Positions', count: tracker.actionCounts.all },
                { id: 'NEW_ENTRY', label: 'NEW ENTRY', count: tracker.actionCounts.NEW_ENTRY },
                { id: 'INCREASED', label: 'INCREASED', count: tracker.actionCounts.INCREASED },
                { id: 'REDUCED', label: 'REDUCED', count: tracker.actionCounts.REDUCED },
                { id: 'COMPLETE_EXIT', label: 'COMPLETE EXIT', count: tracker.actionCounts.COMPLETE_EXIT },
              ] as const
            ).map((pill) => {
              const active = actionFilter === pill.id;
              const activeClass =
                pill.id === 'ALL'
                  ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                  : ACTION_BADGE_STYLES[pill.id].pillActiveClass;
              return (
                <button
                  key={pill.id}
                  type="button"
                  data-testid={`mf-tracker-action-${pill.id.toLowerCase()}`}
                  onClick={() => setActionFilter(pill.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-mono font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? activeClass
                      : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                  }`}
                >
                  <span>{pill.label}</span>
                  <span className="num opacity-80">({pill.count})</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-56">
            <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ticker or sector..."
              aria-label="Filter portfolio holdings"
              className="w-full h-7 pl-7 pr-2.5 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
            />
          </div>
        </div>

        {selectedScheme.assetClass === 'Debt' ? (
          <div className="p-6 text-center space-y-2">
            <ShieldCheck className="w-7 h-7 text-nv-positive mx-auto" />
            <div className="text-sm font-semibold text-nv-ink">
              {selectedScheme.schemeName} — Sovereign, T-Bill &amp; AAA Debt Portfolio
            </div>
            <p className="text-xs text-nv-ink-muted max-w-xl mx-auto">
              This fixed-income scheme holds 100.0% Cash, Money Market &amp; AAA Debt instruments (YTM{' '}
              <span className="num text-nv-positive font-semibold">
                {selectedScheme.ytmPct?.toFixed(2)}%
              </span>
              , Modified Duration{' '}
              <span className="num text-nv-accent font-semibold">
                {selectedScheme.modifiedDurationYrs?.toFixed(2)}Y
              </span>
              ) with zero NSE equity positions across the 4 AMFI cycles. Select an Equity or Index scheme above to inspect 4-month equity share diffs.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" data-testid="mf-4m-holdings-table">
              <thead className="bg-nv-chrome border-b border-nv-border">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('ticker')}
                      className={`inline-flex items-center gap-1 uppercase text-[11px] tracking-wider cursor-pointer ${
                        sortKey === 'ticker' ? 'text-nv-accent' : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      Stock / Sector <ArrowUpDown className="w-2.5 h-2.5" />
                    </button>
                  </th>
                  <th className="text-left px-2.5 py-2 font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('actionTag')}
                      className={`inline-flex items-center gap-1 uppercase text-[11px] tracking-wider cursor-pointer ${
                        sortKey === 'actionTag' ? 'text-nv-accent' : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      Action (1M) <ArrowUpDown className="w-2.5 h-2.5" />
                    </button>
                  </th>
                  {tracker.disclosureMonths.map((month, idx) => (
                    <th
                      key={month}
                      className={`text-right px-2.5 py-2 font-medium whitespace-nowrap ${
                        idx === 3 ? 'bg-nv-surface-2' : ''
                      }`}
                    >
                      {idx === 3 ? (
                        <button
                          type="button"
                          onClick={() => handleSort('currWeight')}
                          className={`inline-flex items-center gap-1 uppercase text-[11px] tracking-wider cursor-pointer ${
                            sortKey === 'currWeight' ? 'text-nv-accent' : 'text-nv-ink'
                          }`}
                        >
                          {month} (% / Sh) <ArrowUpDown className="w-2.5 h-2.5" />
                        </button>
                      ) : (
                        <span className="uppercase text-[11px] tracking-wider text-nv-ink-muted">
                          {month} (% / Sh)
                        </span>
                      )}
                    </th>
                  ))}
                  <th className="text-right px-2.5 py-2 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSort('change1mPct')}
                      className={`inline-flex items-center gap-1 uppercase text-[11px] tracking-wider cursor-pointer ${
                        sortKey === 'change1mPct' ? 'text-nv-accent' : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      1M Sh. Δ% <ArrowUpDown className="w-2.5 h-2.5" />
                    </button>
                  </th>
                  <th className="text-right px-3 py-2 font-medium whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSort('change3mPct')}
                      className={`inline-flex items-center gap-1 uppercase text-[11px] tracking-wider cursor-pointer ${
                        sortKey === 'change3mPct' ? 'text-nv-accent' : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      3M Sh. Δ% <ArrowUpDown className="w-2.5 h-2.5" />
                    </button>
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-nv-border/60">
                {filteredHoldings.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-7 text-center text-xs text-nv-ink-muted">
                      No holdings match the active action filter.
                    </td>
                  </tr>
                ) : (
                  filteredHoldings.map((h) => {
                    const d1m = formatShareDeltaPct(h.change1mSharesPct, h.actionTag);
                    const d3m = formatShareDeltaPct(h.change3mSharesPct, h.actionTag);
                    const isExit = h.actionTag === 'COMPLETE_EXIT';

                    return (
                      <tr
                        key={h.ticker}
                        className={`transition-colors hover:bg-nv-surface-hover/80 ${
                          isExit ? 'bg-nv-negative/[0.03]' : ''
                        }`}
                      >
                        <td className="px-3 py-2 min-w-[180px]">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onInspectStock(h.ticker)}
                              className="num font-semibold text-nv-ink hover:text-nv-accent cursor-pointer"
                            >
                              {h.ticker}
                            </button>
                            <span className="text-[11px] font-mono text-nv-ink-subtle">{h.sector}</span>
                            <button
                              type="button"
                              onClick={() => onOpenStockInMfHolders(h.ticker)}
                              title={`View all mutual funds holding ${h.ticker}`}
                              className="text-[11px] font-mono text-nv-ink-muted hover:text-nv-accent underline decoration-nv-border-strong cursor-pointer ml-auto"
                            >
                              All MFs
                            </button>
                          </div>
                          <div className="text-[11px] text-nv-ink-muted truncate max-w-[210px]">
                            {h.companyName}
                          </div>
                        </td>

                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <HoldingActionBadge tag={h.actionTag} />
                        </td>

                        {h.months.map((pt, mIdx) => (
                          <td
                            key={pt.month}
                            className={`text-right px-2.5 py-2 whitespace-nowrap ${
                              mIdx === 3 ? 'bg-nv-surface-2' : ''
                            }`}
                          >
                            {pt.shares <= 0 ? (
                              <div className="leading-tight">
                                <div className="num text-[11px] text-nv-ink-subtle">—</div>
                                <div className="num text-[11px] text-nv-ink-subtle">0 sh</div>
                              </div>
                            ) : (
                              <div className="leading-tight">
                                <div
                                  className={`num text-xs font-semibold ${
                                    mIdx === 3 ? 'text-nv-ink' : 'text-nv-ink-2'
                                  }`}
                                >
                                  {pt.weightPct.toFixed(2)}%
                                </div>
                                <div className="num text-[11px] text-nv-ink-muted">
                                  {formatSharesExact(pt.shares)}
                                </div>
                              </div>
                            )}
                          </td>
                        ))}

                        <td className="text-right px-2.5 py-2 whitespace-nowrap">
                          <div className={`num font-semibold ${d1m.className}`}>{d1m.text}</div>
                          <div className="num text-[11px] text-nv-ink-subtle">
                            {h.change1mShares > 0
                              ? `+${formatSharesExact(h.change1mShares)}`
                              : h.change1mShares < 0
                              ? `-${formatSharesExact(Math.abs(h.change1mShares))}`
                              : '0'}
                          </div>
                        </td>

                        <td className="text-right px-3 py-2 whitespace-nowrap">
                          <div className={`num font-semibold ${d3m.className}`}>{d3m.text}</div>
                          <div className="num text-[11px] text-nv-ink-subtle">
                            {h.change3mShares > 0
                              ? `+${formatSharesExact(h.change3mShares)}`
                              : h.change3mShares < 0
                              ? `-${formatSharesExact(Math.abs(h.change3mShares))}`
                              : '0'}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Preserved RupeeVest 4M Non-Equity Breakdown: Debt, Misc/Derivatives, Cash/TREPS */}
      {tracker &&
        ([
          { label: 'Debt Holdings', rows: tracker.debtHoldings4m ?? [], emptyMsg: 'No debt instruments disclosed.' },
          { label: 'Miscellaneous Holdings (Derivatives / Pref / MF Units)', rows: tracker.miscHoldings4m ?? [], emptyMsg: 'No miscellaneous holdings disclosed.' },
          { label: 'Cash & Cash Equivalents (TREPS / Reverse Repo / NCA)', rows: tracker.cashHoldings4m ?? [], emptyMsg: 'No cash/TREPS lines disclosed.' },
        ] as const)
          .filter((sec) => sec.rows.length > 0)
          .map((sec) => (
            <details
              key={sec.label}
              open={sec.label.startsWith('Cash') || sec.rows.length <= 12}
              className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
            >
              <summary className="px-3.5 py-2.5 text-xs font-bold text-nv-ink cursor-pointer hover:bg-nv-canvas/50 flex items-center justify-between">
                <span>{sec.label}</span>
                <span className="num text-[11px] font-normal text-nv-ink-muted">
                  {sec.rows.length} instruments · Latest{' '}
                  {sec.rows.reduce((a, r) => a + (r.months[3] ?? 0), 0).toFixed(2)}% AUM
                </span>
              </summary>
              <div className="overflow-x-auto border-t border-nv-border/60">
                <table className="w-full text-xs num border-collapse">
                  <thead className="bg-nv-chrome text-[10.5px] uppercase text-nv-ink-muted border-b border-nv-border">
                    <tr>
                      <th className="text-left px-3 py-2">Instrument</th>
                      {tracker.disclosureMonths.map((m) => (
                        <th key={m} className="text-right px-2.5 py-2">
                          {m} % AUM
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {sec.rows.slice(0, 60).map((row) => (
                      <tr key={`${row.bucket}_${row.fincode}_${row.instrument}`} className="hover:bg-nv-canvas/50">
                        <td className="px-3 py-1.5 font-sans text-nv-ink max-w-[360px] truncate" title={row.instrument}>
                          {row.instrument}
                        </td>
                        {row.months.map((wt, i) => (
                          <td
                            key={i}
                            className={`px-2.5 py-1.5 text-right ${i === 3 ? 'font-semibold text-nv-ink' : 'text-nv-ink-muted'}`}
                          >
                            {wt !== 0 ? `${wt.toFixed(2)}%` : '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          ))}
    </div>
  );
};
