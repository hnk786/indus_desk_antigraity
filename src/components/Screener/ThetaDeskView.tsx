import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingDown,
} from 'lucide-react';
import { BRAND } from '../../../shared/brand';
import type { IvScannerRow, VrpCurveBucket } from '../../../server/services/ivScannerService';
import type { SellerVerdict, ShortSlSweepRow, VrpRegime } from '../../../server/engines/ivScannerEngine';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

interface ThetaDeskViewProps {
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string, preset?: string) => void;
}

const REGIME_STYLE: Record<VrpRegime, string> = {
  VERY_RICH: TONE_CLASSES.bull,
  RICH: TONE_CLASSES.tailwind,
  FAIR: TONE_CLASSES.caution,
  CHEAP: TONE_CLASSES.bear,
};

const VERDICT_STYLE: Record<SellerVerdict, string> = {
  SELL_CANDIDATE: TONE_CLASSES.bull,
  SPREAD_ONLY: TONE_CLASSES.apex,
  WATCH: TONE_CLASSES.neutral,
  AVOID: TONE_CLASSES.bear,
};

export const ThetaDeskView: React.FC<ThetaDeskViewProps> = ({
  onInspectStock,
  onOpenChart,
}) => {
  const [subTab, setSubTab] = useState<'SCANNER' | 'CURVE' | 'SWEEP'>('SCANNER');
  const [regimeFilter, setRegimeFilter] = useState<VrpRegime | 'ALL'>('ALL');
  const [verdictFilter, setVerdictFilter] = useState<SellerVerdict | 'ALL'>('ALL');
  const [minObs, setMinObs] = useState<number>(5);
  const [search, setSearch] = useState<string>('');
  const [minVrpSweep, setMinVrpSweep] = useState<'ALL' | '5' | '12'>('12');
  const [includeCosts, setIncludeCosts] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);

  const [scanData, setScanData] = useState<{
    elapsedMs: number;
    totalObservations: number;
    totalSymbols: number;
    summary: {
      veryRichCount: number;
      richCount: number;
      fairCount: number;
      cheapCount: number;
      sellCandidates: number;
    };
    rows: IvScannerRow[];
  } | null>(null);

  const [curveData, setCurveData] = useState<{
    elapsedMs: number;
    totalObservations: number;
    buckets: VrpCurveBucket[];
  } | null>(null);

  const [sweepData, setSweepData] = useState<{
    elapsedMs: number;
    totalObservations: number;
    bestSlLabel: string;
    costPct: number;
    includeCosts: boolean;
    rows: ShortSlSweepRow[];
  } | null>(null);

  const loadScanner = useCallback(
    async (refresh = false) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({
          regime: regimeFilter,
          verdict: verdictFilter,
          minObs: String(minObs),
          search,
          refresh: refresh ? 'true' : 'false',
        });
        const res = await fetch(`/api/theta/iv-scanner?${qs.toString()}`);
        const json = await res.json();
        if (json.ok) setScanData(json);
      } finally {
        setLoading(false);
      }
    },
    [regimeFilter, verdictFilter, minObs, search]
  );

  const loadCurve = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/theta/vrp-curve');
      const json = await res.json();
      if (json.ok) setCurveData(json);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSweep = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        minVrp: minVrpSweep,
        includeCosts: includeCosts ? 'true' : 'false',
        costPct: '0.5',
      });
      const res = await fetch(`/api/theta/short-sl-sweep?${qs.toString()}`);
      const json = await res.json();
      if (json.ok) setSweepData(json);
    } finally {
      setLoading(false);
    }
  }, [minVrpSweep, includeCosts]);

  useEffect(() => {
    if (subTab === 'SCANNER') void loadScanner(false);
    else if (subTab === 'CURVE') void loadCurve();
    else void loadSweep();
  }, [subTab, loadScanner, loadCurve, loadSweep]);

  return (
    <div className="space-y-4">
      {/* Header + Sub-tabs */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <TrendingDown className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-bold text-nv-ink">
              {BRAND.engines.thetaDesk.name} — Unbiased IV &amp; VRP Seller Engine
            </h2>
            <span className="px-2 py-0.5 rounded border text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35">
              0 API · ZERO BUYER BIAS
            </span>
          </div>
          <p className="text-[11px] text-nv-ink-muted mt-0.5">
            Ranks F&amp;O stocks by <strong>Current IV</strong>, <strong>IVP (IV Percentile)</strong>, and <strong>Current VRP (Current IV − HV20)</strong> from raw warehouse option &amp; spot bars.
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { id: 'SCANNER', label: 'IV & VRP Scanner', icon: Activity },
              { id: 'CURVE', label: 'VRP Alpha Curve', icon: BarChart3 },
              { id: 'SWEEP', label: 'Short-SL Sweep', icon: ShieldAlert },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                  active
                    ? 'bg-emerald-600 dark:bg-emerald-500 text-white border-emerald-600'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              if (subTab === 'SCANNER') void loadScanner(true);
              else if (subTab === 'CURVE') void loadCurve();
              else void loadSweep();
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Risk Safety Banner */}
      <div className="rounded-lg border border-amber-600/35 dark:border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200 flex items-center gap-2">
        <ShieldAlert className="w-4 h-4 shrink-0" />
        <span>
          <strong>Risk Guardrail:</strong> Short options carry unlimited tail risk when naked. Prefer <strong>defined-risk credit spreads</strong> (hedge with protective wing 2–3 strikes OTM) and avoid <strong>0–7 DTE</strong> gamma traps.
        </span>
      </div>

      {/* TAB 1: IV & VRP Scanner */}
      {subTab === 'SCANNER' && (
        <div className="space-y-3">
          {scanData && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {[
                { label: 'Obs (Contract×Day)', val: scanData.totalObservations.toLocaleString(), tone: TONE_CLASSES.neutral },
                { label: 'Very Rich (≥+12%)', val: scanData.summary.veryRichCount, tone: TONE_CLASSES.bull },
                { label: 'Sell Candidates', val: scanData.summary.sellCandidates, tone: TONE_CLASSES.bull },
                { label: 'Rich (+5 to +12%)', val: scanData.summary.richCount, tone: TONE_CLASSES.tailwind },
                { label: 'Cheap / Avoid (<0%)', val: scanData.summary.cheapCount, tone: TONE_CLASSES.bear },
              ].map((k) => (
                <div key={k.label} className={`rounded-xl border p-2.5 ${k.tone}`}>
                  <div className="text-[10px] uppercase font-bold opacity-80">{k.label}</div>
                  <div className="text-lg font-mono font-bold mt-0.5 tabular-nums">{k.val}</div>
                </div>
              ))}
            </div>
          )}

          {/* Filters */}
          <div className="rounded-xl border border-nv-border bg-nv-surface p-2.5 flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ticker..."
                className="pl-7 pr-2.5 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink text-xs w-36"
              />
            </div>

            {(['ALL', 'VERY_RICH', 'RICH', 'FAIR', 'CHEAP'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRegimeFilter(r)}
                className={`px-2.5 py-1 rounded-md border font-semibold cursor-pointer ${
                  regimeFilter === r
                    ? 'bg-emerald-600 dark:bg-emerald-500 text-white border-emerald-600'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border'
                }`}
              >
                {r === 'ALL' ? 'All VRP' : r.replace('_', ' ')}
              </button>
            ))}

            <select
              aria-label="Filter by Verdict"
              value={verdictFilter}
              onChange={(e) => setVerdictFilter(e.target.value as SellerVerdict | 'ALL')}
              className="px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            >
              <option value="ALL">All Verdicts</option>
              <option value="SELL_CANDIDATE">Sell Candidate</option>
              <option value="SPREAD_ONLY">Spread Only</option>
              <option value="WATCH">Watch</option>
              <option value="AVOID">Avoid</option>
            </select>

            <select
              aria-label="Minimum observations"
              value={minObs}
              onChange={(e) => setMinObs(Number(e.target.value))}
              className="px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink font-mono cursor-pointer"
            >
              <option value={1}>Min 1 day</option>
              <option value={3}>Min 3 days</option>
              <option value={5}>Min 5 days</option>
              <option value={10}>Min 10 days</option>
            </select>

            {scanData && (
              <span className="ml-auto font-mono text-nv-ink-muted">
                {scanData.rows.length} stocks · {scanData.elapsedMs}ms
              </span>
            )}
          </div>

          {/* Scanner Table */}
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                <tr>
                  <th className="px-3 py-2">Ticker</th>
                  <th className="px-2 py-2">Latest ATM / DTE</th>
                  <th className="px-2 py-2 text-right">Current IV</th>
                  <th className="px-2 py-2 text-right">IVP</th>
                  <th className="px-2 py-2 text-right">HV20</th>
                  <th className="px-2 py-2 text-right">VRP (IV−HV)</th>
                  <th className="px-2 py-2 text-right">Seller Win%</th>
                  <th className="px-2 py-2 text-right">Avg Day</th>
                  <th className="px-2 py-2 text-right">+30% Heat</th>
                  <th className="px-2 py-2">Verdict</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(scanData?.rows ?? []).slice(0, 120).map((row) => (
                  <tr
                    key={row.ticker}
                    className="border-b border-nv-border/50 hover:bg-nv-surface-hover/50"
                  >
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => onInspectStock(row.ticker)}
                        className="font-bold text-nv-ink hover:underline cursor-pointer"
                      >
                        {row.ticker}
                      </button>
                      <div className="text-[10px] text-nv-ink-subtle font-mono">
                        n={row.obsCount} days · ₹{row.latestSpot.toFixed(1)}
                      </div>
                    </td>
                    <td className="px-2 py-2 font-mono text-nv-ink-2">
                      {row.latestStrike} {row.latestOptType}
                      <div
                        className={`text-[10px] ${
                          row.latestDte <= 7
                            ? 'text-rose-700 dark:text-rose-300 font-bold'
                            : 'text-nv-ink-subtle'
                        }`}
                      >
                        {row.latestDte} DTE ({row.latestExpiry})
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-mono">
                      <div className="font-bold text-nv-ink">{row.currentIvPct.toFixed(1)}%</div>
                      <div className="text-[9.5px] text-nv-ink-subtle">
                        {row.ivLowPct.toFixed(0)}–{row.ivHighPct.toFixed(0)}%
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-mono" title={`IV Rank: ${row.ivRankPct.toFixed(0)}% (range ${row.ivLowPct.toFixed(1)}% – ${row.ivHighPct.toFixed(1)}%)`}>
                      <span
                        className={`px-1.5 py-0.5 rounded border font-bold ${
                          row.ivpPct >= 80
                            ? TONE_CLASSES.bull
                            : row.ivpPct >= 50
                            ? TONE_CLASSES.tailwind
                            : row.ivpPct >= 25
                            ? TONE_CLASSES.caution
                            : TONE_CLASSES.bear
                        }`}
                      >
                        {row.ivpPct.toFixed(0)}%
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right font-mono text-nv-ink-muted">
                      {row.hv20Pct.toFixed(1)}%
                    </td>
                    <td className="px-2 py-2 text-right font-mono">
                      <span
                        className={`px-1.5 py-0.5 rounded border font-bold ${REGIME_STYLE[row.vrpRegime]}`}
                      >
                        {row.vrpPct > 0 ? '+' : ''}
                        {row.vrpPct.toFixed(1)}%
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-bold text-nv-ink">
                      {row.sellerWinRatePct.toFixed(0)}%
                    </td>
                    <td
                      className={`px-2 py-2 text-right font-mono font-bold ${
                        row.avgFullDayDecayPct >= 0
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {row.avgFullDayDecayPct > 0 ? '+' : ''}
                      {row.avgFullDayDecayPct.toFixed(2)}%
                    </td>
                    <td
                      className={`px-2 py-2 text-right font-mono ${
                        row.heat30PlusPct >= 30
                          ? 'text-rose-700 dark:text-rose-300 font-bold'
                          : 'text-nv-ink-muted'
                      }`}
                    >
                      {row.heat30PlusPct.toFixed(0)}%
                    </td>
                    <td className="px-2 py-2" title={row.verdictReason}>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold font-mono whitespace-nowrap ${VERDICT_STYLE[row.verdict]}`}
                      >
                        {row.verdict.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenChart?.(row.ticker)}
                        className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-[10px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                      >
                        Chart
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: VRP Alpha Curve */}
      {subTab === 'CURVE' && curveData && (
        <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
          <div className="px-3.5 py-2.5 border-b border-nv-border flex items-center justify-between text-xs">
            <span className="font-bold text-nv-ink">
              Real Unbiased VRP Alpha Curve (Approx ATM IV − Realized HV20)
            </span>
            <span className="font-mono text-nv-ink-muted">
              n={curveData.totalObservations.toLocaleString()} contract×day obs · {curveData.elapsedMs}ms
            </span>
          </div>
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
              <tr>
                <th className="px-3 py-2">VRP Bucket</th>
                <th className="px-2 py-2 text-right">Obs</th>
                <th className="px-2 py-2 text-right">Avg IV</th>
                <th className="px-2 py-2 text-right">Avg HV20</th>
                <th className="px-2 py-2 text-right">Full-Day Win%</th>
                <th className="px-2 py-2 text-right">Avg Full-Day</th>
                <th className="px-2 py-2 text-right">Noon→Close</th>
                <th className="px-3 py-2 text-right">+30% Heat Risk</th>
              </tr>
            </thead>
            <tbody>
              {curveData.buckets.map((b) => (
                <tr
                  key={b.key}
                  className={`border-b border-nv-border/50 ${
                    b.key === 'VERY_RICH' ? 'bg-emerald-500/10' : b.key === 'CHEAP' ? 'bg-rose-500/5' : ''
                  }`}
                >
                  <td className="px-3 py-2.5 font-bold text-nv-ink">{b.label}</td>
                  <td className="px-2 py-2.5 text-right font-mono text-nv-ink-muted">
                    {b.obs.toLocaleString()}
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono text-nv-ink">{b.avgIvPct.toFixed(1)}%</td>
                  <td className="px-2 py-2.5 text-right font-mono text-nv-ink-muted">{b.avgHv20Pct.toFixed(1)}%</td>
                  <td className="px-2 py-2.5 text-right font-mono font-bold text-nv-ink">
                    {b.fullDayWinPct.toFixed(1)}%
                  </td>
                  <td
                    className={`px-2 py-2.5 text-right font-mono font-bold ${
                      b.avgFullDayPct >= 0
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {b.avgFullDayPct > 0 ? '+' : ''}
                    {b.avgFullDayPct.toFixed(2)}%
                  </td>
                  <td
                    className={`px-2 py-2.5 text-right font-mono ${
                      b.avgNoonPct >= 0
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {b.avgNoonPct > 0 ? '+' : ''}
                    {b.avgNoonPct.toFixed(2)}% ({b.noonWinPct.toFixed(0)}%)
                  </td>
                  <td
                    className={`px-3 py-2.5 text-right font-mono font-bold ${
                      b.heat30PlusPct >= 30
                        ? 'text-rose-700 dark:text-rose-300'
                        : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {b.heat30PlusPct.toFixed(1)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 3: Short-SL Sweep */}
      {subTab === 'SWEEP' && (
        <div className="space-y-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'ALL', label: 'All VRP' },
                  { id: '5', label: 'VRP ≥ +5% (Rich)' },
                  { id: '12', label: 'VRP ≥ +12% (Very Rich)' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMinVrpSweep(f.id)}
                  className={`px-3 py-1 rounded-lg border font-bold cursor-pointer ${
                    minVrpSweep === f.id
                      ? 'bg-emerald-600 dark:bg-emerald-500 text-white border-emerald-600'
                      : 'bg-nv-canvas text-nv-ink-2 border-nv-border'
                  }`}
                >
                  {f.label}
                </button>
              ))}
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCosts}
                  onChange={(e) => setIncludeCosts(e.target.checked)}
                  className="accent-indigo-500"
                />
                Net of Costs (-0.5% drag)
              </label>
            </div>
            {sweepData && (
              <span className="font-mono text-nv-ink-muted">
                n={sweepData.totalObservations.toLocaleString()} · Best:{' '}
                <strong className="text-emerald-700 dark:text-emerald-300">
                  {sweepData.bestSlLabel}
                </strong>{' '}
                · {sweepData.elapsedMs}ms
              </span>
            )}
          </div>

          {sweepData && (
            <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                  <tr>
                    <th className="px-3 py-2">Short Option SL</th>
                    <th className="px-2 py-2 text-right">Win %</th>
                    <th className="px-2 py-2 text-right">Avg Net %</th>
                    <th className="px-2 py-2 text-right">Profit Factor</th>
                    <th className="px-2 py-2 text-right">Worst Loss</th>
                    <th className="px-3 py-2 text-right">Stopped Out</th>
                  </tr>
                </thead>
                <tbody>
                  {sweepData.rows.map((r) => {
                    const isBest = r.slLabel === sweepData.bestSlLabel;
                    return (
                      <tr
                        key={r.slLabel}
                        className={`border-b border-nv-border/50 ${isBest ? 'bg-emerald-500/10' : ''}`}
                      >
                        <td className="px-3 py-2 font-mono font-bold text-nv-ink">
                          {r.slLabel}{' '}
                          {isBest && (
                            <span className="ml-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[9px] border border-emerald-500/40">
                              BEST PF
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-nv-ink">{r.winRatePct.toFixed(1)}%</td>
                        <td
                          className={`px-2 py-2 text-right font-mono font-bold ${
                            r.avgNetPct >= 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {r.avgNetPct > 0 ? '+' : ''}
                          {r.avgNetPct.toFixed(2)}%
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-bold text-nv-ink">
                          {r.profitFactor.toFixed(2)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-rose-700 dark:text-rose-300">
                          {r.worstLossPct.toFixed(2)}%
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-nv-ink-muted">
                          {r.cappedCount.toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
