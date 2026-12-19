import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

interface SqliteStatement {
  run: (...params: unknown[]) => unknown;
  get: (...params: unknown[]) => Record<string, unknown> | undefined;
  all: (...params: unknown[]) => Array<Record<string, unknown>>;
}

interface SqliteDatabase {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
  close: () => void;
}

const require = createRequire(import.meta.url);
const DEFAULT_DB_PATH = path.resolve(
  process.cwd(),
  'server',
  '.cache',
  'valuation_history.sqlite'
);

export type ValuationHistorySource =
  | 'REAL_BACKFILL'
  | 'NSE_INDEX_PE'
  | 'LIVE_SNAPSHOT';

export interface ValuationMonthlyRow {
  ticker: string;
  monthKey: string; // YYYY-MM
  cmp: number;
  trailingPe: number | null;
  pbRatio: number | null;
  earningsYieldPct: number | null;
  source: ValuationHistorySource;
  updatedAtMs?: number;
}

export interface RealValuationPercentileResult {
  ticker: string;
  sampleMonths: number;
  source: ValuationHistorySource | 'INSUFFICIENT_HISTORY';
  pePercentile: number | null;
  pbPercentile: number | null;
  eyPercentile: number | null;
  peMedian: number | null;
  pbMedian: number | null;
  latestMonthKey: string | null;
  available: boolean;
}

export const MIN_REAL_VALUATION_MONTHS = 24;

function loadDatabaseSync(): new (dbPath: string) => SqliteDatabase {
  const mod = require('node:sqlite') as { DatabaseSync: new (dbPath: string) => SqliteDatabase };
  return mod.DatabaseSync;
}

function normalizeTicker(sym: string): string {
  return sym.trim().toUpperCase().replace(/^(NSE|BSE):/, '').replace(/-EQ$/, '');
}

export function computeEmpiricalPercentile(
  values: number[],
  current: number | null | undefined
): number | null {
  if (typeof current !== 'number' || !Number.isFinite(current) || current <= 0) {
    return null;
  }
  const clean = values.filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
  if (clean.length < MIN_REAL_VALUATION_MONTHS) return null;
  let leq = 0;
  for (const v of clean) {
    if (v <= current) leq++;
  }
  return Number(((leq / clean.length) * 100).toFixed(1));
}

function computeMedian(values: number[]): number | null {
  const clean = values
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  const val = clean.length % 2 === 0 ? (clean[mid - 1] + clean[mid]) / 2 : clean[mid];
  return Number(val.toFixed(2));
}

export class ValuationHistoryDb {
  private readonly db: SqliteDatabase;

  constructor(dbPath = DEFAULT_DB_PATH) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    const DatabaseSync = loadDatabaseSync();
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS valuation_monthly (
        ticker TEXT NOT NULL,
        month_key TEXT NOT NULL,
        cmp REAL NOT NULL,
        trailing_pe REAL,
        pb_ratio REAL,
        earnings_yield_pct REAL,
        source TEXT NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY (ticker, month_key)
      );
      CREATE INDEX IF NOT EXISTS idx_val_hist_ticker ON valuation_monthly(ticker, month_key DESC);
    `);
  }

  upsertRows(rows: ValuationMonthlyRow[]): number {
    if (rows.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT INTO valuation_monthly (
        ticker, month_key, cmp, trailing_pe, pb_ratio, earnings_yield_pct, source, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(ticker, month_key) DO UPDATE SET
        cmp = excluded.cmp,
        trailing_pe = COALESCE(excluded.trailing_pe, valuation_monthly.trailing_pe),
        pb_ratio = COALESCE(excluded.pb_ratio, valuation_monthly.pb_ratio),
        earnings_yield_pct = COALESCE(excluded.earnings_yield_pct, valuation_monthly.earnings_yield_pct),
        source = excluded.source,
        updated_at_ms = excluded.updated_at_ms
    `);
    const nowMs = Date.now();
    let written = 0;
    for (const r of rows) {
      const ticker = normalizeTicker(r.ticker);
      if (!ticker || !/^\d{4}-\d{2}$/.test(r.monthKey) || !Number.isFinite(r.cmp) || r.cmp <= 0) {
        continue;
      }
      const pe = typeof r.trailingPe === 'number' && Number.isFinite(r.trailingPe) && r.trailingPe > 0 ? r.trailingPe : null;
      const pb = typeof r.pbRatio === 'number' && Number.isFinite(r.pbRatio) && r.pbRatio > 0 ? r.pbRatio : null;
      const ey =
        typeof r.earningsYieldPct === 'number' && Number.isFinite(r.earningsYieldPct) && r.earningsYieldPct > 0
          ? r.earningsYieldPct
          : pe !== null
            ? Number(((1 / pe) * 100).toFixed(2))
            : null;
      stmt.run(ticker, r.monthKey, r.cmp, pe, pb, ey, r.source, r.updatedAtMs ?? nowMs);
      written++;
    }
    return written;
  }

  getHistory(ticker: string, maxMonths = 120): ValuationMonthlyRow[] {
    const clean = normalizeTicker(ticker);
    if (!clean) return [];
    const stmt = this.db.prepare(`
      SELECT ticker, month_key, cmp, trailing_pe, pb_ratio, earnings_yield_pct, source, updated_at_ms
      FROM valuation_monthly
      WHERE ticker = ?
      ORDER BY month_key DESC
      LIMIT ?
    `);
    const rows = stmt.all(clean, Math.max(1, Math.min(240, Math.round(maxMonths))));
    return rows.map((r) => ({
      ticker: String(r.ticker),
      monthKey: String(r.month_key),
      cmp: Number(r.cmp),
      trailingPe: typeof r.trailing_pe === 'number' ? r.trailing_pe : null,
      pbRatio: typeof r.pb_ratio === 'number' ? r.pb_ratio : null,
      earningsYieldPct: typeof r.earnings_yield_pct === 'number' ? r.earnings_yield_pct : null,
      source: String(r.source) as ValuationHistorySource,
      updatedAtMs: Number(r.updated_at_ms),
    }));
  }

  getRealPercentiles(
    ticker: string,
    livePe: number | null,
    livePb: number | null,
    liveEyPct?: number | null
  ): RealValuationPercentileResult {
    const clean = normalizeTicker(ticker);
    const history = this.getHistory(clean, 120);
    const sampleMonths = history.length;

    if (sampleMonths < MIN_REAL_VALUATION_MONTHS) {
      return {
        ticker: clean,
        sampleMonths,
        source: 'INSUFFICIENT_HISTORY',
        pePercentile: null,
        pbPercentile: null,
        eyPercentile: null,
        peMedian: null,
        pbMedian: null,
        latestMonthKey: history[0]?.monthKey ?? null,
        available: false,
      };
    }

    const peValues = history
      .map((h) => h.trailingPe)
      .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);
    const pbValues = history
      .map((h) => h.pbRatio)
      .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);
    const eyValues = history
      .map((h) => h.earningsYieldPct)
      .filter((v): v is number => v !== null && Number.isFinite(v) && v > 0);

    const effEy =
      typeof liveEyPct === 'number' && Number.isFinite(liveEyPct) && liveEyPct > 0
        ? liveEyPct
        : typeof livePe === 'number' && Number.isFinite(livePe) && livePe > 0
          ? (1 / livePe) * 100
          : null;

    const pePercentile = computeEmpiricalPercentile(peValues, livePe);
    const pbPercentile = computeEmpiricalPercentile(pbValues, livePb);
    const eyPercentile = computeEmpiricalPercentile(eyValues, effEy);

    const primarySource = history.some((h) => h.source === 'NSE_INDEX_PE')
      ? 'NSE_INDEX_PE'
      : history.some((h) => h.source === 'REAL_BACKFILL')
        ? 'REAL_BACKFILL'
        : 'LIVE_SNAPSHOT';

    const available = pePercentile !== null || pbPercentile !== null || eyPercentile !== null;

    return {
      ticker: clean,
      sampleMonths,
      source: available ? primarySource : 'INSUFFICIENT_HISTORY',
      pePercentile,
      pbPercentile,
      eyPercentile,
      peMedian: computeMedian(peValues),
      pbMedian: computeMedian(pbValues),
      latestMonthKey: history[0]?.monthKey ?? null,
      available,
    };
  }

  close(): void {
    this.db.close();
  }
}

let singletonDb: ValuationHistoryDb | null = null;

export function getValuationHistoryDb(): ValuationHistoryDb {
  if (!singletonDb) {
    singletonDb = new ValuationHistoryDb();
  }
  return singletonDb;
}
