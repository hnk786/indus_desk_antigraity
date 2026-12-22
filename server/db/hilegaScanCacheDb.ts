import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_DB_PATH = path.resolve(
  process.cwd(),
  'server',
  '.cache',
  'hm_scans.db'
);

let dbInstance: DatabaseSync | null = null;
let dbInstancePath: string | null = null;

export interface HmCachedScanDbRecord<T = Record<string, unknown>> {
  ticker: string;
  timeframe: string;
  htfTf: string;
  mode: string;
  style: string;
  gateMode: string;
  row: T;
  scannedAtMs: number;
  expiresAtMs: number;
  lastBarTs: number | null;
  dataSource: string | null;
}

export function getHmScanCacheDb(customPath?: string): DatabaseSync {
  const target = customPath || process.env.HM_SCAN_CACHE_DB_PATH || DEFAULT_DB_PATH;
  if (dbInstance && dbInstancePath === target) {
    return dbInstance;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new DatabaseSync(target);
  db.exec(`
    CREATE TABLE IF NOT EXISTS hm_scan_rows (
      ticker TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      htf_tf TEXT NOT NULL,
      mode TEXT NOT NULL,
      style TEXT NOT NULL,
      gate_mode TEXT NOT NULL,
      row_json TEXT NOT NULL,
      scanned_at_ms INTEGER NOT NULL,
      expires_at_ms INTEGER NOT NULL,
      last_bar_ts INTEGER,
      data_source TEXT,
      PRIMARY KEY (ticker, timeframe, htf_tf, mode, style, gate_mode)
    );

    CREATE INDEX IF NOT EXISTS idx_hm_scan_rows_config
      ON hm_scan_rows(timeframe, htf_tf, mode, style, gate_mode);
  `);
  dbInstance = db;
  dbInstancePath = target;
  return db;
}

export function resetHmScanCacheDbForTests(): void {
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

export function upsertHmScanRows<T>(
  entries: Array<HmCachedScanDbRecord<T>>,
  customPath?: string
): void {
  if (entries.length === 0) return;
  const db = getHmScanCacheDb(customPath);
  const stmt = db.prepare(`
    INSERT INTO hm_scan_rows (
      ticker, timeframe, htf_tf, mode, style, gate_mode,
      row_json, scanned_at_ms, expires_at_ms, last_bar_ts, data_source
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ticker, timeframe, htf_tf, mode, style, gate_mode) DO UPDATE SET
      row_json = excluded.row_json,
      scanned_at_ms = excluded.scanned_at_ms,
      expires_at_ms = excluded.expires_at_ms,
      last_bar_ts = excluded.last_bar_ts,
      data_source = excluded.data_source
  `);
  db.exec('BEGIN');
  try {
    for (const e of entries) {
      stmt.run(
        e.ticker.trim().toUpperCase(),
        e.timeframe,
        e.htfTf || 'NONE',
        e.mode,
        e.style || 'NONE',
        e.gateMode,
        JSON.stringify(e.row),
        Math.round(e.scannedAtMs),
        Math.round(e.expiresAtMs),
        typeof e.lastBarTs === 'number' && Number.isFinite(e.lastBarTs)
          ? Math.round(e.lastBarTs)
          : null,
        e.dataSource ?? null
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  }
}

export function getHmScanRowsForConfig<T = Record<string, unknown>>(params: {
  timeframe: string;
  htfTf: string;
  mode: string;
  style: string;
  gateMode: string;
  tickers?: string[];
  customPath?: string;
}): Map<string, HmCachedScanDbRecord<T>> {
  const db = getHmScanCacheDb(params.customPath);
  const result = new Map<string, HmCachedScanDbRecord<T>>();
  const htfTf = params.htfTf || 'NONE';
  const style = params.style || 'NONE';

  const rows = db
    .prepare(
      `SELECT ticker, timeframe, htf_tf, mode, style, gate_mode,
              row_json, scanned_at_ms, expires_at_ms, last_bar_ts, data_source
       FROM hm_scan_rows
       WHERE timeframe = ? AND htf_tf = ? AND mode = ? AND style = ? AND gate_mode = ?`
    )
    .all(params.timeframe, htfTf, params.mode, style, params.gateMode) as Array<
    Record<string, unknown>
  >;

  const filterSet =
    Array.isArray(params.tickers) && params.tickers.length > 0
      ? new Set(params.tickers.map((t) => t.trim().toUpperCase()))
      : null;

  for (const r of rows) {
    const ticker = String(r.ticker).toUpperCase();
    if (filterSet && !filterSet.has(ticker)) continue;
    try {
      const parsed = JSON.parse(String(r.row_json)) as T;
      result.set(ticker, {
        ticker,
        timeframe: String(r.timeframe),
        htfTf: String(r.htf_tf),
        mode: String(r.mode),
        style: String(r.style),
        gateMode: String(r.gate_mode),
        row: parsed,
        scannedAtMs: Number(r.scanned_at_ms ?? 0),
        expiresAtMs: Number(r.expires_at_ms ?? 0),
        lastBarTs:
          r.last_bar_ts !== null && r.last_bar_ts !== undefined
            ? Number(r.last_bar_ts)
            : null,
        dataSource: r.data_source ? String(r.data_source) : null,
      });
    } catch {
      // skip corrupt row
    }
  }
  return result;
}
