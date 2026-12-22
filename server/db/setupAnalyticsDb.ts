import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type SetupEngineId = 'ALTRON' | 'HILEGA';
export type SetupSide = 'LONG' | 'SHORT';

export interface UnifiedSetupSignalRow {
  engine: SetupEngineId;
  symbol: string;
  timeframe: string;
  mode: string;
  barTsMs: number;
  tradeDateIst: string;
  entryTimeIst: string;
  side: SetupSide;
  signalName: string;
  signalFamily: string;
  stars: number;
  entryPrice: number;
  stopLoss: number | null;
  targetPrice: number | null;
  sector: string | null;
  isFno: boolean;
  vgmScore: number | null;
  vgmGrade: string | null;
  rrgQuadrant: string | null;
  intelAlignment: string | null;
  intelScore: number | null;
  sourceData: string;
  // Precomputed forward outcomes (computed offline from local OHLCV warehouse)
  fwd1bPct: number | null;
  fwd3bPct: number | null;
  fwd5bPct: number | null;
  fwd10bPct: number | null;
  fwd20bPct: number | null;
  mfePct: number | null;
  maePct: number | null;
  rMultiple: number | null;
  hit1r: boolean;
  hit2r: boolean;
  hit3r: boolean;
  isWin: boolean | null;
  updatedAtIso: string;
}

export interface MaterializationJobRow {
  engine: SetupEngineId;
  symbol: string;
  timeframe: string;
  mode: string;
  lastBarTsMs: number;
  signalsCount: number;
  updatedAtIso: string;
}

export interface SetupAnalyticsDbStats {
  dbPath: string;
  dbSizeBytes: number;
  totalSignals: number;
  byEngineTimeframe: Array<{
    engine: string;
    timeframe: string;
    signals: number;
    wins: number;
    evaluated: number;
    minDate: string | null;
    maxDate: string | null;
  }>;
}

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'server', '.cache', 'setup_analytics.db');

let dbInstance: DatabaseSync | null = null;
let dbInstancePath: string | null = null;

export function getSetupAnalyticsDb(customPath?: string): DatabaseSync {
  const target = customPath || process.env.SETUP_ANALYTICS_DB_PATH || DEFAULT_DB_PATH;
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

    CREATE TABLE IF NOT EXISTS setup_signals (
      engine TEXT NOT NULL,
      symbol TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      mode TEXT NOT NULL,
      bar_ts_ms INTEGER NOT NULL,
      trade_date_ist TEXT NOT NULL,
      entry_time_ist TEXT NOT NULL,
      side TEXT NOT NULL,
      signal_name TEXT NOT NULL,
      signal_family TEXT NOT NULL,
      stars INTEGER NOT NULL DEFAULT 0,
      entry_price REAL NOT NULL,
      stop_loss REAL,
      target_price REAL,
      sector TEXT,
      is_fno INTEGER NOT NULL DEFAULT 0,
      vgm_score INTEGER,
      vgm_grade TEXT,
      rrg_quadrant TEXT,
      intel_alignment TEXT,
      intel_score INTEGER,
      source_data TEXT NOT NULL DEFAULT 'WAREHOUSE',
      fwd_1b_pct REAL,
      fwd_3b_pct REAL,
      fwd_5b_pct REAL,
      fwd_10b_pct REAL,
      fwd_20b_pct REAL,
      mfe_pct REAL,
      mae_pct REAL,
      r_multiple REAL,
      hit_1r INTEGER NOT NULL DEFAULT 0,
      hit_2r INTEGER NOT NULL DEFAULT 0,
      hit_3r INTEGER NOT NULL DEFAULT 0,
      is_win INTEGER,
      updated_at_iso TEXT NOT NULL,
      PRIMARY KEY (engine, symbol, timeframe, mode, bar_ts_ms, side)
    );

    CREATE INDEX IF NOT EXISTS idx_setup_sig_query
      ON setup_signals(engine, timeframe, trade_date_ist, side, stars);

    CREATE INDEX IF NOT EXISTS idx_setup_sig_confluence
      ON setup_signals(symbol, timeframe, trade_date_ist, side, engine);

    CREATE TABLE IF NOT EXISTS materialization_jobs (
      engine TEXT NOT NULL,
      symbol TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      mode TEXT NOT NULL,
      last_bar_ts_ms INTEGER NOT NULL DEFAULT 0,
      signals_count INTEGER NOT NULL DEFAULT 0,
      updated_at_iso TEXT NOT NULL,
      PRIMARY KEY (engine, symbol, timeframe, mode)
    );
  `);
  dbInstance = db;
  dbInstancePath = target;
  return db;
}

export function resetSetupAnalyticsDbForTests(): void {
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

export function upsertSetupSignals(rows: UnifiedSetupSignalRow[], customPath?: string): number {
  if (rows.length === 0) return 0;
  const db = getSetupAnalyticsDb(customPath);
  const stmt = db.prepare(`
    INSERT INTO setup_signals (
      engine, symbol, timeframe, mode, bar_ts_ms, trade_date_ist, entry_time_ist,
      side, signal_name, signal_family, stars, entry_price, stop_loss, target_price,
      sector, is_fno, vgm_score, vgm_grade, rrg_quadrant, intel_alignment, intel_score,
      source_data, fwd_1b_pct, fwd_3b_pct, fwd_5b_pct, fwd_10b_pct, fwd_20b_pct,
      mfe_pct, mae_pct, r_multiple, hit_1r, hit_2r, hit_3r, is_win, updated_at_iso
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(engine, symbol, timeframe, mode, bar_ts_ms, side) DO UPDATE SET
      signal_name = excluded.signal_name,
      signal_family = excluded.signal_family,
      stars = excluded.stars,
      entry_price = excluded.entry_price,
      stop_loss = excluded.stop_loss,
      target_price = excluded.target_price,
      sector = COALESCE(excluded.sector, sector),
      is_fno = excluded.is_fno,
      vgm_score = COALESCE(excluded.vgm_score, vgm_score),
      vgm_grade = COALESCE(excluded.vgm_grade, vgm_grade),
      rrg_quadrant = COALESCE(excluded.rrg_quadrant, rrg_quadrant),
      intel_alignment = COALESCE(excluded.intel_alignment, intel_alignment),
      intel_score = COALESCE(excluded.intel_score, intel_score),
      source_data = excluded.source_data,
      fwd_1b_pct = COALESCE(excluded.fwd_1b_pct, fwd_1b_pct),
      fwd_3b_pct = COALESCE(excluded.fwd_3b_pct, fwd_3b_pct),
      fwd_5b_pct = COALESCE(excluded.fwd_5b_pct, fwd_5b_pct),
      fwd_10b_pct = COALESCE(excluded.fwd_10b_pct, fwd_10b_pct),
      fwd_20b_pct = COALESCE(excluded.fwd_20b_pct, fwd_20b_pct),
      mfe_pct = COALESCE(excluded.mfe_pct, mfe_pct),
      mae_pct = COALESCE(excluded.mae_pct, mae_pct),
      r_multiple = COALESCE(excluded.r_multiple, r_multiple),
      hit_1r = MAX(hit_1r, excluded.hit_1r),
      hit_2r = MAX(hit_2r, excluded.hit_2r),
      hit_3r = MAX(hit_3r, excluded.hit_3r),
      is_win = COALESCE(excluded.is_win, is_win),
      updated_at_iso = excluded.updated_at_iso
  `);

  db.exec('BEGIN');
  try {
    for (const r of rows) {
      stmt.run(
        r.engine,
        r.symbol.trim().toUpperCase(),
        r.timeframe,
        r.mode,
        Math.round(r.barTsMs),
        r.tradeDateIst,
        r.entryTimeIst,
        r.side,
        r.signalName,
        r.signalFamily,
        r.stars,
        r.entryPrice,
        r.stopLoss,
        r.targetPrice,
        r.sector,
        r.isFno ? 1 : 0,
        r.vgmScore,
        r.vgmGrade,
        r.rrgQuadrant,
        r.intelAlignment,
        r.intelScore,
        r.sourceData,
        r.fwd1bPct,
        r.fwd3bPct,
        r.fwd5bPct,
        r.fwd10bPct,
        r.fwd20bPct,
        r.mfePct,
        r.maePct,
        r.rMultiple,
        r.hit1r ? 1 : 0,
        r.hit2r ? 1 : 0,
        r.hit3r ? 1 : 0,
        r.isWin == null ? null : r.isWin ? 1 : 0,
        r.updatedAtIso
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
  return rows.length;
}

export function upsertMaterializationJob(job: MaterializationJobRow, customPath?: string): void {
  const db = getSetupAnalyticsDb(customPath);
  db.prepare(
    `INSERT INTO materialization_jobs (
      engine, symbol, timeframe, mode, last_bar_ts_ms, signals_count, updated_at_iso
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(engine, symbol, timeframe, mode) DO UPDATE SET
      last_bar_ts_ms = excluded.last_bar_ts_ms,
      signals_count = excluded.signals_count,
      updated_at_iso = excluded.updated_at_iso`
  ).run(
    job.engine,
    job.symbol.toUpperCase(),
    job.timeframe,
    job.mode,
    Math.round(job.lastBarTsMs),
    job.signalsCount,
    job.updatedAtIso
  );
}

export function getSetupAnalyticsStats(customPath?: string): SetupAnalyticsDbStats {
  const target = customPath || process.env.SETUP_ANALYTICS_DB_PATH || DEFAULT_DB_PATH;
  const db = getSetupAnalyticsDb(target);
  const totalRow = db
    .prepare(`SELECT COUNT(*) AS n FROM setup_signals`)
    .get() as Record<string, unknown> | undefined;

  const grouped = db
    .prepare(
      `SELECT engine, timeframe,
              COUNT(*) AS signals,
              SUM(CASE WHEN is_win = 1 THEN 1 ELSE 0 END) AS wins,
              SUM(CASE WHEN is_win IS NOT NULL THEN 1 ELSE 0 END) AS evaluated,
              MIN(trade_date_ist) AS min_d,
              MAX(trade_date_ist) AS max_d
       FROM setup_signals
       GROUP BY engine, timeframe
       ORDER BY engine, timeframe`
    )
    .all() as Array<Record<string, unknown>>;

  let dbSizeBytes = 0;
  try {
    if (fs.existsSync(target)) dbSizeBytes = fs.statSync(target).size;
    const wal = `${target}-wal`;
    if (fs.existsSync(wal)) dbSizeBytes += fs.statSync(wal).size;
  } catch {
    // ignore
  }

  return {
    dbPath: target,
    dbSizeBytes,
    totalSignals: Number(totalRow?.n ?? 0),
    byEngineTimeframe: grouped.map((r) => ({
      engine: String(r.engine),
      timeframe: String(r.timeframe),
      signals: Number(r.signals ?? 0),
      wins: Number(r.wins ?? 0),
      evaluated: Number(r.evaluated ?? 0),
      minDate: r.min_d ? String(r.min_d) : null,
      maxDate: r.max_d ? String(r.max_d) : null,
    })),
  };
}
