import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ChartInterval, ChartOhlcvBar } from '../../src/types/market.ts';
import { getIstClockNow, IST_OFFSET_MS, NSE_TRADING_HOLIDAYS } from '../services/nseMarketClock.ts';

const DEFAULT_WAREHOUSE_PATH = path.resolve(
  process.cwd(),
  'server',
  '.cache',
  'ohlcv_warehouse.db'
);

let dbInstance: DatabaseSync | null = null;
let dbInstancePath: string | null = null;

export interface OhlcvSyncMeta {
  symbol: string;
  interval: string;
  earliestTsMs: number;
  latestTsMs: number;
  lastSyncMs: number;
  barCount: number;
  source: string;
}

export interface DeltaFetchPlan {
  mode: 'FULL' | 'DELTA' | 'SKIP';
  fromDate: string; // YYYY-MM-DD (IST)
  toDate: string;   // YYYY-MM-DD (IST)
  reason: string;
}

export interface OhlcvWarehouseStats {
  totalBars: number;
  totalSeries: number;
  totalSymbols: number;
  byInterval: Record<string, { seriesCount: number; barCount: number; latestSyncMs: number }>;
  oldestSyncMs: number | null;
  newestSyncMs: number | null;
  dbSizeBytes: number;
  dbPath: string;
}

export function normalizeWarehouseSymbol(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^NSE:/, '')
    .replace(/^BSE:/, '')
    .replace(/-EQ$/, '')
    .replace(/\.NS$/i, '')
    .replace(/\.BO$/i, '');
}

export function isLiveBrokerSource(source?: string | null): boolean {
  if (!source) return false;
  const s = source.toUpperCase();
  return (
    s.includes('FYERS') ||
    s.includes('UPSTOX') ||
    s.includes('FIVEPAISA') ||
    s.includes('DHAN') ||
    s.includes('TRUEDATA')
  );
}

export function rangeToDays(range: string, interval: ChartInterval): number {
  const r = String(range || '').trim().toLowerCase();
  const match = r.match(/^(\d+)(d|mo|y)$/);
  if (match) {
    const n = Number(match[1]);
    const unit = match[2];
    if (unit === 'd') return Math.max(1, n);
    if (unit === 'mo') return Math.max(1, n * 31);
    if (unit === 'y') return Math.max(1, n * 365);
  }
  switch (interval) {
    case '1m':
      return 5;
    case '3m':
    case '5m':
    case '15m':
    case '30m':
      return 59;
    case '75m':
    case '1h':
    case '2h':
      return 95;
    case '4h':
      return 190;
    case '1w':
      return 365 * 5;
    case '1M':
      return 365 * 10;
    case '1d':
    default:
      return 365 * 2;
  }
}

export function getIntervalBucketMs(interval: ChartInterval): number {
  switch (interval) {
    case '1m':
      return 60_000;
    case '3m':
      return 3 * 60_000;
    case '5m':
      return 5 * 60_000;
    case '15m':
      return 15 * 60_000;
    case '30m':
      return 30 * 60_000;
    case '75m':
      return 75 * 60_000;
    case '1h':
      return 60 * 60_000;
    case '2h':
      return 2 * 60 * 60_000;
    case '4h':
      return 4 * 60 * 60_000;
    case '1w':
      return 7 * 86_400_000;
    case '1M':
      return 30 * 86_400_000;
    case '1d':
    default:
      return 86_400_000;
  }
}

function toIstDateStr(ms: number): string {
  const ist = new Date(ms + IST_OFFSET_MS);
  return ist.toISOString().slice(0, 10);
}

/**
 * Returns the YYYY-MM-DD (IST) of the most recent completed NSE trading day at or before nowMs.
 * When called before market open on a weekday (or on weekend/holiday), walks back to last trading day.
 */
export function getLatestExpectedTradingDateKey(nowMs = Date.now()): string {
  const clock = getIstClockNow(nowMs);
  let cursorMs = nowMs;
  // Before 09:15 IST on a trading day, today's candle does not exist yet.
  if (clock.isWeekday && !clock.isHoliday && clock.hhmm < 915) {
    cursorMs -= 86_400_000;
  }
  for (let i = 0; i < 10; i++) {
    const c = getIstClockNow(cursorMs);
    if (c.isWeekday && !NSE_TRADING_HOLIDAYS.has(c.dateKey)) {
      return c.dateKey;
    }
    cursorMs -= 86_400_000;
  }
  return clock.dateKey;
}

export interface OhlcvCoverageRow {
  interval: string;
  seriesCount: number;
  brokerLiveSeries: number;
  delayedSeries: number;
  barCount: number;
  brokerLivePct: number;
  earliestTsMs: number | null;
  latestTsMs: number | null;
}

export interface OhlcvSyncJobRow {
  jobId: string;
  universe: string;
  interval: string;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  symbolsTotal: number;
  symbolsDone: number;
  upgradedFromDelayed: number;
  errorText: string | null;
  updatedAtIso: string;
}

export function getSourceRank(source?: string | null): number {
  return isLiveBrokerSource(source) ? 100 : 10;
}

export function getOhlcvWarehouseDb(customPath?: string): DatabaseSync {
  const target = customPath || process.env.OHLCV_WAREHOUSE_DB_PATH || DEFAULT_WAREHOUSE_PATH;
  if (dbInstance && dbInstancePath === target) {
    return dbInstance;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new DatabaseSync(target);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA cache_size = -64000;
    PRAGMA temp_store = MEMORY;

    CREATE TABLE IF NOT EXISTS ohlcv_bars (
      symbol TEXT NOT NULL,
      interval TEXT NOT NULL,
      ts_ms INTEGER NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      volume REAL NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'UNKNOWN',
      PRIMARY KEY (symbol, interval, ts_ms)
    );

    CREATE INDEX IF NOT EXISTS idx_ohlcv_bars_sym_tf
      ON ohlcv_bars(symbol, interval, ts_ms);

    CREATE TABLE IF NOT EXISTS ohlcv_sync_meta (
      symbol TEXT NOT NULL,
      interval TEXT NOT NULL,
      earliest_ts_ms INTEGER NOT NULL,
      latest_ts_ms INTEGER NOT NULL,
      last_sync_ms INTEGER NOT NULL,
      bar_count INTEGER NOT NULL,
      source TEXT NOT NULL,
      PRIMARY KEY (symbol, interval)
    );

    CREATE TABLE IF NOT EXISTS ohlcv_sync_jobs (
      job_id TEXT PRIMARY KEY,
      universe TEXT NOT NULL,
      interval TEXT NOT NULL,
      status TEXT NOT NULL,
      symbols_total INTEGER NOT NULL DEFAULT 0,
      symbols_done INTEGER NOT NULL DEFAULT 0,
      upgraded_from_delayed INTEGER NOT NULL DEFAULT 0,
      error_text TEXT,
      updated_at_iso TEXT NOT NULL
    );
  `);
  dbInstance = db;
  dbInstancePath = target;
  return db;
}

export function resetOhlcvWarehouseDbForTests(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
    dbInstancePath = null;
  }
}

export function upsertOhlcvBars(params: {
  symbol: string;
  interval: ChartInterval;
  bars: ChartOhlcvBar[];
  source: string;
  lastSyncMs?: number;
  customPath?: string;
}): { insertedOrUpdated: number; barCount: number } {
  const symbol = normalizeWarehouseSymbol(params.symbol);
  if (!symbol || !Array.isArray(params.bars) || params.bars.length === 0) {
    return { insertedOrUpdated: 0, barCount: 0 };
  }
  const db = getOhlcvWarehouseDb(params.customPath);
  const incomingIsLive = isLiveBrokerSource(params.source);

  const upsertBarStmt = incomingIsLive
    ? db.prepare(`
        INSERT INTO ohlcv_bars (symbol, interval, ts_ms, open, high, low, close, volume, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol, interval, ts_ms) DO UPDATE SET
          open = excluded.open,
          high = excluded.high,
          low = excluded.low,
          close = excluded.close,
          volume = excluded.volume,
          source = excluded.source
      `)
    : db.prepare(`
        INSERT INTO ohlcv_bars (symbol, interval, ts_ms, open, high, low, close, volume, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol, interval, ts_ms) DO UPDATE SET
          open = excluded.open,
          high = excluded.high,
          low = excluded.low,
          close = excluded.close,
          volume = excluded.volume,
          source = excluded.source
        WHERE ohlcv_bars.source NOT LIKE '%LIVE%'
      `);

  const nowMs = params.lastSyncMs ?? Date.now();
  let written = 0;

  db.exec('BEGIN');
  try {
    for (const b of params.bars) {
      const rawTsMs = Math.round(b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000);
      // Canonicalize 1d bars to IST midnight so Upstox (00:00 IST), Fyers (05:30 IST),
      // and Yahoo (09:15 IST) overwrite cleanly instead of creating duplicate daily rows!
      const tsMs =
        params.interval === '1d' && Number.isFinite(rawTsMs) && rawTsMs > 0
          ? Date.parse(`${toIstDateStr(rawTsMs)}T00:00:00+05:30`) || rawTsMs
          : rawTsMs;
      if (
        !Number.isFinite(tsMs) ||
        tsMs <= 0 ||
        !Number.isFinite(b.close) ||
        b.close <= 0
      ) {
        continue;
      }
      const open = Number.isFinite(b.open) && b.open > 0 ? b.open : b.close;
      const high = Number.isFinite(b.high) && b.high > 0 ? Math.max(b.high, open, b.close) : Math.max(open, b.close);
      const low = Number.isFinite(b.low) && b.low > 0 ? Math.min(b.low, open, b.close) : Math.min(open, b.close);
      const volume = Number.isFinite(b.volume) && b.volume >= 0 ? b.volume : 0;

      upsertBarStmt.run(
        symbol,
        params.interval,
        tsMs,
        Math.round(open * 100) / 100,
        Math.round(high * 100) / 100,
        Math.round(low * 100) / 100,
        Math.round(closeRound(b.close) * 100) / 100,
        Math.round(volume),
        params.source
      );
      written++;
    }

    const agg = db
      .prepare(
        `SELECT MIN(ts_ms) AS min_ts, MAX(ts_ms) AS max_ts, COUNT(*) AS cnt
         FROM ohlcv_bars
         WHERE symbol = ? AND interval = ?`
      )
      .get(symbol, params.interval) as { min_ts?: number; max_ts?: number; cnt?: number } | undefined;

    const barCount = Number(agg?.cnt ?? 0);
    if (barCount > 0) {
      db.prepare(`
        INSERT INTO ohlcv_sync_meta (
          symbol, interval, earliest_ts_ms, latest_ts_ms, last_sync_ms, bar_count, source
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol, interval) DO UPDATE SET
          earliest_ts_ms = excluded.earliest_ts_ms,
          latest_ts_ms = excluded.latest_ts_ms,
          last_sync_ms = excluded.last_sync_ms,
          bar_count = excluded.bar_count,
          source = CASE
            WHEN excluded.source LIKE '%LIVE%' THEN excluded.source
            WHEN ohlcv_sync_meta.source LIKE '%LIVE%' THEN ohlcv_sync_meta.source
            ELSE excluded.source
          END
      `).run(
        symbol,
        params.interval,
        Number(agg?.min_ts ?? 0),
        Number(agg?.max_ts ?? 0),
        Math.round(nowMs),
        barCount,
        params.source
      );
    }
    db.exec('COMMIT');
    return { insertedOrUpdated: written, barCount };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
}

function closeRound(v: number): number {
  return Number.isFinite(v) ? v : 0;
}

export function getWarehouseSeries(params: {
  symbol: string;
  interval: ChartInterval;
  minTsMs?: number;
  maxTsMs?: number;
  customPath?: string;
}): { bars: ChartOhlcvBar[]; meta: OhlcvSyncMeta | null } {
  const symbol = normalizeWarehouseSymbol(params.symbol);
  if (!symbol) return { bars: [], meta: null };
  const db = getOhlcvWarehouseDb(params.customPath);

  const metaRow = db
    .prepare(
      `SELECT symbol, interval, earliest_ts_ms, latest_ts_ms, last_sync_ms, bar_count, source
       FROM ohlcv_sync_meta
       WHERE symbol = ? AND interval = ?`
    )
    .get(symbol, params.interval) as Record<string, unknown> | undefined;

  if (!metaRow) {
    return { bars: [], meta: null };
  }

  let rows: Array<Record<string, unknown>>;
  if (typeof params.minTsMs === 'number' && typeof params.maxTsMs === 'number') {
    rows = db
      .prepare(
        `SELECT ts_ms, open, high, low, close, volume
         FROM ohlcv_bars
         WHERE symbol = ? AND interval = ? AND ts_ms >= ? AND ts_ms <= ?
         ORDER BY ts_ms ASC`
      )
      .all(symbol, params.interval, Math.round(params.minTsMs), Math.round(params.maxTsMs)) as Array<Record<string, unknown>>;
  } else if (typeof params.minTsMs === 'number') {
    rows = db
      .prepare(
        `SELECT ts_ms, open, high, low, close, volume
         FROM ohlcv_bars
         WHERE symbol = ? AND interval = ? AND ts_ms >= ?
         ORDER BY ts_ms ASC`
      )
      .all(symbol, params.interval, Math.round(params.minTsMs)) as Array<Record<string, unknown>>;
  } else {
    rows = db
      .prepare(
        `SELECT ts_ms, open, high, low, close, volume
         FROM ohlcv_bars
         WHERE symbol = ? AND interval = ?
         ORDER BY ts_ms ASC`
      )
      .all(symbol, params.interval) as Array<Record<string, unknown>>;
  }

  const bars: ChartOhlcvBar[] = rows.map((r) => ({
    timestamp: Number(r.ts_ms),
    open: Number(r.open),
    high: Number(r.high),
    low: Number(r.low),
    close: Number(r.close),
    volume: Number(r.volume ?? 0),
  }));

  const meta: OhlcvSyncMeta = {
    symbol: String(metaRow.symbol),
    interval: String(metaRow.interval),
    earliestTsMs: Number(metaRow.earliest_ts_ms ?? 0),
    latestTsMs: Number(metaRow.latest_ts_ms ?? 0),
    lastSyncMs: Number(metaRow.last_sync_ms ?? 0),
    barCount: Number(metaRow.bar_count ?? bars.length),
    source: String(metaRow.source ?? 'UNKNOWN'),
  };

  return { bars, meta };
}

/**
 * Computes whether a series can be served directly from SQLite (SKIP),
 * incrementally topped up (DELTA), or requires a full backfill (FULL).
 * Never skips a stock or drops historical bars—only avoids re-fetching immutable closed candles.
 */
export function computeDeltaFetchPlan(params: {
  meta: OhlcvSyncMeta | null;
  interval: ChartInterval;
  requestedRangeDays: number;
  nowMs?: number;
  forceLiveRefresh?: boolean;
  /** Prefer broker-sourced bars when upgrading an older Yahoo-only series. */
  preferLiveBroker?: boolean;
}): DeltaFetchPlan {
  const nowMs = params.nowMs ?? Date.now();
  const toDate = toIstDateStr(nowMs);
  const fullFromDate = toIstDateStr(nowMs - Math.max(1, params.requestedRangeDays) * 86_400_000);
  const meta = params.meta;

  if (!meta || meta.barCount === 0) {
    return { mode: 'FULL', fromDate: fullFromDate, toDate, reason: 'WAREHOUSE_EMPTY' };
  }

  // Upgrade delayed Yahoo series once when a live broker is connected and not in bulk-only mode
  if (params.preferLiveBroker && !isLiveBrokerSource(meta.source) && !params.forceLiveRefresh) {
    const syncAgeMs = nowMs - meta.lastSyncMs;
    if (syncAgeMs > 15 * 60_000) {
      return { mode: 'FULL', fromDate: fullFromDate, toDate, reason: 'UPGRADE_TO_LIVE_BROKER' };
    }
  }

  // Check if stored history covers enough of the requested lookback window
  const desiredEarliestMs = nowMs - Math.max(1, params.requestedRangeDays) * 86_400_000;
  const coverageGapMs = meta.earliestTsMs - desiredEarliestMs;
  const minBarThreshold =
    params.interval === '1M'
      ? 12
      : params.interval === '1w'
        ? 30
        : params.interval === '1d'
          ? 60
          : 25;
  // Allow 21 days slack for holidays/weekends/new listings
  const coverageSlackMs =
    params.interval === '1d' || params.interval === '1w' || params.interval === '1M'
      ? 35 * 86_400_000
      : 5 * 86_400_000;
  if (meta.barCount < minBarThreshold && coverageGapMs > coverageSlackMs) {
    return { mode: 'FULL', fromDate: fullFromDate, toDate, reason: 'INSUFFICIENT_HISTORY' };
  }

  const clock = getIstClockNow(nowMs);
  const expectedDateKey = getLatestExpectedTradingDateKey(nowMs);
  const latestBarDateKey = toIstDateStr(meta.latestTsMs);
  const lastSyncDateKey = toIstDateStr(meta.lastSyncMs);
  const syncAgeMs = nowMs - meta.lastSyncMs;
  const isDailyOrHigher =
    params.interval === '1d' || params.interval === '1w' || params.interval === '1M';

  // Market closed (after 15:30 IST, weekend, or holiday): immutable closed candles never change!
  if (!clock.isTradingWindowOpen) {
    const syncedAfterTodayClose =
      clock.dateKey === expectedDateKey &&
      clock.hhmm > 1530 &&
      lastSyncDateKey === clock.dateKey &&
      getIstClockNow(meta.lastSyncMs).hhmm > 1530;
    const isWeekendOrHolidayCurrent =
      (!clock.isWeekday || clock.isHoliday || clock.hhmm < 915) &&
      latestBarDateKey >= expectedDateKey;
    const syncedRecentlyClosed =
      latestBarDateKey >= expectedDateKey && syncAgeMs < 6 * 60 * 60_000;

    if (!params.forceLiveRefresh && (syncedAfterTodayClose || isWeekendOrHolidayCurrent || syncedRecentlyClosed)) {
      return { mode: 'SKIP', fromDate: latestBarDateKey, toDate, reason: 'WAREHOUSE_FRESH_CLOSED' };
    }
  } else if (!params.forceLiveRefresh) {
    // Market is open: align freshness to candle close bucket (with polite TTL)
    const bucketMs = getIntervalBucketMs(params.interval);
    if (isDailyOrHigher) {
      // During live hours, daily/weekly/monthly bars only need a delta sync every 30 min;
      // live LTP edge patching keeps the forming bar fresh between syncs!
      if (latestBarDateKey >= expectedDateKey && syncAgeMs < 30 * 60_000) {
        return { mode: 'SKIP', fromDate: latestBarDateKey, toDate, reason: 'WAREHOUSE_FRESH_LIVE_EDGE' };
      }
    } else {
      // Intraday candle: if synced inside the current candle bucket, skip upstream fetch!
      const currentBucketStart = Math.floor(nowMs / bucketMs) * bucketMs;
      const sameBucket = meta.lastSyncMs >= currentBucketStart;
      if (sameBucket && syncAgeMs < Math.min(bucketMs, 10 * 60_000)) {
        return { mode: 'SKIP', fromDate: latestBarDateKey, toDate, reason: 'WAREHOUSE_FRESH_BUCKET' };
      }
    }
  }

  // Delta fetch: overlap by 3 calendar days (daily+) or 1 day (intraday) so forming bar stays exact
  const overlapDays =
    params.interval === '1M'
      ? 35
      : params.interval === '1w'
        ? 14
        : isDailyOrHigher
          ? 4
          : 2;
  const deltaStartMs = Math.max(
    meta.latestTsMs - overlapDays * 86_400_000,
    nowMs - Math.max(1, params.requestedRangeDays) * 86_400_000
  );
  return {
    mode: 'DELTA',
    fromDate: toIstDateStr(deltaStartMs),
    toDate,
    reason: 'WAREHOUSE_DELTA',
  };
}

/**
 * Hybrid Live Edge: patches the current forming candle's close/high/low in-memory from a live LTP
 * quote so scans and charts reflect live price action with ZERO historical candle API calls.
 */
export function applyLiveEdgeToBars(
  bars: ChartOhlcvBar[],
  interval: ChartInterval,
  liveLtp: number,
  nowMs = Date.now()
): { bars: ChartOhlcvBar[]; patched: boolean } {
  if (!Number.isFinite(liveLtp) || liveLtp <= 0 || bars.length === 0) {
    return { bars, patched: false };
  }
  const clock = getIstClockNow(nowMs);
  if (!clock.isTradingWindowOpen) {
    return { bars, patched: false };
  }

  const last = bars[bars.length - 1];
  const lastDateKey = toIstDateStr(last.timestamp);
  const price = Math.round(liveLtp * 100) / 100;

  if (interval === '1d') {
    if (lastDateKey === clock.dateKey) {
      const updated: ChartOhlcvBar = {
        ...last,
        high: Math.max(last.high, price),
        low: Math.min(last.low, price),
        close: price,
      };
      return { bars: [...bars.slice(0, -1), updated], patched: true };
    }
    if (lastDateKey < clock.dateKey) {
      const istMidnightUtcMs =
        Date.UTC(
          Number(clock.dateKey.slice(0, 4)),
          Number(clock.dateKey.slice(5, 7)) - 1,
          Number(clock.dateKey.slice(8, 10)),
          3,
          45,
          0
        );
      return {
        bars: [
          ...bars,
          { timestamp: istMidnightUtcMs, open: price, high: price, low: price, close: price, volume: 0 },
        ],
        patched: true,
      };
    }
    return { bars, patched: false };
  }

  const bucketMs = getIntervalBucketMs(interval);
  const lastBucket = Math.floor(last.timestamp / bucketMs);
  const nowBucket = Math.floor(nowMs / bucketMs);
  if (lastBucket === nowBucket || interval === '1w' || interval === '1M') {
    const updated: ChartOhlcvBar = {
      ...last,
      high: Math.max(last.high, price),
      low: Math.min(last.low, price),
      close: price,
    };
    return { bars: [...bars.slice(0, -1), updated], patched: true };
  }
  return { bars, patched: false };
}

export function getWarehouseStats(customPath?: string): OhlcvWarehouseStats {
  const target = customPath || process.env.OHLCV_WAREHOUSE_DB_PATH || DEFAULT_WAREHOUSE_PATH;
  const db = getOhlcvWarehouseDb(target);

  const summary = db
    .prepare(
      `SELECT
         COUNT(*) AS series_count,
         COUNT(DISTINCT symbol) AS sym_count,
         COALESCE(SUM(bar_count), 0) AS total_bars,
         MIN(last_sync_ms) AS oldest_sync,
         MAX(last_sync_ms) AS newest_sync
       FROM ohlcv_sync_meta`
    )
    .get() as Record<string, unknown> | undefined;

  const byTfRows = db
    .prepare(
      `SELECT interval,
              COUNT(*) AS series_count,
              COALESCE(SUM(bar_count), 0) AS bar_count,
              MAX(last_sync_ms) AS latest_sync
       FROM ohlcv_sync_meta
       GROUP BY interval`
    )
    .all() as Array<Record<string, unknown>>;

  const byInterval: OhlcvWarehouseStats['byInterval'] = {};
  for (const r of byTfRows) {
    byInterval[String(r.interval)] = {
      seriesCount: Number(r.series_count ?? 0),
      barCount: Number(r.bar_count ?? 0),
      latestSyncMs: Number(r.latest_sync ?? 0),
    };
  }

  let dbSizeBytes = 0;
  try {
    if (fs.existsSync(target)) dbSizeBytes = fs.statSync(target).size;
    const walPath = `${target}-wal`;
    if (fs.existsSync(walPath)) dbSizeBytes += fs.statSync(walPath).size;
  } catch {
    // ignore stat error
  }

  return {
    totalBars: Number(summary?.total_bars ?? 0),
    totalSeries: Number(summary?.series_count ?? 0),
    totalSymbols: Number(summary?.sym_count ?? 0),
    byInterval,
    oldestSyncMs: summary?.oldest_sync ? Number(summary.oldest_sync) : null,
    newestSyncMs: summary?.newest_sync ? Number(summary.newest_sync) : null,
    dbSizeBytes,
    dbPath: target,
  };
}

export function getWarehouseCoverageMatrix(customPath?: string): {
  totalSymbols: number;
  totalSeries: number;
  totalBars: number;
  brokerLiveSeries: number;
  delayedSeries: number;
  brokerLivePct: number;
  byInterval: OhlcvCoverageRow[];
  delayedSymbolsByInterval: Record<string, number>;
} {
  const db = getOhlcvWarehouseDb(customPath);
  const rows = db
    .prepare(
      `SELECT interval, source, COUNT(*) AS cnt, COALESCE(SUM(bar_count), 0) AS bars,
              MIN(earliest_ts_ms) AS min_ts, MAX(latest_ts_ms) AS max_ts
       FROM ohlcv_sync_meta
       GROUP BY interval, source`
    )
    .all() as Array<Record<string, unknown>>;

  const symRow = db
    .prepare(`SELECT COUNT(DISTINCT symbol) AS n FROM ohlcv_sync_meta`)
    .get() as Record<string, unknown> | undefined;

  const byTf = new Map<string, OhlcvCoverageRow>();
  const delayedSymbolsByInterval: Record<string, number> = {};
  let totalSeries = 0;
  let totalBars = 0;
  let totalLive = 0;
  let totalDelayed = 0;

  for (const r of rows) {
    const tf = String(r.interval);
    const src = String(r.source);
    const cnt = Number(r.cnt ?? 0);
    const bars = Number(r.bars ?? 0);
    const minTs = r.min_ts == null ? null : Number(r.min_ts);
    const maxTs = r.max_ts == null ? null : Number(r.max_ts);
    const live = isLiveBrokerSource(src);

    totalSeries += cnt;
    totalBars += bars;
    if (live) totalLive += cnt;
    else {
      totalDelayed += cnt;
      delayedSymbolsByInterval[tf] = (delayedSymbolsByInterval[tf] ?? 0) + cnt;
    }

    const cur: OhlcvCoverageRow = byTf.get(tf) ?? {
      interval: tf,
      seriesCount: 0,
      brokerLiveSeries: 0,
      delayedSeries: 0,
      barCount: 0,
      brokerLivePct: 0,
      earliestTsMs: null,
      latestTsMs: null,
    };
    cur.seriesCount += cnt;
    cur.barCount += bars;
    if (live) cur.brokerLiveSeries += cnt;
    else cur.delayedSeries += cnt;
    if (minTs != null && (cur.earliestTsMs == null || minTs < cur.earliestTsMs)) {
      cur.earliestTsMs = minTs;
    }
    if (maxTs != null && (cur.latestTsMs == null || maxTs > cur.latestTsMs)) {
      cur.latestTsMs = maxTs;
    }
    cur.brokerLivePct =
      cur.seriesCount > 0 ? Number(((cur.brokerLiveSeries / cur.seriesCount) * 100).toFixed(1)) : 0;
    byTf.set(tf, cur);
  }

  const order = ['1m', '3m', '5m', '15m', '30m', '75m', '1h', '2h', '4h', '1d', '1w', '1M'];
  const byInterval = Array.from(byTf.values()).sort((a, b) => {
    const ia = order.indexOf(a.interval);
    const ib = order.indexOf(b.interval);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  return {
    totalSymbols: Number(symRow?.n ?? 0),
    totalSeries,
    totalBars,
    brokerLiveSeries: totalLive,
    delayedSeries: totalDelayed,
    brokerLivePct: totalSeries > 0 ? Number(((totalLive / totalSeries) * 100).toFixed(1)) : 0,
    byInterval,
    delayedSymbolsByInterval,
  };
}

export function listWarehouseSymbols(params?: {
  interval?: ChartInterval;
  limit?: number;
  customPath?: string;
}): string[] {
  const db = getOhlcvWarehouseDb(params?.customPath);
  const limit = Math.max(1, Math.min(2000, params?.limit ?? 1000));
  if (params?.interval) {
    const rows = db
      .prepare(
        `SELECT DISTINCT symbol FROM ohlcv_sync_meta
         WHERE interval = ?
         ORDER BY symbol ASC
         LIMIT ?`
      )
      .all(params.interval, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => String(r.symbol));
  }
  const rows = db
    .prepare(
      `SELECT DISTINCT symbol FROM ohlcv_sync_meta
       ORDER BY symbol ASC
       LIMIT ?`
    )
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => String(r.symbol));
}

export function upsertOhlcvSyncJob(job: OhlcvSyncJobRow, customPath?: string): void {
  const db = getOhlcvWarehouseDb(customPath);
  db.prepare(
    `INSERT INTO ohlcv_sync_jobs (
      job_id, universe, interval, status, symbols_total, symbols_done,
      upgraded_from_delayed, error_text, updated_at_iso
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(job_id) DO UPDATE SET
      status = excluded.status,
      symbols_total = excluded.symbols_total,
      symbols_done = excluded.symbols_done,
      upgraded_from_delayed = excluded.upgraded_from_delayed,
      error_text = excluded.error_text,
      updated_at_iso = excluded.updated_at_iso`
  ).run(
    job.jobId,
    job.universe,
    job.interval,
    job.status,
    job.symbolsTotal,
    job.symbolsDone,
    job.upgradedFromDelayed,
    job.errorText,
    job.updatedAtIso
  );
}

export function listOhlcvSyncJobs(limit = 20, customPath?: string): OhlcvSyncJobRow[] {
  const db = getOhlcvWarehouseDb(customPath);
  const rows = db
    .prepare(
      `SELECT job_id, universe, interval, status, symbols_total, symbols_done,
              upgraded_from_delayed, error_text, updated_at_iso
       FROM ohlcv_sync_jobs
       ORDER BY updated_at_iso DESC
       LIMIT ?`
    )
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    jobId: String(r.job_id),
    universe: String(r.universe),
    interval: String(r.interval),
    status: String(r.status) as OhlcvSyncJobRow['status'],
    symbolsTotal: Number(r.symbols_total ?? 0),
    symbolsDone: Number(r.symbols_done ?? 0),
    upgradedFromDelayed: Number(r.upgraded_from_delayed ?? 0),
    errorText: r.error_text ? String(r.error_text) : null,
    updatedAtIso: String(r.updated_at_iso),
  }));
}
