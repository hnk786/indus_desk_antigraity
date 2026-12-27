import { useEffect, useRef } from 'react';
import type { User } from 'firebase/auth';
import { authFetch } from '../lib/authFetch';
import { getOrCreateDeviceId, getOrCreateSessionId } from '../lib/deviceId';

export interface DeviceLockState {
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
  mode: 'KICK_WITH_COOLDOWN' | 'STRICT_BLOCK';
  error: string;
}

const UTM_STORAGE_KEY = 've_utm_v1';

function captureUtm(): Record<string, string> {
  try {
    const params = new URLSearchParams(window.location.search);
    const utmSource = params.get('utm_source') || '';
    const utmMedium = params.get('utm_medium') || '';
    const utmCampaign = params.get('utm_campaign') || '';
    const utmContent = params.get('utm_content') || '';
    if (utmSource || utmMedium || utmCampaign || utmContent) {
      const obj = { utmSource, utmMedium, utmCampaign, utmContent };
      sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(obj));
      return obj;
    }
    const raw = sessionStorage.getItem(UTM_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function getScreenBucket(): string {
  const w = window.innerWidth;
  if (w < 640) return 'Mobile (<640)';
  if (w < 1024) return 'Tablet (640-1023)';
  if (w < 1440) return 'Laptop (1024-1439)';
  if (w < 1920) return 'Desktop (1440-1919)';
  return 'Wide (1920+)';
}

function getPageLoadMs(): number | undefined {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (nav && nav.domContentLoadedEventEnd > 0) {
      return Math.round(nav.domContentLoadedEventEnd);
    }
  } catch {
    // ignore
  }
  return undefined;
}

function isPwaStandalone(): boolean {
  try {
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((navigator as unknown as { standalone?: boolean }).standalone)
    );
  } catch {
    return false;
  }
}

export function trackClientEvent(
  eventName: string,
  section?: string,
  meta?: Record<string, string | number | boolean | null>
): void {
  try {
    const sessionId = getOrCreateSessionId();
    void authFetch('/api/telemetry/event', {
      method: 'POST',
      body: JSON.stringify({
        sessionId,
        events: [{ eventName, section, meta }],
      }),
    }).catch(() => {});
  } catch {
    // non-fatal
  }
}

export function useClientTracker(opts: {
  activeSection: string;
  user: User | null;
  tier: string;
  uiMode?: string;
  theme?: string;
  colorScheme?: string;
  deskMode?: string;
  brokerType?: string;
  onDeviceLock?: (lock: DeviceLockState) => void;
}): void {
  const lastActivityRef = useRef<number>(Date.now());
  const currentSectionRef = useRef<string>(opts.activeSection);
  const prevSectionRef = useRef<string | undefined>(undefined);
  const pendingSecRef = useRef<number>(0);
  const pendingViewRef = useRef<boolean>(true);
  const utmRef = useRef<Record<string, string>>({});
  const loadMsSentRef = useRef<boolean>(false);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    utmRef.current = captureUtm();

    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('pointerdown', markActive, { passive: true });
    window.addEventListener('keydown', markActive, { passive: true });
    window.addEventListener('scroll', markActive, { passive: true });

    const onError = (ev: ErrorEvent) => {
      if (!ev.message) return;
      void fetch('/api/telemetry/error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: ev.message, section: currentSectionRef.current }),
      }).catch(() => {});
    };
    const onRejection = (ev: PromiseRejectionEvent) => {
      const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason ?? '');
      if (!msg) return;
      void fetch('/api/telemetry/error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: msg, section: currentSectionRef.current }),
      }).catch(() => {});
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);

    const flush = (useBeacon = false) => {
      const o = optsRef.current;
      const delta = pendingSecRef.current;
      const isView = pendingViewRef.current;
      if (!useBeacon && delta === 0 && !isView && loadMsSentRef.current) {
        return; // zero-traffic skip for idle tabs
      }
      pendingSecRef.current = 0;
      pendingViewRef.current = false;

      const conn = (navigator as unknown as { connection?: { effectiveType?: string } }).connection;
      const payload = {
        sessionId: getOrCreateSessionId(),
        deviceId: getOrCreateDeviceId(),
        section: currentSectionRef.current,
        fromSection: prevSectionRef.current,
        activeSecDelta: delta,
        isViewIncrement: isView,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        locale: navigator.language,
        screenBucket: getScreenBucket(),
        referrer: document.referrer || undefined,
        ...utmRef.current,
        uiMode: o.uiMode,
        theme: o.theme,
        colorScheme: o.colorScheme,
        deskMode: o.deskMode,
        brokerType: o.brokerType || 'NONE',
        isPwa: isPwaStandalone(),
        connectionType: conn?.effectiveType,
        pageLoadMs: !loadMsSentRef.current ? getPageLoadMs() : undefined,
        tier: o.tier,
      };
      loadMsSentRef.current = true;
      prevSectionRef.current = undefined;

      if (useBeacon && navigator.sendBeacon) {
        try {
          const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
          navigator.sendBeacon('/api/telemetry/heartbeat', blob);
          return;
        } catch {
          // fallback to fetch
        }
      }

      void authFetch('/api/telemetry/heartbeat', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
        .then(async (res) => {
          if (res.status === 409) {
            const data = (await res.json()) as DeviceLockState;
            o.onDeviceLock?.(data);
          }
        })
        .catch(() => {});
    };

    // Initial ping immediately
    flush(false);

    // Accumulate active visible seconds (idle-capped at 90s)
    const tickId = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastActivityRef.current > 90_000) return;
      pendingSecRef.current += 5;
    }, 5_000);

    // Flush every 60s (low-traffic optimized; skips zero-delta idle pings)
    const flushId = window.setInterval(() => {
      flush(false);
    }, 60_000);

    const onVisChange = () => {
      if (document.visibilityState === 'hidden') {
        flush(true);
      } else {
        lastActivityRef.current = Date.now();
      }
    };
    const onPageHide = () => flush(true);

    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      window.removeEventListener('pointerdown', markActive);
      window.removeEventListener('keydown', markActive);
      window.removeEventListener('scroll', markActive);
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('pagehide', onPageHide);
      window.clearInterval(tickId);
      window.clearInterval(flushId);
    };
  }, []);

  // Track section transitions cleanly
  useEffect(() => {
    if (opts.activeSection !== currentSectionRef.current) {
      prevSectionRef.current = currentSectionRef.current;
      currentSectionRef.current = opts.activeSection;
      pendingViewRef.current = true;
      lastActivityRef.current = Date.now();
    }
  }, [opts.activeSection]);
}
