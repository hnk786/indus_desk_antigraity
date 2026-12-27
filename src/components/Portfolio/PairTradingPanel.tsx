import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

interface PairRow {
  symA: string;
  symB: string;
  sector: string;
  correlation: number;
  betaHedge: number;
  zScore: number;
  spreadPct: number;
  signal: 'SHORT_A_LONG_B' | 'LONG_A_SHORT_B' | 'NEUTRAL';
  lastPxA: number;
  lastPxB: number;
}

interface PairBacktest {
  symA: string;
  symB: string;
  correlation: number;
  betaHedge: number;
  currentZScore: number;
  trades: number;
  winRatePct: number;
  totalRetPct: number;
  maxDrawdownPct: number;
  curve: Array<{ dateIst: string; zScore: number; cumRetPct: number }>;
}

export const PairTradingPanel: React.FC = () => {
  const [minCorr, setMinCorr] = useState('0.65');
  const [minAbsZ, setMinAbsZ] = useState('1.5');
  const [pairs, setPairs] = useState<PairRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [bt, setBt] = useState<PairBacktest | null>(null);

  const scan = useCallback(async () => {
    setLoading(true);
    try {
      const json = await (await fetch(`/api/analytics/pairs?minCorr=${minCorr}&minAbsZ=${minAbsZ}&lookback=60`)).json();
      if (json.ok) setPairs(json.pairs ?? []);
    } finally {
      setLoading(false);
    }
  }, [minCorr, minAbsZ]);

  const runBt = async (symA: string, symB: string) => {
    const json = await (await fetch(`/api/analytics/pairs/backtest?symA=${symA}&symB=${symB}&lookback=60&entrySd=2.0&exitSd=0.3&stopSd=3.5`)).json();
    if (json.ok) setBt(json);
  };

  useEffect(() => {
    void scan();
  }, [scan]);

  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-nv-ink">Statistical Pair Trading Lab (Market-Neutral)</h3>
          <p className="text-[11px] text-nv-ink-muted">Scans same-sector F&amp;O pairs on local 2-year daily closes (0 API calls) for correlation, OLS hedge beta &amp; Z-score deviations.</p>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px]">
          <label>Min Corr <input value={minCorr} onChange={(e) => setMinCorr(e.target.value)} className="w-14 px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas" /></label>
          <label>Min |Z| <input value={minAbsZ} onChange={(e) => setMinAbsZ(e.target.value)} className="w-12 px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas" /></label>
          <button type="button" onClick={() => void scan()} className="p-1.5 rounded border border-nv-border bg-nv-canvas cursor-pointer"><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /></button>
        </div>
      </div>

      {bt && (
        <div className="rounded-xl border border-indigo-500/40 bg-indigo-500/10 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
            <div className="font-bold text-nv-ink">{bt.symA} / {bt.symB} Backtest (60D Z-Score · ±2.0→0.3 SD)</div>
            <div className="flex gap-3 text-[11px]">
              <span>Trades: <strong>{bt.trades}</strong></span>
              <span>WR: <strong>{bt.winRatePct}%</strong></span>
              <span className={bt.totalRetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300 font-bold' : 'text-rose-700 dark:text-rose-300 font-bold'}>
                Net: {bt.totalRetPct >= 0 ? '+' : ''}{bt.totalRetPct}%
              </span>
              <span>MaxDD: <strong>{bt.maxDrawdownPct}%</strong></span>
            </div>
          </div>
          {bt.curve.length > 1 && (() => {
            const vals = bt.curve.map((c) => c.cumRetPct);
            const mn = Math.min(0, ...vals);
            const mx = Math.max(1, ...vals);
            const pts = bt.curve.map((c, i) => `${10 + (i / (bt.curve.length - 1)) * 580},${90 - ((c.cumRetPct - mn) / Math.max(0.1, mx - mn)) * 75}`).join(' ');
            return (
              <svg viewBox="0 0 600 100" className="w-full h-24 bg-nv-canvas rounded border border-nv-border/50">
                <polyline fill="none" stroke="#6366f1" strokeWidth="2" points={pts} />
              </svg>
            );
          })()}
        </div>
      )}

      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        {loading && pairs.length === 0 ? (
          <div className="p-8 text-center text-nv-ink-muted flex justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Scanning pairs...</div>
        ) : (
          <table className="w-full text-left border-collapse font-mono text-[11px]">
            <thead>
              <tr className="border-b border-nv-border bg-nv-canvas text-[10px] uppercase text-nv-ink-muted">
                <th className="px-2 py-2">Pair (A / B)</th>
                <th className="px-2 py-2">Sector</th>
                <th className="px-2 py-2 text-right">Corr</th>
                <th className="px-2 py-2 text-right">β Hedge</th>
                <th className="px-2 py-2 text-right">Z-Score</th>
                <th className="px-2 py-2 text-right">Spread %</th>
                <th className="px-2 py-2 text-center">Signal</th>
                <th className="px-2 py-2 text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {pairs.map((p) => (
                <tr key={`${p.symA}_${p.symB}`} className="border-b border-nv-border/50 hover:bg-nv-canvas/50">
                  <td className="px-2 py-1.5 font-bold text-nv-ink">{p.symA} / {p.symB}</td>
                  <td className="px-2 py-1.5 font-sans text-[10px] text-nv-ink-muted">{p.sector}</td>
                  <td className="px-2 py-1.5 text-right">{p.correlation}</td>
                  <td className="px-2 py-1.5 text-right">{p.betaHedge}</td>
                  <td className={`px-2 py-1.5 text-right font-bold ${Math.abs(p.zScore) >= 2 ? 'text-amber-700 dark:text-amber-300' : ''}`}>{p.zScore > 0 ? '+' : ''}{p.zScore}σ</td>
                  <td className="px-2 py-1.5 text-right">{p.spreadPct > 0 ? '+' : ''}{p.spreadPct}%</td>
                  <td className="px-2 py-1.5 text-center">
                    <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold ${p.signal === 'LONG_A_SHORT_B' ? TONE_CLASSES.bull : TONE_CLASSES.bear}`}>
                      {p.signal.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <button type="button" onClick={() => void runBt(p.symA, p.symB)} className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold cursor-pointer">
                      Backtest
                    </button>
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
