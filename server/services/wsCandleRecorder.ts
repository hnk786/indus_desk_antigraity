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
}

export interface WsRecorderStatus {
  started: boolean;
  enabled: boolean;
  marketOpenNow: boolean;
  intervals: WsRecorderInterval[];
  recordActiveOptions: boolean;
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
  bySource: Record<WsRecorderSource, number>;
}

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
    recordActiveOptions: false,
  };

  private started = false;
  private removeFyersListener: (() => void) | null = null;
  private removeUpstoxListener: (() => void) | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;

  private activeBuckets = new Map<string, BarBucket>();
  private closedQueue: BarBucket[] = [];
  private activeSymbolsSet = new Set<string>();
  private lastDateKey: string | null = null;
  private lastEodFlushDateKey: string | null = null;

  private ticksAccepted = 0;
  private ticksDroppedOutOfHours = 0;
  private ticksDroppedOptionOrInvalid = 0;
  private barsFlushed = 0;
  private flushCount = 0;
  private lastTickAtIso: string | null = null;
  private lastFlushAtIso: string | null = null;
  private lastError: string | null = null;
  private bySource: Record<WsRecorderSource, number> = {
    UPSTOX_WS: 0,
    FYERS_WS: 0,
  };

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
    // Skip option contract symbols from equity warehouse (reserved for Phase 2 option cache)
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
    if (toWrite.length === 0) {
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

    return { written, seriesFlushed: grouped.size };
  }

  public getStatus(): WsRecorderStatus {
    return {
      started: this.started,
      enabled: this.config.enabled,
      marketOpenNow: getIstClockNow().isTradingWindowOpen,
      intervals: [...this.config.intervals],
      recordActiveOptions: this.config.recordActiveOptions,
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
      bySource: { ...this.bySource },
    };
  }
}

export const wsCandleRecorder = new WsCandleRecorder();
