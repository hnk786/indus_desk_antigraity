import React, { useEffect, useState } from 'react';
import { BRAND } from '../../../shared/brand';
import { CheckCircle2, Sparkles, TrendingUp, Layers, Database } from 'lucide-react';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

export type DensityMode = 'SIMPLE' | 'PRO';

interface ConfluenceRow {
  symbol: string;
  timeframe: string;
  tradeDateIst: string;
  side: 'LONG' | 'SHORT';
  altronSignal: string;
  hilegaSignal: string;
}

interface SetupSummaryStripProps {
  desk: 'ALTRON' | 'HILEGA';
  readyCount: number;
  bullCount: number;
  bearCount: number;
  dataStatusLabel: string;
  dataStatusTone?: 'bull' | 'caution' | 'neutral';
  density: DensityMode;
  onDensityChange: (next: DensityMode) => void;
  onSelectSymbol?: (symbol: string) => void;
}

export const SetupSummaryStrip: React.FC<SetupSummaryStripProps> = ({
  desk,
  readyCount,
  bullCount,
  bearCount,
  dataStatusLabel,
  dataStatusTone = 'neutral',
  density,
  onDensityChange,
  onSelectSymbol,
}) => {
  const [confluence, setConfluence] = useState<ConfluenceRow[]>([]);
  const [showConfluence, setShowConfluence] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch('/api/analytics/confluence?limit=12');
        const json = (await res.json()) as { ok?: boolean; rows?: ConfluenceRow[] };
        if (active && json.ok && Array.isArray(json.rows)) {
          setConfluence(json.rows);
        }
      } catch {
        // non-blocking
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const uniqueSymbols = Array.from(new Set(confluence.map((r) => r.symbol)));

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="rounded-xl border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-nv-ink-muted flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              Ready Now ({desk === 'ALTRON' ? BRAND.engines.orb.name : BRAND.engines.momentum.name})
            </div>
            <div className="text-sm font-bold text-nv-ink tabular-nums">
              {readyCount} setups
            </div>
            <div className="text-[10px] text-nv-ink-muted tabular-nums">
              <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                {bullCount} Buy
              </span>{' '}
              ·{' '}
              <span className="text-rose-700 dark:text-rose-300 font-semibold">
                {bearCount} Short
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowConfluence((v) => !v)}
          className="text-left rounded-xl border border-indigo-600/30 dark:border-indigo-400/40 bg-indigo-500/10 hover:bg-indigo-500/15 px-3 py-2 transition-colors cursor-pointer"
        >
          <div className="text-[10px] font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-200 flex items-center gap-1">
            <Layers className="w-3 h-3" />
            {BRAND.engines.orb.name} ∩ {BRAND.engines.momentum.name} Agree
          </div>
          <div className="text-sm font-bold text-nv-ink tabular-nums">
            {uniqueSymbols.length} stocks aligned
          </div>
          <div className="text-[10px] text-indigo-700/80 dark:text-indigo-200/80">
            {showConfluence ? 'Click to hide matches' : 'Click to view matches'}
          </div>
        </button>

        <div className="rounded-xl border border-nv-border bg-nv-surface px-3 py-2">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-nv-ink-muted flex items-center gap-1">
            <Database className="w-3 h-3 text-sky-600 dark:text-sky-400" />
            Data Feed
          </div>
          <div className="mt-0.5">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${TONE_CLASSES[dataStatusTone]}`}
            >
              <CheckCircle2 className="w-3 h-3" />
              {dataStatusLabel}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-nv-ink-muted flex items-center gap-1">
              <TrendingUp className="w-3 h-3 text-amber-600 dark:text-amber-400" />
              Table Density
            </div>
            <div className="text-[10px] text-nv-ink-muted">
              {density === 'SIMPLE' ? 'Clean 6-col scan' : 'All raw metrics'}
            </div>
          </div>
          <div className="inline-flex rounded-lg bg-nv-canvas border border-nv-border p-0.5 text-[10px] font-bold">
            <button
              type="button"
              onClick={() => onDensityChange('SIMPLE')}
              className={`px-2 py-1 rounded cursor-pointer ${
                density === 'SIMPLE'
                  ? 'bg-sky-600 dark:bg-sky-500 text-white dark:text-slate-950'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              Simple
            </button>
            <button
              type="button"
              onClick={() => onDensityChange('PRO')}
              className={`px-2 py-1 rounded cursor-pointer ${
                density === 'PRO'
                  ? 'bg-sky-600 dark:bg-sky-500 text-white dark:text-slate-950'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              Pro
            </button>
          </div>
        </div>
      </div>

      {showConfluence && (
        <div className="rounded-xl border border-indigo-600/30 dark:border-indigo-400/35 bg-indigo-500/5 px-3 py-2 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-bold text-indigo-700 dark:text-indigo-200 mr-1">
            Recent Dual-Engine Matches:
          </span>
          {uniqueSymbols.length === 0 ? (
            <span className="text-nv-ink-muted">
              Run “Rebuild {BRAND.engines.orb.name} + {BRAND.engines.momentum.name}” in Traffic &amp; DB to populate confluence matches.
            </span>
          ) : (
            uniqueSymbols.slice(0, 12).map((sym) => {
              const row = confluence.find((c) => c.symbol === sym);
              return (
                <button
                  key={sym}
                  type="button"
                  onClick={() => onSelectSymbol?.(sym)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-mono font-semibold cursor-pointer hover:opacity-85 ${
                    row?.side === 'SHORT' ? TONE_CLASSES.bear : TONE_CLASSES.bull
                  }`}
                >
                  {sym}
                  <span className="opacity-75 text-[9px]">
                    {row?.side === 'SHORT' ? 'SHORT' : 'LONG'} · {row?.timeframe}
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
