import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyMigrations } from './schemaMigrations.ts';

export type ManagedDbKey =
  | 'subscriptions'
  | 'ohlcv_warehouse'
  | 'setup_analytics'
  | 'futures_warehouse'
  | 'altron_option_stats'
  | 'hm_signal_lifecycle'
  | 'hm_option_stats'
  | 'hm_scans'
  | 'valuation_history'
  | 'gift_nifty';

const DB_FILE_MAP: Record<ManagedDbKey, string> = {
  subscriptions: 'subscriptions.db',
  ohlcv_warehouse: 'ohlcv_warehouse.db',
  setup_analytics: 'setup_analytics.db',
  futures_warehouse: 'futures_warehouse.db',
  altron_option_stats: 'altron_option_stats.db',
  hm_signal_lifecycle: 'hm_signal_lifecycle.db',
  hm_option_stats: 'hm_option_stats.db',
  hm_scans: 'hm_scans.db',
  valuation_history: 'valuation_history.sqlite',
  gift_nifty: 'gift_nifty.db',
};

export function getDataRootDir(): string {
  const custom = (process.env.DATA_ROOT_DIR || '').trim();
  if (custom) return path.resolve(custom);
  return path.resolve(process.cwd(), 'server', '.cache');
}

export function resolveManagedDbPath(key: ManagedDbKey): string {
  return path.join(getDataRootDir(), DB_FILE_MAP[key]);
}

export function getBackupRootDir(): string {
  const custom = (process.env.DB_BACKUP_DIR || '').trim();
  if (custom) return path.resolve(custom);
  return path.join(getDataRootDir(), 'backups');
}

export interface WalCheckpointResult {
  dbKey: ManagedDbKey;
  exists: boolean;
  dbSizeMb: number;
  walBeforeMb: number;
  walAfterMb: number;
  busy: number;
  ok: boolean;
  error?: string;
}

export interface IntegrityCheckResult {
  dbKey: ManagedDbKey;
  exists: boolean;
  ok: boolean;
  detail: string;
}

export interface BackupRunResult {
  createdAtIso: string;
  destDir: string;
  files: Array<{ dbKey: ManagedDbKey; path: string; sizeMb: number; ok: boolean; error?: string }>;
  prunedCount: number;
}

export interface DataFreshnessEntry {
  dataset: string;
  dbKey: ManagedDbKey;
  segment: string;
  timeframe: string;
  rowCount: number;
  latestDateIst: string | null;
  status: 'GREEN' | 'STALE' | 'EMPTY';
  note: string;
}

function mb(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

function fileSize(p: string): number {
  try {
    return fs.existsSync(p) ? fs.statSync(p).size : 0;
  } catch {
    return 0;
  }
}

export function getIstDateStr(nowMs = Date.now()): string {
  return new Date(nowMs + 330 * 60_000).toISOString().slice(0, 10);
}

function tradingDaysLagApprox(latestDateIst: string | null, todayIst: string): number {
  if (!latestDateIst) return 999;
  const d1 = Date.parse(`${latestDateIst}T00:00:00Z`);
  const d2 = Date.parse(`${todayIst}T00:00:00Z`);
  if (!Number.isFinite(d1) || !Number.isFinite(d2)) return 999;
  const days = Math.max(0, Math.round((d2 - d1) / 86_400_000));
  // Treat weekend gap (Fri -> Mon = 3 calendar days) gracefully
  return days;
}

/**
 * Checkpoints uncheckpointed `-wal` files across every managed SQLite DB
 * and clears stale bloat (e.g. subscriptions.db-wal growing larger than subscriptions.db).
 */
export function runWalCheckpointAll(
  mode: 'PASSIVE' | 'TRUNCATE' = 'TRUNCATE',
  keys: ManagedDbKey[] = Object.keys(DB_FILE_MAP) as ManagedDbKey[],
): WalCheckpointResult[] {
  const results: WalCheckpointResult[] = [];
  for (const dbKey of keys) {
    const dbPath = resolveManagedDbPath(dbKey);
    if (!fs.existsSync(dbPath)) {
      results.push({ dbKey, exists: false, dbSizeMb: 0, walBeforeMb: 0, walAfterMb: 0, busy: 0, ok: true });
      continue;
    }
    const walPath = `${dbPath}-wal`;
    const walBeforeMb = mb(fileSize(walPath));
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(dbPath);
      db.exec('PRAGMA busy_timeout = 5000;');
      const row = db.prepare(`PRAGMA wal_checkpoint(${mode});`).get() as
        | { busy?: number; log?: number; checkpointed?: number }
        | undefined;
      db.close();
      db = null;
      results.push({
        dbKey,
        exists: true,
        dbSizeMb: mb(fileSize(dbPath)),
        walBeforeMb,
        walAfterMb: mb(fileSize(walPath)),
        busy: Number(row?.busy ?? 0),
        ok: true,
      });
    } catch (err) {
      try {
        db?.close();
      } catch {
        // ignore
      }
      results.push({
        dbKey,
        exists: true,
        dbSizeMb: mb(fileSize(dbPath)),
        walBeforeMb,
        walAfterMb: mb(fileSize(walPath)),
        busy: 1,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}

export function runIntegrityCheckAll(
  keys: ManagedDbKey[] = Object.keys(DB_FILE_MAP) as ManagedDbKey[],
): IntegrityCheckResult[] {
  const out: IntegrityCheckResult[] = [];
  for (const dbKey of keys) {
    const dbPath = resolveManagedDbPath(dbKey);
    if (!fs.existsSync(dbPath)) {
      out.push({ dbKey, exists: false, ok: true, detail: 'not_present' });
      continue;
    }
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      db.exec('PRAGMA busy_timeout = 5000;');
      const row = db.prepare('PRAGMA quick_check(1);').get() as Record<string, unknown> | undefined;
      const val = row ? String(Object.values(row)[0] ?? '') : '';
      db.close();
      out.push({ dbKey, exists: true, ok: val.toLowerCase() === 'ok', detail: val || 'empty' });
    } catch (err) {
      try {
        db?.close();
      } catch {
        // ignore
      }
      out.push({
        dbKey,
        exists: true,
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return out;
}

/**
 * Online zero-downtime backup via SQLite `VACUUM INTO`, with rolling daily retention.
 */
export function runRollingBackups(options?: {
  destDir?: string;
  maxDaily?: number;
  keys?: ManagedDbKey[];
}): BackupRunResult {
  const createdAtIso = new Date().toISOString();
  const dateTag = getIstDateStr();
  const baseDir = options?.destDir ? path.resolve(options.destDir) : getBackupRootDir();
  const destDir = path.join(baseDir, dateTag);
  const maxDaily = Math.max(1, options?.maxDaily ?? 7);
  const keys = options?.keys ?? (['subscriptions', 'gift_nifty', 'valuation_history', 'setup_analytics', 'futures_warehouse'] as ManagedDbKey[]);

  fs.mkdirSync(destDir, { recursive: true });
  const files: BackupRunResult['files'] = [];

  for (const dbKey of keys) {
    const srcPath = resolveManagedDbPath(dbKey);
    if (!fs.existsSync(srcPath)) continue;
    const outPath = path.join(destDir, DB_FILE_MAP[dbKey]);
    let db: DatabaseSync | null = null;
    try {
      if (fs.existsSync(outPath)) fs.rmSync(outPath, { force: true });
      db = new DatabaseSync(srcPath, { readOnly: true });
      db.exec('PRAGMA busy_timeout = 5000;');
      const escaped = outPath.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}';`);
      db.close();
      db = null;
      files.push({ dbKey, path: outPath, sizeMb: mb(fileSize(outPath)), ok: true });
    } catch (err) {
      try {
        db?.close();
      } catch {
        // ignore
      }
      files.push({
        dbKey,
        path: outPath,
        sizeMb: 0,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Prune older date folders beyond maxDaily
  let prunedCount = 0;
  try {
    const dirs = fs
      .readdirSync(baseDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name))
      .map((d) => d.name)
      .sort()
      .reverse();
    for (const old of dirs.slice(maxDaily)) {
      fs.rmSync(path.join(baseDir, old), { recursive: true, force: true });
      prunedCount += 1;
    }
  } catch {
    // ignore
  }

  return { createdAtIso, destDir, files, prunedCount };
}

/**
 * Applies covering indexes and versioned schema migrations across warehouse DBs
 * to accelerate multi-tenant read queries and client Data Explorer scans.
 */
export function ensureWarehouseCoveringIndexes(): string[] {
  const applied: string[] = [];
  const specs: Array<{ key: ManagedDbKey; steps: Array<{ version: number; name: string; sql: string }> }> = [
    {
      key: 'setup_analytics',
      steps: [
        {
          version: 1,
          name: 'covering_indexes_regime_and_symbol',
          sql: `
            CREATE INDEX IF NOT EXISTS idx_setup_emp_slice
              ON setup_signals(engine, timeframe, side, is_win, vgm_grade, rrg_quadrant);
            CREATE INDEX IF NOT EXISTS idx_setup_sym_latest
              ON setup_signals(symbol, bar_ts_ms DESC);
            CREATE INDEX IF NOT EXISTS idx_setup_fno_date
              ON setup_signals(is_fno, trade_date_ist DESC, stars DESC);
          `,
        },
      ],
    },
    {
      key: 'ohlcv_warehouse',
      steps: [
        {
          version: 1,
          name: 'covering_index_symbol_interval_ts',
          sql: `
            CREATE INDEX IF NOT EXISTS idx_ohlcv_sym_int_ts_desc
              ON ohlcv_bars(symbol, interval, ts_ms DESC);
          `,
        },
      ],
    },
    {
      key: 'futures_warehouse',
      steps: [
        {
          version: 1,
          name: 'covering_index_contract_interval_ts',
          sql: `
            CREATE INDEX IF NOT EXISTS idx_fut_bars_key_int_ts_desc
              ON futures_bars(contract_key, interval, ts_ms DESC);
          `,
        },
      ],
    },
  ];

  for (const spec of specs) {
    const p = resolveManagedDbPath(spec.key);
    if (!fs.existsSync(p)) continue;
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(p);
      db.exec('PRAGMA busy_timeout = 5000;');
      const res = applyMigrations(db, spec.key, spec.steps);
      applied.push(...res.applied);
      db.close();
    } catch (err) {
      try {
        db?.close();
      } catch {
        // ignore
      }
      console.warn(`[DbMaintenance] Index migration skipped for ${spec.key}:`, err instanceof Error ? err.message : String(err));
    }
  }
  return applied;
}

export function getDataFreshnessRegistry(): {
  checkedAtIso: string;
  dataRootDir: string;
  totalDiskMb: number;
  totalWalMb: number;
  entries: DataFreshnessEntry[];
  databases: Array<{ dbKey: ManagedDbKey; exists: boolean; sizeMb: number; walMb: number }>;
} {
  const todayIst = getIstDateStr();
  const entries: DataFreshnessEntry[] = [];
  const databases: Array<{ dbKey: ManagedDbKey; exists: boolean; sizeMb: number; walMb: number }> = [];
  let totalDiskMb = 0;
  let totalWalMb = 0;

  for (const dbKey of Object.keys(DB_FILE_MAP) as ManagedDbKey[]) {
    const p = resolveManagedDbPath(dbKey);
    const exists = fs.existsSync(p);
    const sizeMb = exists ? mb(fileSize(p)) : 0;
    const walMb = exists ? mb(fileSize(`${p}-wal`)) : 0;
    totalDiskMb += sizeMb;
    totalWalMb += walMb;
    databases.push({ dbKey, exists, sizeMb, walMb });
  }

  const probe = (fn: () => void) => {
    try {
      fn();
    } catch {
      // keep SLA endpoint resilient even if one DB is busy/missing
    }
  };

  probe(() => {
    const p = resolveManagedDbPath('ohlcv_warehouse');
    if (!fs.existsSync(p)) return;
    const db = new DatabaseSync(p, { readOnly: true });
    for (const tf of ['1m', '5m', '15m', '1h', '1d'] as const) {
      const r = db
        .prepare(`SELECT COUNT(*) AS cnt, MAX(latest_ts_ms) AS max_ts FROM ohlcv_sync_meta WHERE interval = ?`)
        .get(tf) as { cnt?: number; max_ts?: number } | undefined;
      const latestDateIst = r?.max_ts ? getIstDateStr(Number(r.max_ts)) : null;
      const lag = tradingDaysLagApprox(latestDateIst, todayIst);
      entries.push({
        dataset: 'Equity OHLCV Warehouse',
        dbKey: 'ohlcv_warehouse',
        segment: 'NSE CASH/F&O',
        timeframe: tf,
        rowCount: Number(r?.cnt ?? 0),
        latestDateIst,
        status: Number(r?.cnt ?? 0) === 0 ? 'EMPTY' : lag <= 4 ? 'GREEN' : 'STALE',
        note: `${Number(r?.cnt ?? 0)} synced symbols`,
      });
    }
    db.close();
  });

  probe(() => {
    const p = resolveManagedDbPath('setup_analytics');
    if (!fs.existsSync(p)) return;
    const db = new DatabaseSync(p, { readOnly: true });
    const r = db
      .prepare(`SELECT COUNT(*) AS cnt, MAX(trade_date_ist) AS max_dt FROM setup_signals`)
      .get() as { cnt?: number; max_dt?: string } | undefined;
    const latestDateIst = r?.max_dt ? String(r.max_dt) : null;
    const lag = tradingDaysLagApprox(latestDateIst, todayIst);
    entries.push({
      dataset: 'Setup Analytics (ALTRON + HILEGA)',
      dbKey: 'setup_analytics',
      segment: 'ALL',
      timeframe: 'MULTI',
      rowCount: Number(r?.cnt ?? 0),
      latestDateIst,
      status: Number(r?.cnt ?? 0) === 0 ? 'EMPTY' : lag <= 4 ? 'GREEN' : 'STALE',
      note: 'Materialized forward-outcome signals',
    });
    db.close();
  });

  probe(() => {
    const p = resolveManagedDbPath('futures_warehouse');
    if (!fs.existsSync(p)) return;
    const db = new DatabaseSync(p, { readOnly: true });
    const r = db
      .prepare(`SELECT COUNT(*) AS cnt, MAX(trade_date_ist) AS max_dt FROM futures_bars`)
      .get() as { cnt?: number; max_dt?: string } | undefined;
    const latestDateIst = r?.max_dt ? String(r.max_dt) : null;
    const lag = tradingDaysLagApprox(latestDateIst, todayIst);
    entries.push({
      dataset: 'Futures Warehouse (OI & Basis)',
      dbKey: 'futures_warehouse',
      segment: 'NSE_FO',
      timeframe: '15m/1h/1d',
      rowCount: Number(r?.cnt ?? 0),
      latestDateIst,
      status: Number(r?.cnt ?? 0) === 0 ? 'EMPTY' : lag <= 4 ? 'GREEN' : 'STALE',
      note: lag > 4 ? 'Broker token backfill needed for current series' : 'Up to date',
    });
    db.close();
  });

  probe(() => {
    const p = resolveManagedDbPath('gift_nifty');
    if (!fs.existsSync(p)) return;
    const db = new DatabaseSync(p, { readOnly: true });
    const r = db
      .prepare(`SELECT COUNT(*) AS cnt, MAX(trade_date_ist) AS max_dt FROM gift_nifty_snapshots`)
      .get() as { cnt?: number; max_dt?: string } | undefined;
    entries.push({
      dataset: 'GIFT Nifty Gap-Fill Journal',
      dbKey: 'gift_nifty',
      segment: 'NSEIX / US ETF / ADR',
      timeframe: 'DAILY',
      rowCount: Number(r?.cnt ?? 0),
      latestDateIst: r?.max_dt ? String(r.max_dt) : null,
      status: Number(r?.cnt ?? 0) > 0 ? 'GREEN' : 'EMPTY',
      note: '08:30 / 09:00 / 15:35 IST automated journal',
    });
    db.close();
  });

  return {
    checkedAtIso: new Date().toISOString(),
    dataRootDir: getDataRootDir(),
    totalDiskMb: Math.round(totalDiskMb * 100) / 100,
    totalWalMb: Math.round(totalWalMb * 100) / 100,
    entries,
    databases,
  };
}

let maintenanceTimer: ReturnType<typeof setInterval> | null = null;
let lastBackupDateIst = '';

export function startDbMaintenanceScheduler(): void {
  if (maintenanceTimer || process.env.NODE_TEST_CONTEXT) return;

  // Startup hygiene: clear uncheckpointed WAL bloat & ensure covering indexes (non-blocking)
  setImmediate(() => {
    try {
      const idx = ensureWarehouseCoveringIndexes();
      const wal = runWalCheckpointAll('TRUNCATE');
      const cleared = wal
        .filter((r) => r.walBeforeMb > 0.5)
        .map((r) => `${r.dbKey}:${r.walBeforeMb}→${r.walAfterMb}MB`)
        .join(', ');
      console.log(
        `[DbMaintenance] Ready (root=${getDataRootDir()})` +
          (cleared ? ` · WAL trimmed [${cleared}]` : '') +
          (idx.length ? ` · migrations=[${idx.join(', ')}]` : ''),
      );
    } catch (err) {
      console.warn('[DbMaintenance] Startup hygiene warning:', err instanceof Error ? err.message : String(err));
    }
  });

  maintenanceTimer = setInterval(() => {
    const nowMs = Date.now();
    const ist = new Date(nowMs + 330 * 60_000);
    const dateIst = ist.toISOString().slice(0, 10);
    const hhmm = ist.getUTCHours() * 100 + ist.getUTCMinutes();

    // Every 6 hours at :05
    if (ist.getUTCHours() % 6 === 0 && ist.getUTCMinutes() === 5) {
      runWalCheckpointAll('PASSIVE');
    }
    // Daily verified online backup at 02:15 IST
    if (hhmm >= 215 && hhmm <= 220 && lastBackupDateIst !== dateIst) {
      lastBackupDateIst = dateIst;
      const b = runRollingBackups({ maxDaily: 7 });
      console.log(
        `[DbMaintenance] Daily backup complete: ${b.files.filter((f) => f.ok).length}/${b.files.length} DBs → ${b.destDir} (pruned ${b.prunedCount})`,
      );
    }
  }, 60_000);
  if (typeof maintenanceTimer.unref === 'function') maintenanceTimer.unref();
}
