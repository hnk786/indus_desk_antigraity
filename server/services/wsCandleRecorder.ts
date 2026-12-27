/**
 * Live WebSocket -> SQLite Bar Recorder (VectorEdge)
 *
 * Subscribes passively to existing upstoxWebSocketManager (500+ symbols) and
 * fyersWebSocketManager (95 priority symbols) and aggregates live market ticks
 * (Mon-Fri 09:15-15:30 IST, non-holiday) into IST-aligned 15m / 1h / 1d OHLCV
 * bars persisted straight into ohlcv_warehouse.db with ZERO REST HTTP 429 calls.
 */
import type { ChartInterval, ChartOhlcvBar } from '../../src/types/market.ts';
import {
  normalizeWarehouseSymbol,
  upsertOhlcvBars,
} from '../db/ohlcvWarehouseDb.ts';
import { getAltronOptionStatsDb } from '../db/altronOptionStatsDb.ts';
import {
  classifyOiBuildup,
  computeFuturesBasisMetrics,
  getFuturesWarehouseDb,
  type FuturesBarRow,
} from '../db/futuresWarehouseDb.ts';
import { listHmLifecycleTrades } from '../db/hilegaLifecycleDb.ts';
import { resolveUpstoxFoInstrumentKey, listUpstoxFuturesContracts } from './fnoInstrumentResolver.ts';
import { fyersWebSocketManager, type FyersTickUpdate } from './fyersWebSocketService.ts';
import { getIstClockNow, IST_OFFSET_MS } from './nseMarketClock.ts';
import { upstoxWebSocketManager } from './upstoxWebSocketService.ts';

export type WsRecorderSource = 'UPSTOX_WS' | 'FYERS_WS';
export type WsRecorderInterval = Extract<ChartInterval, '15m' | '1h' | '1d'>;

export const VALID_RECORDER_INTERVALS: WsRecorderInterval[] = ['15m', '1h', '1d'];

export interface WsRecorderConfig {
  enabled: boolean;
  intervals: WsRecorderInterval[];
  recordActiveOptions: boolean;
  recordActiveFutures: boolean;
}

export interface WsRecorderStatus {
  started: boolean;
  enabled: boolean;
  marketOpenNow: boolean;
  intervals: WsRecorderInterval[];
  recordActiveOptions: boolean;
  recordActiveFutures: boolean;
  activeSymbols: number;
  openBuckets: number;
  pendingClosedBars: number;
  ticksAccepted: number;
  ticksDroppedOutOfHours: number;
  ticksDroppedOptionOrInvalid: number;
  barsFlushed: number;
  flushCount: number;
  lastTickAtIso: string | null;
  lastFlushAtIso: string | null;
  lastError: string | null;
  registeredOptionContracts: number;
  optionBarsFlushed: number;
  lastOptionSyncAtIso: string | null;
  registeredFuturesContracts: number;
  futuresBarsFlushed: number;
  lastFuturesSyncAtIso: string | null;
  lastTickAgeSec: number | null;
  stallWarning: boolean;
  bySource: Record<WsRecorderSource, number>;
}

export interface ActiveOptionLegRef {
  ticker: string;
  optionType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  contractKey: string;
}

const MAX_ACTIVE_OPTION_CONTRACTS = 120;
const OPTION_SYNC_INTERVAL_MS = 5 * 60_000;

interface BarBucket {
  symbol: string;
  interval: WsRecorderInterval;
  bucketTsMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  startCumVol: number | null;
  lastCumVol: number | null;
  source: WsRecorderSource;
  hasRealVolume: boolean;
  dirty: boolean;
}

const INDEX_NOISE_RE = /^(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY|SENSEX|INDIAVIX|BANKEX)/;
const OPTION_SYM_RE = /(\d{2}[A-Z]{3}|\d{4}-\d{2}-\d{2}|\d+(CE|PE)$)/i;

/**
 * Floors an epoch millisecond timestamp to IST-aligned candle boundaries:
 * - 15m: :00, :15, :30, :45 IST
 * - 1h:  NSE session-aligned hourly anchors (09:15, 10:15, 11:15, 12:15, 13:15, 14:15, 15:15 IST)
 * - 1d:  Canonical IST midnight (00:00:00+05:30), matching ohlcvWarehouseDb.ts dedup key
 */
export function computeIstBucketStartMs(tsMs: number, interval: WsRecorderInterval): number {
  const ist = new Date(tsMs + IST_OFFSET_MS);
  const dateStr = ist.toISOString().slice(0, 10);
  const midnightIstMs = Date.parse(`${dateStr}T00:00:00+05:30`);

  if (interval === '1d') {
    return midnightIstMs;
  }

  const minsSinceMidnight = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (interval === '15m') {
    const flooredMins = Math.floor(minsSinceMidnight / 15) * 15;
    return midnightIstMs + flooredMins * 60_000;
  }

  // 1h NSE anchor starts at 09:15 IST (555 mins)
  const anchor = 9 * 60 + 15;
  const offset = Math.max(0, minsSinceMidnight - anchor);
  const bucketMins = anchor + Math.floor(offset / 60) * 60;
  return midnightIstMs + bucketMins * 60_000;
}

/**
 * Converts cumulative daily volume (e.g. Fyers vol_traded_today) into safe per-candle volume.
 * Ignores reconnect resets where incoming cumulative volume < previous baseline.
 */
export function computeBucketVolume(params: {
  currentBucketVolume: number;
  startCumVol: number | null;
  incomingCumVol: number;
}): { volume: number; startCumVol: number; lastCumVol: number } {
  const incoming = Number.isFinite(params.incomingCumVol) && params.incomingCumVol > 0
    ? Math.round(params.incomingCumVol)
    : 0;
  if (incoming === 0) {
    return {
      volume: params.currentBucketVolume,
      startCumVol: params.startCumVol ?? 0,
      lastCumVol: params.startCumVol ?? 0,
    };
  }
  if (params.startCumVol === null || params.startCumVol <= 0 || incoming < params.startCumVol) {
    // First valid volume tick in bucket (or reconnect reset): establish baseline without losing prior bar vol
    return {
      volume: params.currentBucketVolume,
      startCumVol: incoming,
      lastCumVol: incoming,
    };
  }
  const delta = Math.max(0, incoming - params.startCumVol);
  return {
    volume: Math.max(params.currentBucketVolume, delta),
    startCumVol: params.startCumVol,
    lastCumVol: incoming,
  };
}

/**
 * Prefers FYERS_WS (which delivers real volume in FullMode) over UPSTOX_WS (ltpc, 0 volume)
 * when both WebSockets stream the same stock simultaneously.
 */
export function shouldAcceptSourceTick(params: {
  existingSource: WsRecorderSource;
  existingHasRealVolume: boolean;
  incomingSource: WsRecorderSource;
  incomingHasRealVolume: boolean;
}): boolean {
  if (params.existingSource === params.incomingSource) return true;
  if (params.incomingHasRealVolume && !params.existingHasRealVolume) return true;
  if (params.existingHasRealVolume && !params.incomingHasRealVolume) return false;
  return params.incomingSource === 'FYERS_WS';
}

export class WsCandleRecorder {
  private config: WsRecorderConfig = {
    enabled: true,
    intervals: ['15m', '1h', '1d'],
    recordActiveOptions: true,
    recordActiveFutures: true,
  };

  private started = false;
  private removeFyersListener: (() => void) | null = null;
  private removeUpstoxListener: (() => void) | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private optionSyncTimer: ReturnType<typeof setInterval> | null = null;
  private optionSyncInFlight = false;
  private futuresSyncInFlight = false;

  private activeBuckets = new Map<string, BarBucket>();
  private optionBuckets = new Map<string, { contractKey: string; bucketTsMs: number; open: number; high: number; low: number; close: number; volume: number; source: WsRecorderSource; dirty: boolean }>();
  private futuresBuckets = new Map<string, { contractKey: string; underlying: string; expiry: string; interval: WsRecorderInterval; bucketTsMs: number; open: number; high: number; low: number; close: number; volume: number; startCumVol: number | null; lastCumVol: number | null; source: WsRecorderSource; dirty: boolean }>();
  private optionLabelToContractKey = new Map<string, string>();
  private futuresLabelToMeta = new Map<string, { contractKey: string; underlying: string; expiry: string }>();
  private optionExtraKeys: Array<{ key: string; label: string }> = [];
  private futuresExtraKeys: Array<{ key: string; label: string }> = [];
  private closedQueue: BarBucket[] = [];
  private activeSymbolsSet = new Set<string>();
  private lastDateKey: string | null = null;
  private lastEodFlushDateKey: string | null = null;

  private ticksAccepted = 0;
  private ticksDroppedOutOfHours = 0;
  private ticksDroppedOptionOrInvalid = 0;
  private barsFlushed = 0;
  private optionBarsFlushed = 0;
  private futuresBarsFlushed = 0;
  private flushCount = 0;
  private lastTickAtIso: string | null = null;
  private lastFlushAtIso: string | null = null;
  private lastOptionSyncAtIso: string | null = null;
  private lastFuturesSyncAtIso: string | null = null;
  private lastError: string | null = null;
  private bySource: Record<WsRecorderSource, number> = {
    UPSTOX_WS: 0,
    FYERS_WS: 0,
  };

  private pushCombinedExtraKeys(): void {
    upstoxWebSocketManager.setExtraInstrumentKeys([
      ...this.optionExtraKeys,
      ...this.futuresExtraKeys,
    ]);
  }

  /**
   * Registers active F&O option legs (Phase 2) so incoming Upstox WS ticks are
   * recorded directly as 15m option bars inside option_contract_bars_cache (0 REST calls).
   */
  public registerOptionContracts(
    entries: Array<{ key: string; contractKey: string }>
  ): number {
    this.optionLabelToContractKey.clear();
    const extra: Array<{ key: string; label: string }> = [];
    for (const e of entries) {
      const k = String(e.key ?? '').trim();
      const ck = String(e.contractKey ?? '').trim().toUpperCase();
      if (!k || !ck) continue;
      const label = `OPT:${ck}`;
      this.optionLabelToContractKey.set(label, ck);
      extra.push({ key: k, label });
    }
    this.optionExtraKeys = extra;
    this.pushCombinedExtraKeys();
    return extra.length;
  }

  /**
   * Registers near-month NSE F&O Futures contracts (~220-225 keys) so incoming Upstox WS
   * ticks record live 15m/1h/1d Futures OHLCV + Basis directly into futures_warehouse.db.
   */
  public registerFuturesContracts(
    entries: Array<{ key: string; contractKey: string; underlying: string; expiry: string }>
  ): number {
    this.futuresLabelToMeta.clear();
    const extra: Array<{ key: string; label: string }> = [];
    for (const e of entries) {
      const k = String(e.key ?? '').trim();
      const ck = String(e.contractKey ?? '').trim().toUpperCase();
      const u = String(e.underlying ?? '').trim().toUpperCase();
      const exp = String(e.expiry ?? '').trim();
      if (!k || !ck || !u || !exp) continue;
      const label = `FUT:${ck}`;
      this.futuresLabelToMeta.set(label, { contractKey: ck, underlying: u, expiry: exp });
      extra.push({ key: k, label });
    }
    this.futuresExtraKeys = extra;
    this.pushCombinedExtraKeys();
    return extra.length;
  }

  public async syncActiveFuturesContracts(): Promise<{
    ok: boolean;
    candidates: number;
    registered: number;
    skipped?: string;
  }> {
    if (!this.config.recordActiveFutures) {
      if (this.futuresLabelToMeta.size > 0) this.registerFuturesContracts([]);
      return { ok: true, candidates: 0, registered: 0, skipped: 'DISABLED' };
    }
    if (this.futuresSyncInFlight) {
      return { ok: true, candidates: 0, registered: this.futuresLabelToMeta.size, skipped: 'IN_FLIGHT' };
    }
    this.futuresSyncInFlight = true;
    try {
      const specs = await listUpstoxFuturesContracts();
      const near = specs.filter((s) => s.seriesRank === 'NEAR' && Boolean(s.instrumentKey));
      const entries = near.map((s) => ({
        key: s.instrumentKey,
        contractKey: `${s.underlying}|${s.expiryDateIst}`,
        underlying: s.underlying,
        expiry: s.expiryDateIst,
      }));
      const registered = this.registerFuturesContracts(entries);
      this.lastFuturesSyncAtIso = new Date().toISOString();
      return { ok: true, candidates: near.length, registered };
    } finally {
      this.futuresSyncInFlight = false;
    }
  }

  /**
   * Collects active non-expired F&O option legs from local SQLite DBs (0 REST calls):
   * 1) Open Momentum Flow lifecycle trades (hm_signal_lifecycle.db)
   * 2) Today's ORB Strike signals (altron_option_stats.db)
   */
  public collectActiveOptionLegs(limit = MAX_ACTIVE_OPTION_CONTRACTS): ActiveOptionLegRef[] {
    const todayIst = getIstClockNow().dateKey;
    const seen = new Set<string>();
    const out: ActiveOptionLegRef[] = [];
    const pushLeg = (raw: { ticker?: string | null; optionType?: string | null; strike?: number | null; expiry?: string | null }) => {
      if (out.length >= limit) return;
      const ticker = String(raw.ticker ?? '').trim().toUpperCase();
      const optType = String(raw.optionType ?? '').trim().toUpperCase();
      const strike = Number(raw.strike);
      const expiry = String(raw.expiry ?? '').trim().slice(0, 10);
      if (!ticker || (optType !== 'CE' && optType !== 'PE')) return;
      if (!Number.isFinite(strike) || strike <= 0) return;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || expiry < todayIst) return;
      const contractKey = `${ticker}|${optType}|${strike}|${expiry}`;
      if (seen.has(contractKey)) return;
      seen.add(contractKey);
      out.push({ ticker, optionType: optType, strike, expiry, contractKey });
    };

    try {
      const openHm = listHmLifecycleTrades({ status: 'OPEN', fnoOnly: true, limit: 250 });
      for (const t of openHm) {
        pushLeg({ ticker: t.ticker, optionType: t.optionType, strike: t.strike, expiry: t.expiry });
      }
    } catch {
      // Non-fatal if lifecycle DB not initialized yet
    }

    try {
      const optDb = getAltronOptionStatsDb();
      const rows = optDb.listActiveOptionLegsForDate(todayIst, 250);
      for (const r of rows) {
        pushLeg({
          ticker: r.ticker,
          optionType: r.optionType,
          strike: r.strike,
          expiry: r.expiryDateIst,
        });
      }
    } catch {
      // Non-fatal if option stats DB not initialized yet
    }

    return out;
  }

  /**
   * Resolves active F&O option legs against Upstox's cached F&O master and pushes them
   * live to upstoxWebSocketManager (diff-based sub/unsub, zero per-contract REST calls).
   */
  public async syncActiveOptionContracts(opts?: {
    legs?: ActiveOptionLegRef[];
    limit?: number;
    resolver?: (params: {
      underlying: string;
      instrument: 'CE' | 'PE';
      strike: number;
      expiryDate: string;
    }) => Promise<string | null>;
  }): Promise<{ ok: boolean; candidates: number; registered: number; unresolved: number; skipped?: string }> {
    if (!this.config.recordActiveOptions) {
      const had = this.optionLabelToContractKey.size;
      if (had > 0) this.registerOptionContracts([]);
      return { ok: true, candidates: 0, registered: 0, unresolved: 0, skipped: 'DISABLED' };
    }
    if (this.optionSyncInFlight) {
      return {
        ok: true,
        candidates: 0,
        registered: this.optionLabelToContractKey.size,
        unresolved: 0,
        skipped: 'IN_FLIGHT',
      };
    }
    this.optionSyncInFlight = true;
    try {
      const legs = opts?.legs ?? this.collectActiveOptionLegs(opts?.limit ?? MAX_ACTIVE_OPTION_CONTRACTS);
      const resolveFn = opts?.resolver ?? resolveUpstoxFoInstrumentKey;
      const entries: Array<{ key: string; contractKey: string }> = [];
      let unresolved = 0;

      for (const leg of legs) {
        try {
          const key = await resolveFn({
            underlying: leg.ticker,
            instrument: leg.optionType,
            strike: leg.strike,
            expiryDate: leg.expiry,
          });
          if (key) {
            entries.push({ key, contractKey: leg.contractKey });
          } else {
            unresolved++;
          }
        } catch {
          unresolved++;
        }
      }

      const registered = this.registerOptionContracts(entries);
      this.lastOptionSyncAtIso = new Date().toISOString();
      return { ok: true, candidates: legs.length, registered, unresolved };
    } finally {
      this.optionSyncInFlight = false;
    }
  }

  public start(): void {
    if (this.started) return;
    this.started = true;
    this.removeFyersListener = fyersWebSocketManager.addListener((tick) => {
      this.ingestTick(tick, 'FYERS_WS');
    });
    this.removeUpstoxListener = upstoxWebSocketManager.addListener((tick) => {
      this.ingestTick(tick, 'UPSTOX_WS');
    });
    this.flushTimer = setInterval(() => {
      this.runPeriodicFlush();
    }, 30_000);
    if (typeof this.flushTimer.unref === 'function') {
      this.flushTimer.unref();
    }
    if (!process.env.NODE_TEST_CONTEXT && this.config.recordActiveOptions) {
      this.optionSyncTimer = setInterval(() => {
        if (!this.config.enabled || !this.config.recordActiveOptions) return;
        if (!getIstClockNow().isTradingWindowOpen) return;
        void this.syncActiveOptionContracts();
      }, OPTION_SYNC_INTERVAL_MS);
      if (typeof this.optionSyncTimer.unref === 'function') {
        this.optionSyncTimer.unref();
      }
      // Warm initial option & near-month futures subscriptions cleanly without blocking server boot
      const bootSync = setTimeout(() => {
        if (!this.config.enabled) return;
        if (this.config.recordActiveOptions) void this.syncActiveOptionContracts();
        if (this.config.recordActiveFutures) void this.syncActiveFuturesContracts();
      }, 3_000);
      if (typeof bootSync.unref === 'function') bootSync.unref();
    }
  }

  public stop(): void {
    if (this.removeFyersListener) {
      this.removeFyersListener();
      this.removeFyersListener = null;
    }
    if (this.removeUpstoxListener) {
      this.removeUpstoxListener();
      this.removeUpstoxListener = null;
    }
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.optionSyncTimer) {
      clearInterval(this.optionSyncTimer);
      this.optionSyncTimer = null;
    }
    this.started = false;
  }

  public updateConfig(patch: Partial<WsRecorderConfig>): WsRecorderStatus {
    if (typeof patch.enabled === 'boolean') {
      this.config.enabled = patch.enabled;
    }
    if (Array.isArray(patch.intervals)) {
      const clean = patch.intervals.filter((iv): iv is WsRecorderInterval =>
        VALID_RECORDER_INTERVALS.includes(iv)
      );
      if (clean.length > 0) this.config.intervals = Array.from(new Set(clean));
    }
    if (typeof patch.recordActiveOptions === 'boolean') {
      this.config.recordActiveOptions = patch.recordActiveOptions;
      if (!patch.recordActiveOptions) {
        this.registerOptionContracts([]);
      } else if (!process.env.NODE_TEST_CONTEXT) {
        void this.syncActiveOptionContracts();
      }
    }
    if (typeof patch.recordActiveFutures === 'boolean') {
      this.config.recordActiveFutures = patch.recordActiveFutures;
      if (!patch.recordActiveFutures) {
        this.registerFuturesContracts([]);
      } else if (!process.env.NODE_TEST_CONTEXT) {
        void this.syncActiveFuturesContracts();
      }
    }
    return this.getStatus();
  }

  public ingestTick(
    tick: FyersTickUpdate,
    source: WsRecorderSource,
    opts?: { bypassMarketHours?: boolean }
  ): boolean {
    if (!this.config.enabled) return false;
    const price = Number(tick.ltp);
    if (!Number.isFinite(price) || price <= 0) {
      this.ticksDroppedOptionOrInvalid++;
      return false;
    }
    const rawSym = String(tick.symbol ?? '').trim().toUpperCase();
    // Phase 2: route registered active option legs straight into 15m option buckets
    const registeredContractKey = this.optionLabelToContractKey.get(rawSym);
    if (registeredContractKey) {
      const tsOpt =
        typeof tick.timestampMs === 'number' && Number.isFinite(tick.timestampMs) && tick.timestampMs > 0
          ? tick.timestampMs
          : Date.now();
      const clkOpt = getIstClockNow(tsOpt);
      if (!opts?.bypassMarketHours && !clkOpt.isTradingWindowOpen) {
        this.ticksDroppedOutOfHours++;
        return false;
      }
      const bTs = computeIstBucketStartMs(tsOpt, '15m');
      const k = `${registeredContractKey}|${bTs}`;
      const existing = this.optionBuckets.get(k);
      if (!existing) {
        this.optionBuckets.set(k, {
          contractKey: registeredContractKey,
          bucketTsMs: bTs,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: 0,
          source,
          dirty: true,
        });
      } else {
        if (price > existing.high) existing.high = price;
        if (price < existing.low) existing.low = price;
        existing.close = price;
        existing.dirty = true;
      }
      this.ticksAccepted++;
      this.bySource[source]++;
      this.lastTickAtIso = new Date().toISOString();
      return true;
    }

    // Route registered near-month FUT contracts straight into futures_warehouse.db buckets
    const futMeta = this.futuresLabelToMeta.get(rawSym);
    if (futMeta) {
      const tsFut =
        typeof tick.timestampMs === 'number' && Number.isFinite(tick.timestampMs) && tick.timestampMs > 0
          ? tick.timestampMs
          : Date.now();
      const clkFut = getIstClockNow(tsFut);
      if (!opts?.bypassMarketHours && !clkFut.isTradingWindowOpen) {
        this.ticksDroppedOutOfHours++;
        return false;
      }
      const futCumVol = Number.isFinite(tick.volume) && (tick.volume ?? 0) > 0 ? Number(tick.volume) : 0;
      for (const interval of this.config.intervals) {
        const bTs = computeIstBucketStartMs(tsFut, interval);
        const k = `${futMeta.contractKey}|${interval}|${bTs}`;
        const existing = this.futuresBuckets.get(k);
        if (!existing) {
          this.futuresBuckets.set(k, {
            contractKey: futMeta.contractKey,
            underlying: futMeta.underlying,
            expiry: futMeta.expiry,
            interval,
            bucketTsMs: bTs,
            open: price,
            high: price,
            low: price,
            close: price,
            volume: interval === '1d' && futCumVol > 0 ? Math.round(futCumVol) : 0,
            startCumVol: interval === '1d' ? 0 : futCumVol > 0 ? futCumVol : null,
            lastCumVol: futCumVol > 0 ? futCumVol : null,
            source,
            dirty: true,
          });
        } else {
          if (price > existing.high) existing.high = price;
          if (price < existing.low) existing.low = price;
          existing.close = price;
          if (futCumVol > 0) {
            if (interval === '1d') {
              existing.volume = Math.max(existing.volume, Math.round(futCumVol));
              existing.lastCumVol = Math.round(futCumVol);
            } else {
              const nv = computeBucketVolume({
                currentBucketVolume: existing.volume,
                startCumVol: existing.startCumVol,
                incomingCumVol: futCumVol,
              });
              existing.volume = nv.volume;
              existing.startCumVol = nv.startCumVol;
              existing.lastCumVol = nv.lastCumVol;
            }
          }
          existing.dirty = true;
        }
      }
      this.ticksAccepted++;
      this.bySource[source]++;
      this.lastTickAtIso = new Date().toISOString();
      return true;
    }

    // Skip unregistered option contract symbols from equity warehouse
    if (!rawSym || (OPTION_SYM_RE.test(rawSym) && !INDEX_NOISE_RE.test(rawSym))) {
      this.ticksDroppedOptionOrInvalid++;
      return false;
    }
    const symbol = normalizeWarehouseSymbol(rawSym);
    if (!symbol) {
      this.ticksDroppedOptionOrInvalid++;
      return false;
    }

    const tsMs =
      typeof tick.timestampMs === 'number' && Number.isFinite(tick.timestampMs) && tick.timestampMs > 0
        ? tick.timestampMs
        : Date.now();
    const clock = getIstClockNow(tsMs);

    if (!opts?.bypassMarketHours && !clock.isTradingWindowOpen) {
      this.ticksDroppedOutOfHours++;
      return false;
    }

    if (this.lastDateKey && this.lastDateKey !== clock.dateKey) {
      // New trading day: finalize previous day's active buckets cleanly
      this.rolloverAllActiveBucketsToClosed();
    }
    this.lastDateKey = clock.dateKey;

    const cumVol = Number.isFinite(tick.volume) && (tick.volume ?? 0) > 0 ? Number(tick.volume) : 0;
    const hasRealVol = cumVol > 0;

    for (const interval of this.config.intervals) {
      const bucketTsMs = computeIstBucketStartMs(tsMs, interval);
      const mapKey = `${symbol}|${interval}`;
      const existing = this.activeBuckets.get(mapKey);

      if (existing && existing.bucketTsMs !== bucketTsMs) {
        if (bucketTsMs < existing.bucketTsMs) {
          // Ignore stale out-of-order tick from an earlier bucket
          continue;
        }
        // Boundary crossed -> move previous bar to closed queue
        this.closedQueue.push(existing);
        const startVol = hasRealVol ? cumVol : null;
        this.activeBuckets.set(mapKey, {
          symbol,
          interval,
          bucketTsMs,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: 0,
          startCumVol: startVol,
          lastCumVol: startVol,
          source,
          hasRealVolume: hasRealVol,
          dirty: true,
        });
        continue;
      }

      if (!existing) {
        const startVol = hasRealVol ? cumVol : null;
        const initOpen =
          interval === '1d' && typeof tick.open === 'number' && tick.open > 0 ? tick.open : price;
        const initHigh =
          interval === '1d' && typeof tick.high === 'number' && tick.high > 0
            ? Math.max(tick.high, price)
            : price;
        const initLow =
          interval === '1d' && typeof tick.low === 'number' && tick.low > 0
            ? Math.min(tick.low, price)
            : price;
        this.activeBuckets.set(mapKey, {
          symbol,
          interval,
          bucketTsMs,
          open: initOpen,
          high: initHigh,
          low: initLow,
          close: price,
          volume: interval === '1d' && hasRealVol ? Math.round(cumVol) : 0,
          startCumVol: interval === '1d' ? 0 : startVol,
          lastCumVol: startVol,
          source,
          hasRealVolume: hasRealVol,
          dirty: true,
        });
        continue;
      }

      // Same active bucket: enforce source priority (prefer FYERS_WS with real volume)
      if (
        !shouldAcceptSourceTick({
          existingSource: existing.source,
          existingHasRealVolume: existing.hasRealVolume,
          incomingSource: source,
          incomingHasRealVolume: hasRealVol,
        })
      ) {
        continue;
      }

      existing.source = source;
      if (price > existing.high) existing.high = price;
      if (price < existing.low) existing.low = price;
      existing.close = price;
      if (hasRealVol) {
        existing.hasRealVolume = true;
        if (interval === '1d') {
          existing.volume = Math.max(existing.volume, Math.round(cumVol));
          existing.lastCumVol = Math.round(cumVol);
        } else {
          const nextVol = computeBucketVolume({
            currentBucketVolume: existing.volume,
            startCumVol: existing.startCumVol,
            incomingCumVol: cumVol,
          });
          existing.volume = nextVol.volume;
          existing.startCumVol = nextVol.startCumVol;
          existing.lastCumVol = nextVol.lastCumVol;
        }
      }
      existing.dirty = true;
    }

    this.activeSymbolsSet.add(symbol);
    this.ticksAccepted++;
    this.bySource[source]++;
    this.lastTickAtIso = new Date().toISOString();
    return true;
  }

  private rolloverAllActiveBucketsToClosed(): void {
    for (const bucket of this.activeBuckets.values()) {
      this.closedQueue.push(bucket);
    }
    this.activeBuckets.clear();
  }

  private runPeriodicFlush(): void {
    const clock = getIstClockNow();
    if (
      clock.isWeekday &&
      !clock.isHoliday &&
      clock.hhmm >= 1535 &&
      this.lastEodFlushDateKey !== clock.dateKey &&
      (this.activeBuckets.size > 0 || this.closedQueue.length > 0)
    ) {
      this.rolloverAllActiveBucketsToClosed();
      this.lastEodFlushDateKey = clock.dateKey;
    }
    this.flush();
  }

  public flush(customPath?: string): { written: number; seriesFlushed: number } {
    const toWrite: BarBucket[] = [];
    if (this.closedQueue.length > 0) {
      toWrite.push(...this.closedQueue);
      this.closedQueue = [];
    }
    for (const b of this.activeBuckets.values()) {
      if (b.dirty) {
        toWrite.push({ ...b });
        b.dirty = false;
      }
    }
    const dirtyOpts = Array.from(this.optionBuckets.values()).filter((b) => b.dirty);
    if (toWrite.length === 0 && dirtyOpts.length === 0) {
      return { written: 0, seriesFlushed: 0 };
    }

    // Group by symbol|interval|source for efficient batched SQLite transactions
    const grouped = new Map<string, { symbol: string; interval: WsRecorderInterval; source: WsRecorderSource; bars: ChartOhlcvBar[] }>();
    for (const b of toWrite) {
      const k = `${b.symbol}|${b.interval}|${b.source}`;
      let entry = grouped.get(k);
      if (!entry) {
        entry = { symbol: b.symbol, interval: b.interval, source: b.source, bars: [] };
        grouped.set(k, entry);
      }
      entry.bars.push({
        timestamp: b.bucketTsMs,
        open: Number(b.open.toFixed(2)),
        high: Number(b.high.toFixed(2)),
        low: Number(b.low.toFixed(2)),
        close: Number(b.close.toFixed(2)),
        volume: b.volume,
      });
    }

    let written = 0;
    if (grouped.size > 0) {
      try {
        for (const g of grouped.values()) {
          const res = upsertOhlcvBars({
            symbol: g.symbol,
            interval: g.interval,
            bars: g.bars,
            source: g.source,
            lastSyncMs: Date.now(),
            customPath,
          });
          written += res.insertedOrUpdated;
        }
        this.barsFlushed += written;
        this.flushCount++;
        this.lastFlushAtIso = new Date().toISOString();
        this.lastError = null;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'WS recorder flush failed';
      }
    }

    let optWritten = 0;
    if (dirtyOpts.length > 0 && !customPath) {
      try {
        const optDb = getAltronOptionStatsDb();
        const byContract = new Map<string, typeof dirtyOpts>();
        for (const ob of dirtyOpts) {
          const list = byContract.get(ob.contractKey) ?? [];
          list.push(ob);
          byContract.set(ob.contractKey, list);
        }
        for (const [ck, newBars] of byContract.entries()) {
          const existing = optDb.getCachedOptionContractBars(ck);
          const merged = new Map<number, { timestamp: number; open: number; high: number; low: number; close: number; volume: number }>();
          for (const b of existing?.bars ?? []) {
            const rawTs = Number((b as { timestamp?: number; time?: number }).timestamp ?? (b as { time?: number }).time ?? 0);
            const ms = rawTs > 0 && rawTs < 1e12 ? rawTs * 1000 : rawTs;
            if (ms > 0) merged.set(ms, { timestamp: ms, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume ?? 0 });
          }
          for (const nb of newBars) {
            merged.set(nb.bucketTsMs, {
              timestamp: nb.bucketTsMs,
              open: Number(nb.open.toFixed(2)),
              high: Number(nb.high.toFixed(2)),
              low: Number(nb.low.toFixed(2)),
              close: Number(nb.close.toFixed(2)),
              volume: nb.volume,
            });
            nb.dirty = false;
          }
          const sorted = Array.from(merged.values()).sort((a, b) => a.timestamp - b.timestamp);
          if (sorted.length > 0) {
            const fromDateIst = new Date(sorted[0].timestamp + IST_OFFSET_MS).toISOString().slice(0, 10);
            const toDateIst = new Date(sorted[sorted.length - 1].timestamp + IST_OFFSET_MS).toISOString().slice(0, 10);
            optDb.upsertCachedOptionContractBars({
              contractKey: ck,
              fromDateIst,
              toDateIst,
              dataSource: 'UPSTOX_WS',
              bars: sorted,
              status: 'OK',
            });
            optWritten += newBars.length;
          }
        }
        this.optionBarsFlushed += optWritten;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Option WS flush failed';
      }
    }

    let futWritten = 0;
    const dirtyFuts = Array.from(this.futuresBuckets.values()).filter((b) => b.dirty);
    if (dirtyFuts.length > 0 && !customPath) {
      try {
        const futDb = getFuturesWarehouseDb();
        const rows: FuturesBarRow[] = dirtyFuts.map((fb) => {
          const tradeDateIst = new Date(fb.bucketTsMs + IST_OFFSET_MS).toISOString().slice(0, 10);
          const spotBucket = this.activeBuckets.get(`${fb.underlying}|${fb.interval}|${fb.bucketTsMs}`);
          const spotClose = spotBucket?.close ?? null;
          const basis = computeFuturesBasisMetrics({
            futuresClose: fb.close,
            spotClose,
            tradeDateIst,
            expiryDateIst: fb.expiry,
          });
          fb.dirty = false;
          return {
            contractKey: fb.contractKey,
            interval: fb.interval,
            tsMs: fb.bucketTsMs,
            tradeDateIst,
            open: Number(fb.open.toFixed(2)),
            high: Number(fb.high.toFixed(2)),
            low: Number(fb.low.toFixed(2)),
            close: Number(fb.close.toFixed(2)),
            volume: fb.volume,
            oi: null,
            spotClose: spotClose !== null ? Number(spotClose.toFixed(2)) : null,
            basisInr: basis.basisInr,
            basisPct: basis.basisPct,
            annualizedBasisPct: basis.annualizedBasisPct,
            oiChangePct: null,
            buildupTag: classifyOiBuildup(null, null),
            source: fb.source,
          };
        });
        futWritten = futDb.upsertBars(rows);
        const touched = new Map<string, { ck: string; iv: WsRecorderInterval; src: string }>();
        for (const r of rows) touched.set(`${r.contractKey}|${r.interval}`, { ck: r.contractKey, iv: r.interval, src: r.source });
        for (const t of touched.values()) futDb.refreshContinuousMeta(t.ck, t.iv, t.src);
        this.futuresBarsFlushed += futWritten;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Futures WS flush failed';
      }
    }

    return { written: written + optWritten + futWritten, seriesFlushed: grouped.size };
  }

  public getStatus(): WsRecorderStatus {
    const marketOpenNow = getIstClockNow().isTradingWindowOpen;
    const lastTickAgeSec = this.lastTickAtIso
      ? Math.max(0, Math.round((Date.now() - Date.parse(this.lastTickAtIso)) / 1000))
      : null;
    const stallWarning = Boolean(
      this.config.enabled &&
        marketOpenNow &&
        this.ticksAccepted > 0 &&
        lastTickAgeSec !== null &&
        lastTickAgeSec > 90
    );
    return {
      started: this.started,
      enabled: this.config.enabled,
      marketOpenNow,
      intervals: [...this.config.intervals],
      recordActiveOptions: this.config.recordActiveOptions,
      recordActiveFutures: this.config.recordActiveFutures,
      activeSymbols: this.activeSymbolsSet.size,
      openBuckets: this.activeBuckets.size,
      pendingClosedBars: this.closedQueue.length,
      ticksAccepted: this.ticksAccepted,
      ticksDroppedOutOfHours: this.ticksDroppedOutOfHours,
      ticksDroppedOptionOrInvalid: this.ticksDroppedOptionOrInvalid,
      barsFlushed: this.barsFlushed,
      flushCount: this.flushCount,
      lastTickAtIso: this.lastTickAtIso,
      lastFlushAtIso: this.lastFlushAtIso,
      lastError: this.lastError,
      registeredOptionContracts: this.optionLabelToContractKey.size,
      optionBarsFlushed: this.optionBarsFlushed,
      lastOptionSyncAtIso: this.lastOptionSyncAtIso,
      registeredFuturesContracts: this.futuresLabelToMeta.size,
      futuresBarsFlushed: this.futuresBarsFlushed,
      lastFuturesSyncAtIso: this.lastFuturesSyncAtIso,
      lastTickAgeSec,
      stallWarning,
      bySource: { ...this.bySource },
    };
  }
}

export const wsCandleRecorder = new WsCandleRecorder();
