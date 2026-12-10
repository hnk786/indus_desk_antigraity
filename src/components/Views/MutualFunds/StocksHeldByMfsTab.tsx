import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Building2, ExternalLink, Loader2, Search, TrendingDown, TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { StockMfOwnership, StockRecord } from '../../../types/market';
import { formatInr, formatInrCr } from '../../../utils/analytics';
import { GradeBadge } from '../../ui/Badges';
import { HoldingActionBadge } from './MfPortfolioTrackerTab';

interface StocksHeldByMfsTabProps {
  stocks: StockRecord[];
  ownershipMap: Record<string, StockMfOwnership>;
  selectedTicker: string;
  onSelectTicker: (ticker: string) => void;
  onInspectStock: (ticker: string) => void;
  onOpenSchemeInTracker: (schemeCode: string) => void;
}

type HolderSortKey = 'schemeName' | 'weightPct' | 'sharesHeld' | 'change1mShares' | 'holdingValueCr';

function formatCompactShares(shares: number): string {
  const abs = Math.abs(shares);
  const sign = shares < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}${(abs / 1e5).toFixed(2)} L`;
  return `${sign}${Math.round(abs).toLocaleString('en-IN')}`;
}

export const StocksHeldByMfsTab: React.FC<StocksHeldByMfsTabProps> = ({
  stocks,
  ownershipMap,
  selectedTicker,
  onSelectTicker,
  onInspectStock,
  onOpenSchemeInTracker,
}) => {
  const [stockSearch, setStockSearch] = useState('');
  const [sortKey, setSortKey] = useState<HolderSortKey>('holdingValueCr');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [liveCache, setLiveCache] = useState<Record<string, StockMfOwnership>>({});
  const [loading, setLoading] = useState<boolean>(false);

  const selectedStock = useMemo(
    () => stocks.find((s) => s.ticker === selectedTicker) ?? stocks[0],
    [stocks, selectedTicker]
  );

  useEffect(() => {
    if (!selectedStock) return;
    const ticker = selectedStock.ticker;
    const precomputed = ownershipMap[ticker];
    if (liveCache[ticker] || (precomputed && precomputed.holders.length > 0)) return;
    let active = true;
    setLoading(true);
    fetch(`/api/stocks/${encodeURIComponent(ticker)}/mf-ownership`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.ownership) return;
        setLiveCache((prev) => ({ ...prev, [ticker]: data.ownership as StockMfOwnership }));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedStock, liveCache, ownershipMap]);

  const ownership = selectedStock
    ? liveCache[selectedStock.ticker] ?? ownershipMap[selectedStock.ticker]
    : undefined;

  // Quick-jump lists: Top 4 Net Accumulated & Top 4 Net Distributed across Nifty 500
  const { topAccumulated, topDistributed } = useMemo(() => {
    const entries = stocks
      .map((s) => ({ stock: s, own: ownershipMap[s.ticker] }))
      .filter((x) => Boolean(x.own) && x.own.holders.length > 0);

    const acc = [...entries]
      .filter((x) => x.own.net1mValueCr > 0)
      .sort((a, b) => b.own.net1mValueCr - a.own.net1mValueCr)
      .slice(0, 4);

    const dist = [...entries]
      .filter((x) => x.own.net1mValueCr < 0)
      .sort((a, b) => a.own.net1mValueCr - b.own.net1mValueCr)
      .slice(0, 4);

    return { topAccumulated: acc, topDistributed: dist };
  }, [stocks, ownershipMap]);

  const filteredStockOptions = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    if (!q) return stocks;
    return stocks.filter(
      (s) =>
        s.ticker.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        (s.sector ?? 'Unclassified').toLowerCase().includes(q)
    );
  }, [stocks, stockSearch]);

  const sortedHolders = useMemo(() => {
    if (!ownership) return [];
    return [...ownership.holders].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'schemeName':
          cmp = a.schemeName.localeCompare(b.schemeName);
          break;
        case 'weightPct':
          cmp = a.weightPct - b.weightPct;
          break;
        case 'sharesHeld':
          cmp = a.sharesHeld - b.sharesHeld;
          break;
        case 'change1mShares':
          cmp = a.change1mShares - b.change1mShares;
          break;
        case 'holdingValueCr':
        default:
          cmp = a.holdingValueCr - b.holdingValueCr || a.weightPct - b.weightPct;
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [ownership, sortKey, sortDir]);

  const handleSort = (key: HolderSortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'schemeName' ? 'asc' : 'desc');
    }
  };

  if (!selectedStock) return null;

  if (!ownership && loading) {
    return (
      <div className="bg-nv-surface border border-nv-border rounded-lg p-8 flex items-center justify-center gap-2.5 text-xs text-nv-ink-muted">
        <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
        <span>Fetching live RupeeVest mutual fund ownership for {selectedStock.ticker}...</span>
      </div>
    );
  }

  if (!ownership) return null;

  const isAccumulating = ownership.net1mShareDelta >= 0;

  return (
    <div className="space-y-3.5" data-testid="mf-stocks-held-panel">
      {/* Stock Selector & Quick Accumulation/Distribution Strip */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-nv-accent shrink-0" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-[14px] font-semibold text-nv-ink font-display">
                  Stocks Held by Mutual Funds (Live RupeeVest Ownership)
                </h2>
                {loading && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-accent">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Loading...
                  </span>
                )}
              </div>
              <p className="text-[11px] text-nv-ink-muted">
                Inspect every Indian AMC scheme holding a Nifty 500 stock, free-float share, and 4M institutional share flow
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-44">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={stockSearch}
                onChange={(e) => setStockSearch(e.target.value)}
                placeholder="Filter ticker..."
                aria-label="Filter Nifty 500 stock selector"
                className="w-full h-8 pl-7 pr-2 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
              />
            </div>

            <select
              aria-label="Select Nifty 500 Stock"
              data-testid="mf-stocks-held-select"
              value={selectedStock.ticker}
              onChange={(e) => onSelectTicker(e.target.value)}
              className="h-8 px-2.5 bg-nv-canvas border border-nv-border hover:border-nv-accent/40 rounded text-xs text-nv-ink focus:outline-none focus:border-nv-accent min-w-[240px]"
            >
              {filteredStockOptions.map((s) => {
                const cnt = ownershipMap[s.ticker]?.schemeCount ?? 0;
                return (
                  <option key={s.ticker} value={s.ticker}>
                    {s.ticker} — {s.name} ({cnt} MFs)
                  </option>
                );
              })}
            </select>

            <button
              type="button"
              onClick={() => onInspectStock(selectedStock.ticker)}
              data-testid="mf-stocks-held-inspect-btn"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded bg-nv-accent/12 border border-nv-accent/40 text-nv-accent hover:bg-nv-accent/20 text-[11px] font-mono font-medium cursor-pointer transition-colors"
            >
              Stock Dossier
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Quick Jump: Top Accumulated & Top Distributed */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 border-t border-nv-border/80 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-mono uppercase text-nv-positive">
              <TrendingUp className="w-3 h-3" /> Top Accumulated:
            </span>
            {topAccumulated.map(({ stock, own }) => (
              <button
                key={stock.ticker}
                type="button"
                onClick={() => onSelectTicker(stock.ticker)}
                className={`px-2 py-0.5 rounded font-mono text-[11px] border transition-colors cursor-pointer ${
                  selectedStock.ticker === stock.ticker
                    ? 'bg-nv-positive/20 text-nv-positive border-nv-positive/50'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:border-nv-positive/40'
                }`}
              >
                {stock.ticker}{' '}
                <span className="num text-nv-positive">+₹{Math.round(own.net1mValueCr)}Cr</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] font-mono uppercase text-nv-negative">
              <TrendingDown className="w-3 h-3" /> Top Distributed:
            </span>
            {topDistributed.map(({ stock, own }) => (
              <button
                key={stock.ticker}
                type="button"
                onClick={() => onSelectTicker(stock.ticker)}
                className={`px-2 py-0.5 rounded font-mono text-[11px] border transition-colors cursor-pointer ${
                  selectedStock.ticker === stock.ticker
                    ? 'bg-nv-negative/20 text-nv-negative border-nv-negative/50'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:border-nv-negative/40'
                }`}
              >
                {stock.ticker}{' '}
                <span className="num text-nv-negative">-₹{Math.round(Math.abs(own.net1mValueCr))}Cr</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 4 KPI Summary Cards + 4-Month Aggregate Trend Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
        {/* Left 7 Cols: Stock Header + 4 KPI Tiles */}
        <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-col justify-between gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-nv-border/80">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => onInspectStock(selectedStock.ticker)}
                className="text-base font-bold font-display text-nv-ink hover:text-nv-accent cursor-pointer"
              >
                {selectedStock.ticker}
              </button>
              <span className="text-xs text-nv-ink-muted">{selectedStock.name}</span>
              <span className="text-[11px] font-mono text-nv-ink-subtle">· {selectedStock.sector ?? 'Unclassified'}</span>
              <GradeBadge grade={selectedStock.vgmGrade} emphasis />
            </div>
            <div className="num text-xs text-nv-ink-2">
              CMP <strong className="text-nv-ink">{formatInr(selectedStock.cmp)}</strong> · MCap{' '}
              <strong className="text-nv-ink">{formatInrCr(selectedStock.marketCapCr)}</strong>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5" data-testid="mf-stocks-held-kpis">
            <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                Total MF Shares
              </div>
              <div className="num text-[15px] font-bold text-nv-ink mt-1">
                {formatCompactShares(ownership.totalMfShares)}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                {formatInrCr(ownership.totalMfValueCr)} held
              </div>
            </div>

            <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                % Free Float (MFs)
              </div>
              <div className="num text-[15px] font-bold text-nv-accent mt-1">
                {ownership.freeFloatPctOwnedByMfs.toFixed(1)}%
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                {ownership.totalMfHoldingPct.toFixed(1)}% of total eq.
              </div>
            </div>

            <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                Net 1M Flow (MoM)
              </div>
              <div
                className={`num text-[15px] font-bold mt-1 ${
                  isAccumulating ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {ownership.net1mShareDelta >= 0 ? '+' : ''}
                {formatCompactShares(ownership.net1mShareDelta)}
              </div>
              <div
                className={`num text-[11px] font-semibold mt-0.5 ${
                  isAccumulating ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {isAccumulating ? 'ACCUMULATION' : 'DISTRIBUTION'} (
                {ownership.net1mShareDeltaPct >= 0 ? '+' : ''}
                {ownership.net1mShareDeltaPct.toFixed(1)}%)
              </div>
            </div>

            <div className="bg-nv-canvas border border-nv-border rounded-md p-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                AMC / Scheme Breadth
              </div>
              <div className="num text-[15px] font-bold text-nv-ink mt-1">
                {ownership.schemeCount} Schemes
              </div>
              <div className="num text-[11px] text-nv-ink-muted mt-0.5">
                {ownership.amcCount} AMCs ·{' '}
                <span className="text-nv-positive">{ownership.newEntriesCount}N</span>/
                <span className="text-[#14B8A6]">{ownership.increasedCount}I</span>/
                <span className="text-nv-accent">{ownership.reducedCount}R</span>/
                <span className="text-nv-negative">{ownership.exitsCount}E</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right 5 Cols: 4-Month Aggregate MF Shares Trend Chart */}
        <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
              Aggregate MF Shares Held (4M AMFI Trend)
            </span>
            <span
              className={`num text-[11px] font-semibold ${
                ownership.net1mValueCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
              }`}
            >
              1M Value Δ: {ownership.net1mValueCr >= 0 ? '+' : ''}₹{ownership.net1mValueCr.toFixed(1)} Cr
            </span>
          </div>
          <div className="h-[168px] w-full bg-nv-canvas border border-nv-border rounded p-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={ownership.trend4m} margin={{ top: 8, right: 12, left: 4, bottom: 2 }}>
                <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="month"
                  stroke="var(--nv-border-strong)"
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                />
                <YAxis
                  stroke="var(--nv-border-strong)"
                  tickFormatter={(v) => formatCompactShares(Number(v))}
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  width={56}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--nv-chart-tooltip-bg)',
                    borderColor: 'var(--nv-chart-tooltip-border)',
                    borderRadius: 6,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                  formatter={(value: unknown) => [
                    `${Math.round(Number(value)).toLocaleString('en-IN')} shares`,
                    'Total MF Shares',
                  ]}
                />
                <Bar dataKey="totalShares" radius={[4, 4, 0, 0]} maxBarSize={44} isAnimationActive={false}>
                  {ownership.trend4m.map((entry, idx) => (
                    <Cell
                      key={entry.month}
                      fill={
                        idx === 3
                          ? isAccumulating
                            ? '#10B981'
                            : '#EF4444'
                          : 'var(--nv-border-strong)'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Complete Holding Schemes Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-nv-border bg-nv-chrome/60 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink">
            Mutual Fund Schemes Holding {selectedStock.ticker} ({ownership.holders.length} records incl. exits)
          </span>
          <span className="text-[11px] text-nv-ink-muted">
            Click any scheme to inspect its full 4-month portfolio diff
          </span>
        </div>

        {sortedHolders.length === 0 ? (
          <div className="p-6 text-center text-xs text-nv-ink-muted">
            No mutual fund schemes in the tracked AMFI universe held {selectedStock.ticker} during the last 4 cycles.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" data-testid="mf-stocks-held-table">
              <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('schemeName')}
                      className={`inline-flex items-center gap-1 cursor-pointer ${
                        sortKey === 'schemeName' ? 'text-nv-accent' : 'hover:text-nv-ink'
                      }`}
                    >
                      Scheme Name / AMC <ArrowUpDown className="w-2.5 h-2.5" />
                    </button>
                  </th>
                  <th className="text-left px-2.5 py-2 font-medium">Category</th>
                  <th className="text-left px-2.5 py-2 font-medium">Action (1M)</th>
                  <th className="text-right px-2.5 py-2 font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('weightPct')}
                      className={`inline-flex items-center gap-1 cursor-pointer ${
                        sortKey === 'weightPct' ? 'text-nv-accent' : 'hover:text-nv-ink'
                      }`}
                    >
                      % of AUM <ArrowUpDown className="w-2.5 h-2.5" />
                    </button>
                  </th>
                  <th className="text-right px-2.5 py-2 font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('sharesHeld')}
                      className={`inline-flex items-center gap-1 cursor-pointer ${
                        sortKey === 'sharesHeld' ? 'text-nv-accent' : 'hover:text-nv-ink'
                      }`}
                    >
                      Shares Held <ArrowUpDown className="w-2.5 h-2.5" />
                    </button>
                  </th>
                  <th className="text-right px-2.5 py-2 font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('change1mShares')}
                      className={`inline-flex items-center gap-1 cursor-pointer ${
                        sortKey === 'change1mShares' ? 'text-nv-accent' : 'hover:text-nv-ink'
                      }`}
                    >
                      1M Share Δ <ArrowUpDown className="w-2.5 h-2.5" />
                    </button>
                  </th>
                  <th className="text-right px-2.5 py-2 font-medium">3M Δ%</th>
                  <th className="text-right px-3 py-2 font-medium">
                    <button
                      type="button"
                      onClick={() => handleSort('holdingValueCr')}
                      className={`inline-flex items-center gap-1 cursor-pointer ${
                        sortKey === 'holdingValueCr' ? 'text-nv-accent' : 'hover:text-nv-ink'
                      }`}
                    >
                      Value (Cr) <ArrowUpDown className="w-2.5 h-2.5" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/60">
                {sortedHolders.map((h) => {
                  const isExit = h.actionTag === 'COMPLETE_EXIT';
                  return (
                    <tr
                      key={h.schemeCode}
                      className={`hover:bg-nv-surface-hover/80 transition-colors ${
                        isExit ? 'bg-nv-negative/[0.03]' : ''
                      }`}
                    >
                      <td className="px-3 py-2 max-w-[260px]">
                        <button
                          type="button"
                          onClick={() => onOpenSchemeInTracker(h.schemeCode)}
                          className="text-left font-semibold text-nv-ink hover:text-nv-accent cursor-pointer truncate block max-w-full"
                        >
                          {h.schemeName}
                        </button>
                        <div className="text-[11px] text-nv-ink-muted truncate">{h.amc}</div>
                      </td>
                      <td className="px-2.5 py-2 text-nv-ink-2 whitespace-nowrap font-mono text-[11px]">
                        {h.category}
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <HoldingActionBadge tag={h.actionTag} />
                      </td>
                      <td className="num text-right px-2.5 py-2 font-semibold text-nv-ink whitespace-nowrap">
                        {h.weightPct > 0 ? `${h.weightPct.toFixed(2)}%` : '0.00%'}
                      </td>
                      <td className="num text-right px-2.5 py-2 text-nv-ink-2 whitespace-nowrap">
                        {h.sharesHeld.toLocaleString('en-IN')}
                      </td>
                      <td className="num text-right px-2.5 py-2 whitespace-nowrap">
                        <div
                          className={`font-semibold ${
                            h.change1mShares > 0
                              ? 'text-nv-positive'
                              : h.change1mShares < 0
                              ? 'text-nv-negative'
                              : 'text-nv-ink-muted'
                          }`}
                        >
                          {h.change1mShares > 0 ? '+' : ''}
                          {h.change1mShares.toLocaleString('en-IN')}
                        </div>
                        <div className="text-[11px] text-nv-ink-subtle">
                          {h.change1mSharesPct === null
                            ? 'NEW'
                            : `${h.change1mSharesPct >= 0 ? '+' : ''}${h.change1mSharesPct.toFixed(1)}%`}
                        </div>
                      </td>
                      <td
                        className={`num text-right px-2.5 py-2 font-medium whitespace-nowrap ${
                          h.change3mSharesPct === null || h.change3mSharesPct > 0
                            ? 'text-nv-positive'
                            : h.change3mSharesPct < 0
                            ? 'text-nv-negative'
                            : 'text-nv-ink-muted'
                        }`}
                      >
                        {h.change3mSharesPct === null
                          ? 'NEW'
                          : `${h.change3mSharesPct >= 0 ? '+' : ''}${h.change3mSharesPct.toFixed(1)}%`}
                      </td>
                      <td className="num text-right px-3 py-2 font-semibold text-nv-ink whitespace-nowrap">
                        {h.holdingValueCr > 0 ? `₹${h.holdingValueCr.toFixed(1)} Cr` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
