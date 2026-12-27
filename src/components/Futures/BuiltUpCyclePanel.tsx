import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

interface CycleDayCell {
  dateIst: string;
  tag: string;
  code: 'L' | 'S' | 'SC' | 'LU' | 'N';
  close: number;
  priceChgPct: number;
  oi: number;
  oiChgPct: number;
  basisPct: number | null;
}

interface BuiltUpCycleRow {
  ticker: string;
  sector: string;
  latestDateIst: string;
  latestTag: string;
  latestCode: 'L' | 'S' | 'SC' | 'LU' | 'N';
  ltp: number;
  priceChgPct: number;
  oiChgPct: number;
  basisPct: number | null;
  strengthScore: number;
  streakCount: number;
  flippedToday: boolean;
  isTrueBuildUp: boolean;
  days: CycleDayCell[];
}

interface BuiltUpSectorRow {
  sector: string;
  stocks: number;
  longCount: number;
  shortCount: number;
  shortCoverCount: number;
  longUnwindCount: number;
  dominantCode: 'L' | 'S' | 'SC' | 'LU' | 'N';
  avgStrength: number;
  netBiasPct: number;
}

interface BuiltUpCyclePayload {
  ok: true;
  windowDays: 5 | 10 | 20;
  asOfDateIst: string | null;
  dates: string[];
  marketTilt: {
    total: number;
    longCount: number;
    shortCoverCount: number;
    shortCount: number;
    longUnwindCount: number;
    longPct: number;
    shortCoverPct: number;
    shortPct: number;
    longUnwindPct: number;
    tiltLabel: 'BULLISH' | 'BEARISH' | 'MIXED';
  };
  sectors: string[];
  sectorCycle: BuiltUpSectorRow[];
  rows: BuiltUpCycleRow[];
}

const CELL_STYLE: Record<'L' | 'S' | 'SC' | 'LU' | 'N', string> = {
  L: 'bg-emerald-500/25 text-emerald-800 dark:text-emerald-200 border-emerald-500/40',
  SC: 'bg-sky-500/20 text-sky-800 dark:text-sky-200 border-sky-500/40',
  S: 'bg-rose-500/25 text-rose-800 dark:text-rose-200 border-rose-500/40',
  LU: 'bg-amber-500/20 text-amber-800 dark:text-amber-200 border-amber-500/40',
  N: 'bg-nv-canvas text-nv-ink-muted border-nv-border/60',
};

interface Props {
  onInspectStock?: (ticker: string) => void;
  onOpenChart?: (ticker: string, preset?: string) => void;
}

export const BuiltUpCyclePanel: React.FC<Props> = ({ onInspectStock, onOpenChart }) => {
  const [windowDays, setWindowDays] = useState<5 | 10 | 20>(10);
  const [sector, setSector] = useState('ALL');
  const [onlyTrue, setOnlyTrue] = useState(false);
  const [onlyFlipped, setOnlyFlipped] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<BuiltUpCyclePayload | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const qs = new URLSearchParams({
        windowDays: String(windowDays),
        sector,
        onlyTrueBuildUp: String(onlyTrue),
        onlyFlipped: String(onlyFlipped),
      });
      const res = await fetch(`/api/futures/built-up-cycle?${qs.toString()}`);
      const json = await res.json();
      if (!json.ok) setErr(json.error || 'Failed to load Built-Up Cycle.');
      else setData(json);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Network error.');
    } finally {
      setLoading(false);
    }
  }, [windowDays, sector, onlyTrue, onlyFlipped]);

  useEffect(() => {
    void load();
  }, [load]);

  const tilt = data?.marketTilt;

  return (
    <div className="space-y-3 text-xs">
      {/* Controls & Tilt Summary */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-nv-border bg-nv-canvas p-0.5 font-mono text-[11px]">
            {([5, 10, 20] as const).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWindowDays(w)}
                className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                  windowDays === w ? 'bg-indigo-600 text-white' : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {w}D
              </button>
            ))}
          </div>
          <select
            value={sector}
            onChange={(e) => setSector(e.target.value)}
            className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-[11px]"
          >
            <option value="ALL">All Sectors</option>
            {(data?.sectors ?? []).map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setOnlyTrue((v) => !v)}
            className={`px-2 py-1 rounded border font-mono text-[10.5px] font-bold cursor-pointer ${
              onlyTrue ? TONE_CLASSES.bull : 'border-nv-border bg-nv-canvas text-nv-ink-2'
            }`}
          >
            True Build-Up (≥3d)
          </button>
          <button
            type="button"
            onClick={() => setOnlyFlipped((v) => !v)}
            className={`px-2 py-1 rounded border font-mono text-[10.5px] font-bold cursor-pointer ${
              onlyFlipped ? TONE_CLASSES.apex : 'border-nv-border bg-nv-canvas text-nv-ink-2'
            }`}
          >
            Flipped Today
          </button>
        </div>
        <div className="flex items-center gap-2">
          {data?.asOfDateIst && (
            <span className="text-[10.5px] font-mono text-nv-ink-muted">As of {data.asOfDateIst} · 0 API calls</span>
          )}
          <button
            type="button"
            onClick={() => void load()}
            className="p-1 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink cursor-pointer"
            title="Refresh cycle matrix"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {err && <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-700 dark:text-rose-300">{err}</div>}

      {tilt && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <div className="rounded-xl border border-nv-border bg-nv-surface p-2.5">
            <div className="text-[10px] uppercase text-nv-ink-muted font-bold">Market Tilt</div>
            <div className={`text-sm font-mono font-bold mt-0.5 ${tilt.tiltLabel === 'BULLISH' ? 'text-emerald-700 dark:text-emerald-300' : tilt.tiltLabel === 'BEARISH' ? 'text-rose-700 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'}`}>
              {tilt.tiltLabel} ({tilt.total})
            </div>
          </div>
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5">
            <div className="text-[10px] uppercase text-emerald-800 dark:text-emerald-300 font-bold">Long Build (L)</div>
            <div className="text-sm font-mono font-bold mt-0.5 text-emerald-900 dark:text-emerald-200">{tilt.longCount} ({tilt.longPct}%)</div>
          </div>
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-2.5">
            <div className="text-[10px] uppercase text-sky-800 dark:text-sky-300 font-bold">Short Cover (SC)</div>
            <div className="text-sm font-mono font-bold mt-0.5 text-sky-900 dark:text-sky-200">{tilt.shortCoverCount} ({tilt.shortCoverPct}%)</div>
          </div>
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5">
            <div className="text-[10px] uppercase text-rose-800 dark:text-rose-300 font-bold">Short Build (S)</div>
            <div className="text-sm font-mono font-bold mt-0.5 text-rose-900 dark:text-rose-200">{tilt.shortCount} ({tilt.shortPct}%)</div>
          </div>
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5">
            <div className="text-[10px] uppercase text-amber-800 dark:text-amber-300 font-bold">Long Unwind (LU)</div>
            <div className="text-sm font-mono font-bold mt-0.5 text-amber-900 dark:text-amber-200">{tilt.longUnwindCount} ({tilt.longUnwindPct}%)</div>
          </div>
        </div>
      )}

      {/* Sector Cycle Rollup */}
      {data && data.sectorCycle.length > 0 && (
        <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
          <div className="text-[10.5px] font-bold uppercase text-nv-ink-muted mb-2">Sector Positioning Cycle</div>
          <div className="flex flex-wrap gap-1.5">
            {data.sectorCycle.slice(0, 12).map((s) => (
              <button
                key={s.sector}
                type="button"
                onClick={() => setSector(sector === s.sector ? 'ALL' : s.sector)}
                className={`px-2 py-1 rounded-lg border font-mono text-[10px] cursor-pointer ${CELL_STYLE[s.dominantCode]}`}
                title={`L:${s.longCount} SC:${s.shortCoverCount} S:${s.shortCount} LU:${s.longUnwindCount} · Avg Str ${s.avgStrength}`}
              >
                <span className="font-bold">{s.sector}</span> · {s.dominantCode} ({s.netBiasPct > 0 ? '+' : ''}{s.netBiasPct}%)
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Day-by-Day Streak Matrix */}
      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        {loading && !data ? (
          <div className="p-8 text-center text-nv-ink-muted flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading Built-Up Cycle...
          </div>
        ) : (
          <table className="w-full text-left border-collapse font-mono text-[11px]">
            <thead>
              <tr className="border-b border-nv-border bg-nv-canvas text-[10px] uppercase text-nv-ink-muted">
                <th className="sticky left-0 z-10 bg-nv-canvas px-2 py-2">Symbol</th>
                <th className="px-2 py-2 text-right">LTP / Δ%</th>
                <th className="px-2 py-2 text-right">OI Δ%</th>
                <th className="px-2 py-2 text-center">Str</th>
                <th className="px-2 py-2 text-center">Streak</th>
                {(data?.dates ?? []).map((d) => (
                  <th key={d} className="px-1 py-2 text-center whitespace-nowrap">{d.slice(5)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(data?.rows ?? []).slice(0, 120).map((r) => {
                const byD = new Map(r.days.map((c) => [c.dateIst, c]));
                return (
                  <tr key={r.ticker} className="border-b border-nv-border/50 hover:bg-nv-canvas/50">
                    <td className="sticky left-0 z-10 bg-nv-surface px-2 py-1.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => onInspectStock?.(r.ticker)} className="font-bold text-nv-ink hover:underline cursor-pointer">
                          {r.ticker}
                        </button>
                        {r.flippedToday && <span className="px-1 rounded bg-indigo-500/15 border border-indigo-500/40 text-indigo-700 dark:text-indigo-300 text-[8.5px]">FLIP</span>}
                        {r.isTrueBuildUp && <span className="px-1 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-[8.5px]">TRUE</span>}
                        {onOpenChart && (
                          <button type="button" onClick={() => onOpenChart(r.ticker, `${r.ticker}!1!`)} className="text-[9.5px] text-sky-600 dark:text-sky-400 hover:underline cursor-pointer">
                            Chart
                          </button>
                        )}
                      </div>
                      <div className="text-[9.5px] text-nv-ink-muted font-sans">{r.sector}</div>
                    </td>
                    <td className="px-2 py-1.5 text-right whitespace-nowrap">
                      <div className="text-nv-ink">₹{r.ltp}</div>
                      <div className={`text-[9.5px] ${r.priceChgPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                        {r.priceChgPct >= 0 ? '+' : ''}{r.priceChgPct}%
                      </div>
                    </td>
                    <td className={`px-2 py-1.5 text-right ${r.oiChgPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
                      {r.oiChgPct >= 0 ? '+' : ''}{r.oiChgPct}%
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${r.strengthScore >= 65 ? TONE_CLASSES.bull : r.strengthScore >= 40 ? TONE_CLASSES.caution : TONE_CLASSES.neutral}`}>
                        {r.strengthScore}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-center font-bold text-nv-ink">{r.streakCount}d {r.latestCode}</td>
                    {(data?.dates ?? []).map((d) => {
                      const c = byD.get(d);
                      if (!c) return <td key={d} className="px-1 py-1.5 text-center text-nv-ink-muted">·</td>;
                      return (
                        <td key={d} className="px-0.5 py-1 text-center">
                          <span
                            title={`${c.dateIst}: ${c.tag}\nPx ${c.priceChgPct >= 0 ? '+' : ''}${c.priceChgPct}% · OI ${c.oiChgPct >= 0 ? '+' : ''}${c.oiChgPct}%${c.basisPct != null ? ` · Basis ${c.basisPct}%` : ''}`}
                            className={`inline-block min-w-[24px] px-1 py-0.5 rounded border text-[9px] font-bold ${CELL_STYLE[c.code]}`}
                          >
                            {c.code}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
