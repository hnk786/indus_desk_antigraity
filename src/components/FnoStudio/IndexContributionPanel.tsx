import React, { useEffect, useState } from 'react';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

interface IndexContribPayload {
  ok: true;
  latestDateIst: string | null;
  fromTimeIst: string;
  slots: string[];
  niftyLevel: number;
  totalPoints: number;
  pullingUp: number;
  draggingDown: number;
  upCount: number;
  downCount: number;
  whatIfExclTop1: number;
  whatIfExclTop3: number;
  whatIfExclTop5: number;
  topDraggers: string[];
  bySector: Array<{ sector: string; points: number }>;
  rows: Array<{ ticker: string; sector: string; weightPct: number; chgPct: number; points: number }>;
  advanceDecline: {
    adAvg5d: number;
    positiveDaysPct: number;
    divergence: 'BULLISH_DIVERGENCE' | 'BEARISH_DIVERGENCE' | 'NONE';
  };
}

export const IndexContributionPanel: React.FC = () => {
  const [fromTime, setFromTime] = useState('');
  const [data, setData] = useState<IndexContribPayload | null>(null);

  useEffect(() => {
    const qs = fromTime ? `?fromTimeIst=${encodeURIComponent(fromTime)}` : '';
    void fetch(`/api/analytics/index-contribution${qs}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.ok) setData(j);
      });
  }, [fromTime]);

  if (!data) return null;

  return (
    <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-bold text-nv-ink">NIFTY 50 Point Contributors · Tug-of-War &amp; What-If Excl. Top N</div>
          <div className="text-[10.5px] font-mono text-nv-ink-muted">
            {data.latestDateIst ?? '—'} · Breadth {data.upCount}↑ / {data.downCount}↓ · A/D 5D Avg: {data.advanceDecline.adAvg5d} ({data.advanceDecline.positiveDaysPct}% green days)
          </div>
        </div>
        <div className="flex items-center gap-2 font-mono text-[10.5px]">
          {data.advanceDecline.divergence !== 'NONE' && (
            <span className={`px-2 py-0.5 rounded border font-bold ${data.advanceDecline.divergence === 'BULLISH_DIVERGENCE' ? TONE_CLASSES.bull : TONE_CLASSES.bear}`}>
              {data.advanceDecline.divergence.replace('_', ' ')}
            </span>
          )}
          <label className="flex items-center gap-1">
            From:
            <select value={fromTime || data.fromTimeIst} onChange={(e) => setFromTime(e.target.value)} className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas">
              {data.slots.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono">
        <div className="rounded-lg border border-nv-border bg-nv-canvas p-2">
          <div className="text-[9.5px] uppercase text-nv-ink-muted">Net Move</div>
          <div className={`text-sm font-bold ${data.totalPoints >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>{data.totalPoints >= 0 ? '+' : ''}{data.totalPoints} pts</div>
        </div>
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2">
          <div className="text-[9.5px] uppercase text-emerald-800 dark:text-emerald-300">Pulling Up</div>
          <div className="text-sm font-bold text-emerald-800 dark:text-emerald-200">+{data.pullingUp}</div>
        </div>
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2">
          <div className="text-[9.5px] uppercase text-rose-800 dark:text-rose-300">Dragging Down</div>
          <div className="text-sm font-bold text-rose-800 dark:text-rose-200">{data.draggingDown}</div>
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-canvas p-2">
          <div className="text-[9.5px] uppercase text-nv-ink-muted">Excl. Top 3</div>
          <div className="text-sm font-bold text-nv-ink">{data.whatIfExclTop3 >= 0 ? '+' : ''}{data.whatIfExclTop3} pts</div>
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-canvas p-2">
          <div className="text-[9.5px] uppercase text-nv-ink-muted">Excl. Top 5</div>
          <div className="text-sm font-bold text-nv-ink">{data.whatIfExclTop5 >= 0 ? '+' : ''}{data.whatIfExclTop5} pts</div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 font-mono text-[10.5px]">
        <div className="rounded-lg border border-nv-border bg-nv-canvas p-2 space-y-1">
          <div className="text-[9.5px] uppercase font-sans font-bold text-emerald-700 dark:text-emerald-300">Top Positive Contributors</div>
          {data.rows.slice(0, 6).map((r) => (
            <div key={r.ticker} className="flex justify-between">
              <span>{r.ticker} <span className="text-nv-ink-muted">({r.weightPct}%)</span></span>
              <span className="text-emerald-700 dark:text-emerald-300 font-bold">+{r.points}</span>
            </div>
          ))}
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-canvas p-2 space-y-1">
          <div className="text-[9.5px] uppercase font-sans font-bold text-rose-700 dark:text-rose-300">Top Draggers</div>
          {[...data.rows].reverse().slice(0, 6).map((r) => (
            <div key={r.ticker} className="flex justify-between">
              <span>{r.ticker} <span className="text-nv-ink-muted">({r.weightPct}%)</span></span>
              <span className="text-rose-700 dark:text-rose-300 font-bold">{r.points}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
