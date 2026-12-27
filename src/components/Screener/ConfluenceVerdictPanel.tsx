import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Search } from 'lucide-react';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

interface ConfluenceRow {
  ticker: string;
  sector: string;
  close: number;
  dayChgPct: number;
  stage: string | null;
  rsScore: number;
  rvol: number;
  from52wHighPct: number;
  bullScore: number;
  bearScore: number;
  bullScreens: string[];
  bearScreens: string[];
  warnings: string[];
}

interface MoneyFlowRow {
  ticker: string;
  sector: string;
  close: number;
  dayChgPct: number;
  inflowCr: number;
  outflowCr: number;
  netFlowCr: number;
  clv: number;
}

interface GamePlanPayload {
  ok: true;
  asOfDateIst: string | null;
  gamePlan: {
    latestRegime: string;
    guidance: string;
    swingScore: number;
    swingRead: string;
    pctAbove50: number;
    pctAbove200: number;
    top3Sectors: Array<{ sector: string; avg5dPct: number }>;
    bot3Sectors: Array<{ sector: string; avg5dPct: number }>;
    auditDays: Array<{ dateIst: string; callRegime: string; indexRetPct: number; dayRangePct: number; matched: boolean }>;
    auditMatchPct: number;
  };
  bullishConfluence: ConfluenceRow[];
  bearishConfluence: ConfluenceRow[];
  moneyFlowTopInflow: MoneyFlowRow[];
  moneyFlowTopOutflow: MoneyFlowRow[];
}

interface StockVerdictPayload {
  ok: true;
  ticker: string;
  close: number;
  stage: string | null;
  rsRating: number;
  overallTone: 'BULLISH' | 'MIXED' | 'BEARISH';
  checks: Array<{ id: string; label: string; tone: 'GREEN' | 'AMBER' | 'RED'; value: string; detail: string }>;
  stageHistory: Array<{ dateIst: string; fromStage: string; toStage: string; close: number; retAfter21dPct: number | null }>;
}

interface Props {
  onInspectStock?: (ticker: string) => void;
}

export const ConfluenceVerdictPanel: React.FC<Props> = ({ onInspectStock }) => {
  const [minScore, setMinScore] = useState(4);
  const [side, setSide] = useState<'BULL' | 'BEAR'>('BULL');
  const [data, setData] = useState<GamePlanPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [verdictSym, setVerdictSym] = useState('RELIANCE');
  const [verdict, setVerdict] = useState<StockVerdictPayload | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const json = await (await fetch(`/api/apex/confluence-gameplan?minScore=${minScore}`)).json();
      if (json.ok) setData(json);
    } finally {
      setLoading(false);
    }
  }, [minScore]);

  const loadVerdict = useCallback(async (sym: string) => {
    const clean = sym.trim().toUpperCase();
    if (!clean) return;
    const res = await fetch(`/api/apex/stock-verdict?ticker=${encodeURIComponent(clean)}`);
    if (res.ok) {
      const j = await res.json();
      if (j.ok) setVerdict(j);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadVerdict('RELIANCE');
  }, [load, loadVerdict]);

  const gp = data?.gamePlan;
  const list = side === 'BULL' ? data?.bullishConfluence ?? [] : data?.bearishConfluence ?? [];

  return (
    <div className="space-y-3 text-xs">
      {/* Today's Game Plan + 12-day Self-Audit */}
      {gp && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-bold text-nv-ink-muted">Today&apos;s Game Plan</span>
              <button type="button" onClick={() => void load()} className="p-1 rounded border border-nv-border cursor-pointer">
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <div className="text-base font-mono font-bold text-nv-ink">{gp.latestRegime}</div>
            <div className="text-[11px] text-nv-ink-2">{gp.guidance}</div>
            <div className="pt-1 flex flex-wrap gap-1.5 font-mono text-[10px]">
              <span className={`px-1.5 py-0.5 rounded border font-bold ${gp.swingRead === 'FAVOURABLE' ? TONE_CLASSES.bull : gp.swingRead === 'WEAK' ? TONE_CLASSES.bear : TONE_CLASSES.caution}`}>
                Swing: {gp.swingRead} ({gp.swingScore})
              </span>
              <span className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas">&gt;50D: {gp.pctAbove50}%</span>
              <span className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas">&gt;200D: {gp.pctAbove200}%</span>
            </div>
          </div>

          <div className="lg:col-span-2 rounded-xl border border-nv-border bg-nv-surface p-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] uppercase font-bold text-nv-ink-muted">Regime Call Self-Audit (Last {gp.auditDays.length} Sessions)</span>
              <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300">{gp.auditMatchPct}% Matched</span>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 font-mono text-[10px]">
              {gp.auditDays.map((d) => (
                <div key={d.dateIst} className={`rounded border p-1.5 ${d.matched ? 'border-emerald-500/35 bg-emerald-500/10' : 'border-rose-500/35 bg-rose-500/10'}`}>
                  <div className="text-[9px] text-nv-ink-muted">{d.dateIst.slice(5)}</div>
                  <div className="font-bold text-nv-ink truncate">{d.callRegime.replace('_', ' ')}</div>
                  <div className={d.indexRetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>
                    {d.indexRetPct >= 0 ? '+' : ''}{d.indexRetPct}%
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 7-Row Traffic-Light Stock Verdict */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-nv-ink">7-Row Traffic-Light Stock Verdict</div>
          <div className="flex items-center gap-1.5">
            <div className="relative">
              <Search className="w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 text-nv-ink-muted" />
              <input
                value={verdictSym}
                onChange={(e) => setVerdictSym(e.target.value.toUpperCase())}
                onKeyDown={(e) => e.key === 'Enter' && void loadVerdict(verdictSym)}
                placeholder="Ticker"
                className="pl-6 pr-2 py-1 w-28 rounded border border-nv-border bg-nv-canvas font-mono text-[11px]"
              />
            </div>
            <button type="button" onClick={() => void loadVerdict(verdictSym)} className="px-2.5 py-1 rounded bg-indigo-600 text-white font-bold cursor-pointer">Check</button>
          </div>
        </div>
        {verdict && (
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-2">
            <div className="lg:col-span-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
              {verdict.checks.map((c) => (
                <div
                  key={c.id}
                  className={`rounded-lg border p-2 ${
                    c.tone === 'GREEN'
                      ? 'border-emerald-500/35 bg-emerald-500/10'
                      : c.tone === 'RED'
                      ? 'border-rose-500/35 bg-rose-500/10'
                      : 'border-amber-500/35 bg-amber-500/10'
                  }`}
                >
                  <div className="text-[10px] text-nv-ink-muted font-bold">{c.label}</div>
                  <div className="font-mono font-bold text-nv-ink">{c.value}</div>
                  <div className="text-[9.5px] text-nv-ink-2">{c.detail}</div>
                </div>
              ))}
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-canvas p-2">
              <div className="text-[10px] uppercase font-bold text-nv-ink-muted mb-1">Stage Transitions ({verdict.ticker})</div>
              <div className="space-y-1 font-mono text-[10px] max-h-36 overflow-y-auto">
                {verdict.stageHistory.length === 0 ? (
                  <div className="text-nv-ink-muted">No recent transitions.</div>
                ) : verdict.stageHistory.slice(0, 6).map((h, i) => (
                  <div key={i} className="flex items-center justify-between border-b border-nv-border/40 pb-0.5">
                    <span>{h.dateIst.slice(5)}: {h.fromStage.replace('STAGE_', 'S')}→{h.toStage.replace('STAGE_', 'S')}</span>
                    <span className={h.retAfter21dPct != null && h.retAfter21dPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>
                      {h.retAfter21dPct != null ? `${h.retAfter21dPct > 0 ? '+' : ''}${h.retAfter21dPct}%` : '—'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Confluence List + Money Flow */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="lg:col-span-2 rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold text-nv-ink">Confluence List (8 Independent Screens)</div>
            <div className="flex items-center gap-1.5 font-mono text-[10.5px]">
              <button type="button" onClick={() => setSide('BULL')} className={`px-2 py-0.5 rounded border font-bold cursor-pointer ${side === 'BULL' ? TONE_CLASSES.bull : 'border-nv-border bg-nv-canvas'}`}>
                Bullish ({data?.bullishConfluence.length ?? 0})
              </button>
              <button type="button" onClick={() => setSide('BEAR')} className={`px-2 py-0.5 rounded border font-bold cursor-pointer ${side === 'BEAR' ? TONE_CLASSES.bear : 'border-nv-border bg-nv-canvas'}`}>
                Bearish ({data?.bearishConfluence.length ?? 0})
              </button>
              <select value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas">
                <option value={3}>≥3 / 8</option>
                <option value={4}>≥4 / 8</option>
                <option value={5}>≥5 / 8</option>
                <option value={6}>≥6 / 8</option>
              </select>
            </div>
          </div>
          {loading && !data ? (
            <div className="p-6 text-center text-nv-ink-muted flex justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading...</div>
          ) : (
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left border-collapse font-mono text-[11px]">
                <thead className="sticky top-0 bg-nv-canvas text-[10px] uppercase text-nv-ink-muted">
                  <tr className="border-b border-nv-border">
                    <th className="px-2 py-1.5">Stock</th>
                    <th className="px-2 py-1.5 text-right">Close</th>
                    <th className="px-2 py-1.5 text-center">Score</th>
                    <th className="px-2 py-1.5">Agreed Screens &amp; Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.ticker} className="border-b border-nv-border/50 hover:bg-nv-canvas/50">
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setVerdictSym(r.ticker);
                            void loadVerdict(r.ticker);
                            onInspectStock?.(r.ticker);
                          }}
                          className="font-bold text-nv-ink hover:underline cursor-pointer"
                        >
                          {r.ticker}
                        </button>
                      </td>
                      <td className="px-2 py-1.5 text-right">₹{r.close}</td>
                      <td className="px-2 py-1.5 text-center">
                        <span className={`px-1.5 py-0.5 rounded border font-bold ${side === 'BULL' ? TONE_CLASSES.bull : TONE_CLASSES.bear}`}>
                          {side === 'BULL' ? r.bullScore : r.bearScore}/8
                        </span>
                      </td>
                      <td className="px-2 py-1.5 font-sans text-[10px] text-nv-ink-2">
                        {(side === 'BULL' ? r.bullScreens : r.bearScreens).join(' · ')}
                        {r.warnings.length > 0 && <span className="ml-1.5 text-rose-700 dark:text-rose-300 font-bold">[{r.warnings.join(', ')}]</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink">Money Flow (CLV × Close × Vol, ₹ Cr)</div>
          <div className="text-[10px] uppercase font-bold text-emerald-700 dark:text-emerald-300">Top Net Inflows</div>
          <div className="space-y-1 font-mono text-[10.5px]">
            {(data?.moneyFlowTopInflow ?? []).slice(0, 7).map((r) => (
              <div key={r.ticker} className="flex items-center justify-between border-b border-nv-border/40 pb-0.5">
                <button type="button" onClick={() => onInspectStock?.(r.ticker)} className="font-bold text-nv-ink hover:underline cursor-pointer">{r.ticker}</button>
                <span className="text-emerald-700 dark:text-emerald-300">+₹{r.netFlowCr.toFixed(1)} Cr</span>
              </div>
            ))}
          </div>
          <div className="text-[10px] uppercase font-bold text-rose-700 dark:text-rose-300 pt-1">Top Net Outflows</div>
          <div className="space-y-1 font-mono text-[10.5px]">
            {(data?.moneyFlowTopOutflow ?? []).slice(0, 7).map((r) => (
              <div key={r.ticker} className="flex items-center justify-between border-b border-nv-border/40 pb-0.5">
                <button type="button" onClick={() => onInspectStock?.(r.ticker)} className="font-bold text-nv-ink hover:underline cursor-pointer">{r.ticker}</button>
                <span className="text-rose-700 dark:text-rose-300">₹{r.netFlowCr.toFixed(1)} Cr</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
