import React, { useEffect, useState } from 'react';
import { Check, FileText, Loader2 } from 'lucide-react';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

interface VerdictCheckRow {
  id: string;
  label: string;
  tone: 'GREEN' | 'AMBER' | 'RED';
  value: string;
  detail: string;
}

interface StageHistoryEvent {
  dateIst: string;
  fromStage: string;
  toStage: string;
  close: number;
  retAfter21dPct: number | null;
}

interface VerdictPayload {
  ok: true;
  ticker: string;
  stage: string | null;
  rsRating: number;
  overallTone: 'BULLISH' | 'MIXED' | 'BEARISH';
  checks: VerdictCheckRow[];
  stageHistory: StageHistoryEvent[];
}

interface ResultSeasonalityPayload {
  ok: true;
  ticker: string;
  avgAbsMovePct: number | null;
  maxAbsGapPct: number | null;
  reactions?: Array<{
    dateIst: string;
    gapPct: number;
    t0Pct: number;
    t5Pct: number | null;
    absMovePct: number;
  }>;
  seasonality?: Array<{
    month: string;
    avgRetPct: number;
    avgRvPct: number | null;
    samples: number;
  }>;
}

export const StockNotesAndVerdictCard: React.FC<{ ticker: string }> = ({ ticker }) => {
  const storageKey = `vectoredge_stock_note_${ticker.toUpperCase()}`;
  const [note, setNote] = useState<string>('');
  const [savedFlag, setSavedFlag] = useState<boolean>(false);
  const [verdict, setVerdict] = useState<VerdictPayload | null>(null);
  const [results, setResults] = useState<ResultSeasonalityPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  useEffect(() => {
    try {
      setNote(window.localStorage.getItem(storageKey) ?? '');
    } catch {
      setNote('');
    }
    setSavedFlag(false);
  }, [storageKey]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([
      fetch(`/api/apex/stock-verdict?ticker=${encodeURIComponent(ticker)}`).then((r) => r.json()).catch(() => null),
      fetch(`/api/analytics/result-analysis?ticker=${encodeURIComponent(ticker)}`).then((r) => r.json()).catch(() => null),
    ]).then(([v, res]) => {
      if (!alive) return;
      if (v?.ok) setVerdict(v as VerdictPayload);
      else setVerdict(null);
      if (res?.ok) setResults(res as ResultSeasonalityPayload);
      else setResults(null);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [ticker]);

  const handleNoteChange = (val: string) => {
    setNote(val);
    setSavedFlag(false);
    try {
      window.localStorage.setItem(storageKey, val);
      setSavedFlag(true);
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div className="space-y-3">
      {/* Private Auto-Saving Stock Notes */}
      <div className="rounded-lg border border-nv-border bg-nv-canvas p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-nv-ink">
            <FileText className="w-3.5 h-3.5 text-indigo-500" />
            Private Notes ({ticker.toUpperCase()})
          </div>
          {savedFlag && (
            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[9.5px] font-mono ${TONE_CLASSES.bull}`}>
              <Check className="w-2.5 h-2.5" /> Saved
            </span>
          )}
        </div>
        <textarea
          rows={3}
          value={note}
          onChange={(e) => handleNoteChange(e.target.value)}
          placeholder="Trade thesis, key levels, invalidation trigger, or earnings observations (saved locally in browser)..."
          className="w-full rounded border border-nv-border bg-nv-surface px-2.5 py-1.5 text-xs text-nv-ink placeholder:text-nv-ink-subtle outline-none focus:border-indigo-500"
        />
      </div>

      {/* Inline 7-Row Verdict + Stage History & Result Seasonality */}
      <div className="rounded-lg border border-nv-border bg-nv-canvas p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-nv-ink">
            Traffic-Light Verdict, Stage History &amp; Earnings Seasonality
          </span>
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />}
        </div>

        {verdict && Array.isArray(verdict.checks) && verdict.checks.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10.5px] font-mono">
              <span className="font-bold text-nv-ink">{verdict.overallTone} · {verdict.stage ?? '—'} · RS {verdict.rsRating}</span>
              <span className="text-nv-ink-muted">
                {verdict.checks.filter((c) => c.tone === 'GREEN').length}G ·{' '}
                {verdict.checks.filter((c) => c.tone === 'RED').length}R
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10.5px]">
              {verdict.checks.map((r) => (
                <div key={r.id} className="rounded border border-nv-border bg-nv-surface px-2 py-1 flex items-center justify-between gap-2">
                  <span className="text-nv-ink-2 truncate">{r.label}</span>
                  <span
                    className={`px-1.5 py-0 rounded border font-mono text-[9.5px] font-bold shrink-0 ${
                      r.tone === 'GREEN' ? TONE_CLASSES.bull : r.tone === 'RED' ? TONE_CLASSES.bear : TONE_CLASSES.caution
                    }`}
                    title={r.detail}
                  >
                    {r.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {verdict && Array.isArray(verdict.stageHistory) && verdict.stageHistory.length > 0 && (
          <div className="text-[10.5px] font-mono space-y-1 pt-1 border-t border-nv-border/60">
            <div className="text-[10px] font-sans uppercase font-bold text-nv-ink-muted">Recent Stage Transitions</div>
            <div className="flex flex-wrap gap-1.5">
              {verdict.stageHistory.slice(0, 6).map((ev, i) => (
                <span key={`${ev.dateIst}_${i}`} className="px-2 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink-2">
                  {ev.dateIst.slice(5)}: {ev.fromStage}→{ev.toStage} (₹{Number(ev.close).toFixed(0)}
                  {ev.retAfter21dPct != null ? `, 21d ${ev.retAfter21dPct >= 0 ? '+' : ''}${ev.retAfter21dPct}%` : ''})
                </span>
              ))}
            </div>
          </div>
        )}

        {results && (results.avgAbsMovePct != null || (results.seasonality?.length ?? 0) > 0) && (
          <div className="text-[10.5px] font-mono pt-1 border-t border-nv-border/60 flex flex-wrap gap-2 text-nv-ink-2">
            <span className="font-sans uppercase font-bold text-[10px] text-nv-ink-muted">
              Earnings &amp; Vol ({results.reactions?.length ?? 0} events):
            </span>
            {results.avgAbsMovePct != null && <span>Avg |Move| {results.avgAbsMovePct}%</span>}
            {results.maxAbsGapPct != null && <span>Max |Gap| {results.maxAbsGapPct}%</span>}
            {results.seasonality && results.seasonality.length > 0 && (
              <span>Seasonality: {results.seasonality.length} mo</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
