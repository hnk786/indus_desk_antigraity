/**
 * Shared timeframe-calibrated target ladders, stop-loss presets,
 * max-hold caps, and Apex Quality track helpers for Edge Desk Quant Journal.
 */

export type JournalTimeframe = '15m' | '1h' | '1d';
export type ApexQualityTrack = 'INTRADAY' | 'SWING' | 'POSITIONAL';
export type TargetTriple = [number, number, number];

export const JOURNAL_TIMEFRAMES: readonly JournalTimeframe[] = ['15m', '1h', '1d'] as const;

export const TARGET_PRESETS_BY_TF: Record<JournalTimeframe, readonly TargetTriple[]> = {
  '15m': [
    [5, 15, 25],
    [10, 20, 30],
    [15, 30, 50],
    [30, 60, 120],
  ],
  '1h': [
    [10, 20, 30],
    [20, 40, 60],
    [30, 60, 90],
  ],
  '1d': [
    [20, 40, 60],
    [30, 60, 90],
    [50, 100, 200],
  ],
};

export const DEFAULT_TARGETS_BY_TF: Record<JournalTimeframe, TargetTriple> = {
  '15m': [30, 60, 120],
  '1h': [30, 60, 90],
  '1d': [50, 100, 200],
};

export const SL_PRESETS_BY_TF: Record<JournalTimeframe, readonly number[]> = {
  '15m': [0, 12, 15, 20, 25],
  '1h': [0, 15, 18, 25, 30],
  '1d': [0, 20, 25, 30, 35, 40],
};

export const DEFAULT_SL_BY_TF: Record<JournalTimeframe, number> = {
  '15m': 20,
  '1h': 18,
  '1d': 25,
};

/** 1 = strict same IST trading day (no overnight theta leak). */
export const DEFAULT_MAX_HOLD_DAYS_BY_TF: Record<JournalTimeframe, number> = {
  '15m': 1,
  '1h': 5,
  '1d': 15,
};

export const TIMEFRAME_META: Record<
  JournalTimeframe,
  { label: string; shortLabel: string; track: ApexQualityTrack; trackShort: string; hint: string }
> = {
  '15m': {
    label: '15m (Intraday)',
    shortLabel: '15M',
    track: 'INTRADAY',
    trackShort: 'INTRA',
    hint: 'Same-day replay · ORB ✓ required for A++',
  },
  '1h': {
    label: '1H (Swing)',
    shortLabel: '1H',
    track: 'SWING',
    trackShort: 'SWING',
    hint: 'Multi-day swing (≤5d) · ORB optional +8 bonus',
  },
  '1d': {
    label: '1D (Positional)',
    shortLabel: '1D',
    track: 'POSITIONAL',
    trackShort: 'POS',
    hint: 'Multi-day positional (≤15d) · ORB optional +5 bonus · DTE runway scored',
  },
};

export function normalizeJournalTimeframe(raw?: string | null): JournalTimeframe {
  const s = String(raw ?? '15m').trim().toLowerCase();
  if (s === '1h' || s === '60m' || s === '4h') return '1h';
  if (s === '1d' || s === 'd' || s === 'day') return '1d';
  return '15m';
}

export function getQualityTrackForTimeframe(timeframe?: string | null): ApexQualityTrack {
  const s = String(timeframe ?? '15m').trim().toLowerCase();
  if (s === '1d' || s === '1w' || timeframe === '1M') return 'POSITIONAL';
  if (s === '1h' || s === '60m' || s === '4h') return 'SWING';
  return 'INTRADAY';
}

export function formatTargetTriple(t: TargetTriple): string {
  return `${t[0]}/${t[1]}/${t[2]}`;
}

export function parseAndValidateTargetLadder(
  raw: string | readonly number[] | null | undefined,
  timeframe: JournalTimeframe = '15m'
): TargetTriple {
  const fallback = DEFAULT_TARGETS_BY_TF[timeframe];
  if (!raw) return [...fallback] as TargetTriple;
  const nums = (Array.isArray(raw) ? raw : String(raw).split(/[,/\s]+/))
    .map((x) => Number(String(x).trim()))
    .filter((n) => Number.isFinite(n));
  if (nums.length !== 3) return [...fallback] as TargetTriple;
  const [t1, t2, t3] = nums.map((n) => Math.round(n * 10) / 10);
  if (!(t1 >= 1 && t1 < t2 && t2 < t3 && t3 <= 500)) {
    return [...fallback] as TargetTriple;
  }
  return [t1, t2, t3];
}

export function clampSlPct(raw?: number | null, timeframe: JournalTimeframe = '15m'): number {
  const n = Number.isFinite(raw) ? Number(raw) : DEFAULT_SL_BY_TF[timeframe];
  if (n <= 0) return 0; // 0 = No initial SL
  return Math.max(5, Math.min(50, Math.round(n * 10) / 10));
}

export function clampMaxHoldDays(raw?: number | null, timeframe: JournalTimeframe = '15m'): number {
  const def = DEFAULT_MAX_HOLD_DAYS_BY_TF[timeframe];
  if (!Number.isFinite(raw)) return def;
  return Math.max(1, Math.min(30, Math.round(Number(raw))));
}

// --- Data-backed Near-Month Futures Target Ladders (mined from 2,386 live trades) ---
export type FuturesTargetMode = 'PERCENT' | 'R_MULTIPLE';

export const FUT_TARGET_PRESETS_BY_TF: Record<JournalTimeframe, readonly TargetTriple[]> = {
  '15m': [
    [0.4, 0.8, 1.2],
    [0.5, 1.0, 1.5],
    [0.8, 1.6, 2.4],
  ],
  '1h': [
    [1.0, 2.0, 3.0],
    [1.5, 3.0, 4.5],
    [2.0, 4.0, 6.0],
  ],
  '1d': [
    [2.0, 4.0, 6.0],
    [2.5, 5.0, 7.5],
    [3.0, 6.0, 9.0],
  ],
};

export const FUT_DEFAULT_TARGETS_BY_TF: Record<JournalTimeframe, TargetTriple> = {
  '15m': [0.5, 1.0, 1.5],
  '1h': [2.0, 4.0, 6.0],
  '1d': [2.5, 5.0, 7.5],
};

export const FUT_SL_PRESETS_BY_TF: Record<JournalTimeframe, readonly number[]> = {
  '15m': [0, 0.5, 0.6, 0.8, 1.0],
  '1h': [0, 1.0, 1.5, 2.0, 2.5],
  '1d': [0, 2.0, 2.5, 3.0],
};

export const FUT_DEFAULT_SL_BY_TF: Record<JournalTimeframe, number> = {
  '15m': 0.8,
  '1h': 2.0,
  '1d': 2.5,
};

export function parseFuturesTargetLadder(
  raw: string | readonly number[] | null | undefined,
  timeframe: JournalTimeframe = '15m'
): TargetTriple {
  const fallback = FUT_DEFAULT_TARGETS_BY_TF[timeframe];
  if (!raw) return [...fallback] as TargetTriple;
  const nums = (Array.isArray(raw) ? raw : String(raw).split(/[,/\s]+/))
    .map((x) => Number(String(x).trim()))
    .filter((n) => Number.isFinite(n));
  if (nums.length !== 3) return [...fallback] as TargetTriple;
  const [t1, t2, t3] = nums.map((n) => Math.round(n * 100) / 100);
  if (!(t1 >= 0.1 && t1 < t2 && t2 < t3 && t3 <= 50)) {
    return [...fallback] as TargetTriple;
  }
  return [t1, t2, t3];
}

