import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { SUPER_ADMIN_EMAILS, isSuperAdminEmail } from '../../shared/superAdmins.ts';
import { getSubscriptionDb, listAllSubscriptions, touchSubscriptionLastSeen } from '../db/subscriptionDb.ts';
import {
  clampActiveSeconds,
  classifyIstSessionPhase,
  extractReferrerHost,
  getIstDateAndHour,
  parseUserAgent,
  resolveGeoLocation,
  sanitizeErrorMessage,
  sanitizeEventName,
  sanitizeSectionId,
  type IstSessionPhase,
} from '../engines/clientTelemetryParser.ts';
import { enforceDeviceLock, type DeviceLockCheckResult } from './deviceLockService.ts';

export interface HeartbeatPayload {
  sessionId: string;
  deviceId?: string;
  section: string;
  fromSection?: string;
  activeSecDelta?: number;
  isViewIncrement?: boolean;
  timezone?: string;
  locale?: string;
  screenBucket?: string;
  referrer?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  uiMode?: string;
  theme?: string;
  colorScheme?: string;
  deskMode?: string;
  brokerType?: string;
  isPwa?: boolean;
  connectionType?: string;
  pageLoadMs?: number;
  tier?: string;
}

export interface IncomingTelemetryEvent {
  eventName: string;
  section?: string;
  meta?: Record<string, string | number | boolean | null>;
}

const OWNER_SQL_EXCLUDE = SUPER_ADMIN_EMAILS.map(() => '?').join(', ');

function ownerFilterParams(excludeOwner: boolean): string[] {
  return excludeOwner ? SUPER_ADMIN_EMAILS.map((e) => e.toLowerCase()) : [];
}

export async function ingestHeartbeat(
  payload: HeartbeatPayload,
  headers: Record<string, string | string[] | undefined>,
  remoteIp: string | undefined,
  identity: { uid?: string; email?: string } | null,
  opts: { db?: DatabaseSync; nowMs?: number; allowRemoteGeoIp?: boolean } = {}
): Promise<{ ok: true; deviceLock?: { bypassed?: boolean } } | { ok: false; deviceLock: DeviceLockCheckResult }> {
  const db = opts.db ?? getSubscriptionDb();
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const { istDate, istHour } = getIstDateAndHour(nowMs);

  const sessionId = String(payload.sessionId ?? '').trim().slice(0, 80);
  if (!sessionId) return { ok: true };

  const section = sanitizeSectionId(payload.section);
  const deltaSec = clampActiveSeconds(payload.activeSecDelta, 120);
  const ua = parseUserAgent(
    String(headers['user-agent'] ?? ''),
    String(headers['sec-ch-ua-platform'] ?? '')
  );
  const { geo, ipHash } = await resolveGeoLocation(headers, remoteIp, db, {
    allowRemoteLookup: opts.allowRemoteGeoIp,
    nowMs,
  });

  const deviceId = String(payload.deviceId ?? headers['x-device-id'] ?? '').trim().slice(0, 80);
  const existingSess = db
    .prepare('SELECT session_id FROM client_sessions WHERE session_id = ?')
    .get(sessionId) as { session_id?: string } | undefined;

  // Enforce 1-active-device lock for authenticated non-owner clients
  if (identity?.uid && identity.email && deviceId) {
    const lock = enforceDeviceLock(
      identity.uid,
      identity.email,
      {
        deviceId,
        sessionId,
        os: ua.os,
        browser: ua.browser,
        deviceType: ua.deviceType,
        city: geo.city,
        country: geo.country,
        ipHash,
      },
      { db, nowMs, wasKnownSession: Boolean(existingSess) }
    );
    if (!lock.ok) {
      return { ok: false, deviceLock: lock };
    }
  }

  if (identity?.uid && identity.email && !isSuperAdminEmail(identity.email)) {
    touchSubscriptionLastSeen(db, identity.uid, identity.email, nowMs);
  }

  const refHost = extractReferrerHost(payload.referrer);
  const pageLoadMs =
    Number.isFinite(Number(payload.pageLoadMs)) && Number(payload.pageLoadMs) > 0
      ? Math.min(60_000, Math.round(Number(payload.pageLoadMs)))
      : null;

  db.prepare(
    `INSERT INTO client_sessions (
       session_id, uid, email, is_authenticated, tier, device_id, ip_hash,
       country, region, city, timezone, locale,
       os, os_version, browser, device_type, screen_bucket,
       referrer, utm_source, utm_medium, utm_campaign, utm_content,
       entry_section, last_section,
       ui_mode, theme, color_scheme, desk_mode, broker_type,
       is_pwa, connection_type, page_load_ms,
       started_at, last_heartbeat_at, total_active_sec
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET
       uid = COALESCE(excluded.uid, client_sessions.uid),
       email = COALESCE(excluded.email, client_sessions.email),
       is_authenticated = MAX(client_sessions.is_authenticated, excluded.is_authenticated),
       tier = COALESCE(excluded.tier, client_sessions.tier),
       device_id = COALESCE(NULLIF(excluded.device_id, ''), client_sessions.device_id),
       last_section = excluded.last_section,
       ui_mode = COALESCE(excluded.ui_mode, client_sessions.ui_mode),
       theme = COALESCE(excluded.theme, client_sessions.theme),
       color_scheme = COALESCE(excluded.color_scheme, client_sessions.color_scheme),
       desk_mode = COALESCE(excluded.desk_mode, client_sessions.desk_mode),
       broker_type = COALESCE(excluded.broker_type, client_sessions.broker_type),
       connection_type = COALESCE(excluded.connection_type, client_sessions.connection_type),
       last_heartbeat_at = excluded.last_heartbeat_at,
       total_active_sec = client_sessions.total_active_sec + ?`
  ).run(
    sessionId,
    identity?.uid ?? null,
    identity?.email?.toLowerCase() ?? null,
    identity?.uid ? 1 : 0,
    String(payload.tier ?? 'FREE').slice(0, 16),
    deviceId || null,
    ipHash,
    geo.country,
    geo.region,
    geo.city,
    String(payload.timezone ?? '').slice(0, 64) || null,
    String(payload.locale ?? '').slice(0, 24) || null,
    ua.os,
    ua.osVersion,
    ua.browser,
    ua.deviceType,
    String(payload.screenBucket ?? '').slice(0, 32) || null,
    refHost,
    String(payload.utmSource ?? '').slice(0, 64) || null,
    String(payload.utmMedium ?? '').slice(0, 64) || null,
    String(payload.utmCampaign ?? '').slice(0, 80) || null,
    String(payload.utmContent ?? '').slice(0, 80) || null,
    section,
    section,
    payload.uiMode ? String(payload.uiMode).slice(0, 16) : null,
    payload.theme ? String(payload.theme).slice(0, 24) : null,
    payload.colorScheme ? String(payload.colorScheme).slice(0, 12) : null,
    payload.deskMode ? String(payload.deskMode).slice(0, 16) : null,
    payload.brokerType ? String(payload.brokerType).slice(0, 16) : null,
    payload.isPwa ? 1 : 0,
    payload.connectionType ? String(payload.connectionType).slice(0, 16) : null,
    pageLoadMs,
    nowIso,
    nowIso,
    deltaSec,
    deltaSec
  );

  // Per-section dwell aggregation
  const viewInc = payload.isViewIncrement ? 1 : 0;
  if (deltaSec > 0 || viewInc > 0) {
    db.prepare(
      `INSERT INTO client_section_dwell (session_id, uid, ist_date, ist_hour, section, view_count, active_sec)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, ist_date, ist_hour, section) DO UPDATE SET
         uid = COALESCE(excluded.uid, client_section_dwell.uid),
         view_count = client_section_dwell.view_count + excluded.view_count,
         active_sec = client_section_dwell.active_sec + excluded.active_sec`
    ).run(sessionId, identity?.uid ?? null, istDate, istHour, section, viewInc, deltaSec);
  }

  // Navigation flow transition (From -> To)
  if (payload.fromSection) {
    const fromSec = sanitizeSectionId(payload.fromSection);
    if (fromSec && fromSec !== section) {
      db.prepare(
        `INSERT INTO client_transitions (session_id, ist_date, from_section, to_section, count)
         VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(session_id, ist_date, from_section, to_section) DO UPDATE SET count = count + 1`
      ).run(sessionId, istDate, fromSec, section);
    }
  }

  return { ok: true };
}

export function ingestEvents(
  sessionId: string,
  events: IncomingTelemetryEvent[],
  identity: { uid?: string; email?: string } | null,
  opts: { db?: DatabaseSync; nowMs?: number } = {}
): number {
  const db = opts.db ?? getSubscriptionDb();
  const cleanSess = String(sessionId ?? '').trim().slice(0, 80);
  if (!cleanSess || !Array.isArray(events) || events.length === 0) return 0;
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const { istDate } = getIstDateAndHour(nowMs);
  const stmt = db.prepare(
    `INSERT INTO client_events (session_id, uid, ist_date, event_name, section, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  let inserted = 0;
  for (const ev of events.slice(0, 25)) {
    const name = sanitizeEventName(ev?.eventName);
    const sec = ev?.section ? sanitizeSectionId(ev.section) : null;
    let metaJson: string | null = null;
    if (ev?.meta && typeof ev.meta === 'object') {
      const safe: Record<string, string | number | boolean | null> = {};
      for (const [k, v] of Object.entries(ev.meta).slice(0, 8)) {
        if (typeof v === 'string') safe[k.slice(0, 32)] = v.slice(0, 80);
        else if (typeof v === 'number' || typeof v === 'boolean' || v === null) safe[k.slice(0, 32)] = v;
      }
      metaJson = JSON.stringify(safe);
    }
    stmt.run(cleanSess, identity?.uid ?? null, istDate, name, sec, metaJson, nowIso);
    inserted += 1;
  }
  return inserted;
}

export function ingestError(
  payload: { message: string; section?: string },
  headers: Record<string, string | string[] | undefined>,
  opts: { db?: DatabaseSync; nowMs?: number } = {}
): void {
  const db = opts.db ?? getSubscriptionDb();
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const { istDate } = getIstDateAndHour(nowMs);
  const message = sanitizeErrorMessage(payload.message);
  if (!message) return;
  const section = payload.section ? sanitizeSectionId(payload.section) : 'unknown';
  const ua = parseUserAgent(String(headers['user-agent'] ?? ''));
  const fingerprint = crypto.createHash('sha256').update(`${section}:${message.slice(0, 120)}`).digest('hex').slice(0, 16);

  db.prepare(
    `INSERT INTO client_errors (fingerprint, ist_date, message, section, os, browser, occurrences, first_seen_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT(fingerprint, ist_date) DO UPDATE SET
       occurrences = client_errors.occurrences + 1,
       last_seen_at = excluded.last_seen_at`
  ).run(fingerprint, istDate, message, section, ua.os, ua.browser, nowIso, nowIso);
}

function buildBreakdown(rows: Array<Record<string, unknown>>, labelKey: string): Array<{ label: string; count: number; sharePct: number }> {
  const total = rows.reduce((acc, r) => acc + Number(r.c ?? 0), 0);
  return rows.map((r) => ({
    label: String(r[labelKey] || 'Unknown'),
    count: Number(r.c ?? 0),
    sharePct: total > 0 ? Math.round((Number(r.c ?? 0) / total) * 1000) / 10 : 0,
  }));
}

export function getUsageAudienceAnalytics(opts: {
  days?: number;
  excludeOwner?: boolean;
  db?: DatabaseSync;
  nowMs?: number;
} = {}) {
  const db = opts.db ?? getSubscriptionDb();
  const nowMs = opts.nowMs ?? Date.now();
  const days = opts.days === 7 || opts.days === 90 ? opts.days : 30;
  const excludeOwner = opts.excludeOwner !== false;
  const sinceMs = nowMs - days * 86_400_000;
  const sinceIso = new Date(sinceMs).toISOString();
  const { istDate: sinceIstDate } = getIstDateAndHour(sinceMs);
  const { istDate: todayIst } = getIstDateAndHour(nowMs);
  const onlineSinceIso = new Date(nowMs - 5 * 60_000).toISOString();

  const ownerWhere = excludeOwner
    ? `AND (email IS NULL OR lower(email) NOT IN (${OWNER_SQL_EXCLUDE}))`
    : '';
  const ownerParams = ownerFilterParams(excludeOwner);

  const pulseRow = db
    .prepare(
      `SELECT COUNT(*) AS sessions,
              COUNT(DISTINCT COALESCE(uid, ip_hash)) AS unique_users,
              SUM(total_active_sec) AS total_sec,
              AVG(CASE WHEN page_load_ms > 0 THEN page_load_ms ELSE NULL END) AS avg_load_ms
       FROM client_sessions
       WHERE last_heartbeat_at >= ? ${ownerWhere}`
    )
    .get(sinceIso, ...ownerParams) as Record<string, unknown>;

  const onlineRow = db
    .prepare(
      `SELECT COUNT(DISTINCT session_id) AS online_now
       FROM client_sessions
       WHERE last_heartbeat_at >= ? ${ownerWhere}`
    )
    .get(onlineSinceIso, ...ownerParams) as { online_now?: number };

  const todayRow = db
    .prepare(
      `SELECT COUNT(DISTINCT COALESCE(uid, ip_hash)) AS unique_today,
              COUNT(*) AS sessions_today
       FROM client_sessions
       WHERE last_heartbeat_at >= ? ${ownerWhere}`
    )
    .get(`${todayIst}T00:00:00.000Z`, ...ownerParams) as Record<string, unknown>;

  const sectionOwnerJoin = excludeOwner
    ? `LEFT JOIN client_sessions s ON s.session_id = d.session_id
       WHERE d.ist_date >= ? AND (s.email IS NULL OR lower(s.email) NOT IN (${OWNER_SQL_EXCLUDE}))`
    : `WHERE d.ist_date >= ?`;

  const sectionRows = db
    .prepare(
      `SELECT d.section,
              SUM(d.active_sec) AS active_sec,
              SUM(d.view_count) AS views,
              COUNT(DISTINCT COALESCE(d.uid, d.session_id)) AS unique_users
       FROM client_section_dwell d
       ${sectionOwnerJoin}
       GROUP BY d.section
       ORDER BY active_sec DESC
       LIMIT 20`
    )
    .all(sinceIstDate, ...ownerParams) as Array<Record<string, unknown>>;

  const totalSectionSec = sectionRows.reduce((s, r) => s + Number(r.active_sec ?? 0), 0);
  const topSections = sectionRows.map((r) => {
    const activeSec = Number(r.active_sec ?? 0);
    const views = Number(r.views ?? 0);
    return {
      section: String(r.section),
      activeSec,
      activeMin: Math.round((activeSec / 60) * 10) / 10,
      sharePct: totalSectionSec > 0 ? Math.round((activeSec / totalSectionSec) * 1000) / 10 : 0,
      views,
      uniqueUsers: Number(r.unique_users ?? 0),
      avgSecPerVisit: views > 0 ? Math.round(activeSec / views) : 0,
    };
  });

  // 24h IST heatmap & Trading Session Phase Split
  const hourRows = db
    .prepare(
      `SELECT d.ist_hour, SUM(d.active_sec) AS active_sec, COUNT(DISTINCT d.session_id) AS sessions
       FROM client_section_dwell d
       ${sectionOwnerJoin}
       GROUP BY d.ist_hour
       ORDER BY d.ist_hour ASC`
    )
    .all(sinceIstDate, ...ownerParams) as Array<Record<string, unknown>>;

  const hourMap = new Map(hourRows.map((r) => [Number(r.ist_hour), { activeSec: Number(r.active_sec ?? 0), sessions: Number(r.sessions ?? 0) }]));
  const hourlyHeatmap = Array.from({ length: 24 }, (_, h) => {
    const hit = hourMap.get(h);
    return {
      hour: h,
      label: `${String(h).padStart(2, '0')}:00`,
      activeMin: Math.round(((hit?.activeSec ?? 0) / 60) * 10) / 10,
      sessions: hit?.sessions ?? 0,
    };
  });

  const phaseTotals: Record<IstSessionPhase, number> = {
    PRE_MARKET: 0,
    OPEN_RUSH: 0,
    MID_DAY: 0,
    CLOSING_RUSH: 0,
    POST_MARKET: 0,
  };
  for (let h = 0; h < 24; h += 1) {
    const p = classifyIstSessionPhase(h, 30, false);
    phaseTotals[p] += hourMap.get(h)?.activeSec ?? 0;
  }
  const phaseSum = Object.values(phaseTotals).reduce((a, b) => a + b, 0);
  const sessionPhases = (Object.keys(phaseTotals) as IstSessionPhase[]).map((phase) => ({
    phase,
    activeMin: Math.round((phaseTotals[phase] / 60) * 10) / 10,
    sharePct: phaseSum > 0 ? Math.round((phaseTotals[phase] / phaseSum) * 1000) / 10 : 0,
  }));

  const qBreak = (col: string) =>
    buildBreakdown(
      db
        .prepare(
          `SELECT COALESCE(NULLIF(${col}, ''), 'Unknown') AS grp, COUNT(*) AS c
           FROM client_sessions
           WHERE last_heartbeat_at >= ? ${ownerWhere}
           GROUP BY grp ORDER BY c DESC LIMIT 12`
        )
        .all(sinceIso, ...ownerParams) as Array<Record<string, unknown>>,
      'grp'
    );

  // Events & Funnel
  const eventRows = db
    .prepare(
      `SELECT e.event_name, COUNT(*) AS c
       FROM client_events e
       LEFT JOIN client_sessions s ON s.session_id = e.session_id
       WHERE e.ist_date >= ? ${excludeOwner ? `AND (s.email IS NULL OR lower(s.email) NOT IN (${OWNER_SQL_EXCLUDE}))` : ''}
       GROUP BY e.event_name
       ORDER BY c DESC LIMIT 20`
    )
    .all(sinceIstDate, ...ownerParams) as Array<Record<string, unknown>>;

  const eventCounts = new Map(eventRows.map((r) => [String(r.event_name), Number(r.c ?? 0)]));

  const sessionsCount = Number(pulseRow.sessions ?? 0);
  const totalSec = Number(pulseRow.total_sec ?? 0);
  const liveSessionsRows = db
    .prepare(
      `SELECT session_id, uid, email, tier, country, city, os, browser, device_type,
              last_section, total_active_sec, last_heartbeat_at, utm_source, is_pwa
       FROM client_sessions
       WHERE last_heartbeat_at >= ? ${ownerWhere}
       ORDER BY last_heartbeat_at DESC
       LIMIT 35`
    )
    .all(sinceIso, ...ownerParams) as Array<Record<string, unknown>>;

  return {
    days,
    excludeOwner,
    pulse: {
      onlineNow: Number(onlineRow.online_now ?? 0),
      sessions: sessionsCount,
      uniqueUsers: Number(pulseRow.unique_users ?? 0),
      uniqueToday: Number(todayRow.unique_today ?? 0),
      sessionsToday: Number(todayRow.sessions_today ?? 0),
      totalActiveHours: Math.round((totalSec / 3600) * 10) / 10,
      avgSessionMin: sessionsCount > 0 ? Math.round((totalSec / sessionsCount / 60) * 10) / 10 : 0,
      avgPageLoadMs: pulseRow.avg_load_ms ? Math.round(Number(pulseRow.avg_load_ms)) : null,
      topSection: topSections[0]?.section ?? null,
    },
    topSections,
    hourlyHeatmap,
    sessionPhases,
    geo: {
      cities: qBreak('city'),
      regions: qBreak('region'),
      countries: qBreak('country'),
      timezones: qBreak('timezone'),
    },
    tech: {
      os: qBreak('os'),
      browsers: qBreak('browser'),
      devices: qBreak('device_type'),
      screens: qBreak('screen_bucket'),
      themes: qBreak('theme'),
      colorSchemes: qBreak('color_scheme'),
      uiModes: qBreak('ui_mode'),
      deskModes: qBreak('desk_mode'),
      brokerTypes: qBreak('broker_type'),
    },
    pwaCount: Number(
      (
        db
          .prepare(`SELECT SUM(is_pwa) AS c FROM client_sessions WHERE last_heartbeat_at >= ? ${ownerWhere}`)
          .get(sinceIso, ...ownerParams) as { c?: number }
      ).c ?? 0
    ),
    topEvents: eventRows.map((r) => ({ eventName: String(r.event_name), count: Number(r.c ?? 0) })),
    funnel: {
      pricingViews: eventCounts.get('PRICING_VIEW') ?? 0,
      paywallHits: eventCounts.get('UPGRADE_GATE_HIT') ?? 0,
      checkoutClicks: eventCounts.get('CHECKOUT_CLICK') ?? 0,
      promoApplied: eventCounts.get('PROMO_APPLY') ?? 0,
    },
    recentSessions: liveSessionsRows.map((r) => ({
      sessionId: String(r.session_id),
      email: r.email ? String(r.email) : 'Anonymous',
      tier: String(r.tier ?? 'FREE'),
      location: [r.city, r.country].filter(Boolean).join(', ') || 'Unknown',
      os: String(r.os ?? 'Unknown'),
      browser: String(r.browser ?? 'Other'),
      deviceType: String(r.device_type ?? 'DESKTOP'),
      lastSection: String(r.last_section ?? 'briefing'),
      activeMin: Math.round((Number(r.total_active_sec ?? 0) / 60) * 10) / 10,
      lastHeartbeatAt: String(r.last_heartbeat_at),
      online: String(r.last_heartbeat_at) >= onlineSinceIso,
      utmSource: r.utm_source ? String(r.utm_source) : null,
      isPwa: Number(r.is_pwa ?? 0) === 1,
    })),
  };
}

export function getGrowthAndHealthInsights(opts: {
  excludeOwner?: boolean;
  db?: DatabaseSync;
  nowMs?: number;
} = {}) {
  const db = opts.db ?? getSubscriptionDb();
  const nowMs = opts.nowMs ?? Date.now();
  const excludeOwner = opts.excludeOwner !== false;
  const ownerParams = ownerFilterParams(excludeOwner);
  const ownerWhere = excludeOwner
    ? `AND (email IS NULL OR lower(email) NOT IN (${OWNER_SQL_EXCLUDE}))`
    : '';
  const { istDate: d1 } = getIstDateAndHour(nowMs);
  const { istDate: d7 } = getIstDateAndHour(nowMs - 7 * 86_400_000);
  const { istDate: d30 } = getIstDateAndHour(nowMs - 30 * 86_400_000);
  const iso7 = new Date(nowMs - 7 * 86_400_000).toISOString();
  const iso30 = new Date(nowMs - 30 * 86_400_000).toISOString();

  // DAU / WAU / MAU Stickiness
  const countUsersSince = (iso: string) =>
    Number(
      (
        db
          .prepare(`SELECT COUNT(DISTINCT COALESCE(uid, ip_hash)) AS c FROM client_sessions WHERE last_heartbeat_at >= ? ${ownerWhere}`)
          .get(iso, ...ownerParams) as { c?: number }
      ).c ?? 0
    );
  const dau = countUsersSince(`${d1}T00:00:00.000Z`);
  const wau = countUsersSince(iso7);
  const mau = countUsersSince(iso30);

  // Weekly Retention Cohorts (last 4 weeks)
  const cohorts: Array<{ cohortLabel: string; size: number; w0: number; w1: number; w2: number; w3: number }> = [];
  for (let w = 3; w >= 0; w -= 1) {
    const startMs = nowMs - (w + 1) * 7 * 86_400_000;
    const endMs = nowMs - w * 7 * 86_400_000;
    const users = db
      .prepare(
        `SELECT DISTINCT COALESCE(uid, ip_hash) AS actor
         FROM client_sessions
         WHERE started_at >= ? AND started_at < ? ${ownerWhere}`
      )
      .all(new Date(startMs).toISOString(), new Date(endMs).toISOString(), ...ownerParams) as Array<{ actor: string }>;
    const size = users.length;
    const retentionForWeek = (offsetWeeks: number) => {
      if (size === 0 || offsetWeeks > w) return 0;
      const rs = new Date(startMs + offsetWeeks * 7 * 86_400_000).toISOString();
      const re = new Date(endMs + offsetWeeks * 7 * 86_400_000).toISOString();
      const actorList = users.map((u) => u.actor);
      const ph = actorList.map(() => '?').join(',');
      const ret = db
        .prepare(
          `SELECT COUNT(DISTINCT COALESCE(uid, ip_hash)) AS c
           FROM client_sessions
           WHERE last_heartbeat_at >= ? AND last_heartbeat_at < ?
             AND COALESCE(uid, ip_hash) IN (${ph})`
        )
        .get(rs, re, ...actorList) as { c?: number };
      return Math.round((Number(ret.c ?? 0) / size) * 100);
    };
    cohorts.push({
      cohortLabel: new Date(startMs + 5.5 * 3600_000).toISOString().slice(5, 10),
      size,
      w0: size > 0 ? 100 : 0,
      w1: retentionForWeek(1),
      w2: retentionForWeek(2),
      w3: retentionForWeek(3),
    });
  }

  // Churn-Risk Health Scores (Paid Clients) & Hot Free Upgrade Leads
  const subs = listAllSubscriptions(db).filter((s) => !excludeOwner || !isSuperAdminEmail(s.email));
  const active7ByUid = new Map(
    (
      db
        .prepare(
          `SELECT uid, SUM(total_active_sec) AS sec, MAX(last_heartbeat_at) AS last_at
           FROM client_sessions
           WHERE uid IS NOT NULL AND last_heartbeat_at >= ?
           GROUP BY uid`
        )
        .all(iso7) as Array<{ uid: string; sec: number; last_at: string }>
    ).map((r) => [r.uid, { sec: Number(r.sec ?? 0), lastAt: String(r.last_at) }])
  );
  const intentByUid = new Map(
    (
      db
        .prepare(
          `SELECT uid,
                  SUM(CASE WHEN event_name = 'UPGRADE_GATE_HIT' THEN 1 ELSE 0 END) AS paywall,
                  SUM(CASE WHEN event_name = 'PRICING_VIEW' THEN 1 ELSE 0 END) AS pricing,
                  SUM(CASE WHEN event_name = 'CHECKOUT_CLICK' THEN 1 ELSE 0 END) AS checkout
           FROM client_events
           WHERE uid IS NOT NULL AND ist_date >= ?
           GROUP BY uid`
        )
        .all(d30) as Array<{ uid: string; paywall: number; pricing: number; checkout: number }>
    ).map((r) => [r.uid, { paywall: Number(r.paywall), pricing: Number(r.pricing), checkout: Number(r.checkout) }])
  );

  const atRiskAccounts: Array<{ uid: string; email: string; tier: string; healthScore: number; daysInactive: number | null; daysToRenewal: number | null; reason: string }> = [];
  const hotUpgradeLeads: Array<{ uid: string; email: string; tier: string; score: number; paywallHits: number; pricingViews: number; checkoutClicks: number; activeMin7d: number }> = [];

  for (const s of subs) {
    const act = active7ByUid.get(s.uid);
    const lastMs = act ? Date.parse(act.lastAt) : s.lastSeenAt ? Date.parse(s.lastSeenAt) : 0;
    const daysInactive = lastMs > 0 ? Math.floor((nowMs - lastMs) / 86_400_000) : null;
    const daysToRenewal = s.currentPeriodEnd ? Math.ceil((Date.parse(s.currentPeriodEnd) - nowMs) / 86_400_000) : null;
    const intent = intentByUid.get(s.uid) ?? { paywall: 0, pricing: 0, checkout: 0 };

    if (s.tier !== 'FREE' && (s.status === 'ACTIVE' || s.status === 'CANCELED')) {
      let score = 100;
      const reasons: string[] = [];
      if (daysInactive === null || daysInactive >= 14) {
        score -= 50;
        reasons.push('Inactive 14d+');
      } else if (daysInactive >= 7) {
        score -= 28;
        reasons.push(`Inactive ${daysInactive}d`);
      }
      if ((act?.sec ?? 0) < 300) {
        score -= 15;
        reasons.push('Low 7d usage (<5m)');
      }
      if (daysToRenewal !== null && daysToRenewal <= 7 && daysToRenewal >= 0) {
        score -= 12;
        reasons.push(`Renews in ${daysToRenewal}d`);
      }
      if (s.status === 'CANCELED') {
        score -= 25;
        reasons.push('Canceled');
      }
      score = Math.max(0, score);
      if (score < 70) {
        atRiskAccounts.push({
          uid: s.uid,
          email: s.email,
          tier: s.tier,
          healthScore: score,
          daysInactive,
          daysToRenewal,
          reason: reasons.join(' · ') || 'Needs check-in',
        });
      }
    } else if (s.tier === 'FREE' || s.tier === 'STARTER') {
      const activeMin7d = Math.round(((act?.sec ?? 0) / 60) * 10) / 10;
      const leadScore = intent.checkout * 40 + intent.paywall * 15 + intent.pricing * 10 + (activeMin7d >= 20 ? 20 : 0);
      if (leadScore > 0) {
        hotUpgradeLeads.push({
          uid: s.uid,
          email: s.email,
          tier: s.tier,
          score: leadScore,
          paywallHits: intent.paywall,
          pricingViews: intent.pricing,
          checkoutClicks: intent.checkout,
          activeMin7d,
        });
      }
    }
  }
  atRiskAccounts.sort((a, b) => a.healthScore - b.healthScore);
  hotUpgradeLeads.sort((a, b) => b.score - a.score);

  // Top UTM sources & revenue attribution
  const utmRows = db
    .prepare(
      `SELECT COALESCE(NULLIF(utm_source, ''), NULLIF(referrer, ''), 'Direct') AS source,
              COUNT(*) AS sessions,
              COUNT(DISTINCT uid) AS signed_in_users
       FROM client_sessions
       WHERE last_heartbeat_at >= ? ${ownerWhere}
       GROUP BY source
       ORDER BY sessions DESC
       LIMIT 12`
    )
    .all(iso30, ...ownerParams) as Array<{ source: string; sessions: number; signed_in_users: number }>;

  // Top Navigation Flows (From -> To)
  const flowRows = db
    .prepare(
      `SELECT from_section, to_section, SUM(count) AS c
       FROM client_transitions
       WHERE ist_date >= ?
       GROUP BY from_section, to_section
       ORDER BY c DESC
       LIMIT 12`
    )
    .all(d30) as Array<{ from_section: string; to_section: string; c: number }>;

  // Top inspected tickers & paywall friction from client_events.meta_json
  const tickerCounts = new Map<string, number>();
  const presetCounts = new Map<string, number>();
  const paywallCounts = new Map<string, number>();
  const metaEvents = db
    .prepare(
      `SELECT event_name, section, meta_json
       FROM client_events
       WHERE ist_date >= ? AND event_name IN ('TICKER_INSPECT', 'PRESET_RUN', 'UPGRADE_GATE_HIT')
       ORDER BY id DESC LIMIT 2000`
    )
    .all(d30) as Array<{ event_name: string; section: string | null; meta_json: string | null }>;
  for (const ev of metaEvents) {
    let meta: Record<string, unknown> = {};
    try {
      if (ev.meta_json) meta = JSON.parse(ev.meta_json) as Record<string, unknown>;
    } catch {}
    if (ev.event_name === 'TICKER_INSPECT' && meta.ticker) {
      const t = String(meta.ticker).toUpperCase();
      tickerCounts.set(t, (tickerCounts.get(t) ?? 0) + 1);
    } else if (ev.event_name === 'PRESET_RUN' && meta.preset) {
      const p = String(meta.preset);
      presetCounts.set(p, (presetCounts.get(p) ?? 0) + 1);
    } else if (ev.event_name === 'UPGRADE_GATE_HIT') {
      const key = String(meta.feature ?? ev.section ?? 'unknown');
      paywallCounts.set(key, (paywallCounts.get(key) ?? 0) + 1);
    }
  }

  const topMap = (m: Map<string, number>) =>
    Array.from(m.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

  // Abandoned checkouts (CHECKOUT_CLICK in last 7d with no PAID payment row for that uid)
  const checkoutEvents = db
    .prepare(
      `SELECT e.uid, MAX(e.created_at) AS clicked_at, s.email
       FROM client_events e
       LEFT JOIN subscriptions s ON s.uid = e.uid
       WHERE e.event_name = 'CHECKOUT_CLICK' AND e.ist_date >= ? AND e.uid IS NOT NULL
       GROUP BY e.uid`
    )
    .all(d7) as Array<{ uid: string; clicked_at: string; email: string | null }>;
  const paidUids7d = new Set(
    (
      db
        .prepare(`SELECT DISTINCT uid FROM payment_ledger WHERE status = 'PAID' AND paid_at >= ?`)
        .all(iso7) as Array<{ uid: string }>
    ).map((r) => r.uid)
  );
  const abandonedCheckouts = checkoutEvents
    .filter((c) => !paidUids7d.has(c.uid))
    .map((c) => ({ uid: c.uid, email: c.email || c.uid, clickedAt: c.clicked_at }));

  // Grouped JS Errors
  const errorRows = db
    .prepare(
      `SELECT fingerprint, message, section, os, browser, SUM(occurrences) AS occurrences, MAX(last_seen_at) AS last_seen_at
       FROM client_errors
       WHERE ist_date >= ?
       GROUP BY fingerprint
       ORDER BY occurrences DESC, last_seen_at DESC
       LIMIT 25`
    )
    .all(d30) as Array<Record<string, unknown>>;

  return {
    stickiness: {
      dau,
      wau,
      mau,
      dauMauPct: mau > 0 ? Math.round((dau / mau) * 1000) / 10 : 0,
      dauWauPct: wau > 0 ? Math.round((dau / wau) * 1000) / 10 : 0,
    },
    cohorts,
    atRiskAccounts: atRiskAccounts.slice(0, 20),
    hotUpgradeLeads: hotUpgradeLeads.slice(0, 20),
    abandonedCheckouts,
    utmSources: utmRows.map((r) => ({ source: r.source, sessions: Number(r.sessions), signedInUsers: Number(r.signed_in_users) })),
    topFlows: flowRows.map((r) => ({ from: r.from_section, to: r.to_section, count: Number(r.c) })),
    topTickers: topMap(tickerCounts),
    topPresets: topMap(presetCounts),
    paywallFriction: topMap(paywallCounts),
    errors: errorRows.map((r) => ({
      fingerprint: String(r.fingerprint),
      message: String(r.message),
      section: String(r.section ?? 'unknown'),
      os: String(r.os ?? 'Unknown'),
      browser: String(r.browser ?? 'Other'),
      occurrences: Number(r.occurrences ?? 0),
      lastSeenAt: String(r.last_seen_at),
    })),
  };
}

export function getClientTelemetryDetail(uid: string, db?: DatabaseSync) {
  const store = db ?? getSubscriptionDb();
  const topSections = store
    .prepare(
      `SELECT section, SUM(active_sec) AS sec, SUM(view_count) AS views
       FROM client_section_dwell
       WHERE uid = ?
       GROUP BY section
       ORDER BY sec DESC LIMIT 10`
    )
    .all(uid) as Array<{ section: string; sec: number; views: number }>;
  const sessions = store
    .prepare(
      `SELECT session_id, city, country, os, browser, device_type, last_section, total_active_sec, started_at, last_heartbeat_at
       FROM client_sessions
       WHERE uid = ?
       ORDER BY last_heartbeat_at DESC LIMIT 15`
    )
    .all(uid) as Array<Record<string, unknown>>;
  const totalSec = sessions.reduce((acc, s) => acc + Number(s.total_active_sec ?? 0), 0);
  return {
    totalActiveMin: Math.round((totalSec / 60) * 10) / 10,
    topSections: topSections.map((s) => ({
      section: s.section,
      activeMin: Math.round((Number(s.sec) / 60) * 10) / 10,
      views: Number(s.views),
    })),
    sessions: sessions.map((s) => ({
      sessionId: String(s.session_id),
      location: [s.city, s.country].filter(Boolean).join(', ') || 'Unknown',
      os: String(s.os ?? 'Unknown'),
      browser: String(s.browser ?? 'Other'),
      deviceType: String(s.device_type ?? 'DESKTOP'),
      lastSection: String(s.last_section ?? 'briefing'),
      activeMin: Math.round((Number(s.total_active_sec ?? 0) / 60) * 10) / 10,
      lastHeartbeatAt: String(s.last_heartbeat_at),
    })),
  };
}
