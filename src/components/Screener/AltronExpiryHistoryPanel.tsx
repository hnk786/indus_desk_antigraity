import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { authFetch } from '../../lib/authFetch';
import { getActiveBrokerConfig } from '../../utils/brokerHeaders';

interface ExpirySeriesRow {
  seriesId: string;
  expiryDateIst: string;
  prevExpiryDateIst: string;
  firstTradingDayIst: string;
  createdAtIso: string;
}

interface ActiveExpiryCycle {
  seriesId: string;
  expiryDateIst: string;
  prevExpiryDateIst: string;
  firstTradingDayIst: string;
  tradingDays: string[];
}

interface UpstoxRateBudgetSnapshot {
  used1m: number;
  cap1m: number;
  used30m: number;
  cap30m: number;
  remaining30m: number;
  resetInSec: number;
}

interface BackfillStatusSnapshot {
  running: boolean;
  mode?: 'FAST_RESUME' | 'FULL_RESCAN';
  phase?: 'IDLE' | 'PROBE' | 'EQUITY_DISCOVERY' | 'OPTION_RESUME' | 'DONE';
  seriesId: string | null;
  firstTradingDayIst: string | null;
  expiryDateIst: string | null;
  tickersTotal: number;
  tickersDone: number;
  contractsTotal?: number;
  contractsDone?: number;
  cacheHits?: number;
  signalsEvaluated: number;
  signalsNoOptionData: number;
  currentTicker: string | null;
  startedAtIso: string | null;
  finishedAtIso: string | null;
  lastError: string | null;
  httpErrorsByStatus?: Record<string, number>;
  quota?: UpstoxRateBudgetSnapshot;
}

interface BackfillJobRow {
  seriesId: string;
  tradeDateIst: string;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  tickersTotal: number;
  tickersDone: number;
  signalsFound: number;
  errorText: string | null;
  updatedAtIso: string;
}

interface DailyStatsSummaryRow {
  seriesId: string;
  tradeDateIst: string;
  totalFnoSetups: number;
  evaluatedSetups: number;
  ceCount: number;
  peCount: number;
  hit10Count: number;
  hit20Count: number;
  hit30Count: number;
  hit10Pct: number;
  hit20Pct: number;
  hit30Pct: number;
  ceHit10Pct: number;
  ceHit20Pct: number;
  ceHit30Pct: number;
  peHit10Pct: number;
  peHit20Pct: number;
  peHit30Pct: number;
  avgMaxGainPct: number;
  avgDayClosePct: number;
  dayCloseWins: number;
  dayCloseWinRatePct: number;
  dayCloseLosses?: number;
  dayCloseLossRatePct?: number;
  avgWinPct?: number;
  avgLossPct?: number;
  worstLossPct?: number;
  bestWinPct?: number;
  neverPositiveCount?: number;
  neverPositivePct?: number;
  roundTripLossCount?: number;
  roundTripLossPct?: number;
  updatedAtIso: string;
}

interface SeriesCumulativeStats {
  seriesId: string;
  tradingDays: number;
  totalFnoSetups: number;
  evaluatedSetups: number;
  ceCount: number;
  peCount: number;
  hit1Count: number;
  hit2Count: number;
  hit3Count: number;
  hit1Pct: number;
  hit2Pct: number;
  hit3Pct: number;
  ceHit1Pct: number;
  ceHit2Pct: number;
  ceHit3Pct: number;
  peHit1Pct: number;
  peHit2Pct: number;
  peHit3Pct: number;
  avgMaxGainPct: number;
  avgDayClosePct: number;
  dayCloseWins: number;
  dayCloseWinRatePct: number;
  dayCloseLosses?: number;
  dayCloseLossRatePct?: number;
  avgWinPct?: number;
  avgLossPct?: number;
  winLossRatio?: number | null;
  profitFactor?: number | null;
  worstLossPct?: number;
  bestWinPct?: number;
  neverPositiveCount?: number;
  neverPositivePct?: number;
  roundTripLossCount?: number;
  roundTripLossPct?: number;
  lossLe10Count?: number;
  lossLe20Count?: number;
  lossLe30Count?: number;
  thresholds: [number, number, number];
}

interface StarTierStatsRow {
  key: 'ALL' | '5+' | '6+' | '5' | '6' | '7';
  label: string;
  filterMinStars: 0 | 5 | 6 | 7 | null;
  totalFnoSetups: number;
  evaluatedSetups: number;
  ceCount: number;
  peCount: number;
  hit1Count: number;
  hit2Count: number;
  hit3Count: number;
  hit1Pct: number;
  hit2Pct: number;
  hit3Pct: number;
  ceHit1Pct: number;
  peHit1Pct: number;
  avgMaxGainPct: number;
  avgDayClosePct: number;
  dayCloseWins: number;
  dayCloseWinRatePct: number;
  dayCloseLosses?: number;
  dayCloseLossRatePct?: number;
  avgLossPct?: number;
  worstLossPct?: number;
  neverPositiveCount?: number;
  roundTripLossCount?: number;
}

interface DailyOptionSignalRow {
  id: number;
  seriesId: string;
  tradeDateIst: string;
  ticker: string;
  sector?: string | null;
  orbSide: 'LONG' | 'SHORT';
  orbStars: number;
  orbSignalState: string;
  secondCloseTimeIst: string;
  secondCloseSpot: number;
  optionType: 'CE' | 'PE';
  strike: number;
  expiryDateIst: string;
  tradingSymbol?: string | null;
  lotSize?: number | null;
  entryOptionPrice?: number | null;
  maxSameDayHighAfter?: number | null;
  maxSameDayGainPct?: number | null;
  hit10: boolean;
  hit20: boolean;
  hit30: boolean;
  dayClosePrice?: number | null;
  dayCloseTimeIst?: string | null;
  dayCloseGainPct?: number | null;
  dataSource?: string | null;
  status: 'EVALUATED' | 'NO_OPTION_DATA';
  recordedAtIso: string;
  futures?: {
    contractKey: string | null;
    futCurrentGainPct: number | null;
    futPeakGainPct: number | null;
    futMarginCurrentPct: number | null;
    entryBasisPct: number | null;
    entryOiBuildup: string | null;
    futPriceStatus: 'LIVE' | 'AWAITING_FUT_BARS' | 'N_A';
  };
}

interface AltronExpiryHistoryPanelProps {
  brokerConfig?: BrokerConfig;
  onInspectStock?: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
}

const THRESHOLD_PRESETS: Array<[number, number, number]> = [
  [5, 15, 25],
  [10, 20, 30],
  [15, 30, 50],
];

function fmtPct(v: number | null | undefined, showPlus = true): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const sign = showPlus && v > 0 ? '+' : '';
  return `${sign}${v.toFixed(1)}%`;
}

function fmtPrice(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `₹${v.toFixed(2)}`;
}

export const AltronExpiryHistoryPanel: React.FC<AltronExpiryHistoryPanelProps> = ({
  brokerConfig,
  onInspectStock,
}) => {
  const [seriesList, setSeriesList] = useState<ExpirySeriesRow[]>([]);
  const [activeCycle, setActiveCycle] = useState<ActiveExpiryCycle | null>(null);
  const [selectedSeriesId, setSelectedSeriesId] = useState<string>('');
  const [minStars, setMinStars] = useState<0 | 5 | 6 | 7>(0);
  const [side, setSide] = useState<'ALL' | 'LONG' | 'SHORT'>('ALL');
  const [sector, setSector] = useState<string>('ALL');
  const [activeSideOnly, setActiveSideOnly] = useState(false);
  const [thresholds, setThresholds] = useState<[number, number, number]>([10, 20, 30]);

  const [cumulative, setCumulative] = useState<SeriesCumulativeStats | null>(null);
  const [dailyRows, setDailyRows] = useState<DailyStatsSummaryRow[]>([]);
  const [byStar, setByStar] = useState<StarTierStatsRow[]>([]);
  const [sectors, setSectors] = useState<string[]>([]);
  const [jobs, setJobs] = useState<BackfillJobRow[]>([]);
  const [backfill, setBackfill] = useState<BackfillStatusSnapshot | null>(null);

  const [loadingSeries, setLoadingSeries] = useState(false);
  const [loadingDaily, setLoadingDaily] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startingBackfill, setStartingBackfill] = useState(false);
  const [forceRefresh, setForceRefresh] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [signalsByDate, setSignalsByDate] = useState<Record<string, DailyOptionSignalRow[]>>({});
  const [loadingDate, setLoadingDate] = useState<string | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const prevRunningRef = useRef<boolean>(false);

  const loadSeries = useCallback(async () => {
    setLoadingSeries(true);
    setError(null);
    try {
      const res = await authFetch('/api/altron/history/series');
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to load expiry series.');
      }
      const nextList: ExpirySeriesRow[] = json.series ?? [];
      setSeriesList(nextList);
      setActiveCycle(json.activeCycle ?? null);
      if (json.backfill) setBackfill(json.backfill);
      setSelectedSeriesId((prev) => {
        if (prev && nextList.some((s) => s.seriesId === prev)) return prev;
        return json.activeCycle?.seriesId || nextList[0]?.seriesId || '';
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load expiry series.');
    } finally {
      setLoadingSeries(false);
    }
  }, []);

  const loadDaily = useCallback(async () => {
    if (!selectedSeriesId) return;
    setLoadingDaily(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        seriesId: selectedSeriesId,
        minStars: String(minStars),
        side,
        sector,
        activeSideOnly: activeSideOnly ? '1' : '0',
        t1: String(thresholds[0]),
        t2: String(thresholds[1]),
        t3: String(thresholds[2]),
      });
      const res = await authFetch(`/api/altron/history/daily?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to load daily stats.');
      }
      setCumulative(json.cumulative ?? null);
      setDailyRows(json.daily ?? []);
      setByStar(json.byStar ?? []);
      setSectors(json.sectors ?? []);
      setJobs(json.jobs ?? []);
      if (json.backfill) setBackfill(json.backfill);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load daily stats.');
    } finally {
      setLoadingDaily(false);
    }
  }, [selectedSeriesId, minStars, side, sector, activeSideOnly, thresholds]);

  const loadSignalsForDate = useCallback(
    async (dateIst: string) => {
      if (!selectedSeriesId) return;
      setLoadingDate(dateIst);
      try {
        const qs = new URLSearchParams({
          seriesId: selectedSeriesId,
          dateIst,
          minStars: String(minStars),
          side,
          sector,
          activeSideOnly: activeSideOnly ? '1' : '0',
        });
        const res = await authFetch(`/api/altron/history/signals?${qs.toString()}`);
        const json = await res.json();
        if (!res.ok || !json.ok) {
          throw new Error(json.error || `Failed to load signals for ${dateIst}.`);
        }
        setSignalsByDate((prev) => ({ ...prev, [dateIst]: json.rows ?? [] }));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load day signals.');
      } finally {
        setLoadingDate(null);
      }
    },
    [selectedSeriesId, minStars, side, sector, activeSideOnly]
  );

  useEffect(() => {
    void loadSeries();
  }, [loadSeries]);

  useEffect(() => {
    setSignalsByDate({});
    void loadDaily();
  }, [loadDaily]);

  // Reload currently expanded drilldown when filters change
  useEffect(() => {
    if (expandedDate && selectedSeriesId) {
      void loadSignalsForDate(expandedDate);
    }
  }, [expandedDate, selectedSeriesId, minStars, side, sector, loadSignalsForDate]);

  // Poll backfill status every 2s while running
  useEffect(() => {
    const isRunning = Boolean(backfill?.running);
    if (prevRunningRef.current && !isRunning) {
      // Backfill just completed — refresh DB data
      void loadSeries();
      void loadDaily();
      if (expandedDate) void loadSignalsForDate(expandedDate);
    }
    prevRunningRef.current = isRunning;

    if (!isRunning) {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }

    pollTimerRef.current = window.setInterval(async () => {
      try {
        const res = await authFetch('/api/altron/history/backfill/status');
        const json = await res.json();
        if (json.ok && json.backfill) {
          setBackfill(json.backfill);
        }
      } catch {
        // Ignore transient poll error
      }
    }, 2000);

    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [backfill?.running, expandedDate, loadDaily, loadSeries, loadSignalsForDate]);

  const handleStartBackfill = async () => {
    setStartingBackfill(true);
    setError(null);
    try {
      const effectiveBroker =
        brokerConfig?.accessToken && brokerConfig.accessToken.trim().length > 4
          ? brokerConfig
          : getActiveBrokerConfig();
      const res = await authFetch('/api/altron/history/backfill', {
        method: 'POST',
        body: JSON.stringify({
          brokerConfig: effectiveBroker,
          forceRefresh,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to start historical backfill.');
      }
      if (json.backfill) setBackfill(json.backfill);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start historical backfill.');
    } finally {
      setStartingBackfill(false);
    }
  };

  const handleExportCsv = async () => {
    if (!selectedSeriesId) return;
    setExportingCsv(true);
    try {
      const res = await authFetch(
        `/api/altron/history/export.csv?seriesId=${encodeURIComponent(selectedSeriesId)}`
      );
      if (!res.ok) {
        throw new Error('Failed to export CSV.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `altron-expiry-stats-${selectedSeriesId}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      setExportingCsv(false);
    }
  };

  const toggleDateRow = (dateIst: string) => {
    if (expandedDate === dateIst) {
      setExpandedDate(null);
      return;
    }
    setExpandedDate(dateIst);
    if (!signalsByDate[dateIst]) {
      void loadSignalsForDate(dateIst);
    }
  };

  const selectedSeries = useMemo(
    () => seriesList.find((s) => s.seriesId === selectedSeriesId) ?? null,
    [seriesList, selectedSeriesId]
  );

  const jobByDate = useMemo(() => {
    const m = new Map<string, BackfillJobRow>();
    for (const j of jobs) m.set(j.tradeDateIst, j);
    return m;
  }, [jobs]);

  const isOptionPhase = backfill?.phase === 'OPTION_RESUME' || (!backfill?.tickersTotal && (backfill?.contractsTotal ?? 0) > 0);
  const progressDone = isOptionPhase ? (backfill?.contractsDone ?? 0) : (backfill?.tickersDone ?? 0);
  const progressTotal = isOptionPhase ? (backfill?.contractsTotal ?? 0) : (backfill?.tickersTotal ?? 0);
  const progressPct =
    backfill && progressTotal > 0
      ? Math.min(100, Math.round((progressDone / progressTotal) * 100))
      : 0;

  const [t1, t2, t3] = thresholds;

  return (
    <div className="p-4 space-y-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-nv-border bg-nv-surface-2/40 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-nv-ink">
            <Database className="w-4 h-4 text-amber-400" />
            <span>Expiry Series DB</span>
          </div>

          <select
            value={selectedSeriesId}
            onChange={(e) => {
              setSelectedSeriesId(e.target.value);
              setExpandedDate(null);
            }}
            className="bg-nv-canvas border border-nv-border rounded px-2 py-1 text-xs font-semibold text-nv-ink"
            aria-label="Select expiry series"
          >
            {seriesList.length === 0 && (
              <option value="">Loading series...</option>
            )}
            {seriesList.map((s) => (
              <option key={s.seriesId} value={s.seriesId}>
                {s.seriesId} ({s.firstTradingDayIst} → {s.expiryDateIst})
              </option>
            ))}
          </select>

          {selectedSeries && (
            <span className="text-[11px] text-nv-ink-muted">
              Prev expiry: <span className="font-mono text-nv-ink">{selectedSeries.prevExpiryDateIst}</span>
              {activeCycle?.seriesId === selectedSeries.seriesId && (
                <>
                  {' · '}
                  <span className="font-mono text-nv-ink">{activeCycle.tradingDays.length}</span>{' '}
                  trading days (excl. weekends &amp; NSE holidays)
                </>
              )}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {backfill?.quota && (
            <span
              className={`inline-flex items-center px-2 py-1 rounded font-mono text-[10px] font-semibold border ${
                backfill.quota.remaining30m < 100
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  : backfill.quota.remaining30m < 400
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              }`}
              title={`1m: ${backfill.quota.used1m}/${backfill.quota.cap1m} · Resets in ${Math.ceil(backfill.quota.resetInSec / 60)}m`}
            >
              30m Quota: {backfill.quota.remaining30m}/{backfill.quota.cap30m} left
            </span>
          )}

          <label className="inline-flex items-center gap-1 text-[11px] text-nv-ink-muted cursor-pointer select-none">
            <input
              type="checkbox"
              checked={forceRefresh}
              onChange={(e) => setForceRefresh(e.target.checked)}
              className="rounded border-nv-border"
            />
            Full re-scan (incl. equity)
          </label>

          <button
            type="button"
            disabled={startingBackfill || Boolean(backfill?.running)}
            onClick={handleStartBackfill}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-60 cursor-pointer"
          >
            {backfill?.running || startingBackfill ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Database className="w-3.5 h-3.5" />
            )}
            {backfill?.running
              ? `${isOptionPhase ? 'Contracts' : 'Scanning'} ${progressPct}%...`
              : forceRefresh
              ? 'Full Re-Scan (DB)'
              : 'Resume Missing Options (Fast)'}
          </button>

          <button
            type="button"
            onClick={() => {
              void loadSeries();
              void loadDaily();
            }}
            disabled={loadingDaily || loadingSeries}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-semibold border border-nv-border bg-nv-canvas text-nv-ink hover:bg-nv-surface-2 disabled:opacity-60 cursor-pointer"
            title="Refresh DB stats"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingDaily ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!selectedSeriesId || exportingCsv}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-semibold border border-nv-border bg-nv-canvas text-nv-ink hover:bg-nv-surface-2 disabled:opacity-60 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Error / Backfill Status Banner */}
      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {backfill?.running && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
            <span className="font-semibold">
              {isOptionPhase ? 'Fast Resume Options' : 'Equity Discovery'} ({backfill.firstTradingDayIst} → {backfill.expiryDateIst}) ·{' '}
              <span className="font-mono">{backfill.currentTicker ?? '...'}</span>
            </span>
            <span className="font-mono">
              {isOptionPhase ? 'Contracts' : 'Tickers'} {progressDone}/{progressTotal} ({progressPct}%) ·{' '}
              {backfill.signalsEvaluated} eval · {backfill.cacheHits ?? 0} cached · {backfill.signalsNoOptionData} no data
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-nv-canvas overflow-hidden">
            <div
              className="h-full bg-amber-400 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      {!backfill?.running && (backfill?.lastError || (backfill?.httpErrorsByStatus && Object.keys(backfill.httpErrorsByStatus).length > 0)) && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-[11px] text-amber-200 space-y-1.5">
          {backfill.lastError && (
            <div className="font-semibold">Backfill diagnostic: {backfill.lastError}</div>
          )}
          {backfill.httpErrorsByStatus && Object.keys(backfill.httpErrorsByStatus).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-amber-300/80">Broker status counts:</span>
              {Object.entries(backfill.httpErrorsByStatus).map(([code, cnt]) => (
                <span
                  key={code}
                  className={`inline-flex px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold ${
                    code === '401' || code === '403'
                      ? 'bg-rose-500/20 text-rose-300'
                      : code === '429'
                      ? 'bg-amber-500/25 text-amber-200'
                      : 'bg-nv-canvas text-nv-ink-muted'
                  }`}
                >
                  {code}: {cnt}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {!backfill?.running &&
        cumulative &&
        cumulative.totalFnoSetups > 0 &&
        cumulative.evaluatedSetups === 0 && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-[11px] text-rose-200">
            <strong>0 / {cumulative.totalFnoSetups} F&amp;O setups evaluated</strong> — all rows
            currently have <span className="font-mono">NO_OPTION_DATA</span>. Check that your broker
            token (Upstox/Fyers/Dhan) is fresh in Live Feed and re-click{' '}
            <strong>Backfill Since First Day</strong>.
          </div>
        )}

      {/* Dynamic Filter Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
            {([0, 5, 6, 7] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setMinStars(st)}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                  minStars === st
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {st === 0 ? 'All ★' : `${st}★+`}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
            {(['ALL', 'LONG', 'SHORT'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSide(s)}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                  side === s
                    ? s === 'LONG'
                      ? 'bg-emerald-500 text-slate-950'
                      : s === 'SHORT'
                      ? 'bg-rose-500 text-slate-950'
                      : 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {s === 'ALL' ? 'ALL' : s === 'LONG' ? 'LONG (CE)' : 'SHORT (PE)'}
              </button>
            ))}
          </div>

          <select
            value={sector}
            onChange={(e) => setSector(e.target.value)}
            className="bg-nv-canvas border border-nv-border rounded px-2 py-1 text-[11px] font-medium text-nv-ink"
            aria-label="Filter by sector"
          >
            <option value="ALL">All Sectors</option>
            {sectors.map((sec) => (
              <option key={sec} value={sec}>
                {sec}
              </option>
            ))}
          </select>

          <label
            className="inline-flex items-center gap-1.5 text-[11px] text-nv-ink-muted cursor-pointer select-none px-2 py-1 rounded border border-nv-border bg-nv-canvas"
            title="Show 1 row per stock (active EOD direction) matching the Intraday Scan table"
          >
            <input
              type="checkbox"
              checked={activeSideOnly}
              onChange={(e) => setActiveSideOnly(e.target.checked)}
              className="rounded border-nv-border"
            />
            Active Side Only (1/ticker)
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-nv-ink-muted font-medium">Targets:</span>
          {THRESHOLD_PRESETS.map((preset) => {
            const label = `${preset[0]}/${preset[1]}/${preset[2]}%`;
            const active =
              thresholds[0] === preset[0] &&
              thresholds[1] === preset[1] &&
              thresholds[2] === preset[2];
            return (
              <button
                key={label}
                type="button"
                onClick={() => setThresholds(preset)}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer ${
                  active
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-400'
                    : 'border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Cumulative Expiry KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        <div className="rounded-lg border border-nv-border bg-nv-canvas px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted">Days Logged</div>
          <div className="text-sm font-bold font-mono text-nv-ink mt-0.5">
            {cumulative?.tradingDays ?? 0}
          </div>
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-canvas px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted">
            Eval / Total F&amp;O
          </div>
          <div className="text-sm font-bold font-mono text-nv-ink mt-0.5">
            {cumulative?.evaluatedSetups ?? 0} / {cumulative?.totalFnoSetups ?? 0}
          </div>
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-canvas px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted">
            +{t1}% Hit Rate
          </div>
          <div className="text-sm font-bold font-mono text-emerald-400 mt-0.5">
            {cumulative ? `${cumulative.hit1Pct}%` : '—'}
          </div>
          <div className="text-[10px] text-nv-ink-muted font-mono">
            {cumulative?.hit1Count ?? 0} hits
          </div>
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-canvas px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted">
            +{t2}% Hit Rate
          </div>
          <div className="text-sm font-bold font-mono text-emerald-400 mt-0.5">
            {cumulative ? `${cumulative.hit2Pct}%` : '—'}
          </div>
          <div className="text-[10px] text-nv-ink-muted font-mono">
            {cumulative?.hit2Count ?? 0} hits
          </div>
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-canvas px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted">
            +{t3}% Hit Rate
          </div>
          <div className="text-sm font-bold font-mono text-emerald-400 mt-0.5">
            {cumulative ? `${cumulative.hit3Pct}%` : '—'}
          </div>
          <div className="text-[10px] text-nv-ink-muted font-mono">
            {cumulative?.hit3Count ?? 0} hits
          </div>
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-canvas px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted">CE vs PE Hit %</div>
          <div className="text-[11px] font-mono text-nv-ink mt-0.5">
            <span className="text-emerald-400">CE</span> {cumulative?.ceHit1Pct ?? 0}/
            {cumulative?.ceHit2Pct ?? 0}/{cumulative?.ceHit3Pct ?? 0}
          </div>
          <div className="text-[11px] font-mono text-nv-ink">
            <span className="text-rose-400">PE</span> {cumulative?.peHit1Pct ?? 0}/
            {cumulative?.peHit2Pct ?? 0}/{cumulative?.peHit3Pct ?? 0}
          </div>
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-canvas px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted">Avg Max Gain</div>
          <div
            className={`text-sm font-bold font-mono mt-0.5 ${
              (cumulative?.avgMaxGainPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {cumulative && cumulative.evaluatedSetups > 0
              ? fmtPct(cumulative.avgMaxGainPct)
              : '—'}
          </div>
        </div>
        <div className="rounded-lg border border-nv-border bg-nv-canvas px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted">
            Day Close / WR
          </div>
          <div
            className={`text-sm font-bold font-mono mt-0.5 ${
              (cumulative?.avgDayClosePct ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {cumulative && cumulative.evaluatedSetups > 0
              ? fmtPct(cumulative.avgDayClosePct)
              : '—'}
          </div>
          <div className="text-[10px] text-nv-ink-muted font-mono">
            WR {cumulative?.dayCloseWinRatePct ?? 0}% ({cumulative?.dayCloseWins ?? 0}W)
          </div>
        </div>
      </div>

      {/* Loss & Downside Analytics Strip */}
      {cumulative && cumulative.evaluatedSetups > 0 && (
        <div className="rounded-lg border border-rose-500/25 bg-rose-500/5 px-3 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-400">
              Loss &amp; Downside Analytics (Day-Close Basis)
            </span>
            <span className="text-[10px] text-nv-ink-muted font-mono">
              Severe Close Drawdowns: ≤-10% ({cumulative.lossLe10Count ?? 0}) · ≤-20% (
              {cumulative.lossLe20Count ?? 0}) · ≤-30% ({cumulative.lossLe30Count ?? 0})
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            <div className="rounded border border-nv-border/80 bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[9px] uppercase tracking-wider text-nv-ink-muted">Close Losers</div>
              <div className="text-xs font-bold font-mono text-rose-400 mt-0.5">
                {cumulative.dayCloseLossRatePct ?? 0}% ({cumulative.dayCloseLosses ?? 0}L)
              </div>
            </div>
            <div className="rounded border border-nv-border/80 bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[9px] uppercase tracking-wider text-nv-ink-muted">Avg Loss (&lt;0%)</div>
              <div className="text-xs font-bold font-mono text-rose-400 mt-0.5">
                {fmtPct(cumulative.avgLossPct)}
              </div>
            </div>
            <div className="rounded border border-nv-border/80 bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[9px] uppercase tracking-wider text-nv-ink-muted">Avg Win (&gt;0%)</div>
              <div className="text-xs font-bold font-mono text-emerald-400 mt-0.5">
                {fmtPct(cumulative.avgWinPct)}
              </div>
            </div>
            <div className="rounded border border-nv-border/80 bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[9px] uppercase tracking-wider text-nv-ink-muted">W/L Ratio · PF</div>
              <div className="text-xs font-bold font-mono text-nv-ink mt-0.5">
                {cumulative.winLossRatio !== null && cumulative.winLossRatio !== undefined
                  ? `${cumulative.winLossRatio}x`
                  : '—'}{' '}
                · PF{' '}
                {cumulative.profitFactor !== null && cumulative.profitFactor !== undefined
                  ? cumulative.profitFactor
                  : '—'}
              </div>
            </div>
            <div className="rounded border border-nv-border/80 bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[9px] uppercase tracking-wider text-nv-ink-muted">Worst / Best</div>
              <div className="text-[11px] font-bold font-mono mt-0.5">
                <span className="text-rose-400">{fmtPct(cumulative.worstLossPct)}</span>
                <span className="text-nv-ink-muted"> / </span>
                <span className="text-emerald-400">{fmtPct(cumulative.bestWinPct)}</span>
              </div>
            </div>
            <div className="rounded border border-nv-border/80 bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[9px] uppercase tracking-wider text-nv-ink-muted">Never Went Green</div>
              <div className="text-xs font-bold font-mono text-rose-300 mt-0.5">
                {cumulative.neverPositivePct ?? 0}% ({cumulative.neverPositiveCount ?? 0})
              </div>
            </div>
            <div className="rounded border border-nv-border/80 bg-nv-canvas px-2.5 py-1.5">
              <div className="text-[9px] uppercase tracking-wider text-nv-ink-muted">
                Hit +{t1}% → Closed Red
              </div>
              <div className="text-xs font-bold font-mono text-amber-300 mt-0.5">
                {cumulative.roundTripLossPct ?? 0}% ({cumulative.roundTripLossCount ?? 0})
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5★ / 6★ / 7★ Analytics Comparison Table */}
      {byStar.length > 0 && (
        <div className="rounded-lg border border-nv-border bg-nv-canvas overflow-x-auto">
          <div className="px-3 py-1.5 bg-nv-surface-2/60 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
              5★ / 6★ / 7★ Option Performance Breakdown
            </span>
            <span className="text-[10px] text-nv-ink-muted">
              Click a row to filter daily table · Reactive to Side, Sector &amp; Target preset
            </span>
          </div>
          <table className="w-full text-left border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-nv-border/70 text-[10px] uppercase tracking-wider text-nv-ink-muted">
                <th className="py-1.5 px-3">Star Tier</th>
                <th className="py-1.5 px-2 text-right">Eval / Total</th>
                <th className="py-1.5 px-2 text-right">CE / PE</th>
                <th className="py-1.5 px-2 text-right">+{t1}% Hit</th>
                <th className="py-1.5 px-2 text-right">+{t2}% Hit</th>
                <th className="py-1.5 px-2 text-right">+{t3}% Hit</th>
                <th className="py-1.5 px-2 text-right">CE +{t1}%</th>
                <th className="py-1.5 px-2 text-right">PE +{t1}%</th>
                <th className="py-1.5 px-2 text-right">Avg Max</th>
                <th className="py-1.5 px-2 text-right">Avg Close</th>
                <th className="py-1.5 px-2 text-right">Close WR</th>
                <th className="py-1.5 px-2 text-right text-rose-400">Losers</th>
                <th className="py-1.5 px-2 text-right text-rose-400">Avg Loss</th>
                <th className="py-1.5 px-2 text-right text-rose-400">Worst</th>
                <th className="py-1.5 px-3 text-right text-amber-400">+{t1}%→Red</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/50">
              {byStar.map((st) => {
                const isActive = st.filterMinStars !== null && minStars === st.filterMinStars;
                const clickable = st.filterMinStars !== null;
                return (
                  <tr
                    key={st.key}
                    onClick={() => {
                      if (st.filterMinStars !== null) setMinStars(st.filterMinStars);
                    }}
                    className={`${
                      clickable ? 'cursor-pointer hover:bg-nv-surface-2/40' : ''
                    } ${isActive ? 'bg-amber-500/10' : ''}`}
                  >
                    <td className="py-1.5 px-3 font-semibold text-nv-ink whitespace-nowrap">
                      <span
                        className={
                          st.key === '7'
                            ? 'text-amber-300'
                            : st.key === '6' || st.key === '6+'
                            ? 'text-emerald-300'
                            : st.key === '5' || st.key === '5+'
                            ? 'text-sky-300'
                            : 'text-nv-ink'
                        }
                      >
                        {st.label}
                      </span>
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono">
                      {st.evaluatedSetups} / {st.totalFnoSetups}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono">
                      <span className="text-emerald-400">{st.ceCount}</span> /{' '}
                      <span className="text-rose-400">{st.peCount}</span>
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono font-semibold text-emerald-400">
                      {st.evaluatedSetups > 0 ? `${st.hit1Pct}% (${st.hit1Count})` : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono font-semibold text-emerald-400">
                      {st.evaluatedSetups > 0 ? `${st.hit2Pct}% (${st.hit2Count})` : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono font-semibold text-emerald-400">
                      {st.evaluatedSetups > 0 ? `${st.hit3Pct}% (${st.hit3Count})` : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono text-emerald-400/90">
                      {st.ceCount > 0 ? `${st.ceHit1Pct}%` : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono text-rose-400/90">
                      {st.peCount > 0 ? `${st.peHit1Pct}%` : '—'}
                    </td>
                    <td
                      className={`py-1.5 px-2 text-right font-mono ${
                        st.avgMaxGainPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {st.evaluatedSetups > 0 ? fmtPct(st.avgMaxGainPct) : '—'}
                    </td>
                    <td
                      className={`py-1.5 px-2 text-right font-mono ${
                        st.avgDayClosePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {st.evaluatedSetups > 0 ? fmtPct(st.avgDayClosePct) : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono text-nv-ink">
                      {st.evaluatedSetups > 0
                        ? `${st.dayCloseWinRatePct}% (${st.dayCloseWins}W)`
                        : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono text-rose-400">
                      {st.evaluatedSetups > 0
                        ? `${st.dayCloseLossRatePct ?? 0}% (${st.dayCloseLosses ?? 0}L)`
                        : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono text-rose-400">
                      {(st.dayCloseLosses ?? 0) > 0 ? fmtPct(st.avgLossPct) : '—'}
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono text-rose-400">
                      {st.evaluatedSetups > 0 ? fmtPct(st.worstLossPct) : '—'}
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono text-amber-300">
                      {st.evaluatedSetups > 0 ? `${st.roundTripLossCount ?? 0}` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Day-by-Day Table */}
      <div className="rounded-lg border border-nv-border overflow-x-auto bg-nv-canvas">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-nv-surface-2/60 border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-muted">
              <th className="py-2 px-3">Date (IST)</th>
              <th className="py-2 px-2 text-right">Eval / Total</th>
              <th className="py-2 px-2 text-right">CE / PE</th>
              <th className="py-2 px-2 text-right">+{t1}% Hit</th>
              <th className="py-2 px-2 text-right">+{t2}% Hit</th>
              <th className="py-2 px-2 text-right">+{t3}% Hit</th>
              <th className="py-2 px-2 text-right">CE {t1}/{t2}/{t3}%</th>
              <th className="py-2 px-2 text-right">PE {t1}/{t2}/{t3}%</th>
              <th className="py-2 px-2 text-right">Avg Max</th>
              <th className="py-2 px-2 text-right">Avg Close</th>
              <th className="py-2 px-2 text-right">Close WR</th>
              <th className="py-2 px-2 text-right text-rose-400">Losers</th>
              <th className="py-2 px-2 text-right text-rose-400">Avg Loss</th>
              <th className="py-2 px-2 text-right text-rose-400">Worst</th>
              <th className="py-2 px-2 text-right text-amber-400">+{t1}%→Red</th>
              <th className="py-2 px-3 text-right">Job Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-nv-border/60">
            {loadingDaily && dailyRows.length === 0 ? (
              <tr>
                <td colSpan={16} className="py-8 text-center text-nv-ink-muted">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-2 text-amber-400" />
                  Loading daily expiry stats from SQLite...
                </td>
              </tr>
            ) : dailyRows.length === 0 ? (
              <tr>
                <td colSpan={16} className="py-10 text-center text-nv-ink-muted space-y-1">
                  <div className="font-semibold text-nv-ink">
                    No daily records logged yet for {selectedSeriesId || 'this series'}.
                  </div>
                  <div className="text-[11px]">
                    Click <span className="text-amber-400 font-semibold">Backfill Since First Day</span>{' '}
                    with a connected broker session to populate authentic 15m option stats from{' '}
                    <span className="font-mono">{selectedSeries?.firstTradingDayIst ?? 'expiry start'}</span>.
                    Live telemetry also auto-logs passively during intraday scans.
                  </div>
                </td>
              </tr>
            ) : (
              dailyRows.map((d) => {
                const isOpen = expandedDate === d.tradeDateIst;
                const daySignals = signalsByDate[d.tradeDateIst] ?? [];
                const job = jobByDate.get(d.tradeDateIst);
                return (
                  <React.Fragment key={d.tradeDateIst}>
                    <tr
                      onClick={() => toggleDateRow(d.tradeDateIst)}
                      className="hover:bg-nv-surface-2/40 cursor-pointer transition-colors"
                    >
                      <td className="py-2 px-3 font-mono font-semibold text-nv-ink whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-amber-400" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-nv-ink-muted" />
                          )}
                          {d.tradeDateIst}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right font-mono">
                        {d.evaluatedSetups} / {d.totalFnoSetups}
                      </td>
                      <td className="py-2 px-2 text-right font-mono">
                        <span className="text-emerald-400">{d.ceCount}</span> /{' '}
                        <span className="text-rose-400">{d.peCount}</span>
                      </td>
                      <td className="py-2 px-2 text-right font-mono font-semibold text-emerald-400">
                        {d.hit10Pct}% ({d.hit10Count})
                      </td>
                      <td className="py-2 px-2 text-right font-mono font-semibold text-emerald-400">
                        {d.hit20Pct}% ({d.hit20Count})
                      </td>
                      <td className="py-2 px-2 text-right font-mono font-semibold text-emerald-400">
                        {d.hit30Pct}% ({d.hit30Count})
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-[11px] text-nv-ink-muted">
                        {d.ceHit10Pct}/{d.ceHit20Pct}/{d.ceHit30Pct}%
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-[11px] text-nv-ink-muted">
                        {d.peHit10Pct}/{d.peHit20Pct}/{d.peHit30Pct}%
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-mono ${
                          d.avgMaxGainPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {fmtPct(d.avgMaxGainPct)}
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-mono ${
                          d.avgDayClosePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {fmtPct(d.avgDayClosePct)}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-nv-ink">
                        {d.dayCloseWinRatePct}% ({d.dayCloseWins}W)
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-rose-400">
                        {d.evaluatedSetups > 0
                          ? `${d.dayCloseLossRatePct ?? 0}% (${d.dayCloseLosses ?? 0}L)`
                          : '—'}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-rose-400">
                        {(d.dayCloseLosses ?? 0) > 0 ? fmtPct(d.avgLossPct) : '—'}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-rose-400">
                        {d.evaluatedSetups > 0 ? fmtPct(d.worstLossPct) : '—'}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-amber-300">
                        {d.evaluatedSetups > 0 ? `${d.roundTripLossCount ?? 0}` : '—'}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {job ? (
                          <span
                            title={job.errorText || `${job.signalsFound} evaluated (${job.tickersDone}/${job.tickersTotal} tickers)`}
                            className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              job.status === 'DONE'
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : job.status === 'RUNNING'
                                ? 'bg-amber-500/15 text-amber-400'
                                : job.status === 'FAILED'
                                ? 'bg-rose-500/15 text-rose-400'
                                : 'bg-nv-surface-2 text-nv-ink-muted'
                            }`}
                          >
                            {job.status} ({job.signalsFound})
                          </span>
                        ) : (
                          <span className="text-[10px] text-nv-ink-muted">LIVE</span>
                        )}
                      </td>
                    </tr>

                    {isOpen && (
                      <tr className="bg-nv-surface-2/20">
                        <td colSpan={16} className="p-3">
                          {loadingDate === d.tradeDateIst ? (
                            <div className="py-4 text-center text-xs text-nv-ink-muted">
                              <Loader2 className="w-3.5 h-3.5 animate-spin inline mr-1.5" />
                              Loading logged signals for {d.tradeDateIst}...
                            </div>
                          ) : daySignals.length === 0 ? (
                            <div className="py-3 text-center text-xs text-nv-ink-muted">
                              No individual signals match the current filters for {d.tradeDateIst}.
                            </div>
                          ) : (
                            <div className="overflow-x-auto rounded border border-nv-border bg-nv-canvas">
                              <table className="w-full text-left border-collapse text-[11px]">
                                <thead>
                                  <tr className="bg-nv-surface-2/60 border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-muted">
                                    <th className="py-1.5 px-2.5">Ticker</th>
                                    <th className="py-1.5 px-2">Side / Option</th>
                                    <th className="py-1.5 px-2 text-right">Strike</th>
                                    <th className="py-1.5 px-2 text-center">Stars</th>
                                    <th className="py-1.5 px-2">2nd Close &amp; Spot</th>
                                    <th className="py-1.5 px-2 text-right">CE/PE @ 2nd Close</th>
                                    <th className="py-1.5 px-2 text-center">+{t1}%</th>
                                    <th className="py-1.5 px-2 text-center">+{t2}%</th>
                                    <th className="py-1.5 px-2 text-center">+{t3}%</th>
                                    <th className="py-1.5 px-2 text-right">Max Gain</th>
                                    <th className="py-1.5 px-2 text-right">Day Close CE/PE</th>
                                    <th className="py-1.5 px-2 text-right">FUT Curr / Pk</th>
                                    <th className="py-1.5 px-2.5 text-right">Status</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-nv-border/50">
                                  {daySignals.map((sig) => {
                                    const evaluated =
                                      sig.status === 'EVALUATED' &&
                                      sig.entryOptionPrice !== null &&
                                      sig.entryOptionPrice !== undefined &&
                                      sig.entryOptionPrice > 0;
                                    const hit1 =
                                      evaluated && (sig.maxSameDayGainPct ?? -Infinity) >= t1;
                                    const hit2 =
                                      evaluated && (sig.maxSameDayGainPct ?? -Infinity) >= t2;
                                    const hit3 =
                                      evaluated && (sig.maxSameDayGainPct ?? -Infinity) >= t3;
                                    return (
                                      <tr key={sig.id} className="hover:bg-nv-surface-2/30">
                                        <td className="py-1.5 px-2.5">
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onInspectStock?.(sig.ticker);
                                            }}
                                            className="font-semibold text-nv-ink hover:text-amber-400 cursor-pointer"
                                          >
                                            {sig.ticker}
                                          </button>
                                          {sig.sector && (
                                            <div className="text-[10px] text-nv-ink-muted">
                                              {sig.sector}
                                            </div>
                                          )}
                                        </td>
                                        <td className="py-1.5 px-2">
                                          <span
                                            className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                              sig.optionType === 'CE'
                                                ? 'bg-emerald-500/15 text-emerald-400'
                                                : 'bg-rose-500/15 text-rose-400'
                                            }`}
                                          >
                                            {sig.orbSide} {sig.optionType}
                                          </span>
                                        </td>
                                        <td className="py-1.5 px-2 text-right font-mono">
                                          <div>{sig.strike}</div>
                                          <div className="text-[9px] text-nv-ink-muted">
                                            {sig.expiryDateIst}
                                          </div>
                                        </td>
                                        <td className="py-1.5 px-2 text-center font-mono">
                                          {sig.orbStars > 0 ? `${sig.orbStars}/7★` : '—'}
                                        </td>
                                        <td className="py-1.5 px-2 font-mono">
                                          <div>{sig.secondCloseTimeIst}</div>
                                          <div className="text-[10px] text-nv-ink-muted">
                                            Spot {fmtPrice(sig.secondCloseSpot)}
                                          </div>
                                        </td>
                                        <td className="py-1.5 px-2 text-right font-mono font-semibold text-nv-ink">
                                          {fmtPrice(sig.entryOptionPrice)}
                                        </td>
                                        <td className="py-1.5 px-2 text-center">
                                          {hit1 ? (
                                            <Check className="w-3.5 h-3.5 text-emerald-400 inline" />
                                          ) : null}
                                        </td>
                                        <td className="py-1.5 px-2 text-center">
                                          {hit2 ? (
                                            <Check className="w-3.5 h-3.5 text-emerald-400 inline" />
                                          ) : null}
                                        </td>
                                        <td className="py-1.5 px-2 text-center">
                                          {hit3 ? (
                                            <Check className="w-3.5 h-3.5 text-emerald-400 inline" />
                                          ) : null}
                                        </td>
                                        <td
                                          className={`py-1.5 px-2 text-right font-mono ${
                                            (sig.maxSameDayGainPct ?? 0) > 0
                                              ? 'text-emerald-400'
                                              : 'text-nv-ink-muted'
                                          }`}
                                        >
                                          {evaluated ? fmtPct(sig.maxSameDayGainPct) : '—'}
                                        </td>
                                        <td className="py-1.5 px-2 text-right font-mono">
                                          {evaluated && sig.dayClosePrice !== null && sig.dayClosePrice !== undefined ? (
                                            <>
                                              <div className="text-nv-ink">
                                                {fmtPrice(sig.dayClosePrice)}
                                              </div>
                                              <div
                                                className={`text-[10px] ${
                                                  (sig.dayCloseGainPct ?? 0) >= 0
                                                    ? 'text-emerald-400'
                                                    : 'text-rose-400'
                                                }`}
                                              >
                                                {fmtPct(sig.dayCloseGainPct)}
                                              </div>
                                            </>
                                          ) : (
                                            <span className="text-nv-ink-muted">—</span>
                                          )}
                                        </td>
                                        <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">
                                          {sig.futures?.futPriceStatus === 'LIVE' ? (
                                            <span
                                              className="text-sky-700 dark:text-sky-300"
                                              title={`Near FUT ${sig.futures.contractKey ?? ''} · Basis ${sig.futures.entryBasisPct != null ? `${sig.futures.entryBasisPct > 0 ? '+' : ''}${sig.futures.entryBasisPct.toFixed(2)}%` : '—'} · OI ${sig.futures.entryOiBuildup ?? '—'}`}
                                            >
                                              {(sig.futures.futCurrentGainPct ?? 0) > 0 ? '+' : ''}
                                              {(sig.futures.futCurrentGainPct ?? 0).toFixed(2)}% / +
                                              {(sig.futures.futPeakGainPct ?? 0).toFixed(2)}%
                                            </span>
                                          ) : (
                                            <span className="text-nv-ink-muted">—</span>
                                          )}
                                        </td>
                                        <td className="py-1.5 px-2.5 text-right">
                                          <span
                                            className={`inline-flex px-1.5 py-0.5 rounded text-[9px] font-semibold ${
                                              sig.status === 'EVALUATED'
                                                ? 'bg-emerald-500/15 text-emerald-400'
                                                : 'bg-nv-surface-2 text-nv-ink-muted'
                                            }`}
                                          >
                                            {sig.status === 'EVALUATED'
                                              ? sig.dataSource || 'EVALUATED'
                                              : 'NO_OPTION_DATA'}
                                          </span>
                                        </td>
                                      </tr>
                                    );
                                  })}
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

      <div className="text-[11px] text-nv-ink-muted flex flex-wrap items-center justify-between gap-2">
        <span>
          Stored locally in <span className="font-mono">server/.cache/altron_option_stats.db</span>{' '}
          (SQLite WAL mode). Zero synthetic BSM pricing — unavailable broker contracts are flagged{' '}
          <span className="font-mono">NO_OPTION_DATA</span>.
        </span>
        <span>
          All target hits are evaluated strictly <strong>after</strong> the 2nd-close 15m candle
          (zero lookahead).
        </span>
      </div>
    </div>
  );
};
