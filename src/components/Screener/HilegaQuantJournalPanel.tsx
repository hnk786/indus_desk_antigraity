import React, { useCallback, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Lightbulb,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import type { HmQuantJournalReport } from '../../../server/engines/hilegaQuantJournalEngine';
import type { HilegaSensitivityMode } from '../../../server/engines/hilegaMilegaEngine';
import type { HmGateMode, HmTradingStyle } from '../../../server/engines/hilegaStarEngine';
import type { HilegaUniverse } from '../../../server/services/hilegaMilegaService';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { authFetch } from '../../lib/authFetch';
import { getActiveBrokerConfig } from '../../utils/brokerHeaders';

interface HilegaQuantJournalPanelProps {
  universe: Exclude<HilegaUniverse, 'CUSTOM'>;
  style: HmTradingStyle;
  mode: HilegaSensitivityMode;
  gateMode: HmGateMode;
  brokerConfig?: BrokerConfig;
  onInspectStock?: (ticker: string) => void;
  onOpenChart?: (ticker: string, strategyId?: string) => void;
}

const TAG_STYLE: Record<'PRIME' | 'NORM' | 'CHOP', string> = {
  PRIME: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  NORM: 'bg-nv-canvas text-nv-ink-muted border-nv-border',
  CHOP: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
};

export const HilegaQuantJournalPanel: React.FC<HilegaQuantJournalPanelProps> = ({
  universe,
  style,
  mode,
  gateMode,
  brokerConfig,
  onInspectStock,
  onOpenChart,
}) => {
  const [minStars, setMinStars] = useState<7 | 6 | 5 | 4>(4);
  const [directionMode, setDirectionMode] = useState<'BOTH' | 'LONG_ONLY'>('BOTH');
  const [sampleSize, setSampleSize] = useState<number>(25);
  const [report, setReport] = useState<HmQuantJournalReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [matrixTab, setMatrixTab] = useState<'SIGNAL' | 'FAMILY' | 'STARS' | 'SECTOR'>('SIGNAL');

  const loadJournal = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const effectiveBroker = brokerConfig?.accessToken
          ? brokerConfig
          : getActiveBrokerConfig();
        const res = await authFetch('/api/hilega-milega/quant-journal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            universe: universe === 'ALL_NSE' ? 'NIFTY_500' : universe,
            style,
            mode,
            gateMode,
            minStars,
            directionMode,
            maxSymbols: sampleSize,
            forceRefresh,
            brokerConfig: effectiveBroker,
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          report?: HmQuantJournalReport;
          error?: string;
        };
        if (!json.ok || !json.report) {
          setError(json.error ?? 'Failed to build Hilega-Milega quant journal.');
          return;
        }
        setReport(json.report);
        if (json.report.dailyCurve.length > 0) {
          setExpandedDate(json.report.dailyCurve[json.report.dailyCurve.length - 1].dateIst);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Quant journal request failed.');
      } finally {
        setLoading(false);
      }
    },
    [universe, style, mode, gateMode, minStars, directionMode, sampleSize, brokerConfig]
  );

  const daysDesc = useMemo(
    () => (report ? [...report.dailyCurve].reverse() : []),
    [report]
  );

  const exportCsv = () => {
    if (!report) return;
    const header = [
      'ExitDate',
      'EntryDate',
      'EntryTimeIST',
      'ExitTimeIST',
      'Style',
      'Ticker',
      'Sector',
      'Side',
      'Signal',
      'Family',
      'Stars',
      'EntryPrice',
      'ExitPrice',
      'ExitReason',
      'BarsHeld',
      'NetPct',
      'NetPnlInr',
      'RMultiple',
      'MFEPct',
      'MAEPct',
      'Result',
    ];
    const lines = [header.join(',')];
    for (const day of report.dailyCurve) {
      for (const t of day.tradeRows ?? []) {
        lines.push(
          [
            t.exitDateIst,
            t.entryDateIst,
            t.entryTimeIst,
            t.exitTimeIst,
            report.style,
            t.ticker,
            `"${(t.sector || '').replace(/"/g, '""')}"`,
            t.side,
            t.entrySignal,
            t.signalFamily,
            `${t.stars}/${t.maxStars}`,
            t.entryPrice,
            t.exitPrice,
            t.exitReason,
            t.barsHeld,
            t.netPnlPct,
            t.netPnlInr,
            t.rMultiple,
            t.mfePct,
            t.maePct,
            t.isWin ? 'WIN' : 'LOSS',
          ].join(',')
        );
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hilega_quant_journal_${report.style.toLowerCase()}_${report.mode.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const s = report?.summary;

  return (
    <div className="space-y-3">
      {/* Controls */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-nv-ink">
            <TrendingUp className="w-4 h-4 text-sky-400" />
            Quant Journal &amp; Edge Diagnostics
          </span>
          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {([4, 5, 6, 7] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => setMinStars(tier)}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  minStars === tier
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {tier}★+
              </button>
            ))}
          </div>
          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {(['BOTH', 'LONG_ONLY'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDirectionMode(d)}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  directionMode === d
                    ? 'bg-sky-500 text-slate-950 font-bold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {d === 'BOTH' ? 'Long + Short' : 'Long Only'}
              </button>
            ))}
          </div>
          <select
            value={sampleSize}
            onChange={(e) => setSampleSize(Number(e.target.value))}
            aria-label="Journal sample size"
            className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
          >
            <option value={25}>25 Fast</option>
            <option value={100}>100 Symbols</option>
            <option value={250}>Up to 250 (F&amp;O)</option>
            <option value={500}>Up to 500 (Nifty 500)</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          {report && (
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-xs font-semibold text-nv-ink hover:border-emerald-500/50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadJournal(report !== null)}
            disabled={loading}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border ${
              report === null
                ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 border-emerald-400'
                : 'bg-nv-canvas border-nv-border text-nv-ink hover:border-sky-500/50'
            }`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Analyzing...' : report === null ? 'Run Journal' : 'Refresh Journal'}
          </button>
        </div>
      </div>

      {!loading && !report && !error && (
        <div className="rounded-xl border border-nv-border bg-nv-surface p-6 text-center text-xs text-nv-ink-muted">
          Auto-run is disabled. Select universe ({universe === 'ALL_NSE' ? 'NIFTY_500' : universe}), sample size ({sampleSize}), and click <strong>Run Journal</strong>.
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* KPI Cards */}
      {s && (
        <div className="space-y-2 tabular-nums">
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">Trades</div>
              <div className="text-lg font-bold text-nv-ink">{s.trades}</div>
              <div className="text-[10px] text-nv-ink-muted">
                {s.wins}W / {s.losses}L · {report?.symbolsEvaluated} syms
              </div>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">Win Rate</div>
              <div className="text-lg font-bold text-nv-ink">{s.winRatePct.toFixed(1)}%</div>
              <div className="text-[10px] text-nv-ink-muted">Payoff {s.payoffRatio.toFixed(2)}x</div>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">Profit Factor</div>
              <div
                className={`text-lg font-bold ${
                  s.profitFactor >= 1.2 ? 'text-emerald-300' : s.profitFactor < 1 ? 'text-rose-300' : 'text-amber-300'
                }`}
              >
                {s.profitFactor.toFixed(2)}
              </div>
              <div className="text-[10px] text-nv-ink-muted">Sharpe {s.sharpeRatio.toFixed(2)}</div>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">Expectancy</div>
              <div
                className={`text-lg font-bold ${s.expectancyPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}
              >
                {s.expectancyPct > 0 ? '+' : ''}
                {s.expectancyPct.toFixed(2)}%
              </div>
              <div className="text-[10px] text-nv-ink-muted">Avg R {s.avgRMultiple.toFixed(2)}</div>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">Max Drawdown</div>
              <div className="text-lg font-bold text-rose-300">-{s.maxDrawdownPct.toFixed(2)}%</div>
              <div className="text-[10px] text-nv-ink-muted">
                Rec {s.avgRecoveryDays != null ? `${s.avgRecoveryDays}d` : '—'}
              </div>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">MFE Capture</div>
              <div className="text-lg font-bold text-sky-300">{s.mfeCapturePct.toFixed(1)}%</div>
              <div className="text-[10px] text-nv-ink-muted">
                +{s.avgMfePct.toFixed(1)}% / {s.avgMaePct.toFixed(1)}%
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
            <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between text-[11px]">
              <span className="text-nv-ink-muted">Compounded (Trade-Wt)</span>
              <span
                className={`font-bold ${
                  (s.totalCompoundedPct ?? 0) >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {(s.totalCompoundedPct ?? 0) > 0 ? '+' : ''}
                {(s.totalCompoundedPct ?? 0).toFixed(2)}%
              </span>
            </div>
            <div
              className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between text-[11px]"
              title={`Peak simultaneous open capital: ₹${(s.peakConcurrentCapitalInr ?? 0).toLocaleString('en-IN')} (${s.peakConcurrentDateIst ?? '—'}) | Gross Peak Day: ₹${(s.peakDailyGrossCapitalInr ?? 0).toLocaleString('en-IN')} | ROC@Peak: ${s.returnOnPeakCapitalPct ?? '—'}%`}
            >
              <span className="text-nv-ink-muted">Peak Day Cap</span>
              <span className="font-bold text-amber-300">
                {s.peakConcurrentCapitalInr != null
                  ? `₹${(s.peakConcurrentCapitalInr / 1e5).toFixed(2)}L`
                  : '—'}
                {s.returnOnPeakCapitalPct != null && (
                  <span className={`ml-1 text-[9.5px] ${s.returnOnPeakCapitalPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                    ({s.returnOnPeakCapitalPct >= 0 ? '+' : ''}{s.returnOnPeakCapitalPct.toFixed(1)}%)
                  </span>
                )}
              </span>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between text-[11px]">
              <span className="text-nv-ink-muted">Sortino Ratio</span>
              <span className="font-bold text-nv-ink">{(s.sortinoRatio ?? 0).toFixed(2)}</span>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between text-[11px]">
              <span className="text-nv-ink-muted">Calmar Ratio</span>
              <span className="font-bold text-nv-ink">{(s.calmarRatio ?? 0).toFixed(2)}</span>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between text-[11px]">
              <span className="text-nv-ink-muted">Max W / L Streak</span>
              <span className="font-bold text-nv-ink">
                <span className="text-emerald-300">{s.maxWinStreak ?? 0}W</span> /{' '}
                <span className="text-rose-300">{s.maxLossStreak ?? 0}L</span>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Insights */}
      {report && report.insights.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
          {report.insights.map((ins, idx) => (
            <div
              key={idx}
              className={`rounded-lg border p-3 text-[11px] ${
                ins.tone === 'positive'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : ins.tone === 'warning'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                    : 'border-nv-border bg-nv-surface text-nv-ink-2'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold mb-1">
                <Lightbulb className="w-3.5 h-3.5" />
                {ins.title}
              </div>
              <div className="opacity-90">{ins.detail}</div>
            </div>
          ))}
        </div>
      )}

      {/* Timing & Attribution Matrices */}
      {report && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
            <div className="text-xs font-bold text-nv-ink mb-2">{report.timingAxisLabel}</div>
            <div className="space-y-1.5 tabular-nums text-[11px]">
              {report.timingBuckets.map((b) => (
                <div
                  key={b.bucket}
                  className="grid grid-cols-[64px_42px_48px_62px_1fr_56px] items-center gap-2 border-b border-nv-border/50 pb-1"
                >
                  <span className="font-semibold text-nv-ink">{b.bucket}</span>
                  <span className="text-right text-nv-ink-muted">{b.trades}t</span>
                  <span className="text-right text-nv-ink">{b.winRatePct.toFixed(0)}%</span>
                  <span
                    className={`text-right font-semibold ${
                      b.avgNetPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {b.avgNetPct > 0 ? '+' : ''}
                    {b.avgNetPct.toFixed(2)}%
                  </span>
                  <span className="text-right text-nv-ink-muted">
                    PF {b.profitFactor.toFixed(2)}
                    {b.failedRatePct != null ? ` · Fail ${b.failedRatePct.toFixed(0)}%` : ''}
                  </span>
                  <span
                    className={`text-center px-1.5 py-0.5 rounded border text-[9px] font-bold ${TAG_STYLE[b.tag]}`}
                  >
                    {b.tag}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="text-xs font-bold text-nv-ink">Edge Attribution Matrix</div>
              <div className="inline-flex rounded bg-nv-canvas border border-nv-border p-0.5 text-[10px]">
                {(['SIGNAL', 'FAMILY', 'STARS', 'SECTOR'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setMatrixTab(t)}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      matrixTab === t
                        ? 'bg-sky-500 text-slate-950 font-bold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {t === 'SIGNAL'
                      ? 'Signal'
                      : t === 'FAMILY'
                        ? 'Family'
                        : t === 'STARS'
                          ? 'Stars'
                          : 'Sector'}
                  </button>
                ))}
              </div>
            </div>

            {matrixTab === 'SIGNAL' && (
              <div className="space-y-1.5 tabular-nums text-[11px] max-h-64 overflow-y-auto pr-1">
                {report.signalMatrix.map((row) => (
                  <div
                    key={`${row.signal}-${row.side}`}
                    className="grid grid-cols-[1fr_44px_48px_64px_76px] items-center gap-2 border-b border-nv-border/50 pb-1"
                  >
                    <span className="text-nv-ink truncate">
                      <span
                        className={`font-semibold mr-1 ${
                          row.side === 'LONG' ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {row.side === 'LONG' ? 'L' : 'S'}
                      </span>
                      {row.signal}
                    </span>
                    <span className="text-right text-nv-ink-muted">{row.trades}t</span>
                    <span className="text-right text-nv-ink">{row.winRatePct.toFixed(0)}%</span>
                    <span
                      className={`text-right font-semibold ${
                        row.avgNetPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {row.avgNetPct > 0 ? '+' : ''}
                      {row.avgNetPct.toFixed(2)}%
                    </span>
                    <span className="text-right text-nv-ink-muted">
                      ₹{row.netPnlInr.toLocaleString('en-IN')}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {matrixTab !== 'SIGNAL' && (
              <div className="space-y-1.5 tabular-nums text-[11px] max-h-64 overflow-y-auto pr-1">
                {(matrixTab === 'FAMILY'
                  ? report.familyMatrix ?? []
                  : matrixTab === 'STARS'
                    ? report.starBuckets ?? []
                    : report.sectorBuckets ?? []
                ).map((b) => (
                  <div
                    key={b.bucket}
                    className="grid grid-cols-[1fr_44px_48px_64px_76px] items-center gap-2 border-b border-nv-border/50 pb-1"
                  >
                    <span className="font-semibold text-nv-ink truncate">{b.bucket}</span>
                    <span className="text-right text-nv-ink-muted">{b.trades}t</span>
                    <span className="text-right text-nv-ink">{b.winRatePct.toFixed(0)}%</span>
                    <span
                      className={`text-right font-semibold ${
                        b.avgNetPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {b.avgNetPct > 0 ? '+' : ''}
                      {b.avgNetPct.toFixed(2)}%
                    </span>
                    <span className="text-right text-nv-ink-muted">
                      PF {b.profitFactor.toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Missing Star Check Impact */}
      {report && report.missingStarImpact && report.missingStarImpact.length > 0 && (
        <div className="rounded-xl border border-nv-border bg-nv-surface p-3 overflow-x-auto">
          <div className="text-xs font-bold text-nv-ink mb-2">
            Missing Star Check Impact (With vs Without)
          </div>
          <table className="w-full text-left border-collapse text-[11px] tabular-nums">
            <thead className="bg-nv-canvas text-nv-ink-muted border-b border-nv-border">
              <tr>
                <th className="px-2.5 py-1.5">Check</th>
                <th className="px-2.5 py-1.5 text-right">With (n / WR / Avg)</th>
                <th className="px-2.5 py-1.5 text-right">Without (n / WR / Avg)</th>
                <th className="px-2.5 py-1.5 text-right">Edge Delta</th>
              </tr>
            </thead>
            <tbody>
              {report.missingStarImpact.map((row) => {
                const delta = row.avgNetPctWith - row.avgNetPctWithout;
                return (
                  <tr key={row.label} className="border-b border-nv-border/50">
                    <td className="px-2.5 py-1.5 font-semibold text-nv-ink">{row.label}</td>
                    <td className="px-2.5 py-1.5 text-right text-nv-ink-2">
                      {row.tradesWith}t · {row.winRateWithPct.toFixed(0)}% ·{' '}
                      <span className={row.avgNetPctWith >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                        {row.avgNetPctWith > 0 ? '+' : ''}
                        {row.avgNetPctWith.toFixed(2)}%
                      </span>
                    </td>
                    <td className="px-2.5 py-1.5 text-right text-nv-ink-muted">
                      {row.tradesWithout}t · {row.winRateWithoutPct.toFixed(0)}% ·{' '}
                      <span className={row.avgNetPctWithout >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                        {row.avgNetPctWithout > 0 ? '+' : ''}
                        {row.avgNetPctWithout.toFixed(2)}%
                      </span>
                    </td>
                    <td
                      className={`px-2.5 py-1.5 text-right font-bold ${
                        delta >= 0 ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {delta > 0 ? '+' : ''}
                      {delta.toFixed(2)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Daily Equity Curve & Expandable Trade Drill-Down */}
      {report && daysDesc.length > 0 && (
        <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
          <div className="px-3 py-2 text-xs font-bold text-nv-ink border-b border-nv-border">
            Daily Equity Curve &amp; Trade Drill-Down ({daysDesc.length} sessions)
          </div>
          <table className="w-full text-left border-collapse text-[11px] tabular-nums">
            <thead className="bg-nv-canvas text-nv-ink-muted border-b border-nv-border">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2 text-right">Trades</th>
                <th className="px-3 py-2 text-right">Win Rate</th>
                <th className="px-3 py-2 text-right">Day Avg %</th>
                <th className="px-3 py-2 text-right">Day Cap · Peak</th>
                <th className="px-3 py-2 text-right">Day PnL</th>
                <th className="px-3 py-2 text-right">Cum PnL</th>
                <th className="px-3 py-2 text-right">Cum %</th>
                <th className="px-3 py-2 text-right">Drawdown</th>
              </tr>
            </thead>
            <tbody>
              {daysDesc.map((d) => {
                const isOpen = expandedDate === d.dateIst;
                return (
                  <React.Fragment key={d.dateIst}>
                    <tr
                      onClick={() => setExpandedDate(isOpen ? null : d.dateIst)}
                      className="border-b border-nv-border/50 hover:bg-nv-canvas/50 cursor-pointer"
                    >
                      <td className="px-3 py-2 font-semibold text-nv-ink flex items-center gap-1.5">
                        {isOpen ? (
                          <ChevronDown className="w-3.5 h-3.5 text-sky-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-nv-ink-muted" />
                        )}
                        {d.dateIst}
                      </td>
                      <td className="px-3 py-2 text-right text-nv-ink-2">{d.trades}</td>
                      <td className="px-3 py-2 text-right text-nv-ink">{d.winRatePct.toFixed(0)}%</td>
                      <td
                        className={`px-3 py-2 text-right font-semibold ${
                          (d.dayNetPct ?? 0) >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {(d.dayNetPct ?? 0) > 0 ? '+' : ''}
                        {(d.dayNetPct ?? 0).toFixed(2)}%
                      </td>
                      <td
                        className="px-3 py-2 text-right whitespace-nowrap"
                        title={
                          d.grossCapitalInr != null
                            ? `Gross: ₹${d.grossCapitalInr.toLocaleString('en-IN')} | Peak open: ₹${(d.peakConcurrentCapitalInr ?? 0).toLocaleString('en-IN')}${d.carryInTrades > 0 ? ` (${d.carryInTrades} carried in)` : ''}`
                            : undefined
                        }
                      >
                        {d.grossCapitalInr != null ? (
                          <div className="leading-tight">
                            <div className="font-bold text-amber-300">₹{(d.grossCapitalInr / 1e5).toFixed(2)}L</div>
                            <div className="text-[9px] text-nv-ink-muted">
                              Pk ₹{((d.peakConcurrentCapitalInr ?? 0) / 1e5).toFixed(2)}L{d.carryInTrades > 0 ? ` · +${d.carryInTrades}c` : ''}
                            </div>
                          </div>
                        ) : '—'}
                      </td>
                      <td
                        className={`px-3 py-2 text-right ${
                          d.dayPnlInr >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {d.dayPnlInr >= 0 ? '+' : ''}₹{d.dayPnlInr.toLocaleString('en-IN')}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-semibold ${
                          d.cumulativePnlInr >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {d.cumulativePnlInr >= 0 ? '+' : ''}₹{d.cumulativePnlInr.toLocaleString('en-IN')}
                      </td>
                      <td className="px-3 py-2 text-right text-nv-ink-2">
                        {(d.cumulativeCompoundedPct ?? 0) > 0 ? '+' : ''}
                        {(d.cumulativeCompoundedPct ?? 0).toFixed(2)}%
                      </td>
                      <td className="px-3 py-2 text-right text-rose-300">
                        -{d.drawdownPct.toFixed(2)}%
                      </td>
                    </tr>
                    {isOpen && d.tradeRows && d.tradeRows.length > 0 && (
                      <tr className="bg-nv-canvas/40">
                        <td colSpan={9} className="p-2">
                          <div className="rounded-lg border border-nv-border overflow-x-auto">
                            <table className="w-full text-left border-collapse text-[10px] tabular-nums">
                              <thead className="bg-nv-surface text-nv-ink-muted border-b border-nv-border">
                                <tr>
                                  <th className="px-2 py-1.5">Ticker</th>
                                  <th className="px-2 py-1.5">Side</th>
                                  <th className="px-2 py-1.5">Signal</th>
                                  <th className="px-2 py-1.5 text-right">Stars</th>
                                  <th className="px-2 py-1.5">Entry → Exit</th>
                                  <th className="px-2 py-1.5">Reason</th>
                                  <th className="px-2 py-1.5 text-right">Net %</th>
                                  <th className="px-2 py-1.5 text-right">R</th>
                                  <th className="px-2 py-1.5 text-right">MFE / MAE</th>
                                  <th className="px-2 py-1.5 text-right">Action</th>
                                </tr>
                              </thead>
                              <tbody>
                                {d.tradeRows.map((t) => (
                                  <tr key={t.id} className="border-b border-nv-border/40">
                                    <td className="px-2 py-1.5 font-bold text-nv-ink">
                                      {t.ticker}
                                    </td>
                                    <td
                                      className={`px-2 py-1.5 font-semibold ${
                                        t.side === 'LONG' ? 'text-emerald-300' : 'text-rose-300'
                                      }`}
                                    >
                                      {t.side}
                                    </td>
                                    <td className="px-2 py-1.5 text-nv-ink-2">
                                      {t.entrySignal}{' '}
                                      <span className="text-nv-ink-muted">({t.signalFamily})</span>
                                    </td>
                                    <td className="px-2 py-1.5 text-right text-amber-300">
                                      {t.stars}/{t.maxStars}★
                                    </td>
                                    <td className="px-2 py-1.5 text-nv-ink-muted">
                                      ₹{t.entryPrice} → ₹{t.exitPrice}
                                    </td>
                                    <td className="px-2 py-1.5 text-nv-ink-muted">{t.exitReason}</td>
                                    <td
                                      className={`px-2 py-1.5 text-right font-bold ${
                                        t.netPnlPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                                      }`}
                                    >
                                      {t.netPnlPct > 0 ? '+' : ''}
                                      {t.netPnlPct.toFixed(2)}%
                                    </td>
                                    <td className="px-2 py-1.5 text-right text-nv-ink">
                                      {t.rMultiple.toFixed(2)}R
                                    </td>
                                    <td className="px-2 py-1.5 text-right text-nv-ink-muted">
                                      +{t.mfePct.toFixed(1)}% / {t.maePct.toFixed(1)}%
                                    </td>
                                    <td className="px-2 py-1.5 text-right space-x-1.5">
                                      {onInspectStock && (
                                        <button
                                          type="button"
                                          onClick={() => onInspectStock(t.ticker)}
                                          className="text-sky-400 hover:underline cursor-pointer"
                                        >
                                          Inspect
                                        </button>
                                      )}
                                      {onOpenChart && (
                                        <button
                                          type="button"
                                          onClick={() => onOpenChart(t.ticker, 'hilega-milega')}
                                          className="text-emerald-400 hover:underline cursor-pointer"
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
      )}
    </div>
  );
};
