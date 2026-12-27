import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

interface CalmZoneRow {
  ticker: string;
  sector: string;
  ltp: number;
  calmScore: number;
  inRangePct: number;
  cyclesEvaluated: number;
  cyclesSkippedSplit: number;
  rv60Pct: number;
  atmIvPct: number | null;
  ivToRvRatio: number | null;
  betaVsNifty: number | null;
  lotSize: number | null;
  estStraddleInr: number | null;
  resultsTiming: 'AFTER_EXPIRY' | 'BEFORE_EXPIRY' | 'NOT_ANNOUNCED';
  isFnoBanned: boolean;
  breakdown: { rangePts: number; rvPts: number; ivRvPts: number; betaPts: number; penaltyPts: number };
}

interface CalmZonePayload {
  ok: true;
  asOfDateIst: string | null;
  activeExpiryIst: string | null;
  totalEvaluated: number;
  top5: CalmZoneRow[];
  rows: CalmZoneRow[];
}

interface Props {
  onInspectStock?: (ticker: string) => void;
}

export const CalmZonePanel: React.FC<Props> = ({ onInspectStock }) => {
  const [resultsFilter, setResultsFilter] = useState<'ALL' | 'AFTER_EXPIRY' | 'BEFORE_EXPIRY' | 'NOT_ANNOUNCED'>('ALL');
  const [data, setData] = useState<CalmZonePayload | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/theta/calm-zone?resultsFilter=${resultsFilter}`);
      const json = await res.json();
      if (json.ok) setData(json);
    } finally {
      setLoading(false);
    }
  }, [resultsFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = data?.rows ?? [];

  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-nv-ink">Calm Zone · Option Writer Range Score (0–100)</h3>
          <p className="text-[11px] text-nv-ink-muted">
            +45 In-Range (±10% monthly cycles) · +30 Low 60D RV · +15 IV/RV Edge · +10 Low Beta vs NIFTY · −35 Results · −20 F&amp;O Ban
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { id: 'ALL', label: `All (${data?.totalEvaluated ?? 0})` },
            { id: 'AFTER_EXPIRY', label: 'Results After' },
            { id: 'BEFORE_EXPIRY', label: 'Results Before' },
            { id: 'NOT_ANNOUNCED', label: 'Not Announced' },
          ] as const).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setResultsFilter(f.id)}
              className={`px-2 py-1 rounded border font-mono text-[10.5px] font-bold cursor-pointer ${
                resultsFilter === f.id ? TONE_CLASSES.bull : 'border-nv-border bg-nv-canvas text-nv-ink-2'
              }`}
            >
              {f.label}
            </button>
          ))}
          <button type="button" onClick={() => void load()} className="p-1 rounded border border-nv-border bg-nv-canvas cursor-pointer">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Top 5 Calm Cards */}
      {data && data.top5.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {data.top5.map((r) => (
            <button
              key={r.ticker}
              type="button"
              onClick={() => onInspectStock?.(r.ticker)}
              className="text-left rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-2.5 hover:bg-emerald-500/15 cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-nv-ink">{r.ticker}</span>
                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">{r.calmScore}/100</span>
              </div>
              <div className="text-[10px] font-mono text-nv-ink-muted mt-1">
                In-Range {r.inRangePct}% · RV {r.rv60Pct}%
              </div>
            </button>
          ))}
        </div>
      )}

      {/* RV 60D vs In-Range % Bubble Scatter */}
      {rows.length > 0 && (
        <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
          <div className="text-[10.5px] uppercase font-bold text-nv-ink-muted mb-1">
            RV 60D (x-axis, lower is calmer) vs In-Range % (y-axis, higher is calmer)
          </div>
          <svg viewBox="0 0 600 180" className="w-full h-44 bg-nv-canvas rounded-lg border border-nv-border/50">
            <line x1="40" y1="150" x2="580" y2="150" stroke="currentColor" strokeOpacity="0.2" />
            <line x1="40" y1="15" x2="40" y2="150" stroke="currentColor" strokeOpacity="0.2" />
            {rows.slice(0, 140).map((r) => {
              const x = 40 + Math.min(1, Math.max(0, (r.rv60Pct - 10) / 55)) * 530;
              const y = 150 - Math.min(1, Math.max(0, r.inRangePct / 100)) * 130;
              const rad = r.estStraddleInr ? Math.max(3, Math.min(10, Math.sqrt(r.estStraddleInr / 1500))) : 4;
              const fill = r.isFnoBanned ? '#ef4444' : r.resultsTiming === 'BEFORE_EXPIRY' ? '#f59e0b' : r.calmScore >= 70 ? '#10b981' : '#6366f1';
              return (
                <circle key={r.ticker} cx={x} cy={y} r={rad} fill={fill} fillOpacity="0.65" className="cursor-pointer" onClick={() => onInspectStock?.(r.ticker)}>
                  <title>{`${r.ticker}: Calm ${r.calmScore} | In-Range ${r.inRangePct}% | RV60 ${r.rv60Pct}% | IV/RV ${r.ivToRvRatio ?? '—'} | Beta ${r.betaVsNifty ?? '—'}`}</title>
                </circle>
              );
            })}
            <text x="50" y="168" fontSize="9" fill="currentColor" opacity="0.6">10% RV</text>
            <text x="530" y="168" fontSize="9" fill="currentColor" opacity="0.6">65% RV</text>
            <text x="6" y="25" fontSize="9" fill="currentColor" opacity="0.6">100%</text>
            <text x="12" y="150" fontSize="9" fill="currentColor" opacity="0.6">0%</text>
          </svg>
        </div>
      )}

      {/* Sortable Table */}
      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        {loading && !data ? (
          <div className="p-8 text-center text-nv-ink-muted flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Scoring F&amp;O Calm Zones...
          </div>
        ) : (
          <table className="w-full text-left border-collapse font-mono text-[11px]">
            <thead>
              <tr className="border-b border-nv-border bg-nv-canvas text-[10px] uppercase text-nv-ink-muted">
                <th className="px-2 py-2">Stock</th>
                <th className="px-2 py-2 text-right">LTP</th>
                <th className="px-2 py-2 text-center">Calm Score</th>
                <th className="px-2 py-2 text-right">In-Range (±10%)</th>
                <th className="px-2 py-2 text-right">RV 60D</th>
                <th className="px-2 py-2 text-right">ATM IV</th>
                <th className="px-2 py-2 text-right">IV / RV</th>
                <th className="px-2 py-2 text-right">Beta</th>
                <th className="px-2 py-2 text-right">Est Straddle</th>
                <th className="px-2 py-2 text-center">Flags</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 120).map((r) => (
                <tr key={r.ticker} className="border-b border-nv-border/50 hover:bg-nv-canvas/50">
                  <td className="px-2 py-1.5">
                    <button type="button" onClick={() => onInspectStock?.(r.ticker)} className="font-bold text-nv-ink hover:underline cursor-pointer">
                      {r.ticker}
                    </button>
                    <div className="text-[9.5px] font-sans text-nv-ink-muted">{r.sector}</div>
                  </td>
                  <td className="px-2 py-1.5 text-right text-nv-ink-2">₹{r.ltp}</td>
                  <td className="px-2 py-1.5 text-center">
                    <span
                      title={`Range +${r.breakdown.rangePts} · RV +${r.breakdown.rvPts} · IV/RV +${r.breakdown.ivRvPts} · Beta +${r.breakdown.betaPts} · Pen ${r.breakdown.penaltyPts}`}
                      className={`px-2 py-0.5 rounded border font-bold ${
                        r.calmScore >= 70 ? TONE_CLASSES.bull : r.calmScore >= 50 ? TONE_CLASSES.caution : TONE_CLASSES.bear
                      }`}
                    >
                      {r.calmScore}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right">{r.inRangePct}% <span className="text-[9px] text-nv-ink-muted">({r.cyclesEvaluated}c)</span></td>
                  <td className="px-2 py-1.5 text-right">{r.rv60Pct}%</td>
                  <td className="px-2 py-1.5 text-right">{r.atmIvPct != null ? `${r.atmIvPct}%` : '—'}</td>
                  <td className={`px-2 py-1.5 text-right font-bold ${r.ivToRvRatio != null && r.ivToRvRatio >= 1.2 ? 'text-emerald-700 dark:text-emerald-300' : 'text-nv-ink-muted'}`}>
                    {r.ivToRvRatio ?? '—'}
                  </td>
                  <td className="px-2 py-1.5 text-right">{r.betaVsNifty ?? '—'}</td>
                  <td className="px-2 py-1.5 text-right">{r.estStraddleInr != null ? `₹${r.estStraddleInr.toLocaleString('en-IN')}` : '—'}</td>
                  <td className="px-2 py-1.5 text-center whitespace-nowrap">
                    {r.isFnoBanned && <span className={`px-1 py-0.5 rounded border text-[9px] font-bold mr-1 ${TONE_CLASSES.bear}`}>BAN</span>}
                    {r.resultsTiming === 'BEFORE_EXPIRY' && <span className={`px-1 py-0.5 rounded border text-[9px] font-bold ${TONE_CLASSES.caution}`}>EARN</span>}
                    {!r.isFnoBanned && r.resultsTiming !== 'BEFORE_EXPIRY' && <span className="text-emerald-700 dark:text-emerald-300 text-[9.5px]">CLEAN</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
