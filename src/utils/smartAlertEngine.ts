export type SmartAlertCondition =
  | 'PRICE_ABOVE'
  | 'PRICE_BELOW'
  | 'ALTRON_ORB_MIN_STARS'
  | 'BTST_MIN_STARS'
  | 'OI_LONG_BUILDUP';

export interface SmartAlertRule {
  id: string;
  ticker: string; // e.g., 'RELIANCE' or '*' for any Nifty 500
  condition: SmartAlertCondition;
  threshold: number;
  cooldownMinutes: number;
  sendTelegram: boolean;
  enabled: boolean;
  createdAt: string;
}

export interface SmartAlertTriggerLog {
  id: string;
  ruleId: string;
  ticker: string;
  message: string;
  triggeredAt: string;
  telegramSent: boolean;
}

const RULES_KEY = 'indus_smart_alert_rules_v1';
const LOGS_KEY = 'indus_smart_alert_history_v1';
const COOLDOWN_KEY = 'indus_smart_alert_cooldowns_v1';

export function loadSmartAlertRules(): SmartAlertRule[] {
  try {
    const raw = localStorage.getItem(RULES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SmartAlertRule[]) : [];
  } catch {
    return [];
  }
}

export function saveSmartAlertRules(rules: SmartAlertRule[]): void {
  try {
    localStorage.setItem(RULES_KEY, JSON.stringify(rules));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSmartAlertLogs(): SmartAlertTriggerLog[] {
  try {
    const raw = localStorage.getItem(LOGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SmartAlertTriggerLog[]) : [];
  } catch {
    return [];
  }
}

function loadCooldownMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(COOLDOWN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function saveCooldownMap(map: Record<string, number>): void {
  try {
    localStorage.setItem(COOLDOWN_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function canTriggerAlertWithCooldown(
  ruleId: string,
  ticker: string,
  cooldownMinutes: number
): boolean {
  const map = loadCooldownMap();
  const key = `${ruleId}::${ticker.toUpperCase()}`;
  const lastTs = map[key] ?? 0;
  const elapsedMs = Date.now() - lastTs;
  return elapsedMs >= Math.max(1, cooldownMinutes) * 60_000;
}

export function recordAlertTrigger(
  rule: SmartAlertRule,
  ticker: string,
  message: string,
  telegramSent: boolean
): SmartAlertTriggerLog[] {
  const map = loadCooldownMap();
  map[`${rule.id}::${ticker.toUpperCase()}`] = Date.now();
  saveCooldownMap(map);

  const logs = loadSmartAlertLogs();
  const entry: SmartAlertTriggerLog = {
    id: `al_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ruleId: rule.id,
    ticker: ticker.toUpperCase(),
    message,
    triggeredAt: new Date().toISOString(),
    telegramSent,
  };
  const next = [entry, ...logs].slice(0, 100);
  try {
    localStorage.setItem(LOGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}
