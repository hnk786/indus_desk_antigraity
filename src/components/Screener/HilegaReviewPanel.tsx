import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, CheckCircle2, Clock, Target, AlertTriangle } from 'lucide-react';
import type { HmReviewReport } from '../../../server/services/hilegaReviewService';
import type { HmTradingStyle } from '../../../server/engines/hilegaStarEngine';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';

interface HilegaReviewPanelProps {
  brokerConfig?: BrokerConfig;
  defaultStyle?: HmTradingStyle;
  onInspectStock: (ticker: string) => void;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  TARGET_HIT: {
    label: 'TARGET HIT',
    cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  },
  HORIZON_WIN: {
    label: 'HORIZON WIN',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  },
  OPEN_WIN: {
    label: 'OPEN WIN',
    cls: 'bg-teal-500/15 text-teal-300 border-teal-500/35',
  },
  STOP_HIT: {
    label: 'STOP HIT',
    cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  },
  HORIZON_LOSS: {
    label: 'HORIZON LOSS',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  },
  OPEN_LOSS: {
    label: 'OPEN LOSS',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  },
  PENDING: {
    label: 'PENDING',
    cls: 'bg-nv-canvas text-nv-ink-muted border-nv-border',
  },
};

function fmtSignedPct(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
}

export const HilegaReviewPanel: React.FC<HilegaReviewPanelProps> = ({
  brokerConfig,
  onInspectStock,
}) => {
  const [styleFilter, setStyleFilter] = useState<'ALL' | HmTradingStyle>('ALL');
  const [minStars, setMinStars] = useState<number>(0);
  const [report, setReport] = useState<HmReviewReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadReview = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/hilega-milega/review', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            style: styleFilter,
            minStars,
            forceRefresh,
            brokerConfig,
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          report?: HmReviewReport;
          error?: string;
        };
        if (!json.ok || !json.report) {
          setError(json.error ?? 'Failed to load alert review ledger.');
          return;
        }
        setReport(json.report);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Review request failed.');
      } finally {
        setLoading(false);
      }
    },
    [styleFilter, minStars, brokerConfig]
  );

  useEffect(() => {
    void loadReview(false);
  }, [loadReview]);

  const summary = report?.summary;
  const hasEvaluated = Boolean(summary && summary.evaluatedCount > 0);

  return (
    <div className="space-y-3">
      {/* Controls */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-nv-ink">Alert Ledger &amp; Horizon Outcomes</span>
          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {(['ALL', 'INTRADAY', 'SWING', 'POSITIONAL', 'INVESTMENT'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStyleFilter(st)}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  styleFilter === st
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {st === 'ALL' ? 'All Styles' : st}
              </button>
            ))}
          </div>
          <select
            value={minStars}
            onChange={(e) => setMinStars(Number(e.target.value))}
            className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
          >
            <option value={0}>All Stars</option>
            <option value={4}>4★+</option>
            <option value={5}>5★+</option>
            <option value={6}>6★+</option>
            <option value={7}>7★ only</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => void loadReview(true)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-xs font-semibold text-nv-ink hover:border-sky-500/50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Reviewing...' : 'Re-evaluate Outcomes'}
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* KPI Strip */}
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-nv-ink-muted uppercase tracking-wide">
              <Clock className="w-3 h-3" /> Alerts Tracked
            </div>
            <div className="text-lg font-bold text-nv-ink tabular-nums mt-0.5">
              {summary.totalAlerts}
            </div>
            <div className="text-[10px] text-nv-ink-muted tabular-nums">
              {summary.evaluatedCount} eval · {summary.pendingCount} pending
            </div>
          </div>

          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-nv-ink-muted uppercase tracking-wide">
              <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Win Rate
            </div>
            <div className="text-lg font-bold text-nv-ink tabular-nums mt-0.5">
              {hasEvaluated ? `${summary.winRatePct.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[10px] text-nv-ink-muted tabular-nums">
              {hasEvaluated ? `${summary.wins}W / ${summary.losses}L` : 'Awaiting forward bars'}
            </div>
          </div>

          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-nv-ink-muted uppercase tracking-wide">
              <Target className="w-3 h-3 text-sky-400" /> Avg Return
            </div>
            <div
              className={`text-lg font-bold tabular-nums mt-0.5 ${
                !hasEvaluated
                  ? 'text-nv-ink'
                  : summary.avgNetPct >= 0
                    ? 'text-emerald-300'
                    : 'text-rose-300'
              }`}
            >
              {hasEvaluated ? fmtSignedPct(summary.avgNetPct) : '—'}
            </div>
            <div className="text-[10px] text-nv-ink-muted tabular-nums">
              {summary.targetsHit} targets · {summary.stopsHit} stops
            </div>
          </div>

          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase tracking-wide">Avg MFE</div>
            <div className="text-lg font-bold text-emerald-300 tabular-nums mt-0.5">
              {hasEvaluated ? fmtSignedPct(summary.avgMfePct) : '—'}
            </div>
            <div className="text-[10px] text-nv-ink-muted">Max favorable excursion</div>
          </div>

          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-nv-ink-muted uppercase tracking-wide">
              <AlertTriangle className="w-3 h-3 text-rose-400" /> Avg MAE
            </div>
            <div className="text-lg font-bold text-rose-300 tabular-nums mt-0.5">
              {hasEvaluated ? fmtSignedPct(summary.avgMaePct) : '—'}
            </div>
            <div className="text-[10px] text-nv-ink-muted">Max adverse excursion</div>
          </div>
        </div>
      )}

      {/* Breakdowns */}
      {summary && (summary.bySignalType.length > 0 || summary.byStarSide.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
            <div className="text-[11px] font-bold text-nv-ink mb-2">By Signal Type</div>
            <div className="grid grid-cols-[1fr_52px_68px_68px] items-center gap-2 text-[10px] text-nv-ink-muted border-b border-nv-border pb-1 mb-1">
              <span>Signal</span>
              <span className="text-right">Count</span>
              <span className="text-right">Win %</span>
              <span className="text-right">Avg Ret</span>
            </div>
            <div className="space-y-1">
              {summary.bySignalType.map((b) => (
                <div
                  key={b.key}
                  className="grid grid-cols-[1fr_52px_68px_68px] items-center gap-2 text-[11px] tabular-nums"
                >
                  <span className="text-nv-ink truncate">{b.key}</span>
                  <span className="text-right text-nv-ink-muted">{b.total}</span>
                  <span className="text-right text-nv-ink">
                    {b.evaluated > 0 ? `${b.winRatePct.toFixed(1)}%` : '—'}
                  </span>
                  <span
                    className={`text-right ${
                      b.evaluated === 0
                        ? 'text-nv-ink-muted'
                        : b.avgNetPct >= 0
                          ? 'text-emerald-300'
                          : 'text-rose-300'
                    }`}
                  >
                    {b.evaluated > 0 ? fmtSignedPct(b.avgNetPct) : '—'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
            <div className="text-[11px] font-bold text-nv-ink mb-2">By Star Tier &amp; Side</div>
            <div className="grid grid-cols-[1fr_52px_68px_68px] items-center gap-2 text-[10px] text-nv-ink-muted border-b border-nv-border pb-1 mb-1">
              <span>Tier &amp; Side</span>
              <span className="text-right">Count</span>
              <span className="text-right">Win %</span>
              <span className="text-right">Avg Ret</span>
            </div>
            <div className="space-y-1">
              {summary.byStarSide.map((b) => (
                <div
                  key={b.key}
                  className="grid grid-cols-[1fr_52px_68px_68px] items-center gap-2 text-[11px] tabular-nums"
                >
                  <span className="text-nv-ink truncate">{b.key}</span>
                  <span className="text-right text-nv-ink-muted">{b.total}</span>
                  <span className="text-right text-nv-ink">
                    {b.evaluated > 0 ? `${b.winRatePct.toFixed(1)}%` : '—'}
                  </span>
                  <span
                    className={`text-right ${
                      b.evaluated === 0
                        ? 'text-nv-ink-muted'
                        : b.avgNetPct >= 0
                          ? 'text-emerald-300'
                          : 'text-rose-300'
                    }`}
                  >
                    {b.evaluated > 0 ? fmtSignedPct(b.avgNetPct) : '—'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Alerts Table */}
      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        <table className="w-full text-left border-collapse text-[11px]">
          <thead className="bg-nv-canvas text-nv-ink-muted border-b border-nv-border">
            <tr>
              <th className="px-3 py-2">Date</th>
              <th className="px-3 py-2">Ticker</th>
              <th className="px-3 py-2">Style</th>
              <th className="px-3 py-2">Signal</th>
              <th className="px-3 py-2">Stars</th>
              <th className="px-3 py-2 text-right">Entry</th>
              <th className="px-3 py-2 text-right">SL / Target</th>
              <th className="px-3 py-2 text-right">Return</th>
              <th className="px-3 py-2 text-right">MFE / MAE</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {!report || report.alerts.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-nv-ink-muted">
                  {loading
                    ? 'Evaluating alert outcomes...'
                    : 'No recorded Hilega-Milega alerts yet. Run a Live Scan to passively log 4★+ setups.'}
                </td>
              </tr>
            ) : (
              report.alerts.map((a) => {
                const badge = STATUS_BADGE[a.outcomeStatus] ?? STATUS_BADGE.PENDING;
                return (
                  <tr
                    key={a.id}
                    className="border-b border-nv-border/60 hover:bg-nv-canvas/50 tabular-nums"
                  >
                    <td className="px-3 py-2 text-nv-ink-muted whitespace-nowrap">
                      {a.alertDateIst}
                    </td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => onInspectStock(a.ticker)}
                        className="font-bold text-nv-ink hover:text-sky-400 cursor-pointer"
                      >
                        {a.ticker}
                      </button>
                      <div className="text-[10px] text-nv-ink-muted">{a.source}</div>
                    </td>
                    <td className="px-3 py-2 text-nv-ink-2">
                      {a.style} ({a.timeframe})
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`font-semibold ${
                          a.side === 'LONG' ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {a.side}
                      </span>{' '}
                      <span className="text-nv-ink-2">{a.signal}</span>
                    </td>
                    <td className="px-3 py-2 text-amber-300 font-semibold">
                      {a.stars}★/{a.maxStars}
                    </td>
                    <td className="px-3 py-2 text-right text-nv-ink">
                      ₹{a.entryPrice.toFixed(2)}
                    </td>
                    <td className="px-3 py-2 text-right text-nv-ink-muted">
                      ₹{a.stopLoss.toFixed(1)} / ₹{a.targetPrice.toFixed(1)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold ${
                        a.latestNetPct === null
                          ? 'text-nv-ink-muted'
                          : a.latestNetPct >= 0
                            ? 'text-emerald-300'
                            : 'text-rose-300'
                      }`}
                    >
                      {fmtSignedPct(a.latestNetPct)}
                    </td>
                    <td className="px-3 py-2 text-right text-nv-ink-muted">
                      {a.mfePct === null ? '—' : `${fmtSignedPct(a.mfePct)} / ${fmtSignedPct(a.maePct)}`}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
