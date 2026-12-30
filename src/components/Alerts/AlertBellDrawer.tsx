import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  Bell,
  BellRing,
  CheckCheck,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useSubscription } from '../../hooks/useSubscription';
import { authFetch } from '../../lib/authFetch';

type SectionId =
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

type AlertSeverity = 'INFO' | 'SIGNAL' | 'TRADE' | 'CRITICAL';

type AlertRuleCondition =
  | 'PRICE_ABOVE'
  | 'PRICE_BELOW'
  | 'ORB_STARS_GTE'
  | 'MACD_SCORE_ABS_GTE'
  | 'IVP_GTE'
  | 'VRP_GTE'
  | 'DAILY_LOSS_PCT_GTE';

type DrawerTab = 'FEED' | 'STATUS' | 'RULES' | 'SETTINGS';

interface AlertSectionConfig {
  enabled: boolean;
  telegram: boolean;
  inApp: boolean;
  cooldownMinutes: number;
  label: string;
}

interface AlertQuietHoursConfig {
  enabled: boolean;
  startIst: string;
  endIst: string;
}

interface ServerAlertRule {
  id: string;
  ticker: string;
  condition: AlertRuleCondition;
  threshold: number;
  cooldownMinutes: number;
  sendTelegram: boolean;
  enabled: boolean;
  note?: string;
  createdAtIso: string;
  lastTriggeredAtIso: string | null;
}

interface AlertItem {
  id: string;
  tsIso: string;
  tsMs: number;
  section: SectionId;
  severity: AlertSeverity;
  title: string;
  body: string;
  ticker: string | null;
  read: boolean;
  telegramSent: boolean;
}

interface FeedPayload {
  ok: true;
  unreadCount: number;
  criticalUnread: number;
  totalCount: number;
  rulesCount: number;
  countsTodayBySection?: Partial<Record<SectionId, number>>;
  config: Record<SectionId, AlertSectionConfig>;
  quietHours: AlertQuietHoursConfig;
  items: AlertItem[];
}

interface HealthPayload {
  ok: true;
  serverTimeIso: string;
  lastScanAtIso: string | null;
  lastScanSummary: {
    macdAlerts: number;
    thetaAlerts: number;
    edgeOrbAlerts: number;
    rulesTriggered: number;
    elapsedMs: number;
  } | null;
  unreadCount: number;
  criticalUnread: number;
  rulesCount: number;
  quietHours: AlertQuietHoursConfig;
  countsTodayBySection: Partial<Record<SectionId, number>>;
  autopilots: {
    primary: {
      label: string;
      mode: string;
      killSwitchActive: boolean;
      openPositions: number;
      dailyRealizedPnlPct: number;
      lastTickAtIso: string | null;
      lastBarKey: string | null;
      todayAlerts: number;
    };
    orbSleeve: {
      label: string;
      mode: string;
      openPositions: number;
      closedCount: number;
      lastTickAtIso: string | null;
      lastBarKey: string | null;
      todayAlerts: number;
    };
    expiryAlpha: {
      label: string;
      mode: string;
      openPositions: number;
      closedCount: number;
      netEquivPts: number;
      winRatePct: number;
      todayAlerts: number;
    };
  };
  brokerWs: {
    upstox: { connected: boolean; lastTickAtMs: number | null };
    fyers: { connected: boolean; lastTickAtMs: number | null };
  };
}

const FILTER_TABS = [
  { id: 'ALL', label: 'All' },
  { id: 'AUTOPILOTS', label: 'Auto-Pilots' },
  { id: 'EDGE_DESK_ORB', label: 'Edge/ORB' },
  { id: 'MACD_SUITE5', label: 'MACD 5' },
  { id: 'THETA_DESK', label: 'Theta' },
  { id: 'MARKET_INTEL', label: 'Intel' },
  { id: 'PORTFOLIO_RISK', label: 'Risk' },
  { id: 'SYSTEM_HEALTH', label: 'System' },
  { id: 'ADMIN_BILLING', label: 'Admin' },
] as const;

const SECTION_SHORT: Record<SectionId, string> = {
  AUTOPILOT_PRIMARY: 'Auto-Pilot',
  AUTOPILOT_ORB_SLEEVE: 'ORB Sleeve',
  AUTOPILOT_EXPIRY_ALPHA: 'Expiry α',
  EDGE_DESK_ORB: 'Edge ORB✓',
  MACD_SUITE5: 'MACD 5',
  THETA_DESK: 'Theta',
  MARKET_INTEL: 'Intel',
  PORTFOLIO_RISK: 'Risk/Rule',
  SYSTEM_HEALTH: 'System',
  ADMIN_BILLING: 'Admin',
};

const SEV_STYLE: Record<AlertSeverity, string> = {
  CRITICAL: 'bg-nv-negative/15 text-nv-negative border-nv-negative/40',
  TRADE: 'bg-nv-positive/15 text-nv-positive border-nv-positive/40',
  SIGNAL: 'bg-nv-info/15 text-nv-info border-nv-info/40',
  INFO: 'bg-nv-surface-2 text-nv-ink-muted border-nv-border',
};

const RULE_CONDITION_LABELS: Record<AlertRuleCondition, string> = {
  PRICE_ABOVE: 'Price ≥ (₹)',
  PRICE_BELOW: 'Price ≤ (₹)',
  ORB_STARS_GTE: 'ORB✓ Stars ≥',
  MACD_SCORE_ABS_GTE: '|MACD Score| ≥ (max 28)',
  IVP_GTE: 'Theta IVP ≥ (%)',
  VRP_GTE: 'Theta VRP ≥ (%)',
  DAILY_LOSS_PCT_GTE: 'Daily Drawdown ≥ (%)',
};

const DESKTOP_PUSH_KEY = 'vectoredge_alerts_desktop_push';

function fmtIst(isoOrMs: string | number | null | undefined): string {
  if (isoOrMs === null || isoOrMs === undefined || isoOrMs === '') return '—';
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ms)) return '—';
  const ist = new Date(ms + 5.5 * 3600_000);
  const nowIst = new Date(Date.now() + 5.5 * 3600_000);
  const hhmm = `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')} IST`;
  const day = ist.toISOString().slice(0, 10);
  if (day === nowIst.toISOString().slice(0, 10)) return hhmm;
  return `${day.slice(5)} ${hhmm}`;
}

function fmtAgo(ms: number | null | undefined): string {
  if (!ms) return 'No ticks yet';
  const sec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.round(min / 60)}h ago`;
}

export interface AlertBellDrawerProps {
  onBeforeOpen?: () => void;
}

export const AlertBellDrawer: React.FC<AlertBellDrawerProps> = ({ onBeforeOpen }) => {
  const { isOwner } = useSubscription();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<DrawerTab>('FEED');
  const [filter, setFilter] = useState<string>('ALL');
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [feed, setFeed] = useState<FeedPayload | null>(null);
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [rules, setRules] = useState<ServerAlertRule[]>([]);
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [toasts, setToasts] = useState<AlertItem[]>([]);
  const [cooldownDrafts, setCooldownDrafts] = useState<Record<string, string>>({});
  const [desktopPushEnabled, setDesktopPushEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(DESKTOP_PUSH_KEY) === '1';
    } catch {
      return false;
    }
  });

  // Rule form state
  const [newRuleTicker, setNewRuleTicker] = useState('*');
  const [newRuleCondition, setNewRuleCondition] = useState<AlertRuleCondition>('ORB_STARS_GTE');
  const [newRuleThreshold, setNewRuleThreshold] = useState('6');
  const [newRuleCooldown, setNewRuleCooldown] = useState('30');
  const [newRuleTelegram, setNewRuleTelegram] = useState(true);
  const [newRuleNote, setNewRuleNote] = useState('');

  const lastSeenTsMsRef = useRef<number | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const desktopPushRef = useRef(desktopPushEnabled);
  desktopPushRef.current = desktopPushEnabled;

  const showBanner = (kind: 'ok' | 'err', text: string) => {
    setBannerMsg({ kind, text });
    window.setTimeout(() => {
      setBannerMsg((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const pushToastsAndDesktop = useCallback((fresh: AlertItem[]) => {
    const notable = fresh.filter((i) => i.severity === 'CRITICAL' || i.severity === 'TRADE' || i.severity === 'SIGNAL');
    if (notable.length === 0) return;
    if (!openRef.current) {
      setToasts((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const merged = [...notable.filter((n) => !seen.has(n.id)), ...prev].slice(0, 3);
        return merged;
      });
      for (const item of notable.slice(0, 3)) {
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((x) => x.id !== item.id));
        }, 7000);
      }
    }
    if (
      desktopPushRef.current &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      window.Notification.permission === 'granted'
    ) {
      const top = notable.find((n) => n.severity === 'CRITICAL' || n.severity === 'TRADE');
      if (top) {
        try {
          new window.Notification(top.title, {
            body: top.body.slice(0, 160),
            tag: top.id,
          });
        } catch {
          // ignore notification API errors
        }
      }
    }
  }, []);

  const fetchFeed = useCallback(async () => {
    if (document.hidden && !openRef.current) return;
    try {
      const params = new URLSearchParams({
        section: filter,
        severity: severityFilter,
        unreadOnly: unreadOnly ? 'true' : 'false',
        limit: '80',
      });
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      const res = await authFetch(`/api/alerts/feed?${params.toString()}`);
      const json = await res.json();
      if (res.ok && json.ok) {
        const payload = json as FeedPayload;
        setFeed(payload);
        // Track newest alert across ALL sections cleanly via separate delta ping only after watermark initialized
        const maxTs = payload.items.reduce((m, it) => (it.tsMs > m ? it.tsMs : m), 0);
        if (lastSeenTsMsRef.current === null) {
          lastSeenTsMsRef.current = maxTs > 0 ? maxTs : Date.now();
        } else if (filter === 'ALL' && severityFilter === 'ALL' && !searchQuery.trim() && maxTs > lastSeenTsMsRef.current) {
          const fresh = payload.items.filter((i) => i.tsMs > lastSeenTsMsRef.current!);
          lastSeenTsMsRef.current = maxTs;
          pushToastsAndDesktop(fresh);
        }
      }
    } catch {
      // silent retry on next poll
    }
  }, [filter, severityFilter, unreadOnly, searchQuery, pushToastsAndDesktop]);

  const pollDeltaForToasts = useCallback(async () => {
    if (document.hidden || lastSeenTsMsRef.current === null) return;
    try {
      const since = lastSeenTsMsRef.current;
      const res = await authFetch(`/api/alerts/feed?section=ALL&sinceTsMs=${since}&limit=10`);
      const json = await res.json();
      if (res.ok && json.ok) {
        const items = (json as FeedPayload).items ?? [];
        if (items.length > 0) {
          const maxTs = items.reduce((m, it) => (it.tsMs > m ? it.tsMs : m), since);
          lastSeenTsMsRef.current = maxTs;
          pushToastsAndDesktop(items);
        }
      }
    } catch {
      // silent retry
    }
  }, [pushToastsAndDesktop]);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await authFetch('/api/alerts/health');
      const json = await res.json();
      if (res.ok && json.ok) setHealth(json as HealthPayload);
    } catch {
      // ignore
    }
  }, []);

  const fetchRules = useCallback(async () => {
    try {
      const res = await authFetch('/api/alerts/rules');
      const json = await res.json();
      if (res.ok && json.ok && Array.isArray(json.rules)) {
        setRules(json.rules as ServerAlertRule[]);
      }
    } catch {
      // ignore
    }
  }, []);

  // Poll feed + toast deltas every 20s
  useEffect(() => {
    void fetchFeed();
    const id = window.setInterval(() => {
      void fetchFeed();
      if (filter !== 'ALL' || severityFilter !== 'ALL' || searchQuery.trim()) {
        void pollDeltaForToasts();
      }
    }, 20_000);
    return () => window.clearInterval(id);
  }, [fetchFeed, pollDeltaForToasts, filter, severityFilter, searchQuery]);

  // Fetch health & rules when drawer opens or tab switches
  useEffect(() => {
    if (!open) return;
    if (tab === 'STATUS') void fetchHealth();
    if (tab === 'RULES') void fetchRules();
  }, [open, tab, fetchHealth, fetchRules]);

  // Sync cooldown drafts from feed config
  useEffect(() => {
    if (!feed?.config) return;
    setCooldownDrafts((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(feed.config) as SectionId[]) {
        if (next[k] === undefined) next[k] = String(feed.config[k].cooldownMinutes);
      }
      return next;
    });
  }, [feed?.config]);

  // External open event (e.g. from AlertRulesModal -> Server-Side Rules)
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: DrawerTab }>).detail;
      onBeforeOpen?.();
      if (detail?.tab) setTab(detail.tab);
      setOpen(true);
    };
    window.addEventListener('vectoredge:open-alerts-hub', handler as EventListener);
    return () => window.removeEventListener('vectoredge:open-alerts-hub', handler as EventListener);
  }, [onBeforeOpen]);

  // Escape key & body scroll lock when drawer open
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleOpen = () => {
    onBeforeOpen?.();
    setOpen(true);
    void fetchFeed();
    void fetchHealth();
  };

  const handleMarkRead = async (ids: string[] | 'ALL') => {
    try {
      await authFetch('/api/alerts/mark-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      void fetchFeed();
    } catch {
      showBanner('err', 'Failed to mark alerts read');
    }
  };

  const handleClear = async () => {
    try {
      await authFetch('/api/alerts/clear', { method: 'DELETE' });
      showBanner('ok', 'Alert history cleared');
      void fetchFeed();
    } catch {
      showBanner('err', 'Failed to clear history');
    }
  };

  const handleScanNow = async () => {
    setScanning(true);
    try {
      const res = await authFetch('/api/alerts/scan-now', { method: 'POST' });
      const json = await res.json();
      if (res.ok && json.ok) {
        const total =
          (json.macdAlerts ?? 0) + (json.thetaAlerts ?? 0) + (json.edgeOrbAlerts ?? 0) + (json.rulesTriggered ?? 0);
        showBanner(
          'ok',
          json.skipped
            ? 'Scan already running…'
            : `Scanned in ${json.elapsedMs}ms · ${total} new alert(s) (MACD ${json.macdAlerts}, Theta ${json.thetaAlerts}, ORB ${json.edgeOrbAlerts}, Rules ${json.rulesTriggered})`,
        );
        void fetchFeed();
        void fetchHealth();
      } else {
        showBanner('err', json.error || 'Owner access required to trigger scan');
      }
    } catch {
      showBanner('err', 'Scan request failed');
    } finally {
      setScanning(false);
    }
  };

  const handleConfigPatch = async (
    sectionPatch: Partial<Record<SectionId, Partial<AlertSectionConfig>>>,
    quietHoursPatch?: Partial<AlertQuietHoursConfig>,
  ) => {
    setSaving(true);
    try {
      const res = await authFetch('/api/alerts/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(Object.keys(sectionPatch).length > 0 ? { config: sectionPatch } : {}),
          ...(quietHoursPatch ? { quietHours: quietHoursPatch } : {}),
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        showBanner('err', j.error || 'Failed to save config');
      }
      await fetchFeed();
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (section: SectionId) => {
    try {
      const res = await authFetch('/api/alerts/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ section, severity: section.startsWith('AUTOPILOT') ? 'TRADE' : 'INFO' }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        showBanner('ok', `Test alert sent for ${SECTION_SHORT[section]} (Bell + Telegram)!`);
        void fetchFeed();
      } else {
        showBanner('err', json.error || 'Test alert failed');
      }
    } catch {
      showBanner('err', 'Error sending test alert');
    }
  };

  const handleEnableDesktopPush = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      showBanner('err', 'Browser does not support desktop notifications.');
      return;
    }
    if (desktopPushEnabled) {
      setDesktopPushEnabled(false);
      try {
        window.localStorage.setItem(DESKTOP_PUSH_KEY, '0');
      } catch {
        // ignore
      }
      showBanner('ok', 'Desktop push alerts disabled.');
      return;
    }
    let perm = window.Notification.permission;
    if (perm === 'default') {
      perm = await window.Notification.requestPermission();
    }
    if (perm === 'granted') {
      setDesktopPushEnabled(true);
      try {
        window.localStorage.setItem(DESKTOP_PUSH_KEY, '1');
      } catch {
        // ignore
      }
      showBanner('ok', 'Desktop alerts enabled for CRITICAL & TRADE events!');
    } else {
      showBanner('err', 'Notification permission denied in browser settings.');
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/alerts/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticker: newRuleTicker.trim().toUpperCase() || '*',
          condition: newRuleCondition,
          threshold: Number(newRuleThreshold),
          cooldownMinutes: Number(newRuleCooldown) || 30,
          sendTelegram: newRuleTelegram,
          note: newRuleNote.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setRules(json.rules ?? []);
        setNewRuleNote('');
        showBanner('ok', 'Server-side alert rule added (runs even with browser closed).');
        void fetchFeed();
      } else {
        showBanner('err', json.error || 'Could not create rule');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRule = async (rule: ServerAlertRule) => {
    const res = await authFetch(`/api/alerts/rules/${encodeURIComponent(rule.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !rule.enabled }),
    });
    const json = await res.json();
    if (res.ok && json.ok) setRules(json.rules ?? []);
  };

  const handleDeleteRule = async (id: string) => {
    const res = await authFetch(`/api/alerts/rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const json = await res.json();
    if (res.ok && json.ok) {
      setRules(json.rules ?? []);
      void fetchFeed();
    }
  };

  const unread = feed?.unreadCount ?? 0;
  const critical = feed?.criticalUnread ?? 0;
  const countsToday = feed?.countsTodayBySection ?? {};

  const getTabTodayCount = (id: string): number => {
    if (id === 'ALL') return Object.values(countsToday).reduce((s, n) => s + (n ?? 0), 0);
    if (id === 'AUTOPILOTS') {
      return (
        (countsToday.AUTOPILOT_PRIMARY ?? 0) +
        (countsToday.AUTOPILOT_ORB_SLEEVE ?? 0) +
        (countsToday.AUTOPILOT_EXPIRY_ALPHA ?? 0)
      );
    }
    return countsToday[id as SectionId] ?? 0;
  };

  const drawerPortal =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[90] flex justify-end bg-black/50 backdrop-blur-[2px]"
            onClick={() => setOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-label="Unified Alerts Hub"
            data-testid="alerts-hub-drawer"
          >
            <div
              className={`w-full ${expanded ? 'sm:max-w-4xl' : 'sm:max-w-lg'} h-full bg-nv-surface backdrop-blur-xl border-l border-nv-border shadow-2xl flex flex-col text-xs text-nv-ink transition-all duration-200`}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Top Header */}
              <div className="px-4 py-3 border-b border-nv-border bg-nv-chrome flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-nv-primary/15 border border-nv-primary/30 flex items-center justify-center shrink-0">
                    <Bell className="w-4 h-4 text-nv-accent" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-nv-ink truncate">Alerts Hub</span>
                      {unread > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-nv-primary/15 text-nv-accent border border-nv-primary/30 text-[10px] font-semibold num">
                          {unread} unread
                        </span>
                      )}
                    </div>
                    <div className="text-[10.5px] text-nv-ink-muted truncate">
                      All 10 sections · Auto-Pilots, Edge/ORB, MACD 5, Theta, Intel &amp; WS
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => void handleScanNow()}
                      disabled={scanning}
                      title="Run zero-API local scan across MACD 5, Theta, Edge ORB & Custom Rules"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 text-[11px] font-medium cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 text-nv-accent ${scanning ? 'animate-spin' : ''}`} />
                      <span className="hidden sm:inline">{scanning ? 'Scanning' : 'Scan Now'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setExpanded((v) => !v)}
                    title={expanded ? 'Compact drawer' : 'Expand command view'}
                    className="hidden sm:inline-flex p-1.5 rounded-md border border-nv-border text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
                  >
                    {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="Close Alerts Hub"
                    className="p-1.5 rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* 4 Navigation Tabs */}
              <div className="px-3 pt-2 border-b border-nv-border bg-nv-surface-2/60 flex items-center gap-1 shrink-0">
                {(
                  [
                    { id: 'FEED', label: 'Live Feed', icon: Bell, badge: unread > 0 ? unread : null },
                    { id: 'STATUS', label: 'Status', icon: Activity, badge: null },
                    { id: 'RULES', label: 'Rules', icon: ShieldAlert, badge: (feed?.rulesCount ?? rules.length) || null },
                    { id: 'SETTINGS', label: 'Settings', icon: Settings, badge: null },
                  ] as const
                ).map((t) => {
                  const Icon = t.icon;
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      data-testid={`alerts-tab-${t.id.toLowerCase()}`}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 text-[11.5px] font-semibold border-b-2 transition-colors cursor-pointer ${
                        active
                          ? 'border-nv-primary text-nv-ink'
                          : 'border-transparent text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 ${active ? 'text-nv-accent' : ''}`} />
                      <span>{t.label}</span>
                      {t.badge !== null && t.badge > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-nv-surface border border-nv-border text-[9.5px] font-mono text-nv-ink-2">
                          {t.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Status Banner */}
              {bannerMsg && (
                <div
                  className={`mx-3 mt-2 px-3 py-1.5 rounded-lg border text-[11px] font-medium shrink-0 ${
                    bannerMsg.kind === 'ok'
                      ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                      : 'bg-nv-negative/15 text-nv-negative border-nv-negative/40'
                  }`}
                >
                  {bannerMsg.text}
                </div>
              )}

              {/* TAB 1: LIVE FEED */}
              {tab === 'FEED' && (
                <>
                  <div className="px-3 py-2 border-b border-nv-border space-y-2 shrink-0 bg-nv-surface">
                    {/* Section Pills */}
                    <div className="flex flex-wrap gap-1">
                      {FILTER_TABS.map((t) => {
                        const cnt = getTabTodayCount(t.id);
                        const active = filter === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setFilter(t.id)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] font-medium border transition-colors cursor-pointer ${
                              active
                                ? 'bg-nv-primary text-nv-on-primary border-nv-primary'
                                : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:bg-nv-surface-hover'
                            }`}
                          >
                            <span>{t.label}</span>
                            {cnt > 0 && (
                              <span
                                className={`text-[9.5px] font-mono ${
                                  active ? 'opacity-90' : 'text-nv-ink-muted'
                                }`}
                              >
                                {cnt}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {/* Search + Severity + Quick Actions */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div className="relative flex-1 min-w-[140px]">
                        <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Filter ticker or text..."
                          className="w-full pl-7 pr-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-[11px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                        />
                      </div>
                      <select
                        value={severityFilter}
                        onChange={(e) => setSeverityFilter(e.target.value)}
                        aria-label="Severity filter"
                        className="px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-[11px] text-nv-ink"
                      >
                        <option value="ALL">All Sev</option>
                        <option value="CRITICAL">Critical</option>
                        <option value="TRADE">Trade</option>
                        <option value="SIGNAL">Signal</option>
                        <option value="INFO">Info</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => setUnreadOnly((v) => !v)}
                        className={`px-2 py-1 rounded-md border text-[10.5px] font-medium cursor-pointer ${
                          unreadOnly
                            ? 'bg-nv-primary/15 text-nv-accent border-nv-primary/40'
                            : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                        }`}
                      >
                        Unread
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleMarkRead('ALL')}
                        title="Mark all read"
                        className="p-1.5 rounded-md border border-nv-border text-nv-positive hover:bg-nv-positive/15 cursor-pointer"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                      </button>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => void handleClear()}
                          title="Clear history"
                          className="p-1.5 rounded-md border border-nv-border text-nv-negative hover:bg-nv-negative/15 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto divide-y divide-nv-border/70">
                    {(feed?.items ?? []).length === 0 ? (
                      <div className="p-8 text-center text-nv-ink-muted space-y-2">
                        <BellRing className="w-7 h-7 mx-auto opacity-40" />
                        <div className="font-medium text-nv-ink-2">No alerts match this filter</div>
                        <div className="text-[11px]">
                          Auto-Pilots, Edge Desk ORB✓, MACD Suite 5, Theta Desk, Market Intel &amp; Broker WS events appear here in real time.
                        </div>
                      </div>
                    ) : (
                      (feed?.items ?? []).map((item) => (
                        <div
                          key={item.id}
                          onClick={() => {
                            if (!item.read) void handleMarkRead([item.id]);
                          }}
                          className={`px-4 py-3 space-y-1 transition-colors ${
                            item.read
                              ? 'opacity-75 hover:opacity-100 hover:bg-nv-surface-hover/50'
                              : 'bg-nv-primary/[0.06] hover:bg-nv-primary/[0.10] cursor-pointer border-l-2 border-l-nv-primary'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded border ${SEV_STYLE[item.severity]}`}
                              >
                                {item.severity}
                              </span>
                              <span className="px-1.5 py-0.5 text-[9.5px] font-medium rounded bg-nv-surface-2 text-nv-ink-2 border border-nv-border">
                                {SECTION_SHORT[item.section] ?? item.section}
                              </span>
                              {item.ticker && (
                                <span className="px-1.5 py-0.5 text-[9.5px] font-mono font-semibold rounded bg-nv-canvas text-nv-ink border border-nv-border">
                                  {item.ticker}
                                </span>
                              )}
                              {item.telegramSent && (
                                <span
                                  title="Delivered to Owner Telegram"
                                  className="text-[9px] font-mono font-semibold text-nv-accent"
                                >
                                  TG
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-nv-ink-muted font-mono">
                              {fmtIst(item.tsIso)}
                            </span>
                          </div>
                          <div className="font-semibold text-nv-ink text-[12px]">{item.title}</div>
                          <div className="text-[11px] text-nv-ink-muted whitespace-pre-line leading-relaxed">
                            {item.body}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}

              {/* TAB 2: STATUS (LIVE HEARTBEAT) */}
              {tab === 'STATUS' && (
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-bold text-nv-ink text-[13px]">Live System Heartbeat</div>
                      <div className="text-[11px] text-nv-ink-muted">
                        Last monitor scan: {fmtIst(health?.lastScanAtIso)}
                        {health?.lastScanSummary
                          ? ` (${health.lastScanSummary.elapsedMs}ms)`
                          : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void fetchHealth()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 text-[11px] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" /> Refresh
                    </button>
                  </div>

                  {/* 3 Auto-Pilots */}
                  {health && (
                    <div className={`grid gap-2.5 ${expanded ? 'sm:grid-cols-3' : 'grid-cols-1'}`}>
                      {/* Primary */}
                      <div className="rounded-xl border border-nv-border bg-nv-canvas p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-nv-ink">{health.autopilots.primary.label}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold border ${
                              health.autopilots.primary.killSwitchActive
                                ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/40'
                                : health.autopilots.primary.mode !== 'OFF'
                                  ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                                  : 'bg-nv-surface-2 text-nv-ink-muted border-nv-border'
                            }`}
                          >
                            {health.autopilots.primary.killSwitchActive
                              ? 'KILL'
                              : health.autopilots.primary.mode}
                          </span>
                        </div>
                        <div className="text-[11px] text-nv-ink-muted flex justify-between">
                          <span>Open Pos: <strong className="text-nv-ink num">{health.autopilots.primary.openPositions}</strong></span>
                          <span>Today P&amp;L: <strong className={`num ${health.autopilots.primary.dailyRealizedPnlPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>{health.autopilots.primary.dailyRealizedPnlPct >= 0 ? '+' : ''}{health.autopilots.primary.dailyRealizedPnlPct.toFixed(2)}%</strong></span>
                        </div>
                        <div className="text-[10.5px] text-nv-ink-subtle font-mono flex justify-between">
                          <span>Tick: {fmtIst(health.autopilots.primary.lastTickAtIso)}</span>
                          <span>Alerts: {health.autopilots.primary.todayAlerts}</span>
                        </div>
                      </div>

                      {/* 15m ORB Sleeve */}
                      <div className="rounded-xl border border-nv-border bg-nv-canvas p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-nv-ink">{health.autopilots.orbSleeve.label}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold border ${
                              health.autopilots.orbSleeve.mode !== 'OFF'
                                ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                                : 'bg-nv-surface-2 text-nv-ink-muted border-nv-border'
                            }`}
                          >
                            {health.autopilots.orbSleeve.mode}
                          </span>
                        </div>
                        <div className="text-[11px] text-nv-ink-muted flex justify-between">
                          <span>Open Pos: <strong className="text-nv-ink num">{health.autopilots.orbSleeve.openPositions}</strong></span>
                          <span>Closed: <strong className="text-nv-ink num">{health.autopilots.orbSleeve.closedCount}</strong></span>
                        </div>
                        <div className="text-[10.5px] text-nv-ink-subtle font-mono flex justify-between">
                          <span>Tick: {fmtIst(health.autopilots.orbSleeve.lastTickAtIso)}</span>
                          <span>Alerts: {health.autopilots.orbSleeve.todayAlerts}</span>
                        </div>
                      </div>

                      {/* Expiry Alpha */}
                      <div className="rounded-xl border border-nv-border bg-nv-canvas p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-nv-ink">{health.autopilots.expiryAlpha.label}</span>
                          <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold border bg-nv-positive/15 text-nv-positive border-nv-positive/40">
                            {health.autopilots.expiryAlpha.mode}
                          </span>
                        </div>
                        <div className="text-[11px] text-nv-ink-muted flex justify-between">
                          <span>Open: <strong className="text-nv-ink num">{health.autopilots.expiryAlpha.openPositions}</strong> · Closed: <strong className="text-nv-ink num">{health.autopilots.expiryAlpha.closedCount}</strong></span>
                          <span>Net: <strong className={`num ${health.autopilots.expiryAlpha.netEquivPts >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>{health.autopilots.expiryAlpha.netEquivPts >= 0 ? '+' : ''}{health.autopilots.expiryAlpha.netEquivPts} eq</strong></span>
                        </div>
                        <div className="text-[10.5px] text-nv-ink-subtle font-mono flex justify-between">
                          <span>Win Rate: {health.autopilots.expiryAlpha.winRatePct}%</span>
                          <span>Alerts: {health.autopilots.expiryAlpha.todayAlerts}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Broker WebSocket Feeds */}
                  {health && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-nv-ink-muted">
                        Broker WebSocket Feeds
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        {(['upstox', 'fyers'] as const).map((brk) => {
                          const st = health.brokerWs[brk];
                          return (
                            <div
                              key={brk}
                              className="rounded-xl border border-nv-border bg-nv-canvas p-3 flex items-center justify-between"
                            >
                              <div>
                                <div className="font-bold text-nv-ink capitalize">{brk} WS</div>
                                <div className="text-[10.5px] text-nv-ink-muted font-mono">
                                  {fmtAgo(st.lastTickAtMs)}
                                </div>
                              </div>
                              <div
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                  st.connected
                                    ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                                    : 'bg-nv-surface-2 text-nv-ink-muted border-nv-border'
                                }`}
                              >
                                {st.connected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                                {st.connected ? 'LIVE' : 'STANDBY'}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Today's Alerts by Section */}
                  {feed && (
                    <div className="space-y-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-nv-ink-muted">
                        Today&apos;s Alerts Across All 10 Sections
                      </div>
                      <div className={`grid gap-1.5 ${expanded ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-2'}`}>
                        {(Object.keys(feed.config) as SectionId[]).map((key) => (
                          <div
                            key={key}
                            className="rounded-lg border border-nv-border bg-nv-canvas px-2.5 py-2 flex items-center justify-between"
                          >
                            <span className="text-[10.5px] text-nv-ink-2 truncate">{SECTION_SHORT[key]}</span>
                            <span className="font-mono font-bold text-nv-ink num">
                              {countsToday[key] ?? 0}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: SERVER-SIDE CUSTOM RULES */}
              {tab === 'RULES' && (
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  <div>
                    <div className="font-bold text-nv-ink text-[13px]">Server-Side Alert Rules</div>
                    <div className="text-[11px] text-nv-ink-muted">
                      Evaluated every 15 minutes inside the server monitor (works even when the browser is closed).
                    </div>
                  </div>

                  {isOwner ? (
                    <form
                      onSubmit={handleCreateRule}
                      className="rounded-xl border border-nv-border bg-nv-canvas p-3 space-y-2.5"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                            Ticker (* = any)
                          </label>
                          <input
                            type="text"
                            value={newRuleTicker}
                            onChange={(e) => setNewRuleTicker(e.target.value)}
                            placeholder="RELIANCE or *"
                            className="w-full rounded-md border border-nv-border bg-nv-surface px-2 py-1.5 text-[11px] text-nv-ink"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                            Condition
                          </label>
                          <select
                            value={newRuleCondition}
                            onChange={(e) => setNewRuleCondition(e.target.value as AlertRuleCondition)}
                            className="w-full rounded-md border border-nv-border bg-nv-surface px-2 py-1.5 text-[11px] text-nv-ink"
                          >
                            {(Object.keys(RULE_CONDITION_LABELS) as AlertRuleCondition[]).map((c) => (
                              <option key={c} value={c}>
                                {RULE_CONDITION_LABELS[c]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                        <div>
                          <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                            Threshold
                          </label>
                          <input
                            type="number"
                            step="any"
                            required
                            value={newRuleThreshold}
                            onChange={(e) => setNewRuleThreshold(e.target.value)}
                            className="w-full rounded-md border border-nv-border bg-nv-surface px-2 py-1.5 text-[11px] text-nv-ink"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                            Cooldown (min)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={1440}
                            value={newRuleCooldown}
                            onChange={(e) => setNewRuleCooldown(e.target.value)}
                            className="w-full rounded-md border border-nv-border bg-nv-surface px-2 py-1.5 text-[11px] text-nv-ink"
                          />
                        </div>
                        <div className="col-span-2">
                          <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                            Note (optional)
                          </label>
                          <input
                            type="text"
                            value={newRuleNote}
                            onChange={(e) => setNewRuleNote(e.target.value)}
                            placeholder="e.g. Breakout watch"
                            className="w-full rounded-md border border-nv-border bg-nv-surface px-2 py-1.5 text-[11px] text-nv-ink"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-nv-ink-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={newRuleTelegram}
                            onChange={(e) => setNewRuleTelegram(e.target.checked)}
                          />
                          Send to Owner Telegram
                        </label>
                        <button
                          type="submit"
                          disabled={saving}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary font-semibold text-[11px] cursor-pointer disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add Rule
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="rounded-xl border border-nv-border bg-nv-canvas p-3 text-[11px] text-nv-ink-muted">
                      Sign in as Owner to add, pause, or delete server-side alert rules.
                    </div>
                  )}

                  <div className="space-y-2">
                    {rules.length === 0 ? (
                      <div className="p-6 text-center rounded-xl border border-dashed border-nv-border text-nv-ink-muted text-[11px]">
                        No server-side rules yet. Add one for price breaks, 6★ ORB✓ surges, |MACD| extremes, IVP/VRP, or daily drawdown.
                      </div>
                    ) : (
                      rules.map((r) => (
                        <div
                          key={r.id}
                          className="rounded-xl border border-nv-border bg-nv-canvas px-3 py-2.5 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-nv-ink text-[11.5px] truncate">
                              {r.ticker === '*' ? 'ANY SYMBOL' : r.ticker} ·{' '}
                              <span className="text-nv-accent">{RULE_CONDITION_LABELS[r.condition]}</span>{' '}
                              <span className="font-mono">{r.threshold}</span>
                            </div>
                            <div className="text-[10.5px] text-nv-ink-muted">
                              CD: {r.cooldownMinutes}m · {r.sendTelegram ? 'Bell + TG' : 'Bell Only'} · Last:{' '}
                              {fmtIst(r.lastTriggeredAtIso)}
                              {r.note ? ` · ${r.note}` : ''}
                            </div>
                          </div>
                          {isOwner && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handleToggleRule(r)}
                                className={`px-2 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${
                                  r.enabled
                                    ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                                    : 'bg-nv-surface-2 text-nv-ink-muted border-nv-border'
                                }`}
                              >
                                {r.enabled ? 'ON' : 'OFF'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteRule(r.id)}
                                className="p-1 rounded text-nv-negative hover:bg-nv-negative/15 cursor-pointer"
                                title="Delete rule"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* TAB 4: SETTINGS */}
              {tab === 'SETTINGS' && (
                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  {/* Quiet Hours & Desktop Push */}
                  <div className={`grid gap-2.5 ${expanded ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
                    {feed && (
                      <div className="rounded-xl border border-nv-border bg-nv-canvas p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 font-bold text-nv-ink">
                            <Moon className="w-3.5 h-3.5 text-nv-accent" />
                            Quiet Hours (IST)
                          </span>
                          <label className="inline-flex items-center gap-1 text-[11px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={feed.quietHours.enabled}
                              disabled={!isOwner}
                              onChange={(e) =>
                                void handleConfigPatch({}, { enabled: e.target.checked })
                              }
                            />
                            ON
                          </label>
                        </div>
                        <div className="flex items-center gap-2 text-[11px]">
                          <input
                            type="time"
                            value={feed.quietHours.startIst}
                            disabled={!isOwner}
                            onChange={(e) =>
                              void handleConfigPatch({}, { startIst: e.target.value })
                            }
                            className="rounded border border-nv-border bg-nv-surface px-2 py-1 text-nv-ink font-mono"
                          />
                          <span className="text-nv-ink-muted">to</span>
                          <input
                            type="time"
                            value={feed.quietHours.endIst}
                            disabled={!isOwner}
                            onChange={(e) =>
                              void handleConfigPatch({}, { endIst: e.target.value })
                            }
                            className="rounded border border-nv-border bg-nv-surface px-2 py-1 text-nv-ink font-mono"
                          />
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle">
                          Auto-Pilots &amp; CRITICAL alerts always bypass quiet hours.
                        </div>
                      </div>
                    )}

                    <div className="rounded-xl border border-nv-border bg-nv-canvas p-3 space-y-2 flex flex-col justify-between">
                      <div>
                        <div className="font-bold text-nv-ink inline-flex items-center gap-1.5">
                          <BellRing className="w-3.5 h-3.5 text-nv-accent" />
                          Browser Desktop Push
                        </div>
                        <div className="text-[10.5px] text-nv-ink-muted mt-0.5">
                          Opt-in native OS popups for CRITICAL &amp; TRADE alerts even when this tab is in the background.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleEnableDesktopPush()}
                        className={`self-start px-3 py-1.5 rounded-md border text-[11px] font-semibold cursor-pointer ${
                          desktopPushEnabled
                            ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                            : 'bg-nv-primary text-nv-on-primary border-nv-primary hover:bg-nv-primary-hover'
                        }`}
                      >
                        {desktopPushEnabled ? 'Desktop Alerts: ON' : 'Enable Desktop Alerts'}
                      </button>
                    </div>
                  </div>

                  {/* Per-Section Matrix */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-nv-ink">All 10 Section Controls</span>
                      {saving && (
                        <span className="inline-flex items-center gap-1 text-[10.5px] text-nv-ink-muted">
                          <Loader2 className="w-3 h-3 animate-spin" /> Saving...
                        </span>
                      )}
                    </div>
                    <div className={`grid gap-2 ${expanded ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
                      {feed &&
                        (Object.keys(feed.config) as SectionId[]).map((key) => {
                          const c = feed.config[key];
                          const draftCd = cooldownDrafts[key] ?? String(c.cooldownMinutes);
                          return (
                            <div
                              key={key}
                              className="rounded-xl border border-nv-border bg-nv-canvas p-3 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-nv-ink truncate">{c.label}</span>
                                <div className="flex items-center gap-2 shrink-0">
                                  {isOwner && (
                                    <button
                                      type="button"
                                      onClick={() => void handleTest(key)}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface hover:bg-nv-surface-hover text-[10px] text-nv-ink-2 cursor-pointer"
                                      title={`Send test alert for ${c.label}`}
                                    >
                                      <Send className="w-2.5 h-2.5 text-nv-accent" /> Test
                                    </button>
                                  )}
                                  <label className="inline-flex items-center gap-1 text-[10.5px] font-semibold cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={c.enabled}
                                      disabled={!isOwner}
                                      onChange={(e) =>
                                        void handleConfigPatch({
                                          [key]: { enabled: e.target.checked },
                                        })
                                      }
                                    />
                                    ON
                                  </label>
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-[11px] text-nv-ink-muted">
                                <label className="inline-flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={c.inApp}
                                    disabled={!isOwner}
                                    onChange={(e) =>
                                      void handleConfigPatch({
                                        [key]: { inApp: e.target.checked },
                                      })
                                    }
                                  />
                                  Bell
                                </label>
                                <label className="inline-flex items-center gap-1 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={c.telegram}
                                    disabled={!isOwner}
                                    onChange={(e) =>
                                      void handleConfigPatch({
                                        [key]: { telegram: e.target.checked },
                                      })
                                    }
                                  />
                                  Telegram
                                </label>
                                <div className="ml-auto inline-flex items-center gap-1 font-mono text-[10.5px]">
                                  <span>CD:</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={1440}
                                    disabled={!isOwner}
                                    value={draftCd}
                                    onChange={(e) =>
                                      setCooldownDrafts((prev) => ({
                                        ...prev,
                                        [key]: e.target.value,
                                      }))
                                    }
                                    onBlur={() => {
                                      const n = Math.max(
                                        0,
                                        Math.min(1440, Math.round(Number(draftCd) || 0)),
                                      );
                                      if (n !== c.cooldownMinutes) {
                                        void handleConfigPatch({
                                          [key]: { cooldownMinutes: n },
                                        });
                                      }
                                    }}
                                    className="w-12 rounded border border-nv-border bg-nv-surface px-1 py-0.5 text-center text-nv-ink"
                                  />
                                  <span>m</span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  const toastPortal =
    !open && toasts.length > 0 && typeof document !== 'undefined'
      ? createPortal(
          <div className="fixed bottom-4 right-4 z-[95] flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)] pointer-events-none">
            {toasts.map((t) => (
              <div
                key={t.id}
                onClick={() => {
                  setToasts((prev) => prev.filter((x) => x.id !== t.id));
                  setTab('FEED');
                  setOpen(true);
                }}
                className="pointer-events-auto rounded-xl border border-nv-border-strong bg-nv-surface backdrop-blur-xl shadow-2xl p-3 space-y-1 cursor-pointer hover:border-nv-accent transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded border ${SEV_STYLE[t.severity]}`}
                  >
                    {t.severity}
                  </span>
                  <span className="text-[10px] text-nv-ink-muted font-mono">
                    {SECTION_SHORT[t.section] ?? t.section}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setToasts((prev) => prev.filter((x) => x.id !== t.id));
                    }}
                    className="ml-auto text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="text-[11.5px] font-semibold text-nv-ink leading-snug">{t.title}</div>
                <div className="text-[10.5px] text-nv-ink-muted line-clamp-2">{t.body}</div>
              </div>
            ))}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        data-testid="alert-bell-btn"
        title="Unified Alerts Hub (All Auto-Pilots, Edge/ORB, MACD 5, Theta, Intel & System)"
        className="relative inline-flex items-center justify-center w-8 h-8 rounded-md border border-nv-border bg-nv-surface text-nv-ink-2 hover:text-nv-ink hover:border-nv-accent/50 transition-colors cursor-pointer shrink-0"
      >
        <Bell className={`w-4 h-4 ${critical > 0 ? 'text-nv-negative animate-pulse' : ''}`} />
        {unread > 0 && (
          <span
            className={`absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center text-white leading-none ${
              critical > 0 ? 'bg-nv-negative' : 'bg-nv-primary'
            }`}
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {drawerPortal}
      {toastPortal}
    </>
  );
};
