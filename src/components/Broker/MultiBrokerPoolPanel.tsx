import React, { useCallback, useEffect, useState } from 'react';
import {
  Database,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Zap,
} from 'lucide-react';
import { getAllSavedBrokerProfiles } from '../../utils/brokerHeaders';
import { authFetch } from '../../lib/authFetch';

interface PoolBrokerEntry {
  brokerId: 'UPSTOX' | 'FYERS' | 'FIVEPAISA';
  connected: boolean;
  expired: boolean;
  updatedAtIso: string | null;
  expiresAtIso: string | null;
  capabilities: {
    activeFutures: boolean;
    activeOptions: boolean;
    expiredOptions: boolean;
    expiredFutures: boolean;
  };
  perMinuteBulkCap: number;
  maxConcurrentBulk: number;
  usedLastMinute: number;
  cooldownRemainingSec: number;
  http429Count: number;
  activeBulk: number;
}

interface PoolStatus {
  connectedCount: number;
  totalSupported: number;
  combinedBulkReqPerMin: number;
  combinedMaxConcurrentBulk: number;
  brokers: PoolBrokerEntry[];
}

interface WorkerStat {
  brokerId: string;
  completed: number;
  failed: number;
  rateLimited: number;
  inFlight: number;
  barsWritten: number;
  avgLatencyMs: number;
  cooldownUntilIso: string | null;
}

interface FuturesBackfillState {
  running: boolean;
  totalJobs: number;
  processedJobs: number;
  barsWritten: number;
  skippedFresh: number;
  emptyJobs: number;
  currentContract: string | null;
  stopReason: string | null;
  byBroker?: Record<string, WorkerStat>;
}

const BROKER_LABELS: Record<'UPSTOX' | 'FYERS' | 'FIVEPAISA', string> = {
  UPSTOX: 'Upstox v2/v3',
  FYERS: 'Fyers v3',
  FIVEPAISA: '5paisa Xstream',
};

export const MultiBrokerPoolPanel: React.FC = () => {
  const [pool, setPool] = useState<PoolStatus | null>(null);
  const [bf, setBf] = useState<FuturesBackfillState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [pRes, fRes] = await Promise.all([
        authFetch('/api/brokers/pool'),
        authFetch('/api/futures/db/backfill/status'),
      ]);
      const pJson = await pRes.json().catch(() => null);
      const fJson = await fRes.json().catch(() => null);
      if (pJson?.ok && pJson.pool) setPool(pJson.pool as PoolStatus);
      if (fJson?.ok && fJson.status) setBf(fJson.status as FuturesBackfillState);
    } catch {
      // keep previous state on transient network error
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 3000);
    return () => clearInterval(id);
  }, [load]);

  const syncPool = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const profiles = getAllSavedBrokerProfiles();
      const res = await authFetch('/api/brokers/pool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profiles }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setPool(json.pool as PoolStatus);
        setMsg(`Synced ${json.updated} broker session(s) from browser into server pool.`);
      } else {
        setMsg(json?.error || 'Failed to sync pool.');
      }
    } finally {
      setBusy(false);
    }
  };

  const removeBroker = async (id: string) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/brokers/pool/${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (json?.ok && json.pool) {
        setPool(json.pool as PoolStatus);
        setMsg(`Removed ${id} from in-memory pool.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const startParallelFutures = async () => {
    setBusy(true);
    setMsg(null);
    try {
      // Ensure pool is freshly synced before dispatching
      const profiles = getAllSavedBrokerProfiles();
      if (profiles.length > 0) {
        await authFetch('/api/brokers/pool', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profiles }),
        });
      }
      const res = await authFetch('/api/futures/db/backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intervals: ['15m', '1h', '1d'] }),
      });
      const json = await res.json();
      if (json?.status) setBf(json.status as FuturesBackfillState);
      setMsg(json?.message || json?.error || 'Backfill triggered.');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const stopFutures = async () => {
    setBusy(true);
    try {
      const res = await authFetch('/api/futures/db/backfill/stop', { method: 'POST' });
      const json = await res.json();
      if (json?.status) setBf(json.status as FuturesBackfillState);
      setMsg('Stop signal sent to parallel workers.');
    } finally {
      setBusy(false);
    }
  };

  const formatExp = (iso: string | null) => {
    if (!iso) return 'Unknown expiry';
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '—';
    return d.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Kolkata',
    }) + ' IST';
  };

  const pct =
    bf && bf.totalJobs > 0 ? Math.min(100, Math.round((bf.processedJobs / bf.totalJobs) * 100)) : 0;

  return (
    <div className="rounded-xl border border-nv-border bg-nv-canvas p-3.5 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Zap className="w-4 h-4 text-nv-accent" />
          <span className="font-bold text-nv-ink text-[13px]">
            Multi-Broker Free Data Pool
          </span>
          <span className="px-2 py-0.5 rounded-full border border-nv-border bg-nv-surface font-mono text-[10px] font-semibold text-nv-ink-2">
            {pool ? `${pool.connectedCount}/${pool.totalSupported} connected` : 'Loading...'}
          </span>
          {pool && (
            <span className="px-2 py-0.5 rounded-full border border-emerald-600/35 bg-emerald-500/10 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
              {pool.combinedBulkReqPerMin} req/min · {pool.combinedMaxConcurrentBulk} workers
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void syncPool()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-nv-border bg-nv-surface hover:bg-nv-surface-2 text-nv-ink font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            Sync Pool
          </button>
          {bf?.running ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void stopFutures()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-600/40 bg-rose-500/15 text-rose-700 dark:text-rose-300 font-semibold cursor-pointer disabled:opacity-50"
            >
              <Square className="w-3.5 h-3.5" />
              Stop Backfill
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || (pool?.connectedCount ?? 0) === 0}
              onClick={() => void startParallelFutures()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary font-semibold cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              Backfill Futures (All Brokers)
            </button>
          )}
        </div>
      </div>

      {/* 3 Free Data Brokers Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {(pool?.brokers ?? []).map((b) => {
          const worker = bf?.byBroker?.[b.brokerId];
          const badge = !b.connected
            ? b.expired
              ? { label: 'EXPIRED', cls: 'border-rose-600/35 bg-rose-500/10 text-rose-700 dark:text-rose-300' }
              : { label: 'OFF', cls: 'border-nv-border bg-nv-surface text-nv-ink-muted' }
            : b.cooldownRemainingSec > 0
              ? { label: `COOLING ${b.cooldownRemainingSec}s`, cls: 'border-amber-600/40 bg-amber-500/15 text-amber-800 dark:text-amber-300' }
              : { label: 'LIVE', cls: 'border-emerald-600/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' };

          return (
            <div
              key={b.brokerId}
              className="rounded-lg border border-nv-border bg-nv-surface p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-nv-ink">{BROKER_LABELS[b.brokerId]}</span>
                <div className="flex items-center gap-1">
                  <span className={`px-1.5 py-0.5 rounded border font-mono text-[9.5px] font-bold ${badge.cls}`}>
                    {badge.label}
                  </span>
                  {b.connected && (
                    <button
                      type="button"
                      title={`Remove ${b.brokerId} from pool`}
                      onClick={() => void removeBroker(b.brokerId)}
                      className="p-0.5 rounded hover:bg-nv-surface-2 text-nv-ink-muted hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px] font-mono text-nv-ink-muted">
                <span>Bulk: {b.usedLastMinute}/{b.perMinuteBulkCap}/m</span>
                <span>Workers: {worker?.inFlight ?? b.activeBulk}/{b.maxConcurrentBulk}</span>
              </div>
              <div className="text-[10px] text-nv-ink-subtle flex items-center justify-between gap-1">
                <span>
                  {b.capabilities.expiredOptions ? 'Active + Expired Opts' : 'Active F&O Only'}
                </span>
                {b.connected && <span>Exp: {formatExp(b.expiresAtIso)}</span>}
              </div>
              {worker && (worker.completed > 0 || worker.failed > 0 || worker.rateLimited > 0) && (
                <div className="pt-1 border-t border-nv-border/60 font-mono text-[10px] flex flex-wrap gap-2 text-nv-ink-2 tabular-nums">
                  <span>OK: <strong>{worker.completed}</strong></span>
                  <span>Bars: <strong>{worker.barsWritten.toLocaleString('en-IN')}</strong></span>
                  {worker.rateLimited > 0 && (
                    <span className="text-amber-700 dark:text-amber-300">429: {worker.rateLimited}</span>
                  )}
                  {worker.avgLatencyMs > 0 && <span>{worker.avgLatencyMs}ms</span>}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Live Futures Backfill Progress */}
      {bf && (bf.running || bf.totalJobs > 0) && (
        <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5 space-y-1.5 font-mono text-[10.5px] tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-nv-ink font-sans">
              <Database className="w-3.5 h-3.5 text-nv-accent" />
              {bf.running ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Futures Backfill Running ({pct}%)
                </>
              ) : (
                `Futures Backfill (${bf.processedJobs}/${bf.totalJobs})`
              )}
            </span>
            <span className="text-nv-ink-muted">
              Bars: <strong className="text-nv-ink">{bf.barsWritten.toLocaleString('en-IN')}</strong> · Skipped: {bf.skippedFresh} · Empty: {bf.emptyJobs}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-nv-canvas overflow-hidden">
            <div className="h-full bg-nv-accent transition-all duration-300" style={{ width: `${pct}%` }} />
          </div>
          <div className="text-[10px] text-nv-ink-muted">
            {bf.currentContract ? `Active: ${bf.currentContract}` : bf.stopReason || 'Idle'}
          </div>
        </div>
      )}

      {msg && (
        <div className="text-[11px] font-medium text-nv-accent">{msg}</div>
      )}
      <div className="text-[10px] text-nv-ink-subtle leading-relaxed">
        Tokens stay strictly in-memory on the server (auto-synced from your browser on load). Expired contracts route exclusively to <strong>Upstox</strong>; active F&amp;O contracts shard across all connected free brokers. <em>Dhan is excluded (free tier is Trading APIs only).</em>
      </div>
    </div>
  );
};
