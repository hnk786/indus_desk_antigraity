import type { DatabaseSync } from 'node:sqlite';
import { isSuperAdminEmail } from '../../shared/superAdmins.ts';
import {
  getActiveDevice,
  getSubscriptionDb,
  getSystemSetting,
  listActiveDevices,
  setSystemSetting,
  type ActiveDeviceRow,
  type SharingEventRow,
} from '../db/subscriptionDb.ts';

export type DeviceLockMode = 'KICK_WITH_COOLDOWN' | 'STRICT_BLOCK';

export interface DeviceLockPolicy {
  enabled: boolean;
  mode: DeviceLockMode;
  maxSwitchesPer24h: number;
  leaseMinutes: number;
}

export const DEFAULT_DEVICE_LOCK_POLICY: DeviceLockPolicy = {
  enabled: true,
  mode: 'KICK_WITH_COOLDOWN',
  maxSwitchesPer24h: 3,
  leaseMinutes: 15,
};

const POLICY_SETTING_KEY = 'device_lock_policy_v1';

export interface DeviceMeta {
  deviceId: string;
  sessionId: string;
  os?: string;
  browser?: string;
  deviceType?: string;
  city?: string;
  country?: string;
  ipHash?: string;
}

export type DeviceLockCheckResult =
  | { ok: true; bypassed?: boolean }
  | {
      ok: false;
      code: 'DEVICE_LIMIT_REACHED' | 'SESSION_REVOKED_OTHER_DEVICE' | 'DEVICE_COOLDOWN_LOCKED';
      activeDevice: {
        os: string;
        browser: string;
        deviceType: string;
        city: string;
        country: string;
        lastSeenAt: string;
        switches24h: number;
      };
      allowTakeover: boolean;
      switchesRemaining24h: number;
      mode: DeviceLockMode;
      error: string;
    };

export function getDeviceLockPolicy(db?: DatabaseSync): DeviceLockPolicy {
  const store = db ?? getSubscriptionDb();
  const saved = getSystemSetting<Partial<DeviceLockPolicy>>(
    store,
    POLICY_SETTING_KEY,
    DEFAULT_DEVICE_LOCK_POLICY
  );
  return {
    enabled: saved.enabled !== false,
    mode: saved.mode === 'STRICT_BLOCK' ? 'STRICT_BLOCK' : 'KICK_WITH_COOLDOWN',
    maxSwitchesPer24h: Math.max(1, Math.min(20, Number(saved.maxSwitchesPer24h) || 3)),
    leaseMinutes: Math.max(2, Math.min(240, Number(saved.leaseMinutes) || 15)),
  };
}

export function updateDeviceLockPolicy(
  patch: Partial<DeviceLockPolicy>,
  db?: DatabaseSync
): DeviceLockPolicy {
  const store = db ?? getSubscriptionDb();
  const current = getDeviceLockPolicy(store);
  const next: DeviceLockPolicy = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled,
    mode:
      patch.mode === 'STRICT_BLOCK' || patch.mode === 'KICK_WITH_COOLDOWN'
        ? patch.mode
        : current.mode,
    maxSwitchesPer24h:
      patch.maxSwitchesPer24h !== undefined
        ? Math.max(1, Math.min(20, Math.round(Number(patch.maxSwitchesPer24h) || 3)))
        : current.maxSwitchesPer24h,
    leaseMinutes:
      patch.leaseMinutes !== undefined
        ? Math.max(2, Math.min(240, Math.round(Number(patch.leaseMinutes) || 15)))
        : current.leaseMinutes,
  };
  setSystemSetting(store, POLICY_SETTING_KEY, next);
  return next;
}

function summarizeDevice(d: { os?: string | null; browser?: string | null; deviceType?: string | null }): string {
  return [d.os || 'Unknown OS', d.browser || 'Browser', d.deviceType || 'DESKTOP'].join(' · ');
}

function summarizeLoc(d: { city?: string | null; country?: string | null }): string {
  return [d.city, d.country].filter(Boolean).join(', ') || 'Unknown';
}

function logSharingEvent(
  db: DatabaseSync,
  entry: {
    uid: string;
    email?: string | null;
    eventType: SharingEventRow['eventType'];
    active?: ActiveDeviceRow | null;
    incoming?: DeviceMeta | null;
  },
  nowMs: number
): void {
  db.prepare(
    `INSERT INTO account_sharing_events (
       uid, email, event_type, active_device_summary, incoming_device_summary,
       active_location, incoming_location, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.uid,
    entry.email ?? null,
    entry.eventType,
    entry.active ? summarizeDevice(entry.active) : null,
    entry.incoming ? summarizeDevice(entry.incoming) : null,
    entry.active ? summarizeLoc(entry.active) : null,
    entry.incoming ? summarizeLoc(entry.incoming) : null,
    new Date(nowMs).toISOString()
  );
}

function bindDeviceRow(
  db: DatabaseSync,
  uid: string,
  meta: DeviceMeta,
  switches24h: number,
  lastSwitchAt: string | null,
  boundAt: string,
  nowIso: string
): void {
  db.prepare(
    `INSERT INTO active_user_devices (
       uid, device_id, session_id, os, browser, device_type, city, country, ip_hash,
       switches_24h, last_switch_at, bound_at, last_seen_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(uid) DO UPDATE SET
       device_id = excluded.device_id,
       session_id = excluded.session_id,
       os = COALESCE(excluded.os, active_user_devices.os),
       browser = COALESCE(excluded.browser, active_user_devices.browser),
       device_type = COALESCE(excluded.device_type, active_user_devices.device_type),
       city = COALESCE(excluded.city, active_user_devices.city),
       country = COALESCE(excluded.country, active_user_devices.country),
       ip_hash = COALESCE(excluded.ip_hash, active_user_devices.ip_hash),
       switches_24h = excluded.switches_24h,
       last_switch_at = excluded.last_switch_at,
       bound_at = excluded.bound_at,
       last_seen_at = excluded.last_seen_at`
  ).run(
    uid,
    meta.deviceId,
    meta.sessionId,
    meta.os ?? null,
    meta.browser ?? null,
    meta.deviceType ?? null,
    meta.city ?? null,
    meta.country ?? null,
    meta.ipHash ?? null,
    switches24h,
    lastSwitchAt,
    boundAt,
    nowIso
  );
}

function computeRecentSwitches(existing: ActiveDeviceRow, nowMs: number): number {
  if (!existing.lastSwitchAt) return 0;
  const elapsed = nowMs - Date.parse(existing.lastSwitchAt);
  return elapsed > 24 * 3600_000 ? 0 : existing.switches24h;
}

/**
 * Checks whether a signed-in user is allowed to operate from `meta.deviceId`.
 * Permanent Super Admins (`hnk786@gmail.com`, `info@muslimoney.com`, `info@ethicalgrowthhub.com`)
 * unconditionally bypass all single-device checks forever.
 */
export function enforceDeviceLock(
  uid: string,
  email: string,
  meta: DeviceMeta,
  opts: { db?: DatabaseSync; nowMs?: number; wasKnownSession?: boolean } = {}
): DeviceLockCheckResult {
  if (isSuperAdminEmail(email)) return { ok: true, bypassed: true };
  if (!uid || !meta.deviceId) return { ok: true };

  const db = opts.db ?? getSubscriptionDb();
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const policy = getDeviceLockPolicy(db);
  if (!policy.enabled) return { ok: true };

  const existing = getActiveDevice(db, uid);
  if (!existing) {
    bindDeviceRow(db, uid, meta, 0, null, nowIso, nowIso);
    return { ok: true };
  }

  // Same bound device -> refresh lease cleanly
  if (existing.deviceId === meta.deviceId) {
    const switches24h = computeRecentSwitches(existing, nowMs);
    bindDeviceRow(db, uid, meta, switches24h, existing.lastSwitchAt, existing.boundAt, nowIso);
    return { ok: true };
  }

  // Different device! Check if previous lease expired
  const lastSeenMs = Date.parse(existing.lastSeenAt) || 0;
  const leaseExpired = nowMs - lastSeenMs > policy.leaseMinutes * 60_000;
  const recentSwitches = computeRecentSwitches(existing, nowMs);

  if (leaseExpired) {
    // Previous session went idle beyond lease -> allow seamless transition (still counts towards 24h audit if rapid)
    bindDeviceRow(db, uid, meta, recentSwitches, existing.lastSwitchAt, nowIso, nowIso);
    return { ok: true };
  }

  // Active conflict!
  const switchesRemaining = Math.max(0, policy.maxSwitchesPer24h - recentSwitches);
  const allowTakeover = policy.mode === 'KICK_WITH_COOLDOWN' && switchesRemaining > 0;
  const code = opts.wasKnownSession
    ? 'SESSION_REVOKED_OTHER_DEVICE'
    : !allowTakeover && policy.mode === 'KICK_WITH_COOLDOWN'
    ? 'DEVICE_COOLDOWN_LOCKED'
    : 'DEVICE_LIMIT_REACHED';

  logSharingEvent(
    db,
    {
      uid,
      email,
      eventType: code === 'DEVICE_COOLDOWN_LOCKED' ? 'COOLDOWN_LOCKED' : 'BLOCKED_SECOND_DEVICE',
      active: existing,
      incoming: meta,
    },
    nowMs
  );

  return {
    ok: false,
    code,
    activeDevice: {
      os: existing.os || 'Unknown OS',
      browser: existing.browser || 'Browser',
      deviceType: existing.deviceType || 'DESKTOP',
      city: existing.city || 'Unknown',
      country: existing.country || '',
      lastSeenAt: existing.lastSeenAt,
      switches24h: recentSwitches,
    },
    allowTakeover,
    switchesRemaining24h: switchesRemaining,
    mode: policy.mode,
    error:
      code === 'SESSION_REVOKED_OTHER_DEVICE'
        ? `Your session was signed out because this account became active on ${summarizeDevice(existing)}.`
        : code === 'DEVICE_COOLDOWN_LOCKED'
        ? `Daily device-switch limit (${policy.maxSwitchesPer24h}/24h) reached. Contact support to unlock or wait for the current session to expire.`
        : `Account sharing restricted: this account is currently active on ${summarizeDevice(existing)} (${summarizeLoc(existing)}).`,
  };
}

export function claimDevice(
  uid: string,
  email: string,
  meta: DeviceMeta,
  opts: { db?: DatabaseSync; nowMs?: number } = {}
): DeviceLockCheckResult {
  if (isSuperAdminEmail(email)) return { ok: true, bypassed: true };
  const db = opts.db ?? getSubscriptionDb();
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const policy = getDeviceLockPolicy(db);

  if (!policy.enabled) {
    bindDeviceRow(db, uid, meta, 0, null, nowIso, nowIso);
    return { ok: true };
  }

  const existing = getActiveDevice(db, uid);
  if (!existing || existing.deviceId === meta.deviceId) {
    bindDeviceRow(db, uid, meta, existing ? computeRecentSwitches(existing, nowMs) : 0, existing?.lastSwitchAt ?? null, existing?.boundAt ?? nowIso, nowIso);
    return { ok: true };
  }

  if (policy.mode === 'STRICT_BLOCK') {
    return enforceDeviceLock(uid, email, meta, { db, nowMs });
  }

  const recentSwitches = computeRecentSwitches(existing, nowMs);
  if (recentSwitches >= policy.maxSwitchesPer24h) {
    logSharingEvent(db, { uid, email, eventType: 'COOLDOWN_LOCKED', active: existing, incoming: meta }, nowMs);
    return {
      ok: false,
      code: 'DEVICE_COOLDOWN_LOCKED',
      activeDevice: {
        os: existing.os || 'Unknown OS',
        browser: existing.browser || 'Browser',
        deviceType: existing.deviceType || 'DESKTOP',
        city: existing.city || 'Unknown',
        country: existing.country || '',
        lastSeenAt: existing.lastSeenAt,
        switches24h: recentSwitches,
      },
      allowTakeover: false,
      switchesRemaining24h: 0,
      mode: policy.mode,
      error: `Daily device-switch limit (${policy.maxSwitchesPer24h}/24h) reached. Please contact support to reset your device lock.`,
    };
  }

  logSharingEvent(db, { uid, email, eventType: 'DEVICE_TAKEOVER', active: existing, incoming: meta }, nowMs);
  bindDeviceRow(db, uid, meta, recentSwitches + 1, nowIso, nowIso, nowIso);
  return { ok: true };
}

export function releaseDevice(uid: string, deviceId: string, db?: DatabaseSync): void {
  const store = db ?? getSubscriptionDb();
  if (!uid || !deviceId) return;
  store.prepare('DELETE FROM active_user_devices WHERE uid = ? AND device_id = ?').run(uid, deviceId);
}

export function resetDeviceLock(uid: string, actorEmail: string, db?: DatabaseSync): boolean {
  const store = db ?? getSubscriptionDb();
  const existing = getActiveDevice(store, uid);
  store.prepare('DELETE FROM active_user_devices WHERE uid = ?').run(uid);
  logSharingEvent(
    store,
    { uid, email: actorEmail, eventType: 'OWNER_RESET', active: existing, incoming: null },
    Date.now()
  );
  return Boolean(existing);
}

export function getSharingRiskSummary(db?: DatabaseSync): {
  policy: DeviceLockPolicy;
  boundDevicesCount: number;
  flaggedAccounts: Array<{
    uid: string;
    email: string;
    blockedCount7d: number;
    takeoverCount7d: number;
    cooldownCount7d: number;
    activeDevice: ActiveDeviceRow | null;
    lastEventAt: string;
  }>;
  recentEvents: SharingEventRow[];
} {
  const store = db ?? getSubscriptionDb();
  const policy = getDeviceLockPolicy(store);
  const sinceIso = new Date(Date.now() - 7 * 86_400_000).toISOString();

  const recentRows = store
    .prepare('SELECT * FROM account_sharing_events ORDER BY id DESC LIMIT 80')
    .all() as Array<Record<string, unknown>>;
  const recentEvents: SharingEventRow[] = recentRows.map((r) => ({
    id: Number(r.id),
    uid: String(r.uid),
    email: r.email ? String(r.email) : null,
    eventType: String(r.event_type) as SharingEventRow['eventType'],
    activeDeviceSummary: r.active_device_summary ? String(r.active_device_summary) : null,
    incomingDeviceSummary: r.incoming_device_summary ? String(r.incoming_device_summary) : null,
    activeLocation: r.active_location ? String(r.active_location) : null,
    incomingLocation: r.incoming_location ? String(r.incoming_location) : null,
    createdAt: String(r.created_at),
  }));

  const aggRows = store
    .prepare(
      `SELECT uid,
              MAX(email) AS email,
              SUM(CASE WHEN event_type = 'BLOCKED_SECOND_DEVICE' THEN 1 ELSE 0 END) AS blocked_cnt,
              SUM(CASE WHEN event_type = 'DEVICE_TAKEOVER' THEN 1 ELSE 0 END) AS takeover_cnt,
              SUM(CASE WHEN event_type = 'COOLDOWN_LOCKED' THEN 1 ELSE 0 END) AS cooldown_cnt,
              MAX(created_at) AS last_event_at
       FROM account_sharing_events
       WHERE created_at >= ? AND event_type <> 'OWNER_RESET'
       GROUP BY uid
       ORDER BY (blocked_cnt + cooldown_cnt * 2 + takeover_cnt) DESC
       LIMIT 50`
    )
    .all(sinceIso) as Array<Record<string, unknown>>;

  const devices = listActiveDevices(store);
  const byUid = new Map(devices.map((d) => [d.uid, d]));

  return {
    policy,
    boundDevicesCount: devices.length,
    flaggedAccounts: aggRows.map((r) => ({
      uid: String(r.uid),
      email: String(r.email ?? r.uid),
      blockedCount7d: Number(r.blocked_cnt ?? 0),
      takeoverCount7d: Number(r.takeover_cnt ?? 0),
      cooldownCount7d: Number(r.cooldown_cnt ?? 0),
      activeDevice: byUid.get(String(r.uid)) ?? null,
      lastEventAt: String(r.last_event_at),
    })),
    recentEvents,
  };
}
