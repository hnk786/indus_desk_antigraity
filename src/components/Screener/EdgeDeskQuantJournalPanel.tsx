import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Lightbulb,
  Loader2,
  Search,
  TrendingUp,
} from 'lucide-react';
import type {
  EdgeDeskQuantJournalPayload,
  SlExitSplitPreset,
} from '../../../server/services/apexDeskService';
import type {
  AttributionRow,
  EquityPoint,
} from '../../../server/engines/apexQuantJournalEngine';
import { normalizeSessionCutoff, SESSION_CUTOFF_OPTIONS, type SessionCutoff } from '../../../shared/sessionWindow';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';
import {
  compareNullable,
  SortableTh,
  toggleSort,
  type SortDir,
  type SortState,
} from '../ui/SortableTh';

interface EdgeDeskQuantJournalPanelProps {
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string, preset?: string) => void;
}

type MatrixTab = 'GRADE' | 'CONFLUENCE' | 'STARS' | 'SECTOR' | 'SIDE' | 'SESSION';
type AttrSortKey = 'bucket' | 'trades' | 'winRatePct' | 'avgNetPct' | 'profitFactor' | 'hardSlRatePct' | 'avgMfePct';

const MATRIX_TABS: Array<{ id: MatrixTab; label: string }> = [
  { id: 'GRADE', label: 'Grade' },
  { id: 'CONFLUENCE', label: 'Confluence' },
  { id: 'STARS', label: 'Stars' },
  { id: 'SECTOR', label: 'Sector' },
  { id: 'SIDE', label: 'Side' },
  { id: 'SESSION', label: 'Session' },
];

const EXIT_REASON_STYLE: Record<string, string> = {
  T3_COMPLETE: TONE_CLASSES.bull,
  T1_LOCK: TONE_CLASSES.tailwind,
  BE_STOP: TONE_CLASSES.neutral,
  HARD_SL: TONE_CLASSES.bear,
  EOD_MARK: TONE_CLASSES.caution,
};

const EquityDrawdownChart: React.FC<{ points: EquityPoint[] }> = ({ points }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (points.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-nv-ink-muted">
        No daily equity points match the current filters.
      </div>
    );
  }

  const w = 900;
  const h = 190;
  const padL = 48;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const vals = points.map((p) => p.cumEquityPct);
  const dds = points.map((p) => -Math.abs(p.drawdownPct));
  const minVal = Math.min(0, ...vals, ...dds);
  const maxVal = Math.max(1, ...vals);
  const span = maxVal - minVal || 1;

  const xOf = (i: number) =>
    points.length === 1 ? padL + innerW / 2 : padL + (i / (points.length - 1)) * innerW;
  const yOf = (v: number) => padT + ((maxVal - v) / span) * innerH;
  const zeroY = yOf(0);

  const eqLine = points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.cumEquityPct).toFixed(1)}`).join(' ');
  const ddArea = [
    `${xOf(0).toFixed(1)},${zeroY.toFixed(1)}`,
    ...points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(-Math.abs(p.drawdownPct)).toFixed(1)}`),
    `${xOf(points.length - 1).toFixed(1)},${zeroY.toFixed(1)}`,
  ].join(' ');
  const eqArea = [
    `${xOf(0).toFixed(1)},${zeroY.toFixed(1)}`,
    ...points.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.cumEquityPct).toFixed(1)}`),
    `${xOf(points.length - 1).toFixed(1)},${zeroY.toFixed(1)}`,
  ].join(' ');

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const last = points[points.length - 1];

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-bold">
            <span className="w-2.5 h-0.5 bg-emerald-500 inline-block" /> Cum. Equity %
          </span>
          <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
            <span className="w-2.5 h-2 bg-rose-500/30 border border-rose-500/50 inline-block" /> Drawdown %
          </span>
        </div>
        {hovered ? (
          <span className="text-nv-ink font-semibold">
            {hovered.dateIst} · {hovered.trades}tr · Day{' '}
            <span className={hovered.dayNetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>
              {hovered.dayNetPct >= 0 ? '+' : ''}{hovered.dayNetPct.toFixed(2)}%
            </span>{' '}
            · Equity{' '}
            <span className={hovered.cumEquityPct >= 0 ? 'text-sky-700 dark:text-sky-300' : 'text-rose-700 dark:text-rose-300'}>
              {hovered.cumEquityPct >= 0 ? '+' : ''}{hovered.cumEquityPct.toFixed(2)}%
            </span>{' '}
            · DD -{hovered.drawdownPct.toFixed(2)}%
          </span>
        ) : (
          <span className="text-nv-ink-muted">
            Latest ({last.dateIst}): {last.cumEquityPct >= 0 ? '+' : ''}{last.cumEquityPct.toFixed(2)}% · Hover curve for daily breakdown
          </span>
        )}
      </div>
      <div className="w-full overflow-x-auto">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-48 select-none">
          <line x1={padL} y1={zeroY} x2={w - padR} y2={zeroY} className="stroke-slate-400/50" strokeDasharray="4 4" />
          <text x={padL - 6} y={yOf(maxVal) + 4} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
            {maxVal >= 0 ? '+' : ''}{maxVal.toFixed(0)}%
          </text>
          <text x={padL - 6} y={zeroY + 4} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
            0%
          </text>
          {minVal < -1 && (
            <text x={padL - 6} y={yOf(minVal) + 3} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
              {minVal.toFixed(0)}%
            </text>
          )}
          <polygon points={ddArea} className="fill-rose-500/20" />
          <polygon points={eqArea} className="fill-emerald-500/12" />
          <polyline fill="none" points={eqLine} className="stroke-emerald-600 dark:stroke-emerald-400" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
          {points.map((p, i) => {
            const x = xOf(i);
            const y = yOf(p.cumEquityPct);
            const active = hoverIdx === i;
            return (
              <g key={p.dateIst} onMouseEnter={() => setHoverIdx(i)} onMouseLeave={() => setHoverIdx(null)}>
                <rect x={x - 10} y={padT} width={20} height={innerH} fill="transparent" />
                <circle
                  cx={x}
                  cy={y}
                  r={active ? 4.5 : 2.5}
                  className={p.dayNetPct >= 0 ? 'fill-emerald-600 dark:fill-emerald-400' : 'fill-rose-600 dark:fill-rose-400'}
                />
                {(i === 0 || i === points.length - 1 || i === Math.floor(points.length / 2)) && (
                  <text x={x} y={h - 6} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">
                    {p.dateIst.slice(5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

export const EdgeDeskQuantJournalPanel: React.FC<EdgeDeskQuantJournalPanelProps> = ({
  onInspectStock,
  onOpenChart,
}) => {
  const [slPct, setSlPct] = useState<number>(20);
  const [costPct, setCostPct] = useState<number>(1.2);
  const [exitSplit, setExitSplit] = useState<SlExitSplitPreset>('EVEN_THIRDS');
  const [gradeFilter, setGradeFilter] = useState<'ALL' | 'APP' | 'AP_PLUS'>('ALL');
  const [orbOnly, setOrbOnly] = useState<boolean>(false);
  const [regimeOnly, setRegimeOnly] = useState<boolean>(false);
  const [side, setSide] = useState<'ALL' | 'LONG' | 'SHORT'>('ALL');
  const [cutoff, setCutoff] = useState<SessionCutoff>('ALL');
  const [sector, setSector] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [matrixTab, setMatrixTab] = useState<MatrixTab>('GRADE');
  const [attrSort, setAttrSort] = useState<SortState<AttrSortKey> | null>(null);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<EdgeDeskQuantJournalPayload | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        slPct: String(slPct),
        costPct: String(costPct),
        exitSplit,
        gradeFilter,
        orbOnly: String(orbOnly),
        regimeOnly: String(regimeOnly),
        side,
        cutoff,
        sector,
        search,
      });
      const res = await fetch(`/api/apex/quant-journal?${qs.toString()}`);
      const json = await res.json();
      if (!json.ok) {
        setError(json.error || 'Failed to load Quant Journal.');
      } else {
        setData(json);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error loading Quant Journal.');
    } finally {
      setLoading(false);
    }
  }, [slPct, costPct, exitSplit, gradeFilter, orbOnly, regimeOnly, side, cutoff, sector, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const onSortAttr = useCallback((key: AttrSortKey, defaultDir: SortDir = 'desc') => {
    setAttrSort((prev) => toggleSort(prev, key, defaultDir));
  }, []);

  const matrixRows: AttributionRow[] = useMemo(() => {
    const raw = data?.matrices?.[matrixTab] ?? [];
    if (!attrSort) return raw;
    return [...raw].sort((a, b) => compareNullable(a[attrSort.key], b[attrSort.key], attrSort.dir));
  }, [data, matrixTab, attrSort]);

  const exportCsv = () => {
    if (!data) return;
    const headers = [
      'Date', 'TimeIST', 'Ticker', 'Sector', 'Side', 'Grade', 'ApexScore', 'Stars',
      'OrbConfluence', 'RegimeAligned', 'EntryPx', 'ExitPx', 'ExitReason',
      'NetPct', 'MfePct', 'MaePct', 'RMultiple',
    ];
    const rows = data.daily.flatMap((d) =>
      d.tradeDetails.map((t) =>
        [
          t.entryDateIst, t.entryTimeIst, t.ticker, `"${t.sector}"`, t.side, t.grade, t.apexScore, t.stars,
          t.orbConfluence ? 1 : 0, t.regimeAligned === null ? '' : t.regimeAligned ? 1 : 0,
          t.entryPx, t.exitPx, t.exitReason, t.netPct, t.mfePct, t.maePct, t.rMultiple,
        ].join(',')
      )
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vectoredge_quant_journal_sl${slPct}_c${costPct}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const s = data?.summary;

  return (
    <div className="space-y-3 text-xs">
      {/* Stress & Filter Bar */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span className="font-bold text-sm text-nv-ink">Edge Desk Quant Journal</span>
            <span className="px-2 py-0.5 rounded border border-emerald-600/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono font-bold">
              Chronological SL-Before-T1
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[10.5px] text-nv-ink-muted">
            {data && (
              <span>
                {data.filteredCount}/{data.totalEvaluated} trades · {data.elapsedMs}ms
              </span>
            )}
            <button
              type="button"
              onClick={exportCsv}
              disabled={!data || data.filteredCount === 0}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink cursor-pointer disabled:opacity-40"
            >
              <Download className="w-3 h-3" /> CSV
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="w-3 h-3 text-nv-ink-subtle absolute left-2 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ticker..."
              className="pl-6 pr-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink w-28"
            />
          </div>

          <span className="text-[10px] uppercase font-bold text-nv-ink-muted ml-1">SL:</span>
          {[12, 15, 20, 25].map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setSlPct(v)}
              className={`px-2 py-1 rounded border font-mono font-bold cursor-pointer ${
                slPct === v
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-nv-border bg-nv-canvas text-nv-ink-2'
              }`}
            >
              -{v}%
            </button>
          ))}

          <span className="text-[10px] uppercase font-bold text-nv-ink-muted ml-1">Cost:</span>
          {[0.5, 1.0, 1.2, 1.5].map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCostPct(c)}
              className={`px-2 py-1 rounded border font-mono font-bold cursor-pointer ${
                costPct === c
                  ? 'border-amber-600 bg-amber-500/20 text-amber-800 dark:text-amber-200'
                  : 'border-nv-border bg-nv-canvas text-nv-ink-2'
              }`}
            >
              {c.toFixed(1)}%
            </button>
          ))}

          <select
            aria-label="Exit split preset"
            value={exitSplit}
            onChange={(e) => setExitSplit(e.target.value as SlExitSplitPreset)}
            className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
          >
            <option value="EVEN_THIRDS">33/33/34%</option>
            <option value="FRONT_LOADED">50/30/20%</option>
            <option value="TWO_STEP">50/50/0%</option>
            <option value="ALL_AT_T1">100% @ T1</option>
          </select>

          {(['ALL', 'APP', 'AP_PLUS'] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGradeFilter(g)}
              className={`px-2 py-1 rounded border font-mono font-bold cursor-pointer ${
                gradeFilter === g
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-nv-border bg-nv-canvas text-nv-ink-2'
              }`}
            >
              {g === 'ALL' ? 'All Grades' : g === 'APP' ? 'A++ Only' : 'A+ & A++'}
            </button>
          ))}

          <button
            type="button"
            onClick={() => setOrbOnly((v) => !v)}
            className={`px-2 py-1 rounded border font-bold cursor-pointer ${
              orbOnly
                ? 'border-sky-600 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                : 'border-nv-border bg-nv-canvas text-nv-ink-2'
            }`}
          >
            ORB ✓ Only
          </button>
          <button
            type="button"
            onClick={() => setRegimeOnly((v) => !v)}
            className={`px-2 py-1 rounded border font-bold cursor-pointer ${
              regimeOnly
                ? 'border-emerald-600 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'border-nv-border bg-nv-canvas text-nv-ink-2'
            }`}
          >
            Regime ✓
          </button>

          <select
            aria-label="Side filter"
            value={side}
            onChange={(e) => setSide(e.target.value as 'ALL' | 'LONG' | 'SHORT')}
            className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
          >
            <option value="ALL">Both Sides</option>
            <option value="LONG">LONG / CE</option>
            <option value="SHORT">SHORT / PE</option>
          </select>

          <select
            aria-label="Cutoff filter"
            value={cutoff}
            onChange={(e) => setCutoff(normalizeSessionCutoff(e.target.value))}
            className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
          >
            {SESSION_CUTOFF_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.value === 'ALL' ? 'All Times' : `< ${o.value} IST`}
              </option>
            ))}
          </select>

          {data && data.sectors.length > 0 && (
            <select
              aria-label="Sector filter"
              value={sector}
              onChange={(e) => setSector(e.target.value)}
              className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            >
              <option value="ALL">All Sectors</option>
              {data.sectors.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-600/40 bg-rose-500/10 px-3 py-2 text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="rounded-xl border border-nv-border bg-nv-surface p-10 text-center text-nv-ink-muted flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
          Replaying chronological 15m option bars...
        </div>
      ) : data && s ? (
        <>
          {/* 8-Card Primary Quant Scorecard + 4-Card Secondary Row */}
          <div className="space-y-2 tabular-nums">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Trades / Days</div>
                <div className="text-base font-mono font-bold text-nv-ink">
                  {s.totalTrades} <span className="text-[10px] font-normal text-nv-ink-muted">({s.tradingDays}d)</span>
                </div>
                <div className="text-[10px] text-nv-ink-muted">{s.wins}W / {s.losses}L</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Real Win %</div>
                <div className={`text-base font-mono font-bold ${s.winRatePct >= 60 ? 'text-emerald-700 dark:text-emerald-300' : 'text-nv-ink'}`}>
                  {s.winRatePct.toFixed(1)}%
                </div>
                <div className="text-[10px] text-nv-ink-muted">Touch: {s.touch10Pct.toFixed(1)}%</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Profit Factor</div>
                <div className={`text-base font-mono font-bold ${s.profitFactor >= 1.5 ? 'text-emerald-700 dark:text-emerald-300' : s.profitFactor < 1 ? 'text-rose-700 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'}`}>
                  {s.profitFactor.toFixed(2)}
                </div>
                <div className="text-[10px] text-nv-ink-muted">Payoff {s.payoffRatio.toFixed(2)}x</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Expectancy</div>
                <div className={`text-base font-mono font-bold ${s.expectancyPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                  {s.expectancyPct >= 0 ? '+' : ''}{s.expectancyPct.toFixed(2)}%
                </div>
                <div className="text-[10px] text-nv-ink-muted">Avg {s.expectancyR >= 0 ? '+' : ''}{s.expectancyR}R</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Sharpe / Sortino</div>
                <div className="text-base font-mono font-bold text-sky-700 dark:text-sky-300">
                  {s.sharpeRatio.toFixed(1)} / {s.sortinoRatio.toFixed(1)}
                </div>
                <div className="text-[10px] text-nv-ink-muted">Annualized</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Calmar / Max DD</div>
                <div className="text-base font-mono font-bold text-nv-ink">
                  {s.calmarRatio.toFixed(1)} / <span className="text-rose-700 dark:text-rose-300">-{s.maxDrawdownPct.toFixed(0)}%</span>
                </div>
                <div className="text-[10px] text-nv-ink-muted">Peak-to-trough</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Compounded</div>
                <div className={`text-base font-mono font-bold ${s.totalCompoundedPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                  {s.totalCompoundedPct >= 0 ? '+' : ''}{s.totalCompoundedPct.toFixed(1)}%
                </div>
                <div className="text-[10px] text-nv-ink-muted">10% wt / trade</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Streaks (W/L)</div>
                <div className="text-base font-mono font-bold text-nv-ink">
                  <span className="text-emerald-700 dark:text-emerald-300">{s.maxWinStreak}W</span> /{' '}
                  <span className="text-rose-700 dark:text-rose-300">{s.maxLossStreak}L</span>
                </div>
                <div className="text-[10px] text-nv-ink-muted">Max consec.</div>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 font-mono text-[11px]">
              <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-1.5 flex items-center justify-between">
                <span className="text-nv-ink-muted">MFE Capture</span>
                <span className="font-bold text-sky-700 dark:text-sky-300">{s.mfeCapturePct.toFixed(1)}%</span>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-1.5 flex items-center justify-between">
                <span className="text-nv-ink-muted">Avg MFE / MAE</span>
                <span className="font-bold text-nv-ink">
                  <span className="text-emerald-700 dark:text-emerald-300">+{s.avgMfePct}%</span> /{' '}
                  <span className="text-rose-700 dark:text-rose-300">{s.avgMaePct}%</span>
                </span>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-1.5 flex items-center justify-between">
                <span className="text-nv-ink-muted">Total Net Sum</span>
                <span className={`font-bold ${s.totalNetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                  {s.totalNetPct >= 0 ? '+' : ''}{s.totalNetPct.toFixed(1)}%
                </span>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-1.5 flex items-center justify-between">
                <span className="text-nv-ink-muted">Hard SL Hit %</span>
                <span className={`font-bold ${s.hardSlRatePct >= 30 ? 'text-rose-700 dark:text-rose-300' : 'text-nv-ink'}`}>
                  {s.hardSlRatePct.toFixed(1)}%
                </span>
              </div>
            </div>
          </div>

          {/* Equity Curve & Drawdown */}
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-nv-ink">
              <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Cumulative Equity &amp; Underwater Drawdown Curve
            </div>
            <EquityDrawdownChart points={data.equityCurve} />
          </div>

          {/* Automated Insights Strip */}
          {data.insights.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {data.insights.map((ins, i) => (
                <div
                  key={`${ins.title}_${i}`}
                  className={`rounded-lg border p-2.5 text-[11px] ${
                    ins.tone === 'positive'
                      ? 'border-emerald-600/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                      : ins.tone === 'warning'
                      ? 'border-amber-600/35 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                      : 'border-nv-border bg-nv-surface text-nv-ink-2'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold mb-0.5">
                    <Lightbulb className="w-3.5 h-3.5 shrink-0" />
                    {ins.title}
                  </div>
                  <div className="opacity-90">{ins.detail}</div>
                </div>
              ))}
            </div>
          )}

          {/* 15m Time-of-Day Heatmap */}
          {data.timeOfDay.length > 0 && (
            <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-nv-ink">
                  <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  15-Minute Time-of-Day Heatmap (IST Slots)
                </div>
                <span className="text-[10px] font-mono text-nv-ink-muted">
                  Golden Hour (≥60% WR &amp; +Net) · Chop Zone (&lt;40% WR or negative expectancy)
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
                {data.timeOfDay.map((slot) => (
                  <div
                    key={slot.slot15mIst}
                    className={`rounded-lg border p-2 font-mono text-[10.5px] tabular-nums ${
                      slot.tag === 'GOLDEN_HOUR'
                        ? 'border-emerald-600/40 bg-emerald-500/10'
                        : slot.tag === 'CHOP_ZONE'
                        ? 'border-rose-600/35 bg-rose-500/10'
                        : 'border-nv-border bg-nv-canvas'
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold text-nv-ink">
                      <span>{slot.slot15mIst}</span>
                      <span className="text-[9.5px] text-nv-ink-muted">{slot.trades}t</span>
                    </div>
                    <div className={`font-bold mt-0.5 ${slot.avgNetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                      {slot.winRatePct.toFixed(0)}% · {slot.avgNetPct >= 0 ? '+' : ''}{slot.avgNetPct.toFixed(1)}%
                    </div>
                    <div className="text-[9.5px] text-nv-ink-muted">
                      PF {slot.profitFactor} · SL {slot.hardSlRatePct}%
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6-Dimension Edge Attribution Matrix */}
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-nv-ink">Edge Attribution Matrix</div>
              <div className="inline-flex flex-wrap rounded-lg bg-nv-canvas border border-nv-border p-0.5 text-[10.5px]">
                {MATRIX_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setMatrixTab(t.id)}
                    className={`px-2.5 py-1 rounded font-semibold cursor-pointer ${
                      matrixTab === t.id
                        ? 'bg-indigo-600 dark:bg-indigo-500 text-white font-bold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse tabular-nums">
                <thead className="bg-nv-canvas border-b border-nv-border text-[10px]">
                  <tr>
                    <SortableTh label={matrixTab} sortKey="bucket" sort={attrSort} onSort={onSortAttr} defaultDir="asc" className="px-3" />
                    <SortableTh label="Trades" sortKey="trades" sort={attrSort} onSort={onSortAttr} align="right" />
                    <SortableTh label="Real WR%" sortKey="winRatePct" sort={attrSort} onSort={onSortAttr} align="right" />
                    <SortableTh label="Avg Net%" sortKey="avgNetPct" sort={attrSort} onSort={onSortAttr} align="right" />
                    <SortableTh label="PF" sortKey="profitFactor" sort={attrSort} onSort={onSortAttr} align="right" />
                    <SortableTh label="Hard SL%" sortKey="hardSlRatePct" sort={attrSort} onSort={onSortAttr} align="right" />
                    <SortableTh label="Avg MFE%" sortKey="avgMfePct" sort={attrSort} onSort={onSortAttr} align="right" className="px-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/50 font-mono text-[11px]">
                  {matrixRows.map((row) => (
                    <tr key={row.bucket} className="hover:bg-nv-canvas/60">
                      <td className="px-3 py-1.5 font-sans font-semibold text-nv-ink">{row.bucket}</td>
                      <td className="px-2 py-1.5 text-right text-nv-ink-2">{row.trades}</td>
                      <td className="px-2 py-1.5 text-right font-bold text-nv-ink">{row.winRatePct.toFixed(1)}%</td>
                      <td className={`px-2 py-1.5 text-right font-bold ${row.avgNetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                        {row.avgNetPct >= 0 ? '+' : ''}{row.avgNetPct.toFixed(2)}%
                      </td>
                      <td className="px-2 py-1.5 text-right text-nv-ink-2">{row.profitFactor.toFixed(2)}</td>
                      <td className={`px-2 py-1.5 text-right ${row.hardSlRatePct >= 30 ? 'text-rose-700 dark:text-rose-300 font-bold' : 'text-nv-ink-muted'}`}>
                        {row.hardSlRatePct.toFixed(1)}%
                      </td>
                      <td className="px-3 py-1.5 text-right text-emerald-700 dark:text-emerald-300">+{row.avgMfePct.toFixed(1)}%</td>
                    </tr>
                  ))}
                  {matrixRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-4 text-center text-nv-ink-muted font-sans">
                        No trades match this slice.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Day-by-Day Expandable Trade Log */}
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <div className="px-3 py-2 border-b border-nv-border font-bold text-nv-ink">
              Day-by-Day Performance &amp; Expandable Trade Log ({data.daily.length} trading days)
            </div>
            <table className="w-full text-left border-collapse tabular-nums">
              <thead className="bg-nv-canvas border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
                <tr>
                  <th className="px-3 py-2">Date (IST)</th>
                  <th className="px-2 py-2 text-center">Trades</th>
                  <th className="px-2 py-2 text-right">Real WR%</th>
                  <th className="px-2 py-2 text-center">A++ / ORB✓</th>
                  <th className="px-2 py-2 text-right">Day Net%</th>
                  <th className="px-3 py-2 text-right">Cum. Equity%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50 font-mono text-[11px]">
                {data.daily.map((d) => {
                  const isOpen = expandedDate === d.dateIst;
                  return (
                    <React.Fragment key={d.dateIst}>
                      <tr
                        onClick={() => setExpandedDate(isOpen ? null : d.dateIst)}
                        className="hover:bg-nv-canvas/60 cursor-pointer"
                      >
                        <td className="px-3 py-2 font-bold text-nv-ink flex items-center gap-1.5">
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-indigo-500" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-nv-ink-muted" />
                          )}
                          {d.dateIst}
                        </td>
                        <td className="px-2 py-2 text-center">{d.trades} ({d.wins}W)</td>
                        <td className="px-2 py-2 text-right font-bold">{d.winRatePct.toFixed(1)}%</td>
                        <td className="px-2 py-2 text-center text-nv-ink-2">
                          {d.apexPlusPlusCount} / {d.orbCount}
                        </td>
                        <td className={`px-2 py-2 text-right font-bold ${d.dayNetPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                          {d.dayNetPct >= 0 ? '+' : ''}{d.dayNetPct.toFixed(2)}%
                        </td>
                        <td className={`px-3 py-2 text-right font-bold ${d.cumulativeEquityPct >= 0 ? 'text-sky-700 dark:text-sky-300' : 'text-rose-700 dark:text-rose-300'}`}>
                          {d.cumulativeEquityPct >= 0 ? '+' : ''}{d.cumulativeEquityPct.toFixed(2)}%
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-nv-canvas/70">
                          <td colSpan={6} className="p-2.5">
                            <div className="overflow-x-auto">
                              <table className="w-full text-[10.5px] font-mono border-collapse">
                                <thead>
                                  <tr className="text-[9.5px] uppercase text-nv-ink-muted border-b border-nv-border">
                                    <th className="py-1 px-2">Time</th>
                                    <th className="py-1 px-2">Ticker</th>
                                    <th className="py-1 px-2">Side</th>
                                    <th className="py-1 px-2">Grade</th>
                                    <th className="py-1 px-2 text-center">Stars</th>
                                    <th className="py-1 px-2 text-right">Entry → Exit</th>
                                    <th className="py-1 px-2">Reason</th>
                                    <th className="py-1 px-2 text-right">Net%</th>
                                    <th className="py-1 px-2 text-right">MFE / MAE</th>
                                    <th className="py-1 px-2 text-right">Actions</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-nv-border/40">
                                  {d.tradeDetails.map((t) => (
                                    <tr key={t.id} className="hover:bg-nv-surface/70">
                                      <td className="py-1 px-2 text-nv-ink-2">{t.entryTimeIst}</td>
                                      <td className="py-1 px-2 font-bold text-nv-ink">
                                        {t.ticker}
                                        {t.orbConfluence && (
                                          <span className="ml-1 text-[9px] text-sky-700 dark:text-sky-300">ORB✓</span>
                                        )}
                                      </td>
                                      <td className={`py-1 px-2 font-bold ${t.side === 'LONG' ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                                        {t.side}
                                      </td>
                                      <td className="py-1 px-2 font-bold text-indigo-700 dark:text-indigo-300">{t.grade}</td>
                                      <td className="py-1 px-2 text-center text-amber-600 dark:text-amber-300">{t.stars}★</td>
                                      <td className="py-1 px-2 text-right text-nv-ink-2">
                                        ₹{t.entryPx} → ₹{t.exitPx}
                                      </td>
                                      <td className="py-1 px-2">
                                        <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${EXIT_REASON_STYLE[t.exitReason] ?? TONE_CLASSES.neutral}`}>
                                          {t.exitReason}
                                        </span>
                                      </td>
                                      <td className={`py-1 px-2 text-right font-bold ${t.netPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>
                                        {t.netPct >= 0 ? '+' : ''}{t.netPct.toFixed(2)}%
                                      </td>
                                      <td className="py-1 px-2 text-right text-nv-ink-muted">
                                        +{t.mfePct.toFixed(1)}% / {t.maePct.toFixed(1)}%
                                      </td>
                                      <td className="py-1 px-2 text-right whitespace-nowrap space-x-1">
                                        <button
                                          type="button"
                                          onClick={() => onInspectStock(t.ticker)}
                                          className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                                        >
                                          Inspect
                                        </button>
                                        {onOpenChart && (
                                          <button
                                            type="button"
                                            onClick={() => onOpenChart(t.ticker)}
                                            className="px-1.5 py-0.5 rounded border border-indigo-600/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-200 cursor-pointer"
                                          >
                                            Chart
                                          </button>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
};
