import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  Loader2,
  Play,
  RefreshCw,
} from 'lucide-react';
import type {
  HmBackfillStatusSnapshot,
  HmOptionHistorySummaryResponse,
} from '../../../server/services/hilegaOptionHistoryService';
import type { HmDailyOptionSignalRow } from '../../../server/db/hilegaOptionStatsDb';
import type { NearMonthFuturesSnapshot } from '../../../server/engines/futuresTradeSnapshotEngine';
import { authFetch } from '../../lib/authFetch';

type HmSignalWithFut = HmDailyOptionSignalRow & { futures?: NearMonthFuturesSnapshot };
import { getActiveBrokerConfig } from '../../utils/brokerHeaders';

type AttributionTab = 'STARS' | 'FAMILY' | 'SIGNAL' | 'STYLE' | 'INTEL' | 'RRG' | 'VGM';

export const HilegaExpiryHistoryPanel: React.FC = () => {
  const [selectedSeries, setSelectedSeries] = useState<string>('');
  const [style, setStyle] = useState<string>('ALL');
  const [minStars, setMinStars] = useState<number>(0);
  const [side, setSide] = useState<'ALL' | 'LONG' | 'SHORT'>('ALL');
  const [family, setFamily] = useState<string>('ALL');
  const [sector, setSector] = useState<string>('ALL');
  const [intelAlignment, setIntelAlignment] = useState<string>('ALL');
  const [thresholds, setThresholds] = useState<[number, number, number]>([10, 20, 30]);
  const [attrTab, setAttrTab] = useState<AttributionTab>('STARS');
  const [hidePending, setHidePending] = useState<boolean>(true);

  const [data, setData] = useState<HmOptionHistorySummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [signalsByDate, setSignalsByDate] = useState<Record<string, HmSignalWithFut[]>>({});
  const [loadingDate, setLoadingDate] = useState<string | null>(null);

  const [backfill, setBackfill] = useState<(HmBackfillStatusSnapshot & { ok?: boolean }) | null>(null);
  const [startingBackfill, setStartingBackfill] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const buildFilterQs = useCallback(
    (extra?: Record<string, string>) => {
      const qs = new URLSearchParams();
      if (selectedSeries) qs.set('seriesId', selectedSeries);
      if (style !== 'ALL') qs.set('style', style);
      if (minStars > 0) qs.set('minStars', String(minStars));
      if (side !== 'ALL') qs.set('side', side);
      if (family !== 'ALL') qs.set('family', family);
      if (sector !== 'ALL') qs.set('sector', sector);
      if (intelAlignment !== 'ALL') qs.set('intelAlignment', intelAlignment);
      qs.set('t1', String(thresholds[0]));
      qs.set('t2', String(thresholds[1]));
      qs.set('t3', String(thresholds[2]));
      if (extra) {
        for (const [k, v] of Object.entries(extra)) qs.set(k, v);
      }
      return qs;
    },
    [selectedSeries, style, minStars, side, family, sector, intelAlignment, thresholds]
  );

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = buildFilterQs();
      const res = await authFetch(`/api/hilega-milega/option-history/summary?${qs.toString()}`);
      const json = (await res.json()) as HmOptionHistorySummaryResponse & { error?: string };
      if (!json.ok) {
        setError(json.error ?? 'Failed to load expiry history DB.');
        return;
      }
      setData(json);
      if (!selectedSeries && json.activeSeries?.seriesId) {
        setSelectedSeries(json.activeSeries.seriesId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Expiry history request failed.');
    } finally {
      setLoading(false);
    }
  }, [buildFilterQs, selectedSeries]);

  const loadBackfillStatus = useCallback(async () => {
    try {
      const res = await authFetch('/api/hilega-milega/option-history/backfill/status');
      const json = (await res.json()) as HmBackfillStatusSnapshot & { ok?: boolean };
      if (json.ok) setBackfill(json);
    } catch {
      // ignore transient status poll error
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    void loadBackfillStatus();
    pollRef.current = setInterval(() => {
      void loadBackfillStatus();
    }, 5000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [loadBackfillStatus]);

  const toggleDate = async (dateIst: string) => {
    if (expandedDate === dateIst) {
      setExpandedDate(null);
      return;
    }
    setExpandedDate(dateIst);
    if (signalsByDate[dateIst]) return;
    setLoadingDate(dateIst);
    try {
      const qs = buildFilterQs({ tradingDateIst: dateIst });
      const res = await authFetch(`/api/hilega-milega/option-history/signals?${qs.toString()}`);
      const json = (await res.json()) as { ok?: boolean; rows?: HmDailyOptionSignalRow[] };
      if (json.ok && Array.isArray(json.rows)) {
        setSignalsByDate((prev) => ({ ...prev, [dateIst]: json.rows ?? [] }));
      }
    } finally {
      setLoadingDate(null);
    }
  };

  const syncFromLifecycle = async () => {
    setStartingBackfill(true);
    setError(null);
    try {
      const res = await authFetch('/api/hilega-milega/option-history/sync-from-lifecycle', {
        method: 'POST',
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!json.ok) {
        setError(json.error ?? 'Failed to sync from Signal Tracker.');
        return;
      }
      setSignalsByDate({});
      await loadSummary();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync request failed.');
    } finally {
      setStartingBackfill(false);
    }
  };

  const triggerBackfill = async (mode: 'FAST_RESUME' | 'FULL_RESCAN') => {
    setStartingBackfill(true);
    setError(null);
    try {
      const effectiveBroker = getActiveBrokerConfig();
      const res = await authFetch('/api/hilega-milega/option-history/backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seriesId: selectedSeries || undefined,
          mode,
          brokerConfig: effectiveBroker,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        status?: HmBackfillStatusSnapshot;
        error?: string;
      };
      if (!json.ok) {
        setError(json.error ?? 'Failed to start backfill.');
        return;
      }
      if (json.status) setBackfill({ ok: true, ...json.status });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backfill request failed.');
    } finally {
      setStartingBackfill(false);
    }
  };

  const exportCsv = () => {
    const sid = selectedSeries || data?.activeSeries?.seriesId || '';
    const qs = sid ? `?seriesId=${encodeURIComponent(sid)}` : '';
    window.open(`/api/hilega-milega/option-history/export.csv${qs}`, '_blank');
  };

  const c = data?.cumulative;
  const [t1, t2, t3] = thresholds;

  const attrRows =
    attrTab === 'STARS'
      ? data?.byStarTier ?? []
      : attrTab === 'FAMILY'
        ? data?.bySignalFamily ?? []
        : attrTab === 'SIGNAL'
          ? data?.bySignal ?? []
          : attrTab === 'STYLE'
            ? data?.byStyle ?? []
            : attrTab === 'INTEL'
              ? data?.byIntelAlignment ?? []
              : attrTab === 'RRG'
                ? data?.byRrgQuadrant ?? []
                : data?.byVgmGrade ?? [];

  return (
    <div className="space-y-3">
      {/* Header & Actions */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-nv-ink">
              <Database className="w-4 h-4 text-emerald-400" />
              Expiry Cycle Option Analytics (hm_option_stats.db)
            </span>
            {data && data.allSeries.length > 0 && (
              <select
                value={selectedSeries || data.activeSeries.seriesId}
                onChange={(e) => {
                  setSelectedSeries(e.target.value);
                  setSignalsByDate({});
                }}
                aria-label="Expiry series"
                className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
              >
                {data.allSeries.map((s) => (
                  <option key={s.seriesId} value={s.seriesId}>
                    {s.seriesId} ({s.firstTradingDayIst} → {s.expiryDateIst})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => void syncFromLifecycle()}
              disabled={startingBackfill}
              title="Copy all already-synced LIVE option trades from Signal Tracker into hm_option_stats.db (0 API calls)"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 cursor-pointer disabled:opacity-50"
            >
              <Database className="w-3.5 h-3.5" />
              Sync from Tracker (0 API)
            </button>
            <button
              type="button"
              onClick={() => void triggerBackfill('FAST_RESUME')}
              disabled={startingBackfill || Boolean(backfill?.running)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 border border-sky-500/40 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25 cursor-pointer disabled:opacity-50"
            >
              {backfill?.running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              Fast Resume
            </button>
            <button
              type="button"
              onClick={() => void triggerBackfill('FULL_RESCAN')}
              disabled={startingBackfill || Boolean(backfill?.running)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-[11px] font-semibold text-nv-ink-2 hover:border-amber-500/50 cursor-pointer disabled:opacity-50"
            >
              Full Rescan
            </button>
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-[11px] font-semibold text-nv-ink hover:border-emerald-500/50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => void loadSummary()}
              disabled={loading}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-[11px] font-semibold text-nv-ink hover:border-sky-500/50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <select
            value={style}
            onChange={(e) => setStyle(e.target.value)}
            aria-label="Style filter"
            className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink"
          >
            <option value="ALL">All Styles</option>
            <option value="INTRADAY">Intraday</option>
            <option value="SWING">Swing</option>
            <option value="POSITIONAL">Positional</option>
            <option value="INVESTMENT">Investment</option>
          </select>

          <select
            value={minStars}
            onChange={(e) => setMinStars(Number(e.target.value))}
            aria-label="Minimum stars"
            className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink"
          >
            <option value={0}>All Stars</option>
            <option value={4}>4★+</option>
            <option value={5}>5★+</option>
            <option value={6}>6★+</option>
            <option value={7}>7★ Only</option>
          </select>

          <select
            value={side}
            onChange={(e) => setSide(e.target.value as 'ALL' | 'LONG' | 'SHORT')}
            aria-label="Side filter"
            className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink"
          >
            <option value="ALL">Long + Short</option>
            <option value="LONG">CE / Long</option>
            <option value="SHORT">PE / Short</option>
          </select>

          <select
            value={family}
            onChange={(e) => setFamily(e.target.value)}
            aria-label="Signal family filter"
            className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink"
          >
            <option value="ALL">All Families</option>
            <option value="REVERSAL">Reversal</option>
            <option value="DIV_EARLY">Early Div</option>
            <option value="ADD_20SMA">Add @ 20 SMA</option>
            <option value="BREAKOUT">Breakout</option>
            <option value="OTHER">Other</option>
          </select>

          <select
            value={intelAlignment}
            onChange={(e) => setIntelAlignment(e.target.value)}
            aria-label="Intel alignment filter"
            className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink"
          >
            <option value="ALL">All Intel (VGM+RRG)</option>
            <option value="ALIGNED">Aligned Only</option>
            <option value="NEUTRAL">Neutral</option>
            <option value="CONFLICT">Conflict</option>
          </select>

          {data && data.sectors.length > 0 && (
            <select
              value={sector}
              onChange={(e) => setSector(e.target.value)}
              aria-label="Sector filter"
              className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink"
            >
              <option value="ALL">All Sectors</option>
              {data.sectors.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          )}

            <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={hidePending}
                onChange={(e) => setHidePending(e.target.checked)}
                className="accent-emerald-500"
              />
              Evaluated Only
            </label>
          <div className="inline-flex items-center gap-1 rounded bg-nv-canvas border border-nv-border px-2 py-0.5 text-nv-ink-muted">
            <span>Hits %:</span>
            {([0, 1, 2] as const).map((idx) => (
              <input
                key={idx}
                type="number"
                min={1}
                max={200}
                value={thresholds[idx]}
                aria-label={`Hit threshold ${idx + 1}`}
                onChange={(e) => {
                  const val = Math.max(1, Math.min(200, Number(e.target.value) || 10));
                  setThresholds((prev) => {
                    const next: [number, number, number] = [prev[0], prev[1], prev[2]];
                    next[idx] = val;
                    return next;
                  });
                }}
                className="w-10 bg-transparent text-nv-ink font-semibold text-center outline-none"
              />
            ))}
          </div>
        </div>

        {/* Backfill status strip */}
        {backfill && (backfill.running || backfill.datesTotal > 0) && (
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2 text-sky-200 tabular-nums">
            <span>
              {backfill.running
                ? `Backfilling (${backfill.mode}) · ${backfill.currentDateIst ?? '...'}`
                : `Last Backfill (${backfill.mode}) complete`}{' '}
              · {backfill.datesDone}/{backfill.datesTotal} days · {backfill.signalsUpdated} updated ·{' '}
              Warehouse hits: {backfill.warehouseHits}
            </span>
            {backfill.lastError && <span className="text-rose-300">{backfill.lastError}</span>}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Primary KPIs */}
      {c && (
        <div className="space-y-2 tabular-nums">
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">Recorded Setups</div>
              <div className="text-lg font-bold text-nv-ink">{c.totalSetups}</div>
              <div className="text-[10px] text-nv-ink-muted">
                {c.evaluatedCount} eval · {c.tradingDaysCount}d
              </div>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">Hit +{t1}%</div>
              <div className="text-lg font-bold text-emerald-300">{c.hit10RatePct.toFixed(1)}%</div>
              <div className="text-[10px] text-nv-ink-muted">
                CE {c.ceHit10RatePct}% · PE {c.peHit10RatePct}%
              </div>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">Hit +{t2}%</div>
              <div className="text-lg font-bold text-sky-300">{c.hit20RatePct.toFixed(1)}%</div>
              <div className="text-[10px] text-nv-ink-muted">
                CE {c.ceHit20RatePct}% · PE {c.peHit20RatePct}%
              </div>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">Hit +{t3}%</div>
              <div className="text-lg font-bold text-indigo-300">{c.hit30RatePct.toFixed(1)}%</div>
              <div className="text-[10px] text-nv-ink-muted">
                CE {c.ceHit30RatePct}% · PE {c.peHit30RatePct}%
              </div>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">Avg Max Gain</div>
              <div className="text-lg font-bold text-amber-300">
                {c.avgMaxSameDayGainPct > 0 ? '+' : ''}
                {c.avgMaxSameDayGainPct.toFixed(2)}%
              </div>
              <div className="text-[10px] text-nv-ink-muted">Best +{c.bestWinPct.toFixed(1)}%</div>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
              <div className="text-[10px] text-nv-ink-muted uppercase">Day Close WR</div>
              <div className="text-lg font-bold text-nv-ink">{c.dayCloseWinRatePct.toFixed(1)}%</div>
              <div className="text-[10px] text-nv-ink-muted">
                Avg {c.avgDayCloseGainPct > 0 ? '+' : ''}
                {c.avgDayCloseGainPct.toFixed(2)}%
              </div>
            </div>
          </div>

          {/* Downside & Tail-Risk Strip */}
          <div className="grid grid-cols-2 md:grid-cols-6 gap-2 text-[11px]">
            <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between">
              <span className="text-nv-ink-muted">Avg Win</span>
              <span className="font-bold text-emerald-300">+{c.avgWinPct.toFixed(1)}%</span>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between">
              <span className="text-nv-ink-muted">Avg Loss</span>
              <span className="font-bold text-rose-300">{c.avgLossPct.toFixed(1)}%</span>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between">
              <span className="text-nv-ink-muted">Profit Factor</span>
              <span className="font-bold text-nv-ink">
                {c.profitFactor != null ? c.profitFactor.toFixed(2) : '—'}
              </span>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between">
              <span className="text-nv-ink-muted">Worst Loss</span>
              <span className="font-bold text-rose-300">{c.worstLossPct.toFixed(1)}%</span>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between">
              <span className="text-nv-ink-muted">Never Positive</span>
              <span className="font-bold text-amber-300">
                {c.neverPositiveCount} ({c.neverPositivePct}%)
              </span>
            </div>
            <div className="rounded-lg border border-nv-border bg-nv-surface px-3 py-2 flex items-center justify-between">
              <span className="text-nv-ink-muted">Round-Trip Loss</span>
              <span className="font-bold text-rose-300">
                {c.roundTripLossCount} ({c.roundTripLossPct}%)
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Dimensional Attribution Matrix */}
      {data && (
        <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
          <div className="px-3 py-2 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-nv-ink">Attribution Breakdown</span>
            <div className="inline-flex flex-wrap gap-1 bg-nv-canvas border border-nv-border rounded p-0.5 text-[10px]">
              {(
                [
                  { id: 'STARS', label: 'Star Tiers' },
                  { id: 'FAMILY', label: 'Signal Family' },
                  { id: 'SIGNAL', label: 'Raw Signal' },
                  { id: 'STYLE', label: 'Style' },
                  { id: 'INTEL', label: 'Intel (VGM+RRG)' },
                  { id: 'RRG', label: 'RRG Quadrant' },
                  { id: 'VGM', label: 'VGM Grade' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAttrTab(tab.id)}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                    attrTab === tab.id
                      ? 'bg-sky-500 text-slate-950 font-bold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
          <table className="w-full text-left border-collapse text-[11px] tabular-nums">
            <thead className="bg-nv-canvas text-nv-ink-muted border-b border-nv-border">
              <tr>
                <th className="px-3 py-2">Bucket</th>
                <th className="px-3 py-2 text-right">Setups</th>
                <th className="px-3 py-2 text-right">CE / PE</th>
                <th className="px-3 py-2 text-right">+{t1}%</th>
                <th className="px-3 py-2 text-right">+{t2}%</th>
                <th className="px-3 py-2 text-right">+{t3}%</th>
                <th className="px-3 py-2 text-right">Avg Max</th>
                <th className="px-3 py-2 text-right">EOD WR</th>
                <th className="px-3 py-2 text-right">Avg Loss</th>
                <th className="px-3 py-2 text-right">Never+ / RT</th>
              </tr>
            </thead>
            <tbody>
              {attrRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-6 text-center text-nv-ink-muted">
                    No attribution data yet for the selected filters.
                  </td>
                </tr>
              ) : (
                attrRows.map((row) => (
                  <tr key={row.key} className="border-b border-nv-border/50">
                    <td className="px-3 py-2 font-semibold text-nv-ink">{row.label}</td>
                    <td className="px-3 py-2 text-right text-nv-ink-2">
                      {row.evaluatedCount}/{row.total}
                    </td>
                    <td className="px-3 py-2 text-right text-nv-ink-muted">
                      {row.ceCount} / {row.peCount}
                    </td>
                    <td className="px-3 py-2 text-right text-emerald-300 font-semibold">
                      {row.hit10RatePct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right text-sky-300">
                      {row.hit20RatePct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right text-indigo-300">
                      {row.hit30RatePct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right text-amber-300">
                      {row.avgMaxGainPct > 0 ? '+' : ''}
                      {row.avgMaxGainPct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right text-nv-ink">
                      {row.dayCloseWinRatePct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right text-rose-300">
                      {row.avgLossPct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right text-nv-ink-muted">
                      {row.neverPositiveCount} / {row.roundTripLossCount}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Expandable Daily Summaries */}
      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        <div className="px-3 py-2 text-xs font-bold text-nv-ink border-b border-nv-border">
          Daily Expiry Series Breakdown (click a row to drill down)
        </div>
        <table className="w-full text-left border-collapse text-[11px] tabular-nums">
          <thead className="bg-nv-canvas text-nv-ink-muted border-b border-nv-border">
            <tr>
              <th className="px-3 py-2">Trading Date</th>
              <th className="px-3 py-2 text-right">Setups</th>
              <th className="px-3 py-2 text-right">CE / PE</th>
              <th className="px-3 py-2 text-right">+{t1}% Rate</th>
              <th className="px-3 py-2 text-right">+{t2}% Rate</th>
              <th className="px-3 py-2 text-right">Avg Max Gain</th>
              <th className="px-3 py-2 text-right">EOD WR</th>
              <th className="px-3 py-2 text-right">Avg EOD</th>
            </tr>
          </thead>
          <tbody>
            {!data || data.dailySummaries.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-nv-ink-muted">
                  No option telemetry recorded yet for this expiry cycle. Connect a broker and run a Live Scan to populate hm_option_stats.db.
                </td>
              </tr>
            ) : (
              data.dailySummaries.map((d) => {
                const isOpen = expandedDate === d.tradingDateIst;
                const daySignals = signalsByDate[d.tradingDateIst] ?? [];
                return (
                  <React.Fragment key={d.tradingDateIst}>
                    <tr
                      onClick={() => void toggleDate(d.tradingDateIst)}
                      className="border-b border-nv-border/50 hover:bg-nv-canvas/50 cursor-pointer"
                    >
                      <td className="px-3 py-2 font-semibold text-nv-ink flex items-center gap-1.5">
                        {isOpen ? (
                          <ChevronDown className="w-3.5 h-3.5 text-sky-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-nv-ink-muted" />
                        )}
                        {d.tradingDateIst}
                      </td>
                      <td className="px-3 py-2 text-right text-nv-ink-2">{d.total}</td>
                      <td className="px-3 py-2 text-right text-nv-ink-muted">
                        {d.ceCount} / {d.peCount}
                      </td>
                      <td className="px-3 py-2 text-right text-emerald-300">
                        {d.hit10RatePct.toFixed(1)}%
                      </td>
                      <td className="px-3 py-2 text-right text-sky-300">
                        {d.hit20RatePct.toFixed(1)}%
                      </td>
                      <td className="px-3 py-2 text-right text-amber-300">
                        {d.avgMaxGainPct > 0 ? '+' : ''}
                        {d.avgMaxGainPct.toFixed(2)}%
                      </td>
                      <td className="px-3 py-2 text-right text-nv-ink">
                        {d.dayCloseWinRatePct.toFixed(0)}%
                      </td>
                      <td className="px-3 py-2 text-right text-nv-ink">
                        {d.avgDayCloseGainPct > 0 ? '+' : ''}
                        {d.avgDayCloseGainPct.toFixed(2)}%
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-nv-canvas/40">
                        <td colSpan={8} className="p-2">
                          {loadingDate === d.tradingDateIst ? (
                            <div className="py-3 text-center text-[11px] text-nv-ink-muted">
                              Loading signals for {d.tradingDateIst}...
                            </div>
                          ) : (
                            <div className="rounded-lg border border-nv-border overflow-x-auto">
                              <table className="w-full text-left border-collapse text-[10px] tabular-nums">
                                <thead className="bg-nv-surface text-nv-ink-muted border-b border-nv-border">
                                  <tr>
                                    <th className="px-2 py-1.5">Ticker</th>
                                    <th className="px-2 py-1.5">Style</th>
                                    <th className="px-2 py-1.5">Contract</th>
                                    <th className="px-2 py-1.5">Signal</th>
                                    <th className="px-2 py-1.5">Intel</th>
                                    <th className="px-2 py-1.5 text-right">Entry Opt</th>
                                    <th className="px-2 py-1.5 text-right">Max Gain</th>
                                    <th className="px-2 py-1.5 text-right">EOD Gain</th>
                                    <th className="px-2 py-1.5 text-right">FUT Curr / Pk</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {(hidePending
                                    ? daySignals.filter((r) => r.entryOptionPrice != null && r.entryOptionPrice > 0)
                                    : daySignals
                                  ).map((r) => (
                                    <tr
                                      key={`${r.ticker}-${r.style}-${r.signal}-${r.side}`}
                                      className="border-b border-nv-border/40"
                                    >
                                      <td className="px-2 py-1.5 font-bold text-nv-ink">
                                        {r.ticker}
                                      </td>
                                      <td className="px-2 py-1.5 text-nv-ink-muted">{r.style}</td>
                                      <td className="px-2 py-1.5 text-nv-ink-2">
                                        {r.strike > 0 ? `${r.strike} ${r.optionType}` : `Pending ${r.optionType}`}
                                      </td>
                                      <td className="px-2 py-1.5 text-nv-ink-2">
                                        {r.signal} ({r.stars}★)
                                      </td>
                                      <td className="px-2 py-1.5 text-nv-ink-muted">
                                        {r.intelAlignmentAtEntry ?? '—'}
                                      </td>
                                      <td className="px-2 py-1.5 text-right text-nv-ink">
                                        {r.entryOptionPrice != null
                                          ? `₹${r.entryOptionPrice.toFixed(2)}`
                                          : '—'}
                                      </td>
                                      <td className="px-2 py-1.5 text-right text-emerald-300">
                                        {r.maxSameDayGainPct != null
                                          ? `${r.maxSameDayGainPct > 0 ? '+' : ''}${r.maxSameDayGainPct.toFixed(2)}%`
                                          : '—'}
                                      </td>
                                      <td className="px-2 py-1.5 text-right text-nv-ink">
                                        {r.dayCloseGainPct != null
                                          ? `${r.dayCloseGainPct > 0 ? '+' : ''}${r.dayCloseGainPct.toFixed(2)}%`
                                          : '—'}
                                      </td>
                                      <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap">
                                        {r.futures?.futPriceStatus === 'LIVE' ? (
                                          <span className="text-sky-700 dark:text-sky-300">
                                            {(r.futures.futCurrentGainPct ?? 0) > 0 ? '+' : ''}
                                            {(r.futures.futCurrentGainPct ?? 0).toFixed(2)}% / +
                                            {(r.futures.futPeakGainPct ?? 0).toFixed(2)}%
                                          </span>
                                        ) : (
                                          <span className="text-nv-ink-muted">—</span>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
