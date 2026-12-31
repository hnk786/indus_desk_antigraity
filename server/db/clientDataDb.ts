import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { PlanTier } from '../../shared/subscriptionPlans.ts';
import { getIstDateStr } from './maintenanceService.ts';
import { getSubscriptionDb } from './subscriptionDb.ts';

export interface ClientDataQuota {
  apiAllowed: boolean;
  reqPerMin: number;
  dailyRowLimit: number;
  maxCsvExportsPerDay: number;
  maxWatchlists: number;
  maxSavedScans: number;
  maxApiKeys: number;
  ohlcvLookbackDays: number;
  setupLookbackDays: number;
  parquetAllowed: boolean;
}

export const CLIENT_DATA_QUOTAS: Record<PlanTier, ClientDataQuota> = {
  FREE: {
    apiAllowed: false,
    reqPerMin: 15,
    dailyRowLimit: 250,
    maxCsvExportsPerDay: 0,
    maxWatchlists: 1,
    maxSavedScans: 0,
    maxApiKeys: 0,
    ohlcvLookbackDays: 30,
    setupLookbackDays: 30,
    parquetAllowed: false,
  },
  STARTER: {
    apiAllowed: false,
    reqPerMin: 30,
    dailyRowLimit: 2_500,
    maxCsvExportsPerDay: 5,
    maxWatchlists: 5,
    maxSavedScans: 15,
    maxApiKeys: 0,
    ohlcvLookbackDays: 730,
    setupLookbackDays: 180,
    parquetAllowed: false,
  },
  PRO: {
    apiAllowed: true,
    reqPerMin: 60,
    dailyRowLimit: 10_000,
    maxCsvExportsPerDay: 25,
    maxWatchlists: 25,
    maxSavedScans: 100,
    maxApiKeys: 3,
    ohlcvLookbackDays: 3_650,
    setupLookbackDays: 730,
    parquetAllowed: false,
  },
  ELITE: {
    apiAllowed: true,
    reqPerMin: 300,
    dailyRowLimit: 100_000,
    maxCsvExportsPerDay: 100,
    maxWatchlists: 500,
    maxSavedScans: 500,
    maxApiKeys: 10,
    ohlcvLookbackDays: 36_500,
    setupLookbackDays: 36_500,
    parquetAllowed: true,
  },
};

export interface ClientApiKeyRow {
  id: string;
  uid: string;
  label: string;
  keyPrefix: string;
  reqPerMin: number;
  dailyRowLimit: number;
  lastUsedAt: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface ApiUsageDailyRow {
  uid: string;
  dateIst: string;
  requestsCount: number;
  rowsReturned: number;
  csvExportsCount: number;
}

export interface ClientWatchlistRow {
  id: string;
  uid: string;
  name: string;
  tickers: string[];
  updatedAt: string;
}

export interface ClientSavedScanRow {
  id: string;
  uid: string;
  name: string;
  dataset: string;
  filters: Record<string, unknown>;
  updatedAt: string;
}

const initializedDbs = new WeakSet<DatabaseSync>();

export function ensureClientDataTables(db: DatabaseSync = getSubscriptionDb()): DatabaseSync {
  if (initializedDbs.has(db)) return db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS client_api_keys (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      label TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      req_per_min INTEGER NOT NULL DEFAULT 60,
      daily_row_limit INTEGER NOT NULL DEFAULT 10000,
      last_used_at TEXT,
      created_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_client_keys_uid ON client_api_keys(uid);
    CREATE INDEX IF NOT EXISTS idx_client_keys_hash ON client_api_keys(key_hash);

    CREATE TABLE IF NOT EXISTS api_usage_daily (
      uid TEXT NOT NULL,
      date_ist TEXT NOT NULL,
      requests_count INTEGER NOT NULL DEFAULT 0,
      rows_returned INTEGER NOT NULL DEFAULT 0,
      csv_exports_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (uid, date_ist)
    );

    CREATE TABLE IF NOT EXISTS client_watchlists (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      name TEXT NOT NULL,
      tickers_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_client_wl_uid ON client_watchlists(uid);

    CREATE TABLE IF NOT EXISTS client_saved_scans (
      id TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      name TEXT NOT NULL,
      dataset TEXT NOT NULL,
      filters_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_client_scans_uid ON client_saved_scans(uid);
  `);
  initializedDbs.add(db);
  return db;
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(String(rawKey).trim(), 'utf8').digest('hex');
}

export function createClientApiKey(params: {
  uid: string;
  label: string;
  tier: PlanTier;
  db?: DatabaseSync;
}): { row: ClientApiKeyRow; plainKey: string } {
  const db = ensureClientDataTables(params.db);
  const quota = CLIENT_DATA_QUOTAS[params.tier];
  const existingCount = db
    .prepare(`SELECT COUNT(*) AS cnt FROM client_api_keys WHERE uid = ? AND revoked_at IS NULL`)
    .get(params.uid) as { cnt?: number };
  if (Number(existingCount?.cnt ?? 0) >= quota.maxApiKeys) {
    throw new Error(`API key limit reached (${quota.maxApiKeys}) for tier ${params.tier}.`);
  }

  const secretPart = crypto.randomBytes(24).toString('hex');
  const plainKey = `ve_live_${secretPart}`;
  const keyPrefix = `${plainKey.slice(0, 14)}…${plainKey.slice(-4)}`;
  const keyHash = hashApiKey(plainKey);
  const id = `ck_${crypto.randomBytes(8).toString('hex')}`;
  const createdAt = new Date().toISOString();
  const label = (params.label || 'Default Key').trim().slice(0, 50);

  db.prepare(
    `INSERT INTO client_api_keys (id, uid, label, key_prefix, key_hash, req_per_min, daily_row_limit, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, params.uid, label, keyPrefix, keyHash, quota.reqPerMin, quota.dailyRowLimit, createdAt);

  return {
    plainKey,
    row: {
      id,
      uid: params.uid,
      label,
      keyPrefix,
      reqPerMin: quota.reqPerMin,
      dailyRowLimit: quota.dailyRowLimit,
      lastUsedAt: null,
      createdAt,
      revokedAt: null,
    },
  };
}

export function lookupActiveApiKey(
  rawKey: string,
  db?: DatabaseSync,
): (ClientApiKeyRow & { uid: string }) | null {
  const clean = String(rawKey || '').trim();
  if (!clean.startsWith('ve_live_') || clean.length < 30) return null;
  const conn = ensureClientDataTables(db);
  const candidateHash = hashApiKey(clean);
  const row = conn
    .prepare(
      `SELECT id, uid, label, key_prefix, key_hash, req_per_min, daily_row_limit, last_used_at, created_at, revoked_at
       FROM client_api_keys WHERE key_hash = ? AND revoked_at IS NULL LIMIT 1`,
    )
    .get(candidateHash) as Record<string, unknown> | undefined;
  if (!row) return null;
  const storedBuf = Buffer.from(String(row.key_hash), 'utf8');
  const candBuf = Buffer.from(candidateHash, 'utf8');
  if (storedBuf.length !== candBuf.length || !crypto.timingSafeEqual(storedBuf, candBuf)) {
    return null;
  }
  conn
    .prepare(`UPDATE client_api_keys SET last_used_at = ? WHERE id = ?`)
    .run(new Date().toISOString(), String(row.id));

  return {
    id: String(row.id),
    uid: String(row.uid),
    label: String(row.label),
    keyPrefix: String(row.key_prefix),
    reqPerMin: Number(row.req_per_min),
    dailyRowLimit: Number(row.daily_row_limit),
    lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
    createdAt: String(row.created_at),
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
  };
}

export function listClientApiKeys(uid: string, db?: DatabaseSync): ClientApiKeyRow[] {
  const conn = ensureClientDataTables(db);
  const rows = conn
    .prepare(
      `SELECT id, uid, label, key_prefix, req_per_min, daily_row_limit, last_used_at, created_at, revoked_at
       FROM client_api_keys WHERE uid = ? ORDER BY created_at DESC`,
    )
    .all(uid) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    uid: String(r.uid),
    label: String(r.label),
    keyPrefix: String(r.key_prefix),
    reqPerMin: Number(r.req_per_min),
    dailyRowLimit: Number(r.daily_row_limit),
    lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
    createdAt: String(r.created_at),
    revokedAt: r.revoked_at ? String(r.revoked_at) : null,
  }));
}

export function revokeClientApiKey(id: string, uid: string, db?: DatabaseSync): boolean {
  const conn = ensureClientDataTables(db);
  const res = conn
    .prepare(`UPDATE client_api_keys SET revoked_at = ? WHERE id = ? AND uid = ? AND revoked_at IS NULL`)
    .run(new Date().toISOString(), id, uid);
  return Number(res.changes ?? 0) > 0;
}

export function getApiUsageToday(uid: string, db?: DatabaseSync, dateIst = getIstDateStr()): ApiUsageDailyRow {
  const conn = ensureClientDataTables(db);
  const row = conn
    .prepare(
      `SELECT requests_count, rows_returned, csv_exports_count
       FROM api_usage_daily WHERE uid = ? AND date_ist = ?`,
    )
    .get(uid, dateIst) as Record<string, unknown> | undefined;
  return {
    uid,
    dateIst,
    requestsCount: Number(row?.requests_count ?? 0),
    rowsReturned: Number(row?.rows_returned ?? 0),
    csvExportsCount: Number(row?.csv_exports_count ?? 0),
  };
}

export function recordApiUsage(params: {
  uid: string;
  rows: number;
  csvExport?: boolean;
  db?: DatabaseSync;
  dateIst?: string;
}): ApiUsageDailyRow {
  const conn = ensureClientDataTables(params.db);
  const dateIst = params.dateIst ?? getIstDateStr();
  conn
    .prepare(
      `INSERT INTO api_usage_daily (uid, date_ist, requests_count, rows_returned, csv_exports_count)
       VALUES (?, ?, 1, ?, ?)
       ON CONFLICT(uid, date_ist) DO UPDATE SET
         requests_count = requests_count + 1,
         rows_returned = rows_returned + excluded.rows_returned,
         csv_exports_count = csv_exports_count + excluded.csv_exports_count`,
    )
    .run(params.uid, dateIst, Math.max(0, Math.round(params.rows)), params.csvExport ? 1 : 0);
  return getApiUsageToday(params.uid, conn, dateIst);
}

export function listClientWatchlists(uid: string, db?: DatabaseSync): ClientWatchlistRow[] {
  const conn = ensureClientDataTables(db);
  const rows = conn
    .prepare(`SELECT id, uid, name, tickers_json, updated_at FROM client_watchlists WHERE uid = ? ORDER BY updated_at DESC`)
    .all(uid) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    uid: String(r.uid),
    name: String(r.name),
    tickers: (() => {
      try {
        const parsed = JSON.parse(String(r.tickers_json));
        return Array.isArray(parsed) ? parsed.map(String) : [];
      } catch {
        return [];
      }
    })(),
    updatedAt: String(r.updated_at),
  }));
}

export function upsertClientWatchlist(params: {
  uid: string;
  id?: string;
  name: string;
  tickers: string[];
  tier: PlanTier;
  db?: DatabaseSync;
}): ClientWatchlistRow {
  const conn = ensureClientDataTables(params.db);
  const quota = CLIENT_DATA_QUOTAS[params.tier];
  const cleanTickers = Array.from(
    new Set(params.tickers.map((t) => String(t).trim().toUpperCase()).filter(Boolean)),
  ).slice(0, 100);
  const id = params.id?.trim() || `wl_${crypto.randomBytes(6).toString('hex')}`;
  const exists = conn
    .prepare(`SELECT id FROM client_watchlists WHERE id = ? AND uid = ?`)
    .get(id, params.uid);
  if (!exists) {
    const cnt = conn
      .prepare(`SELECT COUNT(*) AS cnt FROM client_watchlists WHERE uid = ?`)
      .get(params.uid) as { cnt?: number };
    if (Number(cnt?.cnt ?? 0) >= quota.maxWatchlists) {
      throw new Error(`Watchlist limit reached (${quota.maxWatchlists}) for tier ${params.tier}.`);
    }
  }
  const nowIso = new Date().toISOString();
  const name = (params.name || 'My Watchlist').trim().slice(0, 60);
  conn
    .prepare(
      `INSERT INTO client_watchlists (id, uid, name, tickers_json, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         tickers_json = excluded.tickers_json,
         updated_at = excluded.updated_at
       WHERE client_watchlists.uid = excluded.uid`,
    )
    .run(id, params.uid, name, JSON.stringify(cleanTickers), nowIso);
  return { id, uid: params.uid, name, tickers: cleanTickers, updatedAt: nowIso };
}

export function deleteClientWatchlist(id: string, uid: string, db?: DatabaseSync): boolean {
  const conn = ensureClientDataTables(db);
  const res = conn.prepare(`DELETE FROM client_watchlists WHERE id = ? AND uid = ?`).run(id, uid);
  return Number(res.changes ?? 0) > 0;
}

export function listClientSavedScans(uid: string, db?: DatabaseSync): ClientSavedScanRow[] {
  const conn = ensureClientDataTables(db);
  const rows = conn
    .prepare(`SELECT id, uid, name, dataset, filters_json, updated_at FROM client_saved_scans WHERE uid = ? ORDER BY updated_at DESC`)
    .all(uid) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    uid: String(r.uid),
    name: String(r.name),
    dataset: String(r.dataset),
    filters: (() => {
      try {
        const parsed = JSON.parse(String(r.filters_json));
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
      } catch {
        return {};
      }
    })(),
    updatedAt: String(r.updated_at),
  }));
}

export function upsertClientSavedScan(params: {
  uid: string;
  id?: string;
  name: string;
  dataset: string;
  filters: Record<string, unknown>;
  tier: PlanTier;
  db?: DatabaseSync;
}): ClientSavedScanRow {
  const conn = ensureClientDataTables(params.db);
  const quota = CLIENT_DATA_QUOTAS[params.tier];
  const id = params.id?.trim() || `sc_${crypto.randomBytes(6).toString('hex')}`;
  const exists = conn
    .prepare(`SELECT id FROM client_saved_scans WHERE id = ? AND uid = ?`)
    .get(id, params.uid);
  if (!exists) {
    const cnt = conn
      .prepare(`SELECT COUNT(*) AS cnt FROM client_saved_scans WHERE uid = ?`)
      .get(params.uid) as { cnt?: number };
    if (Number(cnt?.cnt ?? 0) >= quota.maxSavedScans) {
      throw new Error(`Saved scan limit reached (${quota.maxSavedScans}) for tier ${params.tier}.`);
    }
  }
  const nowIso = new Date().toISOString();
  const name = (params.name || 'Saved Scan').trim().slice(0, 60);
  conn
    .prepare(
      `INSERT INTO client_saved_scans (id, uid, name, dataset, filters_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         dataset = excluded.dataset,
         filters_json = excluded.filters_json,
         updated_at = excluded.updated_at
       WHERE client_saved_scans.uid = excluded.uid`,
    )
    .run(id, params.uid, name, params.dataset, JSON.stringify(params.filters ?? {}), nowIso);
  return { id, uid: params.uid, name, dataset: params.dataset, filters: params.filters ?? {}, updatedAt: nowIso };
}

export function deleteClientSavedScan(id: string, uid: string, db?: DatabaseSync): boolean {
  const conn = ensureClientDataTables(db);
  const res = conn.prepare(`DELETE FROM client_saved_scans WHERE id = ? AND uid = ?`).run(id, uid);
  return Number(res.changes ?? 0) > 0;
}
