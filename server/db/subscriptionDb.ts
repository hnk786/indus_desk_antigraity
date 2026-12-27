import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  BillingCycle,
  PlanTier,
  SubscriptionProvider,
  SubscriptionStatus,
} from '../../shared/subscriptionPlans.ts';

export interface SubscriptionRow {
  uid: string;
  email: string;
  displayName: string;
  phone: string | null;
  companyName: string | null;
  gstin: string | null;
  tier: PlanTier;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  provider: SubscriptionProvider;
  providerSubId: string | null;
  telegramChatId: string | null;
  autoSyncTelegram: boolean;
  notes: string | null;
  lastSeenAt: string | null;
  updatedAt: string;
}

export interface PromoCodeRow {
  code: string;
  grantTier: PlanTier;
  durationDays: number;
  maxRedemptions: number;
  redemptionsCount: number;
  active: boolean;
  createdAt: string;
  expiresAt: string | null;
}

export interface PromoRedemptionRow {
  code: string;
  uid: string;
  redeemedAt: string;
  email?: string;
}

export interface AuditLogRow {
  id: number;
  uid: string;
  actorEmail: string;
  action: string;
  oldTier: string | null;
  newTier: string | null;
  reason: string | null;
  createdAt: string;
}

export interface PaymentLedgerRow {
  id: number;
  uid: string;
  email: string;
  tier: PlanTier;
  billingCycle: BillingCycle;
  baseInr: number;
  gstInr: number;
  totalInr: number;
  provider: 'RAZORPAY' | 'MANUAL' | 'REFUND';
  referenceId: string | null;
  status: 'PAID' | 'REFUNDED' | 'VOID';
  gstin: string | null;
  companyName: string | null;
  notes: string | null;
  recordedBy: string;
  paidAt: string;
}

export interface ActiveDeviceRow {
  uid: string;
  deviceId: string;
  sessionId: string;
  os: string | null;
  browser: string | null;
  deviceType: string | null;
  city: string | null;
  country: string | null;
  ipHash: string | null;
  switches24h: number;
  lastSwitchAt: string | null;
  boundAt: string;
  lastSeenAt: string;
}

export interface SharingEventRow {
  id: number;
  uid: string;
  email: string | null;
  eventType: 'BLOCKED_SECOND_DEVICE' | 'DEVICE_TAKEOVER' | 'COOLDOWN_LOCKED' | 'OWNER_RESET';
  activeDeviceSummary: string | null;
  incomingDeviceSummary: string | null;
  activeLocation: string | null;
  incomingLocation: string | null;
  createdAt: string;
}

export type UsageMetric = 'ai_query' | 'backtest';

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'server/.cache/subscriptions.db');

let defaultDb: DatabaseSync | null = null;

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function openSubscriptionDb(dbPath = DEFAULT_DB_PATH): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS subscriptions (
      uid TEXT PRIMARY KEY,
      email TEXT NOT NULL DEFAULT '',
      display_name TEXT NOT NULL DEFAULT '',
      tier TEXT NOT NULL DEFAULT 'FREE',
      billing_cycle TEXT NOT NULL DEFAULT 'MONTHLY',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      current_period_start TEXT,
      current_period_end TEXT,
      trial_ends_at TEXT,
      provider TEXT NOT NULL DEFAULT 'MANUAL',
      provider_sub_id TEXT,
      telegram_chat_id TEXT,
      notes TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_subs_email ON subscriptions(email);
    CREATE INDEX IF NOT EXISTS idx_subs_status_tier ON subscriptions(status, tier);

    CREATE TABLE IF NOT EXISTS promo_codes (
      code TEXT PRIMARY KEY,
      grant_tier TEXT NOT NULL,
      duration_days INTEGER NOT NULL,
      max_redemptions INTEGER NOT NULL DEFAULT 100,
      redemptions_count INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      expires_at TEXT
    );

    CREATE TABLE IF NOT EXISTS promo_redemptions (
      code TEXT NOT NULL,
      uid TEXT NOT NULL,
      redeemed_at TEXT NOT NULL,
      PRIMARY KEY (code, uid)
    );

    CREATE TABLE IF NOT EXISTS daily_usage_counters (
      uid TEXT NOT NULL,
      ist_date TEXT NOT NULL,
      metric TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (uid, ist_date, metric)
    );

    CREATE TABLE IF NOT EXISTS subscription_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT NOT NULL,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      old_tier TEXT,
      new_tier TEXT,
      reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT NOT NULL,
      email TEXT NOT NULL,
      tier TEXT NOT NULL,
      billing_cycle TEXT NOT NULL,
      base_inr REAL NOT NULL,
      gst_inr REAL NOT NULL,
      total_inr REAL NOT NULL,
      provider TEXT NOT NULL,
      reference_id TEXT,
      status TEXT NOT NULL DEFAULT 'PAID',
      gstin TEXT,
      company_name TEXT,
      notes TEXT,
      recorded_by TEXT NOT NULL,
      paid_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_paid_at ON payment_ledger(paid_at);
    CREATE INDEX IF NOT EXISTS idx_ledger_uid ON payment_ledger(uid);

    CREATE TABLE IF NOT EXISTS client_sessions (
      session_id TEXT PRIMARY KEY,
      uid TEXT,
      email TEXT,
      is_authenticated INTEGER NOT NULL DEFAULT 0,
      tier TEXT NOT NULL DEFAULT 'FREE',
      device_id TEXT,
      ip_hash TEXT,
      country TEXT,
      region TEXT,
      city TEXT,
      timezone TEXT,
      locale TEXT,
      os TEXT,
      os_version TEXT,
      browser TEXT,
      device_type TEXT,
      screen_bucket TEXT,
      referrer TEXT,
      utm_source TEXT,
      utm_medium TEXT,
      utm_campaign TEXT,
      utm_content TEXT,
      entry_section TEXT,
      last_section TEXT,
      ui_mode TEXT,
      theme TEXT,
      color_scheme TEXT,
      desk_mode TEXT,
      broker_type TEXT,
      is_pwa INTEGER NOT NULL DEFAULT 0,
      connection_type TEXT,
      page_load_ms INTEGER,
      started_at TEXT NOT NULL,
      last_heartbeat_at TEXT NOT NULL,
      total_active_sec INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_uid ON client_sessions(uid);
    CREATE INDEX IF NOT EXISTS idx_sessions_heartbeat ON client_sessions(last_heartbeat_at);

    CREATE TABLE IF NOT EXISTS client_section_dwell (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      uid TEXT,
      ist_date TEXT NOT NULL,
      ist_hour INTEGER NOT NULL,
      section TEXT NOT NULL,
      view_count INTEGER NOT NULL DEFAULT 0,
      active_sec INTEGER NOT NULL DEFAULT 0,
      UNIQUE(session_id, ist_date, ist_hour, section)
    );
    CREATE INDEX IF NOT EXISTS idx_dwell_date_section ON client_section_dwell(ist_date, section);

    CREATE TABLE IF NOT EXISTS client_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      uid TEXT,
      ist_date TEXT NOT NULL,
      event_name TEXT NOT NULL,
      section TEXT,
      meta_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_date_name ON client_events(ist_date, event_name);

    CREATE TABLE IF NOT EXISTS client_transitions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      ist_date TEXT NOT NULL,
      from_section TEXT NOT NULL,
      to_section TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 1,
      UNIQUE(session_id, ist_date, from_section, to_section)
    );

    CREATE TABLE IF NOT EXISTS client_errors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fingerprint TEXT NOT NULL,
      ist_date TEXT NOT NULL,
      message TEXT NOT NULL,
      section TEXT,
      os TEXT,
      browser TEXT,
      occurrences INTEGER NOT NULL DEFAULT 1,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      UNIQUE(fingerprint, ist_date)
    );

    CREATE TABLE IF NOT EXISTS geoip_cache (
      ip_hash TEXT PRIMARY KEY,
      country TEXT,
      region TEXT,
      city TEXT,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS active_user_devices (
      uid TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      os TEXT,
      browser TEXT,
      device_type TEXT,
      city TEXT,
      country TEXT,
      ip_hash TEXT,
      switches_24h INTEGER NOT NULL DEFAULT 0,
      last_switch_at TEXT,
      bound_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS account_sharing_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT NOT NULL,
      email TEXT,
      event_type TEXT NOT NULL,
      active_device_summary TEXT,
      incoming_device_summary TEXT,
      active_location TEXT,
      incoming_location TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sharing_uid_time ON account_sharing_events(uid, created_at);

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Non-destructive column upgrades for existing subscriptions tables
  ensureColumn(db, 'subscriptions', 'phone', 'TEXT');
  ensureColumn(db, 'subscriptions', 'company_name', 'TEXT');
  ensureColumn(db, 'subscriptions', 'gstin', 'TEXT');
  ensureColumn(db, 'subscriptions', 'last_seen_at', 'TEXT');
  ensureColumn(db, 'subscriptions', 'auto_sync_telegram', 'INTEGER NOT NULL DEFAULT 0');

  // Seed default trial promo code if table is empty
  const countRow = db.prepare('SELECT COUNT(*) AS c FROM promo_codes').get() as { c: number };
  if (countRow.c === 0) {
    db.prepare(
      `INSERT OR IGNORE INTO promo_codes (code, grant_tier, duration_days, max_redemptions, redemptions_count, active, created_at, expires_at)
       VALUES (?, ?, ?, ?, 0, 1, ?, NULL)`
    ).run('TRIAL7', 'PRO', 7, 500, new Date().toISOString());
  }

  return db;
}

export function getSubscriptionDb(): DatabaseSync {
  if (!defaultDb) {
    defaultDb = openSubscriptionDb(DEFAULT_DB_PATH);
  }
  return defaultDb;
}

function mapSubRow(r: Record<string, unknown>): SubscriptionRow {
  return {
    uid: String(r.uid),
    email: String(r.email ?? ''),
    displayName: String(r.display_name ?? ''),
    phone: r.phone ? String(r.phone) : null,
    companyName: r.company_name ? String(r.company_name) : null,
    gstin: r.gstin ? String(r.gstin) : null,
    tier: (String(r.tier ?? 'FREE') as PlanTier) || 'FREE',
    billingCycle: (String(r.billing_cycle ?? 'MONTHLY') as BillingCycle) || 'MONTHLY',
    status: (String(r.status ?? 'ACTIVE') as SubscriptionStatus) || 'ACTIVE',
    currentPeriodStart: r.current_period_start ? String(r.current_period_start) : null,
    currentPeriodEnd: r.current_period_end ? String(r.current_period_end) : null,
    trialEndsAt: r.trial_ends_at ? String(r.trial_ends_at) : null,
    provider: (String(r.provider ?? 'MANUAL') as SubscriptionProvider) || 'MANUAL',
    providerSubId: r.provider_sub_id ? String(r.provider_sub_id) : null,
    telegramChatId: r.telegram_chat_id ? String(r.telegram_chat_id) : null,
    autoSyncTelegram: Number(r.auto_sync_telegram ?? 0) === 1,
    notes: r.notes ? String(r.notes) : null,
    lastSeenAt: r.last_seen_at ? String(r.last_seen_at) : null,
    updatedAt: String(r.updated_at ?? new Date().toISOString()),
  };
}

export function getSubscriptionByUid(db: DatabaseSync, uid: string): SubscriptionRow | null {
  const row = db.prepare('SELECT * FROM subscriptions WHERE uid = ?').get(uid) as
    | Record<string, unknown>
    | undefined;
  return row ? mapSubRow(row) : null;
}

export function getSubscriptionByEmail(db: DatabaseSync, email: string): SubscriptionRow | null {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  const row = db
    .prepare('SELECT * FROM subscriptions WHERE lower(email) = ? ORDER BY updated_at DESC LIMIT 1')
    .get(clean) as Record<string, unknown> | undefined;
  return row ? mapSubRow(row) : null;
}

export function upsertSubscription(db: DatabaseSync, sub: SubscriptionRow): void {
  db.prepare(
    `INSERT INTO subscriptions (
       uid, email, display_name, phone, company_name, gstin,
       tier, billing_cycle, status,
       current_period_start, current_period_end, trial_ends_at,
       provider, provider_sub_id, telegram_chat_id, auto_sync_telegram, notes, last_seen_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(uid) DO UPDATE SET
       email = excluded.email,
       display_name = CASE WHEN excluded.display_name <> '' THEN excluded.display_name ELSE subscriptions.display_name END,
       phone = COALESCE(excluded.phone, subscriptions.phone),
       company_name = COALESCE(excluded.company_name, subscriptions.company_name),
       gstin = COALESCE(excluded.gstin, subscriptions.gstin),
       tier = excluded.tier,
       billing_cycle = excluded.billing_cycle,
       status = excluded.status,
       current_period_start = excluded.current_period_start,
       current_period_end = excluded.current_period_end,
       trial_ends_at = excluded.trial_ends_at,
       provider = excluded.provider,
       provider_sub_id = excluded.provider_sub_id,
       telegram_chat_id = COALESCE(excluded.telegram_chat_id, subscriptions.telegram_chat_id),
       auto_sync_telegram = excluded.auto_sync_telegram,
       notes = COALESCE(excluded.notes, subscriptions.notes),
       last_seen_at = COALESCE(excluded.last_seen_at, subscriptions.last_seen_at),
       updated_at = excluded.updated_at`
  ).run(
    sub.uid,
    sub.email.trim().toLowerCase(),
    sub.displayName.trim(),
    sub.phone,
    sub.companyName,
    sub.gstin,
    sub.tier,
    sub.billingCycle,
    sub.status,
    sub.currentPeriodStart,
    sub.currentPeriodEnd,
    sub.trialEndsAt,
    sub.provider,
    sub.providerSubId,
    sub.telegramChatId,
    sub.autoSyncTelegram ? 1 : 0,
    sub.notes,
    sub.lastSeenAt,
    sub.updatedAt
  );
}

export function touchSubscriptionLastSeen(
  db: DatabaseSync,
  uid: string,
  email: string,
  nowMs = Date.now()
): void {
  if (!uid || !email) return;
  const existing = getSubscriptionByUid(db, uid) ?? getSubscriptionByEmail(db, email);
  const nowIso = new Date(nowMs).toISOString();
  if (!existing) {
    // Track authenticated FREE users cleanly in subscriptions so CRM shows real users
    upsertSubscription(db, {
      uid,
      email: email.trim().toLowerCase(),
      displayName: '',
      phone: null,
      companyName: null,
      gstin: null,
      tier: 'FREE',
      billingCycle: 'MONTHLY',
      status: 'ACTIVE',
      currentPeriodStart: nowIso,
      currentPeriodEnd: null,
      trialEndsAt: null,
      provider: 'MANUAL',
      providerSubId: null,
      telegramChatId: null,
      autoSyncTelegram: false,
      notes: null,
      lastSeenAt: nowIso,
      updatedAt: nowIso,
    });
    return;
  }
  const prevMs = existing.lastSeenAt ? Date.parse(existing.lastSeenAt) : 0;
  if (nowMs - prevMs < 10 * 60_000) return; // 10m throttle
  db.prepare('UPDATE subscriptions SET last_seen_at = ? WHERE uid = ?').run(nowIso, existing.uid);
}

export function updateSubscriptionProfile(
  db: DatabaseSync,
  uid: string,
  patch: Partial<
    Pick<
      SubscriptionRow,
      'displayName' | 'phone' | 'companyName' | 'gstin' | 'telegramChatId' | 'autoSyncTelegram' | 'notes' | 'status'
    >
  >
): SubscriptionRow | null {
  const existing = getSubscriptionByUid(db, uid);
  if (!existing) return null;
  const nowIso = new Date().toISOString();
  const next: SubscriptionRow = {
    ...existing,
    displayName: patch.displayName !== undefined ? patch.displayName.trim() : existing.displayName,
    phone: patch.phone !== undefined ? (patch.phone?.trim() || null) : existing.phone,
    companyName: patch.companyName !== undefined ? (patch.companyName?.trim() || null) : existing.companyName,
    gstin: patch.gstin !== undefined ? (patch.gstin?.trim().toUpperCase() || null) : existing.gstin,
    telegramChatId: patch.telegramChatId !== undefined ? (patch.telegramChatId?.trim() || null) : existing.telegramChatId,
    autoSyncTelegram: patch.autoSyncTelegram !== undefined ? patch.autoSyncTelegram : existing.autoSyncTelegram,
    notes: patch.notes !== undefined ? (patch.notes?.trim() || null) : existing.notes,
    status: patch.status !== undefined ? patch.status : existing.status,
    updatedAt: nowIso,
  };
  upsertSubscription(db, next);
  return next;
}

export function extendSubscriptionEnd(
  db: DatabaseSync,
  uid: string,
  days: number,
  nowMs = Date.now()
): SubscriptionRow | null {
  const existing = getSubscriptionByUid(db, uid);
  if (!existing) return null;
  const baseMs = existing.currentPeriodEnd
    ? Math.max(nowMs, Date.parse(existing.currentPeriodEnd) || nowMs)
    : nowMs;
  const newEndIso = new Date(baseMs + Math.max(1, Math.round(days)) * 86_400_000).toISOString();
  const nowIso = new Date(nowMs).toISOString();
  const next: SubscriptionRow = {
    ...existing,
    status: 'ACTIVE',
    currentPeriodStart: existing.currentPeriodStart ?? nowIso,
    currentPeriodEnd: newEndIso,
    trialEndsAt: null,
    updatedAt: nowIso,
  };
  upsertSubscription(db, next);
  return next;
}

export function deleteSubscriberData(db: DatabaseSync, uid: string): boolean {
  const existing = getSubscriptionByUid(db, uid);
  if (!existing) return false;
  // DPDP Act 2023 erasure: delete PII from subscriptions & device lock; anonymize tax ledger email
  db.prepare('DELETE FROM subscriptions WHERE uid = ?').run(uid);
  db.prepare('DELETE FROM active_user_devices WHERE uid = ?').run(uid);
  db.prepare('DELETE FROM daily_usage_counters WHERE uid = ?').run(uid);
  db.prepare("UPDATE payment_ledger SET email = 'deleted-user@redacted', company_name = NULL, notes = 'DPDP redacted' WHERE uid = ?").run(uid);
  db.prepare("UPDATE client_sessions SET uid = NULL, email = NULL WHERE uid = ?").run(uid);
  return true;
}

export function listAllSubscriptions(db: DatabaseSync): SubscriptionRow[] {
  const rows = db
    .prepare('SELECT * FROM subscriptions ORDER BY updated_at DESC LIMIT 2000')
    .all() as Array<Record<string, unknown>>;
  return rows.map(mapSubRow);
}

export function getPromoCode(db: DatabaseSync, code: string): PromoCodeRow | null {
  const clean = code.trim().toUpperCase();
  if (!clean) return null;
  const r = db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(clean) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  return {
    code: String(r.code),
    grantTier: String(r.grant_tier) as PlanTier,
    durationDays: Number(r.duration_days),
    maxRedemptions: Number(r.max_redemptions),
    redemptionsCount: Number(r.redemptions_count),
    active: Number(r.active) === 1,
    createdAt: String(r.created_at),
    expiresAt: r.expires_at ? String(r.expires_at) : null,
  };
}

export function listPromoCodes(db: DatabaseSync): PromoCodeRow[] {
  const rows = db.prepare('SELECT * FROM promo_codes ORDER BY created_at DESC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    code: String(r.code),
    grantTier: String(r.grant_tier) as PlanTier,
    durationDays: Number(r.duration_days),
    maxRedemptions: Number(r.max_redemptions),
    redemptionsCount: Number(r.redemptions_count),
    active: Number(r.active) === 1,
    createdAt: String(r.created_at),
    expiresAt: r.expires_at ? String(r.expires_at) : null,
  }));
}

export function upsertPromoCode(
  db: DatabaseSync,
  promo: Omit<PromoCodeRow, 'redemptionsCount' | 'createdAt'>
): void {
  db.prepare(
    `INSERT INTO promo_codes (code, grant_tier, duration_days, max_redemptions, redemptions_count, active, created_at, expires_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?)
     ON CONFLICT(code) DO UPDATE SET
       grant_tier = excluded.grant_tier,
       duration_days = excluded.duration_days,
       max_redemptions = excluded.max_redemptions,
       active = excluded.active,
       expires_at = excluded.expires_at`
  ).run(
    promo.code.trim().toUpperCase(),
    promo.grantTier,
    Math.max(1, Math.round(promo.durationDays)),
    Math.max(1, Math.round(promo.maxRedemptions)),
    promo.active ? 1 : 0,
    new Date().toISOString(),
    promo.expiresAt
  );
}

export function listPromoRedemptions(db: DatabaseSync, code?: string): PromoRedemptionRow[] {
  const sql = code
    ? `SELECT r.code, r.uid, r.redeemed_at, s.email
       FROM promo_redemptions r
       LEFT JOIN subscriptions s ON s.uid = r.uid
       WHERE r.code = ?
       ORDER BY r.redeemed_at DESC LIMIT 200`
    : `SELECT r.code, r.uid, r.redeemed_at, s.email
       FROM promo_redemptions r
       LEFT JOIN subscriptions s ON s.uid = r.uid
       ORDER BY r.redeemed_at DESC LIMIT 500`;
  const rows = (code ? db.prepare(sql).all(code.trim().toUpperCase()) : db.prepare(sql).all()) as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    code: String(r.code),
    uid: String(r.uid),
    redeemedAt: String(r.redeemed_at),
    email: r.email ? String(r.email) : undefined,
  }));
}

export function hasRedeemedPromo(db: DatabaseSync, code: string, uid: string): boolean {
  const row = db
    .prepare('SELECT 1 FROM promo_redemptions WHERE code = ? AND uid = ?')
    .get(code.trim().toUpperCase(), uid);
  return Boolean(row);
}

export function recordPromoRedemption(db: DatabaseSync, code: string, uid: string): void {
  const clean = code.trim().toUpperCase();
  db.prepare('INSERT INTO promo_redemptions (code, uid, redeemed_at) VALUES (?, ?, ?)').run(
    clean,
    uid,
    new Date().toISOString()
  );
  db.prepare('UPDATE promo_codes SET redemptions_count = redemptions_count + 1 WHERE code = ?').run(
    clean
  );
}

export function getDailyUsageCount(
  db: DatabaseSync,
  uid: string,
  istDate: string,
  metric: UsageMetric
): number {
  const row = db
    .prepare('SELECT count FROM daily_usage_counters WHERE uid = ? AND ist_date = ? AND metric = ?')
    .get(uid, istDate, metric) as { count?: number } | undefined;
  return Number(row?.count ?? 0);
}

export function incrementDailyUsageCount(
  db: DatabaseSync,
  uid: string,
  istDate: string,
  metric: UsageMetric
): number {
  db.prepare(
    `INSERT INTO daily_usage_counters (uid, ist_date, metric, count)
     VALUES (?, ?, ?, 1)
     ON CONFLICT(uid, ist_date, metric) DO UPDATE SET count = count + 1`
  ).run(uid, istDate, metric);
  return getDailyUsageCount(db, uid, istDate, metric);
}

export function listDailyUsageTotals(
  db: DatabaseSync,
  sinceIstDate: string
): Array<{ istDate: string; aiQueries: number; backtests: number }> {
  const rows = db
    .prepare(
      `SELECT ist_date,
              SUM(CASE WHEN metric = 'ai_query' THEN count ELSE 0 END) AS ai_q,
              SUM(CASE WHEN metric = 'backtest' THEN count ELSE 0 END) AS bt
       FROM daily_usage_counters
       WHERE ist_date >= ?
       GROUP BY ist_date
       ORDER BY ist_date ASC`
    )
    .all(sinceIstDate) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    istDate: String(r.ist_date),
    aiQueries: Number(r.ai_q ?? 0),
    backtests: Number(r.bt ?? 0),
  }));
}

export function insertAuditLog(
  db: DatabaseSync,
  entry: Omit<AuditLogRow, 'id' | 'createdAt'>
): void {
  db.prepare(
    `INSERT INTO subscription_audit_log (uid, actor_email, action, old_tier, new_tier, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.uid,
    entry.actorEmail,
    entry.action,
    entry.oldTier,
    entry.newTier,
    entry.reason,
    new Date().toISOString()
  );
}

export function listRecentAuditLogs(db: DatabaseSync, limit = 80, uid?: string): AuditLogRow[] {
  const sql = uid
    ? 'SELECT * FROM subscription_audit_log WHERE uid = ? ORDER BY id DESC LIMIT ?'
    : 'SELECT * FROM subscription_audit_log ORDER BY id DESC LIMIT ?';
  const rows = (
    uid
      ? db.prepare(sql).all(uid, Math.max(1, Math.min(300, limit)))
      : db.prepare(sql).all(Math.max(1, Math.min(300, limit)))
  ) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    uid: String(r.uid),
    actorEmail: String(r.actor_email),
    action: String(r.action),
    oldTier: r.old_tier ? String(r.old_tier) : null,
    newTier: r.new_tier ? String(r.new_tier) : null,
    reason: r.reason ? String(r.reason) : null,
    createdAt: String(r.created_at),
  }));
}

function mapPaymentRow(r: Record<string, unknown>): PaymentLedgerRow {
  return {
    id: Number(r.id),
    uid: String(r.uid),
    email: String(r.email),
    tier: String(r.tier) as PlanTier,
    billingCycle: String(r.billing_cycle) as BillingCycle,
    baseInr: Number(r.base_inr),
    gstInr: Number(r.gst_inr),
    totalInr: Number(r.total_inr),
    provider: String(r.provider) as PaymentLedgerRow['provider'],
    referenceId: r.reference_id ? String(r.reference_id) : null,
    status: String(r.status) as PaymentLedgerRow['status'],
    gstin: r.gstin ? String(r.gstin) : null,
    companyName: r.company_name ? String(r.company_name) : null,
    notes: r.notes ? String(r.notes) : null,
    recordedBy: String(r.recorded_by),
    paidAt: String(r.paid_at),
  };
}

export function insertPaymentLedgerRow(
  db: DatabaseSync,
  entry: Omit<PaymentLedgerRow, 'id'>
): PaymentLedgerRow {
  const res = db
    .prepare(
      `INSERT INTO payment_ledger (
         uid, email, tier, billing_cycle, base_inr, gst_inr, total_inr,
         provider, reference_id, status, gstin, company_name, notes, recorded_by, paid_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.uid,
      entry.email.trim().toLowerCase(),
      entry.tier,
      entry.billingCycle,
      entry.baseInr,
      entry.gstInr,
      entry.totalInr,
      entry.provider,
      entry.referenceId,
      entry.status,
      entry.gstin,
      entry.companyName,
      entry.notes,
      entry.recordedBy,
      entry.paidAt
    );
  const id = Number(res.lastInsertRowid);
  return { id, ...entry };
}

export function listPaymentLedger(
  db: DatabaseSync,
  filters: { uid?: string; monthPrefix?: string; status?: string; limit?: number } = {}
): PaymentLedgerRow[] {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (filters.uid) {
    where.push('uid = ?');
    params.push(filters.uid);
  }
  if (filters.monthPrefix) {
    where.push('paid_at LIKE ?');
    params.push(`${filters.monthPrefix}%`);
  }
  if (filters.status && filters.status !== 'ALL') {
    where.push('status = ?');
    params.push(filters.status);
  }
  params.push(Math.max(1, Math.min(1000, filters.limit ?? 300)));
  const sql = `SELECT * FROM payment_ledger ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY paid_at DESC, id DESC LIMIT ?`;
  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return rows.map(mapPaymentRow);
}

export function updatePaymentStatus(
  db: DatabaseSync,
  id: number,
  status: PaymentLedgerRow['status']
): PaymentLedgerRow | null {
  db.prepare('UPDATE payment_ledger SET status = ? WHERE id = ?').run(status, id);
  const row = db.prepare('SELECT * FROM payment_ledger WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? mapPaymentRow(row) : null;
}

export function getActiveDevice(db: DatabaseSync, uid: string): ActiveDeviceRow | null {
  const r = db.prepare('SELECT * FROM active_user_devices WHERE uid = ?').get(uid) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  return {
    uid: String(r.uid),
    deviceId: String(r.device_id),
    sessionId: String(r.session_id),
    os: r.os ? String(r.os) : null,
    browser: r.browser ? String(r.browser) : null,
    deviceType: r.device_type ? String(r.device_type) : null,
    city: r.city ? String(r.city) : null,
    country: r.country ? String(r.country) : null,
    ipHash: r.ip_hash ? String(r.ip_hash) : null,
    switches24h: Number(r.switches_24h ?? 0),
    lastSwitchAt: r.last_switch_at ? String(r.last_switch_at) : null,
    boundAt: String(r.bound_at),
    lastSeenAt: String(r.last_seen_at),
  };
}

export function listActiveDevices(db: DatabaseSync): ActiveDeviceRow[] {
  const rows = db
    .prepare('SELECT * FROM active_user_devices ORDER BY last_seen_at DESC LIMIT 500')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    uid: String(r.uid),
    deviceId: String(r.device_id),
    sessionId: String(r.session_id),
    os: r.os ? String(r.os) : null,
    browser: r.browser ? String(r.browser) : null,
    deviceType: r.device_type ? String(r.device_type) : null,
    city: r.city ? String(r.city) : null,
    country: r.country ? String(r.country) : null,
    ipHash: r.ip_hash ? String(r.ip_hash) : null,
    switches24h: Number(r.switches_24h ?? 0),
    lastSwitchAt: r.last_switch_at ? String(r.last_switch_at) : null,
    boundAt: String(r.bound_at),
    lastSeenAt: String(r.last_seen_at),
  }));
}

export function getSystemSetting<T>(db: DatabaseSync, key: string, fallback: T): T {
  const r = db.prepare('SELECT value_json FROM system_settings WHERE key = ?').get(key) as
    | { value_json?: string }
    | undefined;
  if (!r?.value_json) return fallback;
  try {
    return JSON.parse(r.value_json) as T;
  } catch {
    return fallback;
  }
}

export function setSystemSetting<T>(db: DatabaseSync, key: string, value: T): void {
  db.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  ).run(key, JSON.stringify(value), new Date().toISOString());
}
