import React, { useEffect, useMemo, useState } from 'react';
import { Download, Loader2, RefreshCw, Search } from 'lucide-react';
import type { MfDebtHoldingAggregateRow, MfDebtHoldingsPayload } from '../../../types/market';
import { formatInrCr } from '../../../utils/analytics';

type DebtBucketTab = 'DEBT' | 'MISC' | 'CASH';

export const DebtHeldByMfsTab: React.FC = () => {
  const [payload, setPayload] = useState<MfDebtHoldingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bucket, setBucket] = useState<DebtBucketTab>('DEBT');
  const [search, setSearch] = useState('');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/mutual-funds/debt-holdings');
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setPayload(json as MfDebtHoldingsPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Debt Held by MFs.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const activeRows: MfDebtHoldingAggregateRow[] = useMemo(() => {
    if (!payload) return [];
    const base =
      bucket === 'DEBT'
        ? payload.debtItems
        : bucket === 'MISC'
        ? payload.miscItems
        : payload.cashItems;
    const q = search.trim().toLowerCase();
    return q ? base.filter((r) => r.instrument.toLowerCase().includes(q)) : base;
  }, [payload, bucket, search]);

  const exportCsv = () => {
    const header = ['Bucket', 'Instrument', 'Schemes', 'TotalValueCr', 'PrevValueCr', 'Delta1mCr', 'AvgWeightPct'];
    const lines = activeRows.map((r) =>
      [r.bucket, `"${r.instrument.replaceAll('"', '""')}"`, r.schemeCount, r.totalValueCr, r.prevValueCr, r.delta1mCr, r.avgWeightPct].join(',')
    );
    const blob = new Blob([[header.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vectoredge_mf_${bucket.toLowerCase()}_holdings.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3">
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold text-nv-ink">
            Debt, Derivatives &amp; Cash Held by Mutual Funds
          </div>
          <div className="text-[11px] text-nv-ink-muted">
            Aggregated across {payload?.schemeCountScanned ?? 0} hydrated RupeeVest portfolios ({payload?.disclosureMonth ?? 'Latest'}) — zero extra API calls
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {([
            { id: 'DEBT', label: `Debt (${payload?.debtItems.length ?? 0})` },
            { id: 'MISC', label: `Misc / Pref / Deriv (${payload?.miscItems.length ?? 0})` },
            { id: 'CASH', label: `Cash / TREPS (${payload?.cashItems.length ?? 0})` },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setBucket(t.id)}
              className={`px-2.5 py-1 rounded border font-semibold cursor-pointer ${
                bucket === t.id
                  ? 'bg-nv-accent text-nv-canvas border-nv-accent'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
              }`}
            >
              {t.label}
            </button>
          ))}
          <button
            type="button"
            onClick={exportCsv}
            disabled={activeRows.length === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink cursor-pointer"
            aria-label="Refresh debt holdings"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {payload && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 num text-xs">
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[11px] text-nv-ink-muted">Total Debt Instruments</div>
            <div className="text-base font-bold text-nv-ink">{formatInrCr(payload.totalDebtCr)}</div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[11px] text-nv-ink-muted">Misc / Preference / MF Units / Deriv</div>
            <div className="text-base font-bold text-nv-ink">{formatInrCr(payload.totalMiscCr)}</div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[11px] text-nv-ink-muted">Cash, Reverse Repo / TREPS &amp; NCA</div>
            <div className="text-base font-bold text-nv-ink">{formatInrCr(payload.totalCashCr)}</div>
          </div>
        </div>
      )}

      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2.5">
        <div className="relative max-w-sm">
          <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter bond, issuer, TREPS, or derivative..."
            className="w-full pl-8 pr-3 py-1.5 rounded border border-nv-border bg-nv-canvas text-xs text-nv-ink"
          />
        </div>

        {loading && !payload ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-nv-ink-muted">
            <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
            Aggregating debt &amp; cash instruments...
          </div>
        ) : error ? (
          <div className="py-6 text-center text-xs text-nv-negative">{error}</div>
        ) : activeRows.length === 0 ? (
          <div className="py-8 text-center text-xs text-nv-ink-muted">
            No {bucket.toLowerCase()} holdings found in hydrated Equity/Hybrid portfolios. Run <strong>Sync RupeeVest</strong> or expand precomputed holdings.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse num">
              <thead className="bg-nv-canvas border-b border-nv-border text-[10.5px] uppercase text-nv-ink-muted">
                <tr>
                  <th className="text-left px-3 py-2">Instrument / Issuer</th>
                  <th className="text-right px-2 py-2">Schemes</th>
                  <th className="text-right px-2 py-2">Total ₹ Cr</th>
                  <th className="text-right px-2 py-2">MoM Δ ₹ Cr</th>
                  <th className="text-right px-2 py-2">Avg % AUM</th>
                  <th className="text-left px-3 py-2">Top Holder</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50">
                {activeRows.slice(0, 150).map((r) => (
                  <tr key={`${r.bucket}_${r.instrument}`} className="hover:bg-nv-canvas/50">
                    <td className="px-3 py-2 font-sans font-medium text-nv-ink max-w-[360px] truncate" title={r.instrument}>
                      {r.instrument}
                    </td>
                    <td className="px-2 py-2 text-right text-nv-ink-2">{r.schemeCount}</td>
                    <td className="px-2 py-2 text-right font-semibold text-nv-ink">{formatInrCr(r.totalValueCr)}</td>
                    <td className={`px-2 py-2 text-right font-semibold ${r.delta1mCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                      {r.delta1mCr >= 0 ? '+' : ''}
                      {formatInrCr(r.delta1mCr)}
                    </td>
                    <td className="px-2 py-2 text-right text-nv-ink-2">{r.avgWeightPct.toFixed(2)}%</td>
                    <td className="px-3 py-2 font-sans text-[11px] text-nv-ink-muted truncate max-w-[260px]">
                      {r.topHolders[0] ? `${r.topHolders[0].schemeName} (${r.topHolders[0].weightPct.toFixed(2)}%)` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
