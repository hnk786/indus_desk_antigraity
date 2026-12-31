import React, { useCallback, useEffect, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import { BRAND } from '../../../shared/brand';
import {
  Activity,
  Database,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  X,
} from 'lucide-react';
import type { BrokerConfig } from './BrokerIntegrationModal';
import { MultiBrokerPoolPanel } from '../Broker/MultiBrokerPoolPanel';

interface BrokerTrafficSnapshot {
  brokerId: string;
  usedLastSecond: number;
  usedLastMinute: number;
  perMinuteHard: number;
  perMinuteBulkCap: number;
  usedToday: number;
  dailySoftCap: number;
  dailyHardLimit: number;
  dailyBudgetPct: number;
  minuteBudgetPct: number;
  softCapPaused: boolean;
  cooldownRemainingSec: number;
  consecutive429s: number;
  http429Count: number;
  activeInteractive: number;
  activeBulk: number;
  activeWarmup: number;
  queuedInteractive: number;
  queuedBulk: number;
  queuedWarmup: number;
  routedCount: number;
  failoverCount: number;
  lastError?: string;
}

interface TrafficStatusResponse {
  ok: boolean;
  generatedAtIso: string;
  brokers: BrokerTrafficSnapshot[];
  savings: {
    warehouseSkipHits: number;
    warehouseDeltaHits: number;
    warehouseFullHits: number;
    liveEdgePatches: number;
    coalescedHits: number;
    totalFailovers: number;
  };
  inFlightCoalescedKeys: number;
}

interface WarehouseStatsResponse {
  ok: boolean;
  stats?: {
    totalBars: number;
    totalSeries: number;
    totalSymbols: number;
    byInterval: Record<string, { seriesCount: number; barCount: number; latestSyncMs: number }>;
    oldestSyncMs: number | null;
    newestSyncMs: number | null;
    dbSizeBytes: number;
  };
}

interface WarmupStatusResponse {
  ok: boolean;
  status?: {
    running: boolean;
    pausedReason: string | null;
    autoScheduleEnabled: boolean;
    lastAutoRunDateKey: string | null;
    universe: 'NIFTY50' | 'FNO_ALL' | 'NIFTY_500';
    intervals: string[];
    totalTasks: number;
    completedTasks: number;
    skippedFresh: number;
    deltaSynced: number;
    fullSynced: number;
    failedTasks: number;
    currentSymbol: string | null;
    lastBrokerSource: string | null;
  };
}

interface TrafficWarehouseModalProps {
  open: boolean;
  onClose: () => void;
  brokerConfig?: BrokerConfig;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const TrafficWarehouseModal: React.FC<TrafficWarehouseModalProps> = ({
  open,
  onClose,
  brokerConfig,
}) => {
  const [traffic, setTraffic] = useState<TrafficStatusResponse | null>(null);
  const [warehouse, setWarehouse] = useState<WarehouseStatsResponse['stats'] | null>(null);
  const [warmup, setWarmup] = useState<WarmupStatusResponse['status'] | null>(null);
  const [coverage, setCoverage] = useState<{
    brokerLiveSeries: number;
    delayedSeries: number;
    brokerLivePct: number;
    byInterval: Array<{
      interval: string;
      seriesCount: number;
      brokerLiveSeries: number;
      delayedSeries: number;
      barCount: number;
      brokerLivePct: number;
    }>;
  } | null>(null);
  const [analyticsStats, setAnalyticsStats] = useState<{
    totalSignals: number;
    dbSizeBytes: number;
    byEngineTimeframe: Array<{
      engine: string;
      timeframe: string;
      signals: number;
      wins: number;
      evaluated: number;
    }>;
  } | null>(null);
  const [matStatus, setMatStatus] = useState<{
    running: boolean;
    symbolsDone: number;
    symbolsTotal: number;
    signalsWritten: number;
    currentSymbol: string | null;
    lastError: string | null;
  } | null>(null);
  const [matFeedback, setMatFeedback] = useState<{
    tone: 'info' | 'ok' | 'err';
    text: string;
  } | null>(null);
  const [wsRec, setWsRec] = useState<{
    enabled: boolean;
    marketOpenNow: boolean;
    intervals: string[];
    recordActiveOptions?: boolean;
    activeSymbols: number;
    openBuckets: number;
    pendingClosedBars: number;
    ticksAccepted: number;
    barsFlushed: number;
    lastFlushAtIso: string | null;
    registeredOptionContracts?: number;
    optionBarsFlushed?: number;
    lastOptionSyncAtIso?: string | null;
    lastTickAgeSec?: number | null;
    stallWarning?: boolean;
    bySource: { UPSTOX_WS: number; FYERS_WS: number };
    lastError: string | null;
  } | null>(null);
  const [wsBusy, setWsBusy] = useState(false);
  const [universe, setUniverse] = useState<'NIFTY50' | 'FNO_ALL' | 'NIFTY_500'>('FNO_ALL');
  const [selectedTfs, setSelectedTfs] = useState<Record<string, boolean>>({
    '1d': true,
    '1w': true,
    '15m': false,
    '1h': false,
  });
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [tRes, wRes, uRes, cRes, wsRes] = await Promise.all([
        fetch('/api/broker-traffic/status').then((r) => r.json() as Promise<TrafficStatusResponse>),
        fetch('/api/market-data/warehouse/stats').then((r) => r.json() as Promise<WarehouseStatsResponse>),
        fetch('/api/market-data/warmup/status').then((r) => r.json() as Promise<WarmupStatusResponse>),
        fetch('/api/warehouse/coverage')
          .then((r) => r.json())
          .catch(() => null),
        fetch('/api/warehouse/ws-recorder/status')
          .then((r) => r.json())
          .catch(() => null),
      ]);
      if (tRes.ok) setTraffic(tRes);
      if (wRes.ok && wRes.stats) setWarehouse(wRes.stats);
      if (uRes.ok && uRes.status) setWarmup(uRes.status);
      if (cRes?.ok) {
        setCoverage(cRes.coverage ?? null);
        setAnalyticsStats(cRes.analytics ?? null);
        setMatStatus(cRes.materialization ?? null);
      }
      if (wsRes?.ok && wsRes.status) setWsRec(wsRes.status);
    } catch {
      // non-fatal poll failure
    }
  }, []);

  const startMaterialize = async () => {
    setBusy(true);
    setMatFeedback({
      tone: 'info',
      text: `Starting offline rebuild for ${BRAND.engines.orb.name} + ${BRAND.engines.momentum.name} (0 API calls)...`,
    });
    try {
      const resp = await authFetch('/api/warehouse/materialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          engines: ['ALTRON', 'HILEGA'],
          timeframes: ['15m', '1h', '4h', '1d', '1w'],
        }),
      });
      const json = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        error?: string;
        status?: {
          running: boolean;
          symbolsDone: number;
          symbolsTotal: number;
          signalsWritten: number;
          currentSymbol: string | null;
          lastError: string | null;
        };
      } | null;
      if (!resp.ok || !json?.ok) {
        setMatFeedback({
          tone: 'err',
          text: json?.error || `Rebuild failed (HTTP ${resp.status}).`,
        });
      } else {
        if (json.status) setMatStatus(json.status);
        setMatFeedback({
          tone: 'ok',
          text: json.message || 'Offline materialization started (0 API calls).',
        });
      }
      await loadAll();
    } catch (err) {
      setMatFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Rebuild request failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadAll();
    const id = setInterval(() => void loadAll(), 3000);
    return () => clearInterval(id);
  }, [open, loadAll]);

  const startWarmup = async () => {
    const intervals = Object.entries(selectedTfs)
      .filter(([, on]) => on)
      .map(([tf]) => tf);
    if (intervals.length === 0) return;
    setBusy(true);
    try {
      await fetch('/api/market-data/warmup/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          universe,
          intervals,
          brokerConfig,
        }),
      });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const stopWarmup = async () => {
    setBusy(true);
    try {
      await fetch('/api/market-data/warmup/stop', { method: 'POST' });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const toggleSchedule = async () => {
    if (!warmup) return;
    await fetch('/api/market-data/warmup/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !warmup.autoScheduleEnabled }),
    });
    await loadAll();
  };

  const resetStats = async () => {
    await fetch('/api/broker-traffic/reset-stats', { method: 'POST' });
    await loadAll();
  };

  if (!open) return null;

  const pctWarmup =
    warmup && warmup.totalTasks > 0
      ? Math.min(100, Math.round((warmup.completedTasks / warmup.totalTasks) * 100))
      : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-xl border border-nv-border bg-nv-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-nv-border px-4 py-3">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-nv-ink">
              Broker Traffic Control &amp; OHLCV Candle Warehouse
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="p-1.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              title="Refresh stats"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              aria-label="Close"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="p-4 space-y-4 text-xs">
          {/* Multi-Broker Free Data Pool (UPSTOX + FYERS + FIVEPAISA) */}
          <MultiBrokerPoolPanel />

          {/* API Savings Summary */}
          {traffic && (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
              {[
                { label: 'Warehouse Skips', val: traffic.savings.warehouseSkipHits, cls: 'text-emerald-300' },
                { label: 'Delta Syncs', val: traffic.savings.warehouseDeltaHits, cls: 'text-sky-300' },
                { label: 'Full Backfills', val: traffic.savings.warehouseFullHits, cls: 'text-nv-ink' },
                { label: 'Live-Edge Patches', val: traffic.savings.liveEdgePatches, cls: 'text-teal-300' },
                { label: 'Coalesced Hits', val: traffic.savings.coalescedHits, cls: 'text-amber-300' },
                { label: 'Failovers', val: traffic.savings.totalFailovers, cls: 'text-rose-300' },
              ].map((s) => (
                <div
                  key={s.label}
                  className="rounded-lg border border-nv-border bg-nv-canvas p-2.5"
                >
                  <div className="text-[10px] text-nv-ink-muted uppercase tracking-wide">{s.label}</div>
                  <div className={`text-base font-mono font-bold tabular-nums mt-0.5 ${s.cls}`}>
                    {s.val}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Live WebSocket -> SQLite Bar Recorder Card */}
          {wsRec && (
            <div className="rounded-xl border border-nv-border bg-nv-canvas p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="font-bold text-nv-ink">Live WebSocket → SQLite Recorder</span>
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${
                      !wsRec.enabled
                        ? 'border-nv-border bg-nv-surface text-nv-ink-muted'
                        : wsRec.marketOpenNow
                        ? 'border-emerald-600/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-amber-600/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {!wsRec.enabled
                      ? 'PAUSED'
                      : wsRec.marketOpenNow
                      ? `RECORDING · ${wsRec.activeSymbols} syms`
                      : 'WAITING FOR MARKET'}
                  </span>
                  <span className="text-[10px] font-mono text-nv-ink-muted">
                    0 REST calls · {wsRec.intervals.join(' / ')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    disabled={wsBusy}
                    onClick={async () => {
                      setWsBusy(true);
                      try {
                        const r = await authFetch('/api/warehouse/ws-recorder/sync-options', { method: 'POST' });
                        const j = await r.json();
                        if (j.ok && j.status) setWsRec(j.status);
                      } finally {
                        setWsBusy(false);
                      }
                    }}
                    className="px-2 py-1 rounded border border-violet-600/35 bg-violet-500/10 text-violet-700 dark:text-violet-300 hover:bg-violet-500/20 font-semibold text-[10.5px] cursor-pointer disabled:opacity-50"
                  >
                    Sync Options ({wsRec.registeredOptionContracts ?? 0})
                  </button>
                  <button
                    type="button"
                    disabled={wsBusy}
                    onClick={async () => {
                      setWsBusy(true);
                      try {
                        const r = await authFetch('/api/warehouse/ws-recorder/config', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ recordActiveOptions: !wsRec.recordActiveOptions }),
                        });
                        const j = await r.json();
                        if (j.ok && j.status) setWsRec(j.status);
                      } finally {
                        setWsBusy(false);
                      }
                    }}
                    className={`px-2 py-1 rounded border font-semibold text-[10.5px] cursor-pointer disabled:opacity-50 ${
                      wsRec.recordActiveOptions
                        ? 'border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-nv-border bg-nv-surface text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    Options WS: {wsRec.recordActiveOptions ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    disabled={wsBusy}
                    onClick={async () => {
                      setWsBusy(true);
                      try {
                        const r = await authFetch('/api/warehouse/ws-recorder/flush', { method: 'POST' });
                        const j = await r.json();
                        if (j.ok && j.status) setWsRec(j.status);
                      } finally {
                        setWsBusy(false);
                      }
                    }}
                    className="px-2 py-1 rounded border border-nv-border bg-nv-surface text-nv-ink-2 hover:text-nv-ink font-semibold text-[10.5px] cursor-pointer disabled:opacity-50"
                  >
                    Flush Now
                  </button>
                  <button
                    type="button"
                    disabled={wsBusy}
                    onClick={async () => {
                      setWsBusy(true);
                      try {
                        const r = await authFetch('/api/warehouse/ws-recorder/config', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ enabled: !wsRec.enabled }),
                        });
                        const j = await r.json();
                        if (j.ok && j.status) setWsRec(j.status);
                      } finally {
                        setWsBusy(false);
                      }
                    }}
                    className={`px-2.5 py-1 rounded border font-bold text-[10.5px] cursor-pointer disabled:opacity-50 ${
                      wsRec.enabled
                        ? 'border-rose-600/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                        : 'border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {wsRec.enabled ? 'Pause' : 'Enable'}
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 font-mono text-[10.5px] tabular-nums">
                <div className="rounded border border-nv-border bg-nv-surface px-2 py-1.5">
                  <div className="text-[9.5px] text-nv-ink-muted uppercase">Ticks</div>
                  <div className="font-bold text-nv-ink">{wsRec.ticksAccepted.toLocaleString()}</div>
                </div>
                <div className="rounded border border-nv-border bg-nv-surface px-2 py-1.5">
                  <div className="text-[9.5px] text-nv-ink-muted uppercase">Bars Written</div>
                  <div className="font-bold text-emerald-700 dark:text-emerald-300">{wsRec.barsFlushed.toLocaleString()}</div>
                </div>
                <div className="rounded border border-nv-border bg-nv-surface px-2 py-1.5">
                  <div className="text-[9.5px] text-nv-ink-muted uppercase">Option Legs</div>
                  <div className="font-bold text-violet-700 dark:text-violet-300">
                    {wsRec.registeredOptionContracts ?? 0} · {wsRec.optionBarsFlushed ?? 0}b
                  </div>
                </div>
                <div className="rounded border border-nv-border bg-nv-surface px-2 py-1.5">
                  <div className="text-[9.5px] text-nv-ink-muted uppercase">Open Buckets</div>
                  <div className="font-bold text-nv-ink">{wsRec.openBuckets}</div>
                </div>
                <div className="rounded border border-nv-border bg-nv-surface px-2 py-1.5">
                  <div className="text-[9.5px] text-nv-ink-muted uppercase">Upstox / Fyers</div>
                  <div className="font-bold text-sky-700 dark:text-sky-300">
                    {wsRec.bySource.UPSTOX_WS} / {wsRec.bySource.FYERS_WS}
                  </div>
                </div>
                <div className="rounded border border-nv-border bg-nv-surface px-2 py-1.5">
                  <div className="text-[9.5px] text-nv-ink-muted uppercase">Last Flush</div>
                  <div className="font-bold text-nv-ink truncate">
                    {wsRec.lastFlushAtIso ? new Date(wsRec.lastFlushAtIso).toLocaleTimeString('en-IN') : '—'}
                  </div>
                </div>
              </div>
              {wsRec.stallWarning && (
                <div className="rounded border border-amber-600/40 bg-amber-500/15 px-2 py-1 text-[10.5px] text-amber-800 dark:text-amber-200 font-semibold flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                  WS Feed Stalled ({wsRec.lastTickAgeSec ?? 0}s since last tick during market hours) — check broker connection or laptop sleep.
                </div>
              )}
              {wsRec.lastError && (
                <div className="text-[10.5px] text-rose-700 dark:text-rose-300 font-mono">
                  {wsRec.lastError}
                </div>
              )}
            </div>
          )}

          {/* Per-Broker Budget & Priority Lanes */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-nv-ink-muted tracking-wide">
                <Activity className="w-3.5 h-3.5 text-sky-400" />
                Live Broker Budgets &amp; Priority Lanes (80% Soft Cap)
              </div>
              <button
                type="button"
                onClick={() => void resetStats()}
                className="text-[10px] px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                Reset Counters
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {(traffic?.brokers ?? []).map((b) => (
                <div
                  key={b.brokerId}
                  className={`rounded-lg border p-3 bg-nv-canvas space-y-2 ${
                    b.cooldownRemainingSec > 0
                      ? 'border-rose-500/50'
                      : b.softCapPaused
                        ? 'border-amber-500/50'
                        : 'border-nv-border'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-nv-ink">{b.brokerId}</span>
                    {b.cooldownRemainingSec > 0 ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-rose-300 text-[10px] font-bold">
                        <ShieldAlert className="w-3 h-3" />
                        Cooldown {b.cooldownRemainingSec}s
                      </span>
                    ) : b.softCapPaused ? (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-bold">
                        Soft-Cap Paused (Bulk)
                      </span>
                    ) : (
                      <span className="text-[10px] font-mono text-emerald-300">
                        Routed {b.routedCount} · 429s {b.http429Count}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] font-mono text-nv-ink-muted">
                      <span>Minute: {b.usedLastMinute}/{b.perMinuteHard} (Bulk cap {b.perMinuteBulkCap})</span>
                      <span>{b.minuteBudgetPct}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-nv-surface overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          b.minuteBudgetPct >= 80 ? 'bg-rose-400' : b.minuteBudgetPct >= 50 ? 'bg-amber-400' : 'bg-sky-400'
                        }`}
                        style={{ width: `${b.minuteBudgetPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] font-mono text-nv-ink-muted">
                      <span>Daily: {b.usedToday}/{b.dailyHardLimit} (80% cap {b.dailySoftCap})</span>
                      <span>{b.dailyBudgetPct}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-nv-surface overflow-hidden relative">
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-amber-400/70"
                        style={{ left: '80%' }}
                      />
                      <div
                        className={`h-full transition-all ${
                          b.dailyBudgetPct >= 80 ? 'bg-amber-400' : 'bg-emerald-400'
                        }`}
                        style={{ width: `${b.dailyBudgetPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3 text-[10px] font-mono text-nv-ink-muted">
                    <span>Interactive: {b.activeInteractive} active / {b.queuedInteractive} q</span>
                    <span>Bulk: {b.activeBulk} active / {b.queuedBulk} q</span>
                    <span>Warmup: {b.activeWarmup} active / {b.queuedWarmup} q</span>
                    {b.failoverCount > 0 && (
                      <span className="text-rose-300">Failovers: {b.failoverCount}</span>
                    )}
                  </div>
                  {b.lastError && (
                    <div className="text-[10px] text-rose-300 truncate">{b.lastError}</div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* SQLite OHLCV Warehouse Stats */}
          <div className="rounded-lg border border-nv-border bg-nv-canvas p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-nv-ink">Local SQLite OHLCV Warehouse</div>
              <span className="text-[10px] font-mono text-nv-ink-muted">
                {warehouse
                  ? `${warehouse.totalSymbols} symbols · ${warehouse.totalSeries} series · ${warehouse.totalBars.toLocaleString()} bars · ${formatBytes(
                      warehouse.dbSizeBytes
                    )}`
                  : 'Loading...'}
              </span>
            </div>
            {warehouse && Object.keys(warehouse.byInterval).length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {Object.entries(warehouse.byInterval).map(([tf, info]) => (
                  <div
                    key={tf}
                    className="px-2 py-1 rounded border border-nv-border bg-nv-surface font-mono text-[10px] text-nv-ink-2"
                  >
                    <span className="font-bold text-nv-ink">{tf}</span>: {info.seriesCount} syms ·{' '}
                    {info.barCount.toLocaleString()} bars
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-nv-ink-muted">
                Warehouse is empty. Run a scan or start the polite Warm-Up below to populate historical candles permanently.
              </p>
            )}
          </div>

          {/* Post-Market / On-Demand Warm-Up Controls */}
          <div className="rounded-lg border border-nv-border bg-nv-canvas p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-nv-ink">Post-Market Polite Warehouse Warm-Up</div>
                <p className="text-[10.5px] text-nv-ink-muted">
                  Runs at lowest priority (~1 req/s, stops at 80% budget cap) so intraday scans load from SQLite with delta-only syncs.
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-nv-ink-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(warmup?.autoScheduleEnabled)}
                  onChange={() => void toggleSchedule()}
                  className="accent-emerald-400"
                />
                Auto-run 16:05 IST
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <select
                value={universe}
                onChange={(e) => setUniverse(e.target.value as 'NIFTY50' | 'FNO_ALL' | 'NIFTY_500')}
                className="px-2 py-1 rounded bg-nv-surface border border-nv-border text-[11px] text-nv-ink"
              >
                <option value="NIFTY50">Nifty 50</option>
                <option value="FNO_ALL">Nifty F&amp;O</option>
                <option value="NIFTY_500">Nifty 500</option>
              </select>

              {(['1d', '1w', '1h', '15m'] as const).map((tf) => (
                <label key={tf} className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedTfs[tf])}
                    onChange={(e) =>
                      setSelectedTfs((prev) => ({ ...prev, [tf]: e.target.checked }))
                    }
                    className="accent-emerald-400"
                  />
                  {tf}
                </label>
              ))}

              <div className="ml-auto flex items-center gap-2">
                {warmup?.running ? (
                  <button
                    type="button"
                    onClick={() => void stopWarmup()}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-rose-500/20 border border-rose-500/40 text-rose-300 font-bold text-[11px] cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Stop Warm-Up
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void startWarmup()}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-[11px] cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    Start Warm-Up
                  </button>
                )}
              </div>
            </div>

            {warmup && warmup.totalTasks > 0 && (
              <div className="space-y-1">
                <div className="flex flex-wrap justify-between text-[10px] font-mono text-nv-ink-muted tabular-nums">
                  <span>
                    {warmup.running
                      ? `Syncing ${warmup.currentSymbol ?? '...'} (${warmup.completedTasks}/${warmup.totalTasks})`
                      : `Last run: ${warmup.completedTasks}/${warmup.totalTasks} complete`}
                    {warmup.pausedReason ? ` · ${warmup.pausedReason}` : ''}
                  </span>
                  <span>
                    {warmup.skippedFresh} fresh · {warmup.deltaSynced} delta · {warmup.fullSynced} full
                    {warmup.failedTasks > 0 ? ` · ${warmup.failedTasks} failed` : ''}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-nv-surface overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all"
                    style={{ width: `${pctWarmup}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Bronze Coverage Matrix & Silver Offline Signal Warehouse */}
          <div className="rounded-lg border border-nv-border bg-nv-canvas p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-nv-ink">
                  Unified Local Signal Warehouse ({BRAND.engines.orb.name} + {BRAND.engines.momentum.name} · 0 API Calls)
                </div>
                <p className="text-[10.5px] text-nv-ink-muted">
                  Derives 3m/15m/30m/75m/1h/2h/4h/1w/1M locally from SQLite and precomputes forward outcomes into <span className="font-mono">setup_analytics.db</span>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void startMaterialize()}
                disabled={busy || Boolean(matStatus?.running)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-[11px] cursor-pointer"
              >
                <Play className="w-3 h-3 fill-current" />
                {matStatus?.running
                  ? `Rebuilding ${matStatus.symbolsDone}/${matStatus.symbolsTotal}...`
                  : `Rebuild ${BRAND.engines.orb.name} + ${BRAND.engines.momentum.name}`}
              </button>
            </div>

            {matFeedback && (
              <div
                className={`rounded border px-2.5 py-1.5 text-[10.5px] font-mono ${
                  matFeedback.tone === 'ok'
                    ? 'border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : matFeedback.tone === 'err'
                    ? 'border-rose-600/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                    : 'border-sky-600/35 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                }`}
              >
                {matFeedback.text}
                {matStatus?.running && matStatus.symbolsTotal > 0 && (
                  <span className="ml-2 font-bold">
                    ({matStatus.symbolsDone}/{matStatus.symbolsTotal} · {matStatus.signalsWritten.toLocaleString()} signals{matStatus.currentSymbol ? ` · ${matStatus.currentSymbol}` : ''})
                  </span>
                )}
              </div>
            )}
            {matStatus?.running && matStatus.symbolsTotal > 0 && (
              <div className="h-1.5 w-full rounded-full bg-nv-surface overflow-hidden">
                <div
                  className="h-full bg-sky-500 transition-all duration-300"
                  style={{ width: `${Math.min(100, (matStatus.symbolsDone / matStatus.symbolsTotal) * 100)}%` }}
                />
              </div>
            )}

            {coverage && (
              <div className="overflow-x-auto">
                <div className="text-[10px] text-nv-ink-muted mb-1 font-mono tabular-nums">
                  OHLCV Source Quality: <span className="text-emerald-300 font-bold">{coverage.brokerLiveSeries} Broker Live ({coverage.brokerLivePct}%)</span> ·{' '}
                  <span className="text-amber-300">{coverage.delayedSeries} Delayed/Yahoo</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px] font-mono tabular-nums">
                  {coverage.byInterval.map((row) => (
                    <div
                      key={row.interval}
                      className="rounded border border-nv-border bg-nv-surface px-2 py-1.5"
                    >
                      <div className="flex justify-between font-bold text-nv-ink">
                        <span>{row.interval}</span>
                        <span className={row.brokerLivePct >= 80 ? 'text-emerald-300' : 'text-amber-300'}>
                          {row.brokerLivePct}% live
                        </span>
                      </div>
                      <div className="text-nv-ink-muted">
                        {row.seriesCount} syms · {(row.barCount / 1000).toFixed(1)}k bars
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {analyticsStats && (
              <div className="text-[10.5px] font-mono text-nv-ink-muted tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  Signals DB: <strong className="text-nv-ink">{analyticsStats.totalSignals.toLocaleString()}</strong> rows
                  ({(analyticsStats.dbSizeBytes / 1024).toFixed(0)} KB)
                </span>
                {matStatus?.running && (
                  <span className="text-sky-300">
                    Active: {matStatus.currentSymbol ?? '...'} · +{matStatus.signalsWritten} written
                  </span>
                )}
                {analyticsStats.byEngineTimeframe.slice(0, 8).map((g) => (
                  <span key={`${g.engine}-${g.timeframe}`} className="text-nv-ink-2">
                    {g.engine} {g.timeframe}: {g.signals}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
