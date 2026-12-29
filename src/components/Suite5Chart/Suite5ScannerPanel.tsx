import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, RefreshCw, Search, Zap } from 'lucide-react';
import { authFetch } from '../../lib/authFetch';
import type { Suite5ScanRow } from '../../indicators/suite5/types';

interface ScanPayload {
  ok: true;
  universe: string;
  scanned: number;
  elapsedMs: number;
  rows: Suite5ScanRow[];
  cached: boolean;
}

function sigPill(sig: string): string {
  if (sig.includes('PCO')) return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35';
  if (sig.includes('NCO')) return 'bg-rose-500/20 text-rose-300 border border-rose-500/35';
  if (sig.includes('!')) return 'bg-amber-500/20 text-amber-300 border border-amber-500/35';
  return 'text-nv-muted';
}

export const Suite5ScannerPanel: React.FC<{
  onSelectSymbol: (symbol: string) => void;
}> = ({ onSelectSymbol }) => {
  const [universe, setUniverse] = useState<'NIFTY50' | 'FNO_ALL'>('NIFTY50');
  const [sideFilter, setSideFilter] = useState<'ALL' | 'BULL' | 'BEAR'>('ALL');
  const [minAbsScore, setMinAbsScore] = useState<number>(0);
  const [gradeFilter, setGradeFilter] = useState<'ALL' | 'A' | 'B'>('ALL');
  const [search, setSearch] = useState('');
  const [payload, setPayload] = useState<ScanPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runScan = useCallback(
    async (refresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await authFetch(`/api/suite5/scan?universe=${universe}&refresh=${refresh}`);
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
        setPayload(json as ScanPayload);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Batch scan failed');
      } finally {
        setLoading(false);
      }
    },
    [universe],
  );

  useEffect(() => {
    void runScan(false);
  }, [runScan]);

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return (payload?.rows ?? []).filter((r) => {
      if (q && !r.symbol.includes(q)) return false;
      if (sideFilter === 'BULL' && r.score <= 0) return false;
      if (sideFilter === 'BEAR' && r.score >= 0) return false;
      if (Math.abs(r.score) < minAbsScore) return false;
      const topGrade = Math.max(r.gradeBull, r.gradeBear);
      if (gradeFilter === 'A' && topGrade < 70) return false;
      if (gradeFilter === 'B' && topGrade < 50) return false;
      return true;
    });
  }, [payload, search, sideFilter, minAbsScore, gradeFilter]);

  return (
    <div className="space-y-2.5">
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-nv-border bg-nv-bg p-0.5">
            {(['NIFTY50', 'FNO_ALL'] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => setUniverse(u)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium ${universe === u ? 'bg-cyan-500/20 text-cyan-300' : 'text-nv-muted hover:text-nv-text'}`}
              >
                {u === 'NIFTY50' ? 'NIFTY 50' : 'All F&O'}
              </button>
            ))}
          </div>
          <div className="inline-flex rounded-lg border border-nv-border bg-nv-bg p-0.5">
            {(['ALL', 'BULL', 'BEAR'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSideFilter(s)}
                className={`px-2 py-1 rounded text-[11px] font-medium ${sideFilter === s ? 'bg-emerald-500/20 text-emerald-300' : 'text-nv-muted hover:text-nv-text'}`}
              >
                {s}
              </button>
            ))}
          </div>
          <label className="inline-flex items-center gap-1 text-nv-muted">
            Min |Score|:
            <input
              type="number"
              min={0}
              max={28}
              value={minAbsScore}
              onChange={(e) => setMinAbsScore(Math.max(0, Number(e.target.value) || 0))}
              className="w-14 rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text"
            />
          </label>
          <select
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value as 'ALL' | 'A' | 'B')}
            className="rounded border border-nv-border bg-nv-bg px-2 py-1 text-nv-text"
          >
            <option value="ALL">All Grades</option>
            <option value="A">Grade A (≥70)</option>
            <option value="B">Grade B+ (≥50)</option>
          </select>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-nv-muted absolute left-2 top-1.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter ticker..."
              className="pl-7 pr-2 py-1 w-32 rounded border border-nv-border bg-nv-bg text-nv-text"
            />
          </div>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-nv-muted">
          {payload && (
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <Zap className="w-3 h-3" /> {payload.scanned} stocks · {payload.elapsedMs}ms · 0 API
            </span>
          )}
          <button
            type="button"
            onClick={() => void runScan(true)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-nv-border bg-nv-bg text-nv-text hover:bg-nv-surface"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Scan
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        <table className="w-full text-[11px] whitespace-nowrap">
          <thead className="bg-nv-bg/70 text-nv-muted border-b border-nv-border">
            <tr>
              {['Ticker', 'Spot', 'Score (±28)', 'Bias', 'Conf', 'Cascade', 'SQ/10', 'EMA', '1D Sig', '1H Sig', '15m Sig', '5m Sig', 'Fib Zone', 'Grade (B/S)', 'Regime'].map((h) => (
                <th key={h} className="px-2 py-1.5 text-center first:text-left font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-nv-border/50">
            {filtered.map((r) => (
              <tr
                key={r.symbol}
                onClick={() => onSelectSymbol(r.symbol)}
                className="hover:bg-cyan-500/10 cursor-pointer transition-colors"
              >
                <td className="px-2 py-1.5 font-bold text-cyan-300">{r.symbol}</td>
                <td className="px-2 py-1.5 text-center text-nv-text">₹{r.spotPrice}</td>
                <td className={`px-2 py-1.5 text-center font-bold ${r.score >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {r.score >= 0 ? '+' : ''}{r.score}
                </td>
                <td className={`px-2 py-1.5 text-center font-semibold ${r.bias === 'BULL' ? 'text-emerald-300' : r.bias === 'BEAR' ? 'text-rose-300' : 'text-amber-300'}`}>
                  {r.bias}
                </td>
                <td className="px-2 py-1.5 text-center text-nv-text">{r.bullCount}/7</td>
                <td className="px-2 py-1.5 text-center text-nv-text">{r.cascade}/7</td>
                <td className="px-2 py-1.5 text-center font-semibold text-cyan-200">{r.avgSQ}/10</td>
                <td className={`px-2 py-1.5 text-center font-semibold ${r.emaAlign.startsWith('B') ? 'text-emerald-300' : r.emaAlign.startsWith('S') ? 'text-rose-300' : 'text-nv-muted'}`}>{r.emaAlign}</td>
                <td className="px-2 py-1.5 text-center"><span className={`px-1.5 py-0.5 rounded text-[10px] ${sigPill(r.signal1d)}`}>{r.signal1d}</span></td>
                <td className="px-2 py-1.5 text-center"><span className={`px-1.5 py-0.5 rounded text-[10px] ${sigPill(r.signal1h)}`}>{r.signal1h}</span></td>
                <td className="px-2 py-1.5 text-center"><span className={`px-1.5 py-0.5 rounded text-[10px] ${sigPill(r.signal15m)}`}>{r.signal15m}</span></td>
                <td className="px-2 py-1.5 text-center"><span className={`px-1.5 py-0.5 rounded text-[10px] ${sigPill(r.signal5m)}`}>{r.signal5m}</span></td>
                <td className="px-2 py-1.5 text-center text-nv-text">{r.fibZoneLabel}</td>
                <td className="px-2 py-1.5 text-center text-nv-text">{r.gradeBull.toFixed(0)} / {r.gradeBear.toFixed(0)}</td>
                <td className="px-2 py-1.5 text-center text-nv-muted">{r.regime}</td>
              </tr>
            ))}
            {filtered.length === 0 && !loading && (
              <tr>
                <td colSpan={15} className="px-3 py-6 text-center text-nv-muted">
                  No stocks match the current filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
