/**
 * Shared IST Session-Window & Intraday Runway Engine.
 * Single source of truth used by both frontend and backend across
 * ORB Strike, Momentum Flow, Edge Desk, and Stop-Loss Lab.
 *
 * Empirical basis (n = 5,069 evaluated NSE broker option trades):
 * - ORB Strike (intraday): +10% T1 drops from 59.0% (09:15-10:29) to 13.2% (14:30-15:30).
 * - Momentum Flow 15m (multi-session): 13:30-14:29 stays strong (81.7%),
 *   while 14:30-15:30 degrades close P&L (-12.38% vs +7.90% morning).
 */

export type SessionBucket =
  | 'MORNING_PRIME'
  | 'MID_MORNING'
  | 'MIDDAY'
  | 'LATE'
  | 'FINAL_HOUR'
  | 'UNKNOWN';

export type SessionCutoff = 'ALL' | '10:30' | '12:00' | '13:00' | '13:30' | '14:00';

export type SessionTone = 'bull' | 'tailwind' | 'caution' | 'bear' | 'neutral';

export interface SessionWindowMeta {
  bucket: SessionBucket;
  label: string;
  shortLabel: string;
  minsFromMidnight: number | null;
  minsRemaining: number | null;
  runwayLabel: string;
  recommendedTargetsPct: [number, number, number];
  tone: SessionTone;
  isLateSession: boolean;
  isFinalHour: boolean;
}

const MARKET_CLOSE_MIN = 15 * 60 + 30;

export function parseIstMinutes(timeIst?: string | null): number | null {
  if (!timeIst) return null;
  const m = String(timeIst).match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

export function formatRunwayCountdown(minsRemaining: number | null): string {
  if (minsRemaining === null) return '—';
  if (minsRemaining <= 0) return 'Closed';
  const h = Math.floor(minsRemaining / 60);
  const m = minsRemaining % 60;
  if (h === 0) return `${m}m left`;
  return m === 0 ? `${h}h left` : `${h}h ${m}m left`;
}

export function getSessionWindowMeta(timeIst?: string | null): SessionWindowMeta {
  const mins = parseIstMinutes(timeIst);
  if (mins === null) {
    return {
      bucket: 'UNKNOWN',
      label: 'Unknown Time',
      shortLabel: '—',
      minsFromMidnight: null,
      minsRemaining: null,
      runwayLabel: '—',
      recommendedTargetsPct: [10, 20, 30],
      tone: 'neutral',
      isLateSession: false,
      isFinalHour: false,
    };
  }

  const minsRemaining = Math.max(0, MARKET_CLOSE_MIN - mins);
  const runwayLabel = formatRunwayCountdown(minsRemaining);

  if (mins < 10 * 60 + 30) {
    return {
      bucket: 'MORNING_PRIME',
      label: 'Morning Prime',
      shortLabel: 'Prime',
      minsFromMidnight: mins,
      minsRemaining,
      runwayLabel,
      recommendedTargetsPct: [10, 20, 30],
      tone: 'bull',
      isLateSession: false,
      isFinalHour: false,
    };
  }
  if (mins < 12 * 60) {
    return {
      bucket: 'MID_MORNING',
      label: 'Mid-Morning',
      shortLabel: 'Mid-AM',
      minsFromMidnight: mins,
      minsRemaining,
      runwayLabel,
      recommendedTargetsPct: [10, 20, 30],
      tone: 'tailwind',
      isLateSession: false,
      isFinalHour: false,
    };
  }
  if (mins < 13 * 60 + 30) {
    return {
      bucket: 'MIDDAY',
      label: 'Midday Scalp',
      shortLabel: 'Midday',
      minsFromMidnight: mins,
      minsRemaining,
      runwayLabel,
      recommendedTargetsPct: [8, 12, 18],
      tone: 'caution',
      isLateSession: false,
      isFinalHour: false,
    };
  }
  if (mins < 14 * 60 + 30) {
    return {
      bucket: 'LATE',
      label: 'Late · Low Runway',
      shortLabel: 'Late',
      minsFromMidnight: mins,
      minsRemaining,
      runwayLabel,
      recommendedTargetsPct: [5, 10, 15],
      tone: 'caution',
      isLateSession: true,
      isFinalHour: false,
    };
  }
  return {
    bucket: 'FINAL_HOUR',
    label: 'Final Hour · BTST Watch',
    shortLabel: 'Final Hr',
    minsFromMidnight: mins,
    minsRemaining,
    runwayLabel,
    recommendedTargetsPct: [5, 10, 15],
    tone: 'bear',
    isLateSession: true,
    isFinalHour: true,
  };
}

export const SESSION_CUTOFF_MAX_MIN: Record<SessionCutoff, number> = {
  ALL: 24 * 60,
  '10:30': 10 * 60 + 30,
  '12:00': 12 * 60,
  '13:00': 13 * 60,
  '13:30': 13 * 60 + 30,
  '14:00': 14 * 60,
};

export const SESSION_CUTOFF_OPTIONS: Array<{ value: SessionCutoff; label: string }> = [
  { value: 'ALL', label: 'All Day' },
  { value: '10:30', label: '< 10:30' },
  { value: '12:00', label: '< 12:00' },
  { value: '13:00', label: '< 13:00' },
  { value: '13:30', label: '< 13:30' },
  { value: '14:00', label: '< 14:00' },
];

export function isBeforeCutoff(timeIst: string | null | undefined, cutoff: SessionCutoff): boolean {
  if (cutoff === 'ALL') return true;
  const mins = parseIstMinutes(timeIst);
  if (mins === null) return true;
  return mins < SESSION_CUTOFF_MAX_MIN[cutoff];
}

/**
 * Promote late 14:30+ high-conviction (6★+) breakouts to BTST Watch
 * instead of discarding them as dead intraday traps.
 */
export function isBtstWatchCandidate(params: {
  timeIst?: string | null;
  stars: number;
  minStars?: number;
}): boolean {
  const mins = parseIstMinutes(params.timeIst);
  if (mins === null) return false;
  const threshold = params.minStars ?? 6;
  return mins >= 14 * 60 + 30 && params.stars >= threshold;
}

export function normalizeSessionCutoff(raw?: string | null, fallback: SessionCutoff = 'ALL'): SessionCutoff {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'ALL' || s === '10:30' || s === '12:00' || s === '13:00' || s === '13:30' || s === '14:00') {
    return s as SessionCutoff;
  }
  return fallback;
}
