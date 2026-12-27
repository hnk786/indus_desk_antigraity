import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  Eye,
  Loader2,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { MfManagerFlowItem, MfManagerFlowsPayload } from '../../../types/market';
import { formatInrCr } from '../../../utils/analytics';

interface ManagerFlowsTabProps {
  onInspectStock: (ticker: string) => void;
  onOpenStockInMfTab: (ticker: string) => void;
}

type CapFilter = 'ALL' | 'Large-Cap' | 'Mid-Cap' | 'Small-Cap';
type ViewLayout = 'BOTH' | 'BUYING' | 'SELLING';

function formatIndianQty(qty: number): string {
  const abs = Math.abs(qty);
  if (abs >= 1e7) return `${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${(abs / 1e5).toFixed(2)} L`;
  return abs.toLocaleString('en-IN');
}

export const ManagerFlowsTab: React.FC<ManagerFlowsTabProps> = ({
  onInspectStock,
  onOpenStockInMfTab,
}) => {
  const [payload, setPayload] = useState<MfManagerFlowsPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [capFilter, setCapFilter] = useState<CapFilter>('ALL');
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [layout, setLayout] = useState<ViewLayout>('BOTH');
  const [limitPerTable, setLimitPerTable] = useState<number>(30);

  const loadFlows = async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/mutual-funds/manager-flows${forceRefresh ? '?refresh=1' : ''}`
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as MfManagerFlowsPayload;
      setPayload(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Fund Manager flows.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadFlows(false);
  }, []);

  const sectors = useMemo(() => {
    if (!payload) return ['ALL'];
    const s = new Set<string>();
    for (const r of payload.attracting) s.add(r.sector);
    for (const r of payload.sellingPressure) s.add(r.sector);
    return ['ALL', ...Array.from(s).sort((a, b) => a.localeCompare(b))];
  }, [payload]);

  const filterList = useMemo(() => {
    const q = query.trim().toLowerCase();
    const apply = (items: MfManagerFlowItem[]) =>
      items.filter((item) => {
        if (capFilter !== 'ALL' && item.capClass !== capFilter) return false;
        if (sectorFilter !== 'ALL' && item.sector !== sectorFilter) return false;
        if (q) {
          const hit =
            item.companyName.toLowerCase().includes(q) ||
            (item.ticker && item.ticker.toLowerCase().includes(q)) ||
            item.sector.toLowerCase().includes(q);
          if (!hit) return false;
        }
        return true;
      });

    return {
      buying: payload ? apply(payload.attracting) : [],
      selling: payload ? apply(payload.sellingPressure) : [],
    };
  }, [payload, query, capFilter, sectorFilter]);

  const totals = useMemo(() => {
    const buyTotalCr = filterList.buying.reduce((acc, r) => acc + r.approxValueCr, 0);
    const sellTotalCr = filterList.selling.reduce((acc, r) => acc + r.approxValueCr, 0);
    const netCr = buyTotalCr - sellTotalCr;
    const topSector = payload?.sectorNetSummary[0];
    return { buyTotalCr, sellTotalCr, netCr, topSector };
  }, [filterList, payload]);

  const chartSectors = useMemo(
    () =>
      (payload?.sectorNetSummary ?? [])
        .slice(0, 10)
        .map((s) => ({
          sector: s.sector.length > 20 ? `${s.sector.slice(0, 18)}…` : s.sector,
          fullSector: s.sector,
          netValueCr: s.netValueCr,
          buyValueCr: s.buyValueCr,
          sellValueCr: s.sellValueCr,
        })),
    [payload]
  );

  if (loading && !payload) {
    return (
      <div className="bg-nv-surface border border-nv-border rounded-lg p-10 flex items-center justify-center gap-2 text-xs text-nv-ink-muted">
        <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
        <span>Loading RupeeVest Monthly Fund Manager Buying &amp; Selling Activity...</span>
      </div>
    );
  }

  const renderTable = (
    title: string,
    items: MfManagerFlowItem[],
    side: 'BUY' | 'SELL'
  ) => {
    const isBuy = side === 'BUY';
    const visible = items.slice(0, limitPerTable);
    return (
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden flex flex-col">
        <div
          className={`px-3.5 py-2.5 border-b border-nv-border flex items-center justify-between gap-2 ${
            isBuy ? 'bg-nv-positive/8' : 'bg-nv-negative/8'
          }`}
        >
          <div className="flex items-center gap-2">
            {isBuy ? (
              <TrendingUp className="w-4 h-4 text-nv-positive" />
            ) : (
              <TrendingDown className="w-4 h-4 text-nv-negative" />
            )}
            <div>
              <div className="text-xs font-bold text-nv-ink">{title}</div>
              <div className="text-[11px] text-nv-ink-muted">
                {items.length} stocks · Approx. {isBuy ? 'Buy' : 'Sell'} Value:{' '}
                <strong className={isBuy ? 'text-nv-positive' : 'text-nv-negative'}>
                  {formatInrCr(isBuy ? totals.buyTotalCr : totals.sellTotalCr)}
                </strong>
              </div>
            </div>
          </div>
          <span className="text-[10.5px] font-mono text-nv-ink-subtle">
            {payload?.monthLabel}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-nv-chrome border-b border-nv-border text-[10.5px] text-nv-ink-subtle uppercase tracking-wider">
                <th className="text-left px-3 py-2 font-semibold">Stock</th>
                <th className="text-left px-2 py-2 font-semibold">Cap · Sector</th>
                <th className="text-right px-2 py-2 font-semibold">
                  {isBuy ? 'Net Qty Bought' : 'Net Qty Sold'}
                </th>
                <th className="text-right px-3 py-2 font-semibold">
                  {isBuy ? 'Approx. Buy' : 'Approx. Sell'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-8 text-center text-nv-ink-muted">
                    No stocks match the active cap/sector filter.
                  </td>
                </tr>
              ) : (
                visible.map((row) => (
                  <tr
                    key={`${side}_${row.fincode}`}
                    onClick={() => {
                      if (row.ticker) onOpenStockInMfTab(row.ticker);
                    }}
                    className={`hover:bg-nv-surface-hover transition-colors ${
                      row.ticker ? 'cursor-pointer' : ''
                    }`}
                  >
                    <td className="px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-nv-ink truncate max-w-[190px]">
                            {row.ticker || row.companyName}
                          </div>
                          {row.ticker && (
                            <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[190px]">
                              {row.companyName}
                            </div>
                          )}
                        </div>
                        {row.ticker && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectStock(row.ticker!);
                            }}
                            title={`Inspect ${row.ticker}`}
                            className="p-1 rounded bg-nv-canvas hover:bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-nv-ink shrink-0 cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="px-2 py-2 whitespace-nowrap">
                      <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-[10px] font-mono text-nv-ink-2">
                        {row.capClass}
                      </span>
                      <div className="text-[10.5px] text-nv-ink-subtle mt-0.5 truncate max-w-[130px]">
                        {row.sector}
                      </div>
                    </td>

                    <td className="num text-right px-2 py-2 font-mono text-nv-ink-2 whitespace-nowrap">
                      {formatIndianQty(row.netQtyChange)}
                    </td>

                    <td
                      className={`num text-right px-3 py-2 font-mono font-semibold whitespace-nowrap ${
                        isBuy ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {isBuy ? '+' : '-'}
                      {formatInrCr(row.approxValueCr)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3" data-testid="mf-manager-flows-tab">
      {error && (
        <div className="bg-nv-negative/10 border border-nv-negative/30 rounded-lg px-3 py-2 text-xs text-nv-negative">
          {error}
        </div>
      )}

      {/* Top KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-subtle font-medium">Disclosure Month</div>
          <div className="text-base font-bold text-nv-ink mt-0.5">
            {payload?.monthLabel || '—'}
          </div>
          <div className="text-[11px] text-nv-ink-muted mt-0.5 flex items-center gap-1.5 flex-wrap">
            <span>{payload?.disclosureDate ? `As on ${payload.disclosureDate}` : 'RupeeVest AMC Portfolio Diff'}</span>
            {payload?.usedFallbackCache && (
              <span className="px-1.5 py-0 rounded border border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[9.5px] font-semibold">
                Cached — Refresh
              </span>
            )}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="flex items-center justify-between text-[11px] text-nv-ink-subtle font-medium">
            <span>Stocks Attracting Fund Managers</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-nv-positive" />
          </div>
          <div className="text-base font-bold text-nv-positive num mt-0.5">
            {filterList.buying.length} stocks · {formatInrCr(totals.buyTotalCr)}
          </div>
          <div className="text-[11px] text-nv-ink-muted mt-0.5 truncate">
            Top: {filterList.buying[0]?.ticker || filterList.buying[0]?.companyName || '—'}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="flex items-center justify-between text-[11px] text-nv-ink-subtle font-medium">
            <span>Stocks Seeing Selling Pressure</span>
            <ArrowDownRight className="w-3.5 h-3.5 text-nv-negative" />
          </div>
          <div className="text-base font-bold text-nv-negative num mt-0.5">
            {filterList.selling.length} stocks · {formatInrCr(totals.sellTotalCr)}
          </div>
          <div className="text-[11px] text-nv-ink-muted mt-0.5 truncate">
            Top: {filterList.selling[0]?.ticker || filterList.selling[0]?.companyName || '—'}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="flex items-center justify-between text-[11px] text-nv-ink-subtle font-medium">
            <span>Net MF Flow (Filtered)</span>
            <Building2 className="w-3.5 h-3.5 text-nv-info" />
          </div>
          <div
            className={`text-base font-bold num mt-0.5 ${
              totals.netCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
            }`}
          >
            {totals.netCr >= 0 ? '+' : ''}
            {formatInrCr(totals.netCr)}
          </div>
          <div className="text-[11px] text-nv-ink-muted mt-0.5 truncate">
            Active Sector: {totals.topSector?.sector ?? '—'}
          </div>
        </div>
      </div>

      {/* Sector Net Flows Chart */}
      {chartSectors.length > 0 && (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div>
              <div className="text-xs font-bold text-nv-ink">
                Net Fund Manager Flows by Sector (₹ Cr · {payload?.monthLabel})
              </div>
              <div className="text-[11px] text-nv-ink-muted">
                Net institutional mutual fund buying minus selling across top active sectors
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadFlows(true)}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-nv-canvas border border-nv-border text-[11px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh Flows</span>
            </button>
          </div>
          <div className="h-[200px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartSectors} margin={{ top: 8, right: 16, left: 10, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-nv-border)" />
                <XAxis
                  dataKey="sector"
                  tick={{ fill: 'var(--color-nv-ink-muted)', fontSize: 10 }}
                  angle={-18}
                  textAnchor="end"
                  height={44}
                />
                <YAxis
                  tick={{ fill: 'var(--color-nv-ink-muted)', fontSize: 10 }}
                  tickFormatter={(v) => `₹${Math.round(Number(v) / 100) / 10}k`}
                />
                <ReferenceLine y={0} stroke="var(--color-nv-border-strong)" />
                <Tooltip
                  formatter={(value: unknown) => [formatInrCr(Number(value) || 0), 'Net Flow']}
                  contentStyle={{
                    backgroundColor: 'var(--color-nv-surface)',
                    borderColor: 'var(--color-nv-border-strong)',
                    fontSize: '11px',
                  }}
                />
                <Bar dataKey="netValueCr" radius={[4, 4, 0, 0]}>
                  {chartSectors.map((entry, idx) => (
                    <Cell
                      key={idx}
                      fill={entry.netValueCr >= 0 ? '#10B981' : '#F43F5E'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search stock, ticker or sector..."
              className="w-full h-8 pl-8 pr-2.5 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
            />
          </div>

          <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5">
            {(['ALL', 'Large-Cap', 'Mid-Cap', 'Small-Cap'] as CapFilter[]).map((cap) => (
              <button
                key={cap}
                type="button"
                onClick={() => setCapFilter(cap)}
                className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                  capFilter === cap
                    ? 'bg-nv-primary text-nv-on-primary font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {cap === 'ALL' ? 'All Caps' : cap}
              </button>
            ))}
          </div>

          <select
            value={sectorFilter}
            onChange={(e) => setSectorFilter(e.target.value)}
            aria-label="Filter manager flows by sector"
            className="h-8 px-2 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink max-w-[180px]"
          >
            {sectors.map((sec) => (
              <option key={sec} value={sec}>
                {sec === 'ALL' ? 'All Sectors' : sec}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5">
            {(
              [
                { id: 'BOTH', label: 'Side-by-Side' },
                { id: 'BUYING', label: 'Attracting Only' },
                { id: 'SELLING', label: 'Selling Only' },
              ] as Array<{ id: ViewLayout; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLayout(opt.id)}
                className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                  layout === opt.id
                    ? 'bg-nv-accent/18 text-nv-accent font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <select
            value={limitPerTable}
            onChange={(e) => setLimitPerTable(Number(e.target.value))}
            aria-label="Rows per table"
            className="h-8 px-2 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink"
          >
            <option value={30}>Top 30</option>
            <option value={100}>Top 100</option>
            <option value={500}>All Rows</option>
          </select>
        </div>
      </div>

      {/* Tables */}
      <div
        className={`grid gap-3 ${
          layout === 'BOTH' ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1'
        }`}
      >
        {(layout === 'BOTH' || layout === 'BUYING') &&
          renderTable('Stocks Attracting Fund Managers', filterList.buying, 'BUY')}
        {(layout === 'BOTH' || layout === 'SELLING') &&
          renderTable('Stocks Seeing Selling Pressure', filterList.selling, 'SELL')}
      </div>

      <div className="text-[11px] text-nv-ink-subtle px-1">
        * Source: RupeeVest Mutual Fund Holdings ({payload?.monthLabel}). Buy/Sell value is an approximation and does not include derivative positions. Click any NSE-matched row to view full MF scheme ownership.
      </div>
    </div>
  );
};
