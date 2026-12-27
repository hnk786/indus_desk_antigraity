import React, { useEffect, useState } from 'react';
import { History, Loader2 } from 'lucide-react';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

interface CohortRow {
  label: string;
  entries: number;
  winRatePct: number;
  avgRetPct: number;
  medianRetPct: number;
  avgBestPct: number;
  gained20PlusPct: number;
  avgRet21dPct: number;
  winRate21dPct: number;
  stillStage2Pct: number;
}

interface EntryRow {
  ticker: string;
  sector: string;
  entryDateIst: string;
  transition: string;
  entryPx: number;
  currentPx: number;
  retPct: number;
  bestPct: number;
  worstPct: number;
  ret21dPct: number | null;
  stageNow: string;
}

interface Props {
  onInspectStock?: (ticker: string) => void;
}

export const Stage2TimeMachinePanel: React.FC<Props> = ({ onInspectStock }) => {
  const [months, setMonths] = useState(6);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<{ cohorts: CohortRow[]; entries: EntryRow[]; cutoffDate: string } | null>(null);

  useEffect(() => {
    setLoading(true);
    void fetch(`/api/apex/stage2-time-machine?lookbackMonths=${months}`)
      .then((r) => r.json())
      .then((j) => { if (j.ok) setData(j); })
      .finally(() => setLoading(false));
  }, [months]);

  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-bold text-nv-ink flex items-center gap-1.5"><History className="w-4 h-4" /> Stage 2 Time Machine (Zero-Lookahead Cohort Study)</div>
          <p className="text-[11px] text-nv-ink-muted">Compares Fresh (1→2), Re-entry (3→2), and Turnaround (4→2) entries from exact entry-day close{data?.cutoffDate ? ` since ${data.cutoffDate}` : ''}.</p>
        </div>
        <div className="inline-flex rounded-lg border border-nv-border bg-nv-canvas p-0.5 font-mono text-[11px]">
          {[1, 3, 6, 12].map((m) => (
            <button key={m} type="button" onClick={() => setMonths(m)} className={`px-2 py-0.5 rounded font-bold cursor-pointer ${months === m ? 'bg-indigo-600 text-white' : 'text-nv-ink-muted'}`}>
              {m}M
            </button>
          ))}
        </div>
      </div>

      {loading && !data ? (
        <div className="p-8 text-center text-nv-ink-muted flex justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Replaying 2-year Stage transitions...</div>
      ) : (
        <>
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono text-[11px]">
              <thead>
                <tr className="border-b border-nv-border bg-nv-canvas text-[10px] uppercase text-nv-ink-muted">
                  <th className="px-2 py-2">Cohort</th>
                  <th className="px-2 py-2 text-right">Entries</th>
                  <th className="px-2 py-2 text-right">Win %</th>
                  <th className="px-2 py-2 text-right">Avg Ret</th>
                  <th className="px-2 py-2 text-right">Median</th>
                  <th className="px-2 py-2 text-right">Avg Best</th>
                  <th className="px-2 py-2 text-right">20%+ Hit</th>
                  <th className="px-2 py-2 text-right">Avg 21D</th>
                  <th className="px-2 py-2 text-right">21D WR</th>
                  <th className="px-2 py-2 text-right">Still S2</th>
                </tr>
              </thead>
              <tbody>
                {(data?.cohorts ?? []).map((c) => (
                  <tr key={c.label} className="border-b border-nv-border/50">
                    <td className="px-2 py-1.5 font-sans font-bold text-nv-ink">{c.label}</td>
                    <td className="px-2 py-1.5 text-right">{c.entries}</td>
                    <td className="px-2 py-1.5 text-right">{c.winRatePct}%</td>
                    <td className={`px-2 py-1.5 text-right font-bold ${c.avgRetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>{c.avgRetPct >= 0 ? '+' : ''}{c.avgRetPct}%</td>
                    <td className="px-2 py-1.5 text-right">{c.medianRetPct >= 0 ? '+' : ''}{c.medianRetPct}%</td>
                    <td className="px-2 py-1.5 text-right text-emerald-700 dark:text-emerald-300">+{c.avgBestPct}%</td>
                    <td className="px-2 py-1.5 text-right">{c.gained20PlusPct}%</td>
                    <td className="px-2 py-1.5 text-right">{c.avgRet21dPct >= 0 ? '+' : ''}{c.avgRet21dPct}%</td>
                    <td className="px-2 py-1.5 text-right">{c.winRate21dPct}%</td>
                    <td className="px-2 py-1.5 text-right">{c.stillStage2Pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left border-collapse font-mono text-[11px]">
              <thead className="sticky top-0 bg-nv-canvas text-[10px] uppercase text-nv-ink-muted">
                <tr className="border-b border-nv-border">
                  <th className="px-2 py-1.5">Stock</th>
                  <th className="px-2 py-1.5">Entered</th>
                  <th className="px-2 py-1.5">Transition</th>
                  <th className="px-2 py-1.5 text-right">Entry → Now</th>
                  <th className="px-2 py-1.5 text-right">Return</th>
                  <th className="px-2 py-1.5 text-right">Best / Worst</th>
                  <th className="px-2 py-1.5 text-right">21D</th>
                  <th className="px-2 py-1.5 text-center">Now</th>
                </tr>
              </thead>
              <tbody>
                {(data?.entries ?? []).map((e, idx) => (
                  <tr key={`${e.ticker}_${e.entryDateIst}_${idx}`} className="border-b border-nv-border/50 hover:bg-nv-canvas/50">
                    <td className="px-2 py-1.5">
                      <button type="button" onClick={() => onInspectStock?.(e.ticker)} className="font-bold text-nv-ink hover:underline cursor-pointer">{e.ticker}</button>
                    </td>
                    <td className="px-2 py-1.5">{e.entryDateIst}</td>
                    <td className="px-2 py-1.5 text-[10px]">{e.transition.replace(/_/g, ' ')}</td>
                    <td className="px-2 py-1.5 text-right">₹{e.entryPx} → ₹{e.currentPx}</td>
                    <td className={`px-2 py-1.5 text-right font-bold ${e.retPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>{e.retPct >= 0 ? '+' : ''}{e.retPct}%</td>
                    <td className="px-2 py-1.5 text-right text-[10px]">+{e.bestPct}% / {e.worstPct}%</td>
                    <td className="px-2 py-1.5 text-right">{e.ret21dPct != null ? `${e.ret21dPct > 0 ? '+' : ''}${e.ret21dPct}%` : '—'}</td>
                    <td className="px-2 py-1.5 text-center">
                      <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${e.stageNow === 'STAGE_2' ? TONE_CLASSES.bull : TONE_CLASSES.neutral}`}>
                        {e.stageNow.replace('STAGE_', 'S')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
