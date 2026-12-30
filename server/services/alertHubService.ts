import fs from 'node:fs';
import path from 'node:path';
import { telegramBotService } from './telegramBotService.ts';

export type AlertSectionId =
  | 'AUTOPILOT_PRIMARY'
  | 'AUTOPILOT_ORB_SLEEVE'
  | 'AUTOPILOT_EXPIRY_ALPHA'
  | 'EDGE_DESK_ORB'
  | 'MACD_SUITE5'
  | 'THETA_DESK'
  | 'MARKET_INTEL'
  | 'PORTFOLIO_RISK'
  | 'SYSTEM_HEALTH'
  | 'ADMIN_BILLING';

export type AlertSeverity = 'INFO' | 'SIGNAL' | 'TRADE' | 'CRITICAL';

export type AlertRuleCondition =
  | 'PRICE_ABOVE'
  | 'PRICE_BELOW'
  | 'ORB_STARS_GTE'
  | 'MACD_SCORE_ABS_GTE'
  | 'IVP_GTE'
  | 'VRP_GTE'
  | 'DAILY_LOSS_PCT_GTE';

export interface AlertSectionConfig {
  enabled: boolean;
  telegram: boolean;
  inApp: boolean;
  cooldownMinutes: number;
  label: string;
}

export interface AlertQuietHoursConfig {
  enabled: boolean;
  startIst: string; // HH:MM
  endIst: string; // HH:MM
}

export interface ServerAlertRule {
  id: string;
  ticker: string; // '*' for any symbol
  condition: AlertRuleCondition;
  threshold: number;
  cooldownMinutes: number;
  sendTelegram: boolean;
  enabled: boolean;
  note?: string;
  createdAtIso: string;
  lastTriggeredAtIso: string | null;
}

export interface AlertItem {
  id: string;
  tsIso: string;
  tsMs: number;
  section: AlertSectionId;
  severity: AlertSeverity;
  title: string;
  body: string;
  ticker: string | null;
  read: boolean;
  telegramSent: boolean;
}

export interface AlertHubState {
  config: Record<AlertSectionId, AlertSectionConfig>;
  quietHours: AlertQuietHoursConfig;
  rules: ServerAlertRule[];
  items: AlertItem[];
}

const MAX_ALERTS = 500;
const MAX_RULES = 100;
const DATA_FILE = path.join(process.cwd(), 'server', 'data', 'alerts-hub.json');

const AUTOPILOT_SECTIONS = new Set<AlertSectionId>([
  'AUTOPILOT_PRIMARY',
  'AUTOPILOT_ORB_SLEEVE',
  'AUTOPILOT_EXPIRY_ALPHA',
]);

export const DEFAULT_ALERT_CONFIG: Record<AlertSectionId, AlertSectionConfig> = {
  AUTOPILOT_PRIMARY: {
    enabled: true,
    telegram: true,
    inApp: true,
    cooldownMinutes: 1,
    label: 'Auto-Pilot (A+++)',
  },
  AUTOPILOT_ORB_SLEEVE: {
    enabled: true,
    telegram: true,
    inApp: true,
    cooldownMinutes: 1,
    label: '15m ORB 5★+ Sleeve',
  },
  AUTOPILOT_EXPIRY_ALPHA: {
    enabled: true,
    telegram: true,
    inApp: true,
    cooldownMinutes: 1,
    label: 'NIFTY Expiry Alpha v6',
  },
  EDGE_DESK_ORB: {
    enabled: true,
    telegram: true,
    inApp: true,
    cooldownMinutes: 30,
    label: 'Edge Desk (A+++ / ORB✓)',
  },
  MACD_SUITE5: {
    enabled: true,
    telegram: true,
    inApp: true,
    cooldownMinutes: 60,
    label: 'MACD Suite 5 (7-TF)',
  },
  THETA_DESK: {
    enabled: true,
    telegram: true,
    inApp: true,
    cooldownMinutes: 120,
    label: 'Theta Desk (IVP/VRP)',
  },
  MARKET_INTEL: {
    enabled: true,
    telegram: true,
    inApp: true,
    cooldownMinutes: 60,
    label: 'Macro, Earnings, FII & Reg.30',
  },
  PORTFOLIO_RISK: {
    enabled: true,
    telegram: true,
    inApp: true,
    cooldownMinutes: 15,
    label: 'Portfolio Risk & Custom Rules',
  },
  SYSTEM_HEALTH: {
    enabled: true,
    telegram: true,
    inApp: true,
    cooldownMinutes: 10,
    label: 'System & Broker WS',
  },
  ADMIN_BILLING: {
    enabled: true,
    telegram: true,
    inApp: true,
    cooldownMinutes: 60,
    label: 'Admin & Billing Digest',
  },
};

export const DEFAULT_QUIET_HOURS: AlertQuietHoursConfig = {
  enabled: true,
  startIst: '22:00',
  endIst: '08:00',
};

function cloneDefaults(): Record<AlertSectionId, AlertSectionConfig> {
  const out = {} as Record<AlertSectionId, AlertSectionConfig>;
  for (const [k, v] of Object.entries(DEFAULT_ALERT_CONFIG)) {
    out[k as AlertSectionId] = { ...v };
  }
  return out;
}

const dedupeMap = new Map<string, number>();

let state: AlertHubState = loadState();

function loadState(): AlertHubState {
  if (process.env.NODE_TEST_CONTEXT) {
    return { config: cloneDefaults(), quietHours: { ...DEFAULT_QUIET_HOURS }, rules: [], items: [] };
  }
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) as Partial<AlertHubState>;
      const merged = cloneDefaults();
      if (raw.config && typeof raw.config === 'object') {
        for (const k of Object.keys(merged) as AlertSectionId[]) {
          if (raw.config[k]) merged[k] = { ...merged[k], ...raw.config[k] };
        }
      }
      const qh: AlertQuietHoursConfig = {
        enabled: raw.quietHours?.enabled ?? DEFAULT_QUIET_HOURS.enabled,
        startIst: /^\d{2}:\d{2}$/.test(String(raw.quietHours?.startIst ?? ''))
          ? String(raw.quietHours!.startIst)
          : DEFAULT_QUIET_HOURS.startIst,
        endIst: /^\d{2}:\d{2}$/.test(String(raw.quietHours?.endIst ?? ''))
          ? String(raw.quietHours!.endIst)
          : DEFAULT_QUIET_HOURS.endIst,
      };
      return {
        config: merged,
        quietHours: qh,
        rules: Array.isArray(raw.rules) ? raw.rules.slice(0, MAX_RULES) : [],
        items: Array.isArray(raw.items) ? raw.items.slice(0, MAX_ALERTS) : [],
      };
    }
  } catch {
    // ignore corrupt file
  }
  return { config: cloneDefaults(), quietHours: { ...DEFAULT_QUIET_HOURS }, rules: [], items: [] };
}

function persistState(): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(
      DATA_FILE,
      JSON.stringify(
        {
          config: state.config,
          quietHours: state.quietHours,
          rules: state.rules.slice(0, MAX_RULES),
          items: state.items.slice(0, MAX_ALERTS),
        },
        null,
        2,
      ),
      'utf8',
    );
  } catch {
    // ignore disk errors
  }
}

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

function parseHhmmToMinutes(hhmm: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function isInQuietHours(nowMs: number, qh: AlertQuietHoursConfig = state.quietHours): boolean {
  if (!qh.enabled) return false;
  const ist = new Date(nowMs + 5.5 * 3600_000);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const start = parseHhmmToMinutes(qh.startIst);
  const end = parseHhmmToMinutes(qh.endIst);
  if (start === end) return false;
  if (start < end) return mins >= start && mins < end;
  // Wraps midnight (e.g., 22:00 -> 08:00)
  return mins >= start || mins < end;
}

export function emitAlert(params: {
  section: AlertSectionId;
  severity: AlertSeverity;
  title: string;
  body: string;
  htmlBody?: string;
  ticker?: string | null;
  dedupeKey?: string;
  cooldownMs?: number;
  forceTelegram?: boolean;
  /** Set true when the caller already sent its own Telegram message (e.g. inline buttons) to avoid duplicates. */
  skipTelegram?: boolean;
  /** When skipTelegram is true, indicates whether the caller itself delivered to Telegram (default true). */
  alreadySentTelegram?: boolean;
  /** Optional clock override for unit tests. */
  nowMs?: number;
}): { emitted: boolean; suppressedReason?: string; item?: AlertItem } {
  const secCfg = state.config[params.section] ?? DEFAULT_ALERT_CONFIG[params.section];
  if (!secCfg.enabled) {
    return { emitted: false, suppressedReason: 'SECTION_DISABLED' };
  }

  const now = params.nowMs ?? Date.now();
  const isExemptFromQuiet =
    params.severity === 'CRITICAL' ||
    AUTOPILOT_SECTIONS.has(params.section) ||
    Boolean(params.forceTelegram);
  if (!isExemptFromQuiet && isInQuietHours(now, state.quietHours)) {
    return { emitted: false, suppressedReason: 'QUIET_HOURS' };
  }

  const cooldownMs = params.cooldownMs ?? secCfg.cooldownMinutes * 60_000;
  if (params.dedupeKey && cooldownMs > 0) {
    const prev = dedupeMap.get(params.dedupeKey);
    if (prev && now - prev < cooldownMs) {
      return { emitted: false, suppressedReason: 'COOLDOWN' };
    }
    dedupeMap.set(params.dedupeKey, now);
  }

  const shouldSendTelegram =
    !params.skipTelegram && Boolean(params.forceTelegram || secCfg.telegram);
  const recordedTelegram = params.skipTelegram
    ? Boolean(params.alreadySentTelegram ?? true)
    : shouldSendTelegram;

  const item: AlertItem = {
    id: `al_${now}_${Math.random().toString(36).slice(2, 7)}`,
    tsIso: new Date(now).toISOString(),
    tsMs: now,
    section: params.section,
    severity: params.severity,
    title: stripHtml(params.title).slice(0, 140),
    body: stripHtml(params.body).slice(0, 700),
    ticker: params.ticker ? params.ticker.toUpperCase() : null,
    read: false,
    telegramSent: recordedTelegram,
  };

  if (secCfg.inApp) {
    state.items.unshift(item);
    if (state.items.length > MAX_ALERTS) {
      state.items.length = MAX_ALERTS;
    }
    persistState();
  }

  if (shouldSendTelegram && !process.env.NODE_TEST_CONTEXT) {
    const html = params.htmlBody ?? `<b>${params.title}</b>\n${params.body}`;
    void telegramBotService.sendOwnerHtmlAlert(html).catch(() => undefined);
  }

  return { emitted: true, item };
}

export function getAlertFeed(params?: {
  section?: string;
  severity?: string;
  search?: string;
  unreadOnly?: boolean;
  sinceTsMs?: number;
  limit?: number;
}) {
  const limit = Math.max(1, Math.min(200, Number(params?.limit ?? 80)));
  let rows = state.items;
  if (params?.section && params.section !== 'ALL') {
    if (params.section === 'AUTOPILOTS') {
      rows = rows.filter((r) => AUTOPILOT_SECTIONS.has(r.section));
    } else {
      rows = rows.filter((r) => r.section === params.section);
    }
  }
  if (params?.severity && params.severity !== 'ALL') {
    rows = rows.filter((r) => r.severity === params.severity);
  }
  if (params?.unreadOnly) {
    rows = rows.filter((r) => !r.read);
  }
  if (typeof params?.sinceTsMs === 'number' && Number.isFinite(params.sinceTsMs) && params.sinceTsMs > 0) {
    rows = rows.filter((r) => r.tsMs > params.sinceTsMs!);
  }
  if (params?.search && params.search.trim()) {
    const q = params.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.body.toLowerCase().includes(q) ||
        (r.ticker ?? '').toLowerCase().includes(q),
    );
  }

  const unreadCount = state.items.filter((r) => !r.read).length;
  const criticalUnread = state.items.filter(
    (r) => !r.read && (r.severity === 'CRITICAL' || r.severity === 'TRADE'),
  ).length;
  const todayIst = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const countsTodayBySection: Partial<Record<AlertSectionId, number>> = {};
  for (const item of state.items) {
    const itemDay = new Date(item.tsMs + 5.5 * 3600_000).toISOString().slice(0, 10);
    if (itemDay === todayIst) {
      countsTodayBySection[item.section] = (countsTodayBySection[item.section] ?? 0) + 1;
    }
  }

  return {
    unreadCount,
    criticalUnread,
    totalCount: state.items.length,
    countsTodayBySection,
    config: state.config,
    quietHours: state.quietHours,
    rulesCount: state.rules.length,
    items: rows.slice(0, limit),
  };
}

export function markAlertsRead(ids: string[] | 'ALL') {
  let updated = 0;
  if (ids === 'ALL') {
    for (const item of state.items) {
      if (!item.read) {
        item.read = true;
        updated += 1;
      }
    }
  } else {
    const set = new Set(ids);
    for (const item of state.items) {
      if (!item.read && set.has(item.id)) {
        item.read = true;
        updated += 1;
      }
    }
  }
  if (updated > 0) persistState();
  return { updated, unreadCount: state.items.filter((r) => !r.read).length };
}

export function updateAlertConfig(
  patch: Partial<Record<AlertSectionId, Partial<AlertSectionConfig>>>,
  quietHoursPatch?: Partial<AlertQuietHoursConfig>,
) {
  for (const key of Object.keys(patch) as AlertSectionId[]) {
    if (!state.config[key] || !patch[key]) continue;
    const p = patch[key]!;
    state.config[key] = {
      ...state.config[key],
      enabled: p.enabled !== undefined ? Boolean(p.enabled) : state.config[key].enabled,
      telegram: p.telegram !== undefined ? Boolean(p.telegram) : state.config[key].telegram,
      inApp: p.inApp !== undefined ? Boolean(p.inApp) : state.config[key].inApp,
      cooldownMinutes:
        p.cooldownMinutes !== undefined
          ? Math.max(0, Math.min(1440, Math.round(Number(p.cooldownMinutes) || 0)))
          : state.config[key].cooldownMinutes,
    };
  }
  if (quietHoursPatch && typeof quietHoursPatch === 'object') {
    state.quietHours = {
      enabled:
        quietHoursPatch.enabled !== undefined
          ? Boolean(quietHoursPatch.enabled)
          : state.quietHours.enabled,
      startIst: /^\d{2}:\d{2}$/.test(String(quietHoursPatch.startIst ?? ''))
        ? String(quietHoursPatch.startIst)
        : state.quietHours.startIst,
      endIst: /^\d{2}:\d{2}$/.test(String(quietHoursPatch.endIst ?? ''))
        ? String(quietHoursPatch.endIst)
        : state.quietHours.endIst,
    };
  }
  persistState();
  return { config: state.config, quietHours: state.quietHours };
}

export function clearAlertHistory() {
  const cleared = state.items.length;
  state.items = [];
  persistState();
  return { cleared };
}

// =============================================================================
// Server-Side Custom Alert Rules CRUD & Evaluation
// =============================================================================
const VALID_RULE_CONDITIONS = new Set<AlertRuleCondition>([
  'PRICE_ABOVE',
  'PRICE_BELOW',
  'ORB_STARS_GTE',
  'MACD_SCORE_ABS_GTE',
  'IVP_GTE',
  'VRP_GTE',
  'DAILY_LOSS_PCT_GTE',
]);

export function listAlertRules(): ServerAlertRule[] {
  return [...state.rules];
}

export function createAlertRule(input: {
  ticker?: string;
  condition: AlertRuleCondition;
  threshold: number;
  cooldownMinutes?: number;
  sendTelegram?: boolean;
  note?: string;
}): ServerAlertRule {
  if (!VALID_RULE_CONDITIONS.has(input.condition)) {
    throw new Error(`Unsupported rule condition: ${String(input.condition)}`);
  }
  const threshold = Number(input.threshold);
  if (!Number.isFinite(threshold)) {
    throw new Error('Rule threshold must be a finite number.');
  }
  const rule: ServerAlertRule = {
    id: `rule_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ticker: String(input.ticker ?? '*').trim().toUpperCase() || '*',
    condition: input.condition,
    threshold,
    cooldownMinutes: Math.max(1, Math.min(1440, Math.round(Number(input.cooldownMinutes ?? 30) || 30))),
    sendTelegram: input.sendTelegram !== false,
    enabled: true,
    note: input.note ? String(input.note).trim().slice(0, 120) : undefined,
    createdAtIso: new Date().toISOString(),
    lastTriggeredAtIso: null,
  };
  state.rules.unshift(rule);
  if (state.rules.length > MAX_RULES) state.rules.length = MAX_RULES;
  persistState();
  return rule;
}

export function updateAlertRule(
  id: string,
  patch: Partial<Pick<ServerAlertRule, 'enabled' | 'threshold' | 'cooldownMinutes' | 'sendTelegram' | 'note'>>,
): ServerAlertRule | null {
  const rule = state.rules.find((r) => r.id === id);
  if (!rule) return null;
  if (patch.enabled !== undefined) rule.enabled = Boolean(patch.enabled);
  if (patch.threshold !== undefined && Number.isFinite(Number(patch.threshold))) {
    rule.threshold = Number(patch.threshold);
  }
  if (patch.cooldownMinutes !== undefined) {
    rule.cooldownMinutes = Math.max(1, Math.min(1440, Math.round(Number(patch.cooldownMinutes) || 30)));
  }
  if (patch.sendTelegram !== undefined) rule.sendTelegram = Boolean(patch.sendTelegram);
  if (patch.note !== undefined) rule.note = String(patch.note).trim().slice(0, 120);
  persistState();
  return rule;
}

export function deleteAlertRule(id: string): boolean {
  const before = state.rules.length;
  state.rules = state.rules.filter((r) => r.id !== id);
  if (state.rules.length !== before) {
    persistState();
    return true;
  }
  return false;
}

export interface RuleEvalContext {
  pricesByTicker?: Record<string, number>;
  orbSetups?: Array<{ ticker: string; stars: number; side: string; altronConfluence: boolean }>;
  macdRows?: Array<{ symbol: string; score: number; cascade: number }>;
  thetaRows?: Array<{ ticker: string; ivpPct: number; vrpPct: number; verdict: string }>;
  dailyLossPct?: number;
  nowMs?: number;
}

export function evaluateServerAlertRules(ctx: RuleEvalContext): number {
  const now = ctx.nowMs ?? Date.now();
  let triggered = 0;

  for (const rule of state.rules) {
    if (!rule.enabled) continue;
    const matchTicker = (sym: string) => rule.ticker === '*' || sym.toUpperCase() === rule.ticker;

    const fire = (sym: string, title: string, body: string, severity: AlertSeverity = 'SIGNAL') => {
      const out = emitAlert({
        section: 'PORTFOLIO_RISK',
        severity,
        title,
        body,
        ticker: sym === '*' ? null : sym,
        dedupeKey: `rule:${rule.id}:${sym}`,
        cooldownMs: rule.cooldownMinutes * 60_000,
        skipTelegram: !rule.sendTelegram,
        alreadySentTelegram: false,
        nowMs: now,
      });
      if (out.emitted) {
        rule.lastTriggeredAtIso = new Date(now).toISOString();
        triggered += 1;
      }
    };

    if (rule.condition === 'PRICE_ABOVE' && ctx.pricesByTicker) {
      for (const [sym, px] of Object.entries(ctx.pricesByTicker)) {
        if (matchTicker(sym) && px >= rule.threshold) {
          fire(sym, `Rule Hit: ${sym} ≥ ₹${rule.threshold}`, `Live price ₹${px.toFixed(2)}${rule.note ? ` · ${rule.note}` : ''}`);
        }
      }
    } else if (rule.condition === 'PRICE_BELOW' && ctx.pricesByTicker) {
      for (const [sym, px] of Object.entries(ctx.pricesByTicker)) {
        if (matchTicker(sym) && px > 0 && px <= rule.threshold) {
          fire(sym, `Rule Hit: ${sym} ≤ ₹${rule.threshold}`, `Live price ₹${px.toFixed(2)}${rule.note ? ` · ${rule.note}` : ''}`);
        }
      }
    } else if (rule.condition === 'ORB_STARS_GTE' && ctx.orbSetups) {
      for (const s of ctx.orbSetups) {
        if (s.altronConfluence && matchTicker(s.ticker) && s.stars >= rule.threshold) {
          fire(s.ticker, `Rule Hit: ${s.ticker} ORB✓ ${s.stars}★ (${s.side})`, `Matched ORB Stars ≥ ${rule.threshold}${rule.note ? ` · ${rule.note}` : ''}`);
        }
      }
    } else if (rule.condition === 'MACD_SCORE_ABS_GTE' && ctx.macdRows) {
      for (const m of ctx.macdRows) {
        if (matchTicker(m.symbol) && Math.abs(m.score) >= rule.threshold) {
          fire(
            m.symbol,
            `Rule Hit: ${m.symbol} MACD ${m.score >= 0 ? '+' : ''}${m.score}/28`,
            `Cascade ${m.cascade}/7 · Threshold |Score| ≥ ${rule.threshold}${rule.note ? ` · ${rule.note}` : ''}`,
          );
        }
      }
    } else if (rule.condition === 'IVP_GTE' && ctx.thetaRows) {
      for (const t of ctx.thetaRows) {
        if (matchTicker(t.ticker) && t.ivpPct >= rule.threshold) {
          fire(t.ticker, `Rule Hit: ${t.ticker} IVP ${t.ivpPct.toFixed(0)}%`, `VRP ${t.vrpPct >= 0 ? '+' : ''}${t.vrpPct.toFixed(1)}% · ${t.verdict}`);
        }
      }
    } else if (rule.condition === 'VRP_GTE' && ctx.thetaRows) {
      for (const t of ctx.thetaRows) {
        if (matchTicker(t.ticker) && t.vrpPct >= rule.threshold) {
          fire(t.ticker, `Rule Hit: ${t.ticker} VRP +${t.vrpPct.toFixed(1)}%`, `IVP ${t.ivpPct.toFixed(0)}% · ${t.verdict}`);
        }
      }
    } else if (rule.condition === 'DAILY_LOSS_PCT_GTE' && typeof ctx.dailyLossPct === 'number') {
      if (ctx.dailyLossPct <= -Math.abs(rule.threshold)) {
        fire(
          'PORTFOLIO',
          `⚠️ Daily Drawdown Alert: ${ctx.dailyLossPct.toFixed(2)}%`,
          `Breached rule threshold -${Math.abs(rule.threshold).toFixed(2)}%. Review open positions.`,
          'CRITICAL',
        );
      }
    }
  }

  if (triggered > 0) persistState();
  return triggered;
}

export function resetAlertHubForTest() {
  dedupeMap.clear();
  state = {
    config: cloneDefaults(),
    quietHours: { ...DEFAULT_QUIET_HOURS },
    rules: [],
    items: [],
  };
}

// Register mirror hook so telegramBotService scheduled broadcasts land in the hub without double-sending to Telegram
if (!process.env.NODE_TEST_CONTEXT) {
  telegramBotService.setAlertHubMirror((payload) => {
    emitAlert({
      ...payload,
      skipTelegram: true,
    });
  });
}
