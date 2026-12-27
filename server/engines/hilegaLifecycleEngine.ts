import type { HilegaMilegaSignalType } from './hilegaMilegaEngine.ts';
import { IST_OFFSET_MS, NSE_TRADING_HOLIDAYS } from '../services/nseMarketClock.ts';
import {
  evaluateHmIntel,
  normalizeRrgQuadrant,
  normalizeVgmGrade,
} from './hilegaIntelEngine.ts';
import type { NearMonthFuturesSnapshot } from './futuresTradeSnapshotEngine.ts';

export type LifecycleTimeframe = '5m' | '15m' | '1h' | '1d' | '1w' | '1M';
export type LifecycleSide = 'LONG' | 'SHORT';
export type LifecycleStatus = 'OPEN' | 'CLOSED';
export type LifecycleExitReason = 'EXIT_SIGNAL' | 'OPPOSITE_FLIP' | 'MANUAL';
export type OptionPriceStatus = 'LIVE' | 'AWAITING_QUOTE' | 'N_A';

export interface LifecyclePyramidAdd {
  dateIst: string;
  timeIst: string;
  timestampMs: number;
  signal: string;
  spotPrice: number;
  stars: number;
}

export interface LifecycleOptionRoll {
  rolledAtDateIst: string;
  rolledAtTimeIst: string;
  oldTradingSymbol: string | null;
  oldStrike: number;
  oldExpiry: string;
  oldEntryOptionPrice: number | null;
  oldCloseOptionPrice: number | null;
  legGainPct: number | null;
  newTradingSymbol: string | null;
  newStrike: number;
  newExpiry: string;
  newEntryOptionPrice: number | null;
}

export interface HmLifecycleTrade {
  id: string;
  ticker: string;
  sector: string;
  universe: string;
  timeframe: LifecycleTimeframe;
  style: string;
  mode: string;
  gateMode: string;
  side: LifecycleSide;
  status: LifecycleStatus;
  entrySignal: string;
  entryStars: number;
  entryDateIst: string;
  entryTimeIst: string;
  entryTimestampMs: number;
  entrySpotPrice: number;
  currentSpotPrice: number;
  spotMfePct: number;
  spotMaePct: number;
  barsHeld: number;
  lastBarTimestampMs: number;
  // Pyramid / add tracking
  addCount: number;
  pyramidAdds: LifecyclePyramidAdd[];
  // Exit tracking (same timeframe only — never EOD)
  exitSignal: string | null;
  exitReason: LifecycleExitReason | null;
  exitDateIst: string | null;
  exitTimeIst: string | null;
  exitTimestampMs: number | null;
  exitSpotPrice: number | null;
  spotExitPct: number | null;
  flippedToTradeId: string | null;
  flippedFromTradeId: string | null;
  // F&O ATM CE / PE tracking (regardless of timeframe)
  isFno: boolean;
  optionType: 'CE' | 'PE' | null;
  strike: number | null;
  expiry: string | null;
  tradingSymbol: string | null;
  entryOptionPrice: number | null;
  currentOptionPrice: number | null;
  exitOptionPrice: number | null;
  optionPriceStatus: OptionPriceStatus;
  optionQuoteReason?: string | null;
  optionDataSource: string | null;
  // Timeframe-specific targets & sticky checkmarks
  target1Pct: number;
  target2Pct: number;
  target3Pct: number;
  t1Hit: boolean;
  t2Hit: boolean;
  t3Hit: boolean;
  t1HitAtIso: string | null;
  t2HitAtIso: string | null;
  t3HitAtIso: string | null;
  t1HitDateIst?: string | null;
  t1HitTimeIst?: string | null;
  t2HitDateIst?: string | null;
  t2HitTimeIst?: string | null;
  t3HitDateIst?: string | null;
  t3HitTimeIst?: string | null;
  peakOptionPrice: number | null;
  peakOptionGainPct: number | null;
  peakOptionAtDateIst?: string | null;
  peakOptionAtTimeIst?: string | null;
  peakOptionAtTimestampMs?: number | null;
  optionCurrentGainPct: number | null;
  optionExitGainPct: number | null;
  // Scaled exit tracking: exit 1/3 at T1, 1/3 at T2, 1/3 at T3 (remaining exits on reversal)
  scaledExitsCount?: number;
  remainingThirds?: number;
  realizedScaleOutPct?: number | null;
  scaledOptionPnlPct?: number | null;
  peakBeforeExitGainPct?: number | null;
  // Monthly expiry rollover tracking
  rollCount: number;
  realizedRollPnlPct: number;
  rollHistory: LifecycleOptionRoll[];
  // Entry-time VGM + Sector Rotation (RRG) + OI + Altron Confluence snapshot (mirrored by trade side)
  vgmScoreAtEntry?: number | null;
  vgmGradeAtEntry?: string | null;
  rrgQuadrantAtEntry?: string | null;
  intelAlignmentAtEntry?: string | null;
  intelScoreAtEntry?: number | null;
  convictionTierAtEntry?: string | null;
  oiBuildupAtEntry?: string | null;
  oiChangePctAtEntry?: number | null;
  pcrAtEntry?: number | null;
  altronConfluenceAtEntry?: boolean | null;
  intelSource?: 'ENTRY_SNAPSHOT' | 'BACKFILLED_CURRENT' | null;
  // Read-time Near-Month Futures dual-instrument snapshot (0 API calls)
  futures?: NearMonthFuturesSnapshot;
  updatedAtIso: string;
}

export type SignalAction =
  | 'LONG_ENTRY'
  | 'SHORT_ENTRY'
  | 'EXIT_LONG'
  | 'EXIT_SHORT'
  | 'EXIT_ANY'
  | 'IGNORE';

const LONG_ENTRY_SIGNALS = new Set<string>([
  'BOTTOM_REVERSAL_BUY',
  'ADD_LONG_20SMA',
  'HIGH_BREAKOUT_LONG',
  'EARLY_BULL_DIV',
  'EARLY_BUY_TURN',
  'EARLY_WMA_HOOK',
  'BUY_ENTRY',
  'ADD_STRENGTH',
  'PULLBACK_20EMA',
  'ADV_HIGH_BREAK',
]);

const SHORT_ENTRY_SIGNALS = new Set<string>([
  'TOP_REVERSAL_SHORT',
  'ADD_SHORT_20SMA',
  'LOW_BREAKDOWN_SHORT',
  'EARLY_BEAR_DIV',
  'EARLY_SHORT',
  'ADV_LOW_BREAK',
]);

export function getOptionTargetsForTimeframe(
  tf: string
): [number, number, number] {
  const norm = tf.trim();
  if (norm === '1h' || norm === '1H') return [20, 40, 60];
  if (norm === '1d' || norm === '1D') return [30, 60, 90];
  if (norm === '1w' || norm === '1W' || norm === '1M') return [50, 100, 150];
  // 5m / 15m intraday defaults
  return [10, 20, 30];
}

export function normalizeLifecycleTimeframe(tf: string): LifecycleTimeframe {
  const raw = tf.trim();
  if (raw === '5m') return '5m';
  if (raw === '15m') return '15m';
  if (raw === '1h' || raw === '1H') return '1h';
  if (raw === '1d' || raw === '1D') return '1d';
  if (raw === '1w' || raw === '1W') return '1w';
  if (raw === '1M') return '1M';
  return '1d';
}

export interface ReplayLookbackSpec {
  calendarDays: number;
  approxTradingDays: number;
  label: string;
}

/**
 * Recommended historical signal replay window per timeframe, balanced to capture a
 * meaningful sample of trades while staying inside active broker F&O option candle retention.
 */
export function getRecommendedReplayLookback(tf: string): ReplayLookbackSpec {
  const norm = normalizeLifecycleTimeframe(tf);
  switch (norm) {
    case '5m':
      return { calendarDays: 5, approxTradingDays: 3, label: '3 trading days (5d)' };
    case '15m':
      return { calendarDays: 32, approxTradingDays: 22, label: 'Full series (32d)' };
    case '1h':
      return { calendarDays: 32, approxTradingDays: 22, label: 'Full series (32d)' };
    case '1d':
      return { calendarDays: 45, approxTradingDays: 30, label: '45 days (~30 sessions)' };
    case '1w':
      return { calendarDays: 120, approxTradingDays: 17, label: '4 months (120d)' };
    case '1M':
      return { calendarDays: 365, approxTradingDays: 12, label: '12 months (365d)' };
  }
}

export interface ReplayBarInput {
  timestamp: number;
  close: number;
}

export interface ReplayPointInput {
  snapshot: {
    signal: string;
    score: number;
  } | null;
}

/**
 * Replays historical spot signals chronologically over the lookback window with
 * deterministic IDs (idempotent across repeated runs). Only fires on signal transitions
 * so contiguous multi-bar runs record once at their true start candle.
 */
export function replaySignalsToLifecycleTrades(params: {
  bars: ReplayBarInput[];
  series: Array<ReplayPointInput | null | undefined>;
  ticker: string;
  sector: string;
  universe: string;
  timeframe: string;
  style?: string;
  mode?: string;
  gateMode?: string;
  isFno: boolean;
  lookbackDays?: number;
  minStars?: number;
  nowIso?: string;
  vgmScore?: number | null;
  vgmGrade?: string | null;
  rrgQuadrant?: string | null;
}): HmLifecycleTrade[] {
  const tf = normalizeLifecycleTimeframe(params.timeframe);
  const count = Math.min(params.bars.length, params.series.length);
  if (count === 0) return [];

  const lastRawTs = params.bars[count - 1].timestamp;
  const lastMs = lastRawTs > 1e12 ? lastRawTs : lastRawTs * 1000;
  const lookbackDays =
    typeof params.lookbackDays === 'number' &&
    Number.isFinite(params.lookbackDays) &&
    params.lookbackDays > 0
      ? params.lookbackDays
      : getRecommendedReplayLookback(tf).calendarDays;
  const cutoffMs = lastMs - lookbackDays * 86_400_000;
  const minStars = params.minStars ?? 4;
  const ticker = params.ticker.trim().toUpperCase();
  const nowIso = params.nowIso ?? new Date().toISOString();

  const allTrades: HmLifecycleTrade[] = [];
  let open: HmLifecycleTrade | null = null;
  let prevSignal = '';

  for (let i = 0; i < count; i++) {
    const bar = params.bars[i];
    const barMs = bar.timestamp > 1e12 ? bar.timestamp : bar.timestamp * 1000;
    const snap = params.series[i]?.snapshot;
    const curSignal = snap?.signal ?? 'NEUTRAL';

    if (barMs < cutoffMs) {
      prevSignal = curSignal;
      continue;
    }

    const spotPrice = bar.close;
    if (!Number.isFinite(spotPrice) || spotPrice <= 0) {
      prevSignal = curSignal;
      continue;
    }

    const canonical = resolveCanonicalSignalTimestamp(barMs, tf);
    const stars = snap ? Math.min(7, Math.max(0, Math.round(snap.score / 14))) : 0;
    const isTransition = curSignal !== prevSignal;
    prevSignal = curSignal;

    // Gate NEW entries by minStars; only act on fresh transitions (not repeated bars of same signal)
    let effectiveSignal = 'NEUTRAL';
    if (isTransition) {
      effectiveSignal = !open && stars < minStars ? 'NEUTRAL' : curSignal;
    }

    const outcome = applySignalToOpenPosition(open, {
      id: `hml_${ticker}_${tf}_${canonical.timestampMs}`,
      flippedId: `hml_${ticker}_${tf}_${canonical.timestampMs}_flip`,
      ticker,
      sector: params.sector || 'Unclassified',
      universe: params.universe,
      timeframe: tf,
      style: params.style ?? 'SWING',
      mode: params.mode ?? 'STATE_MACHINE',
      gateMode: params.gateMode ?? 'STRICT_50',
      signal: effectiveSignal,
      stars,
      dateIst: canonical.dateIst,
      timeIst: canonical.timeIst,
      timestampMs: canonical.timestampMs,
      spotPrice,
      isFno: params.isFno,
      nowIso,
      vgmScoreAtEntry: params.vgmScore ?? null,
      vgmGradeAtEntry: params.vgmGrade ?? null,
      rrgQuadrantAtEntry: params.rrgQuadrant ?? null,
    });

    if (outcome.kind === 'NOOP') {
      if (outcome.updatedOpen) open = outcome.updatedOpen;
      continue;
    }
    if (outcome.kind === 'OPEN') {
      open = outcome.opened;
      allTrades.push(open);
      continue;
    }
    if (outcome.kind === 'PYRAMID') {
      open = outcome.updatedOpen;
      allTrades[allTrades.length - 1] = open;
      continue;
    }
    if (outcome.kind === 'CLOSE') {
      if (allTrades.length > 0 && allTrades[allTrades.length - 1].id === outcome.closed.id) {
        allTrades[allTrades.length - 1] = outcome.closed;
      } else {
        allTrades.push(outcome.closed);
      }
      open = null;
      continue;
    }
    if (outcome.kind === 'CLOSE_AND_FLIP') {
      if (allTrades.length > 0 && allTrades[allTrades.length - 1].id === outcome.closed.id) {
        allTrades[allTrades.length - 1] = outcome.closed;
      } else {
        allTrades.push(outcome.closed);
      }
      open = outcome.opened;
      allTrades.push(open);
    }
  }

  // Ensure the final open snapshot reflects the latest bar excursion
  if (open && allTrades.length > 0 && allTrades[allTrades.length - 1].id === open.id) {
    allTrades[allTrades.length - 1] = open;
  }

  return allTrades;
}

export interface CanonicalSignalTimestamp {
  dateIst: string; // YYYY-MM-DD (IST)
  timeIst: string; // HH:MM (IST)
  timestampMs: number; // Exact UTC epoch ms for that IST candle timestamp
}

function fmtUtcYmd(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(
    2,
    '0'
  )}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function fmtHm(totalMins: number): string {
  const hh = Math.floor(totalMins / 60);
  const mm = totalMins % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function istYmdHmToUtcMs(y: number, mZero: number, d: number, totalMins: number): number {
  const hh = Math.floor(totalMins / 60);
  const mm = totalMins % 60;
  return Date.UTC(y, mZero, d, hh, mm, 0, 0) - IST_OFFSET_MS;
}

/**
 * Resolves the exact canonical NSE IST signal timestamp by timeframe:
 * - 5m: exact 5-minute bucket (09:15–15:30 IST)
 * - 15m: exact 15-minute bucket (09:15–15:30 IST)
 * - 1h: exact NSE 1-hour candle anchored to 09:15 IST (09:15, 10:15, ..., 15:15)
 * - 1d: EOD 15:30 IST on that trading day
 * - 1w: EOD 15:30 IST on Friday of that week (or Thursday / prior trading day if Friday is an NSE holiday)
 * - 1M: EOD 15:30 IST on the last trading day of that month
 */
export function resolveCanonicalSignalTimestamp(
  rawEpoch: number,
  timeframe: string,
  holidays: ReadonlySet<string> = NSE_TRADING_HOLIDAYS
): CanonicalSignalTimestamp {
  const epochMs = rawEpoch > 1e12 ? rawEpoch : rawEpoch * 1000;
  const tf = normalizeLifecycleTimeframe(timeframe);
  const ist = new Date(epochMs + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth();
  const d = ist.getUTCDate();
  const totalMins = ist.getUTCHours() * 60 + ist.getUTCMinutes();

  const OPEN_MINS = 9 * 60 + 15; // 09:15 (555)
  const LAST_5M_MINS = 15 * 60 + 25; // 15:25 (925)
  const LAST_15M_MINS = 15 * 60 + 15; // 15:15 (915)
  const LAST_1H_MINS = 15 * 60 + 15; // 15:15 (915)
  const EOD_MINS = 15 * 60 + 30; // 15:30 (930)

  if (tf === '5m') {
    const snapped =
      totalMins <= OPEN_MINS
        ? OPEN_MINS
        : totalMins >= LAST_5M_MINS
          ? LAST_5M_MINS
          : Math.floor(totalMins / 5) * 5;
    return {
      dateIst: fmtUtcYmd(ist),
      timeIst: fmtHm(snapped),
      timestampMs: istYmdHmToUtcMs(y, m, d, snapped),
    };
  }

  if (tf === '15m') {
    const snapped =
      totalMins <= OPEN_MINS
        ? OPEN_MINS
        : totalMins >= LAST_15M_MINS
          ? LAST_15M_MINS
          : Math.floor(totalMins / 15) * 15;
    return {
      dateIst: fmtUtcYmd(ist),
      timeIst: fmtHm(snapped),
      timestampMs: istYmdHmToUtcMs(y, m, d, snapped),
    };
  }

  if (tf === '1h') {
    const snapped =
      totalMins <= OPEN_MINS
        ? OPEN_MINS
        : totalMins >= LAST_1H_MINS
          ? LAST_1H_MINS
          : OPEN_MINS + Math.floor((totalMins - OPEN_MINS) / 60) * 60;
    return {
      dateIst: fmtUtcYmd(ist),
      timeIst: fmtHm(snapped),
      timestampMs: istYmdHmToUtcMs(y, m, d, snapped),
    };
  }

  if (tf === '1d') {
    return {
      dateIst: fmtUtcYmd(ist),
      timeIst: '15:30',
      timestampMs: istYmdHmToUtcMs(y, m, d, EOD_MINS),
    };
  }

  if (tf === '1w') {
    const cursor = new Date(Date.UTC(y, m, d, 0, 0, 0, 0));
    const dow = cursor.getUTCDay(); // 0=Sun .. 6=Sat
    // Snap to Friday of this trading week (Sat/Sun roll back to Friday)
    const offsetToFriday = dow === 0 ? -2 : dow === 6 ? -1 : 5 - dow;
    cursor.setUTCDate(cursor.getUTCDate() + offsetToFriday);
    // Walk back if Friday (or Thursday) is a trading holiday or weekend
    while (
      cursor.getUTCDay() === 0 ||
      cursor.getUTCDay() === 6 ||
      holidays.has(fmtUtcYmd(cursor))
    ) {
      cursor.setUTCDate(cursor.getUTCDate() - 1);
    }
    return {
      dateIst: fmtUtcYmd(cursor),
      timeIst: '15:30',
      timestampMs: istYmdHmToUtcMs(
        cursor.getUTCFullYear(),
        cursor.getUTCMonth(),
        cursor.getUTCDate(),
        EOD_MINS
      ),
    };
  }

  // 1M: last weekday non-holiday of that month at 15:30 IST
  const lastDay = new Date(Date.UTC(y, m + 1, 0, 0, 0, 0, 0));
  while (
    lastDay.getUTCDay() === 0 ||
    lastDay.getUTCDay() === 6 ||
    holidays.has(fmtUtcYmd(lastDay))
  ) {
    lastDay.setUTCDate(lastDay.getUTCDate() - 1);
  }
  return {
    dateIst: fmtUtcYmd(lastDay),
    timeIst: '15:30',
    timestampMs: istYmdHmToUtcMs(
      lastDay.getUTCFullYear(),
      lastDay.getUTCMonth(),
      lastDay.getUTCDate(),
      EOD_MINS
    ),
  };
}

export function classifyHmSignalAction(
  signal: HilegaMilegaSignalType | string | null | undefined
): SignalAction {
  const s = String(signal ?? '').trim().toUpperCase();
  if (!s || s === 'NEUTRAL' || s === 'SQUEEZE_SKIP' || s === 'TOP_ZONE' || s === 'BOTTOM_ZONE') {
    return 'IGNORE';
  }
  if (s === 'EXIT_LONG') return 'EXIT_LONG';
  if (s === 'EXIT_SHORT') return 'EXIT_SHORT';
  if (s === 'FULL_EXIT' || s === 'EARLY_FULL_EXIT' || s === 'EARLY_TRIM') {
    return 'EXIT_ANY';
  }
  if (LONG_ENTRY_SIGNALS.has(s)) return 'LONG_ENTRY';
  if (SHORT_ENTRY_SIGNALS.has(s)) return 'SHORT_ENTRY';
  return 'IGNORE';
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round1(n: number): number {
  return Number(n.toFixed(1));
}

export function computeSpotPct(
  entrySpot: number,
  currentSpot: number,
  side: LifecycleSide
): number {
  if (!Number.isFinite(entrySpot) || entrySpot <= 0 || !Number.isFinite(currentSpot)) {
    return 0;
  }
  const dir = side === 'SHORT' ? -1 : 1;
  return round2((((currentSpot - entrySpot) * dir) / entrySpot) * 100);
}

export function updateSpotExcursions(
  trade: HmLifecycleTrade,
  spotPrice: number,
  barTimestampMs: number
): HmLifecycleTrade {
  const next = { ...trade };
  if (Number.isFinite(spotPrice) && spotPrice > 0) {
    next.currentSpotPrice = spotPrice;
    const pct = computeSpotPct(next.entrySpotPrice, spotPrice, next.side);
    if (pct > next.spotMfePct) next.spotMfePct = pct;
    if (pct < next.spotMaePct) next.spotMaePct = pct;
  }
  if (barTimestampMs > next.lastBarTimestampMs) {
    next.barsHeld += 1;
    next.lastBarTimestampMs = barTimestampMs;
  }
  next.updatedAtIso = new Date().toISOString();
  return next;
}

export interface IncomingLifecycleSignal {
  id: string;
  flippedId?: string;
  ticker: string;
  sector: string;
  universe: string;
  timeframe: LifecycleTimeframe;
  style: string;
  mode: string;
  gateMode: string;
  signal: string;
  stars: number;
  dateIst: string;
  timeIst: string;
  timestampMs: number;
  spotPrice: number;
  isFno: boolean;
  nowIso?: string;
  vgmScoreAtEntry?: number | null;
  vgmGradeAtEntry?: string | null;
  rrgQuadrantAtEntry?: string | null;
  intelAlignmentAtEntry?: string | null;
  intelScoreAtEntry?: number | null;
}

export type TransitionOutcome =
  | { kind: 'NOOP'; updatedOpen?: HmLifecycleTrade }
  | { kind: 'OPEN'; opened: HmLifecycleTrade }
  | { kind: 'PYRAMID'; updatedOpen: HmLifecycleTrade }
  | { kind: 'CLOSE'; closed: HmLifecycleTrade }
  | { kind: 'CLOSE_AND_FLIP'; closed: HmLifecycleTrade; opened: HmLifecycleTrade };

function makeOpenTrade(
  incoming: IncomingLifecycleSignal,
  side: LifecycleSide,
  flippedFromTradeId: string | null = null
): HmLifecycleTrade {
  const [t1, t2, t3] = getOptionTargetsForTimeframe(incoming.timeframe);
  const nowIso = incoming.nowIso ?? new Date().toISOString();
  const hasAnyIntelInput =
    incoming.vgmScoreAtEntry != null ||
    incoming.vgmGradeAtEntry != null ||
    incoming.rrgQuadrantAtEntry != null;
  const computedIntel = hasAnyIntelInput
    ? evaluateHmIntel({
        side,
        vgmScore: incoming.vgmScoreAtEntry ?? null,
        vgmGrade: incoming.vgmGradeAtEntry ?? null,
        rrgQuadrant: incoming.rrgQuadrantAtEntry ?? null,
        sector: incoming.sector || 'Unclassified',
      })
    : null;
  const vgmScoreAtEntry =
    typeof incoming.vgmScoreAtEntry === 'number' && Number.isFinite(incoming.vgmScoreAtEntry)
      ? Math.round(incoming.vgmScoreAtEntry)
      : computedIntel?.vgmScore ?? null;
  const vgmGradeAtEntry =
    normalizeVgmGrade(incoming.vgmGradeAtEntry) ?? computedIntel?.vgmGrade ?? null;
  const rrgQuadrantAtEntry =
    normalizeRrgQuadrant(incoming.rrgQuadrantAtEntry) ?? computedIntel?.rrgQuadrant ?? null;
  const intelAlignmentAtEntry =
    computedIntel?.alignment ??
    (incoming.intelAlignmentAtEntry ? incoming.intelAlignmentAtEntry.toUpperCase() : null);
  const intelScoreAtEntry =
    computedIntel?.intelScore ??
    (typeof incoming.intelScoreAtEntry === 'number' && Number.isFinite(incoming.intelScoreAtEntry)
      ? Math.round(incoming.intelScoreAtEntry)
      : null);
  return {
    id: incoming.id,
    ticker: incoming.ticker.toUpperCase(),
    sector: incoming.sector || 'Unclassified',
    universe: incoming.universe || 'CUSTOM',
    timeframe: incoming.timeframe,
    style: incoming.style,
    mode: incoming.mode,
    gateMode: incoming.gateMode,
    side,
    status: 'OPEN',
    entrySignal: incoming.signal,
    entryStars: incoming.stars,
    entryDateIst: incoming.dateIst,
    entryTimeIst: incoming.timeIst,
    entryTimestampMs: incoming.timestampMs,
    entrySpotPrice: incoming.spotPrice,
    currentSpotPrice: incoming.spotPrice,
    spotMfePct: 0,
    spotMaePct: 0,
    barsHeld: 0,
    lastBarTimestampMs: incoming.timestampMs,
    addCount: 0,
    pyramidAdds: [],
    exitSignal: null,
    exitReason: null,
    exitDateIst: null,
    exitTimeIst: null,
    exitTimestampMs: null,
    exitSpotPrice: null,
    spotExitPct: null,
    flippedToTradeId: null,
    flippedFromTradeId,
    isFno: incoming.isFno,
    optionType: incoming.isFno ? (side === 'LONG' ? 'CE' : 'PE') : null,
    strike: null,
    expiry: null,
    tradingSymbol: null,
    entryOptionPrice: null,
    currentOptionPrice: null,
    exitOptionPrice: null,
    optionPriceStatus: incoming.isFno ? 'AWAITING_QUOTE' : 'N_A',
    optionQuoteReason: null,
    optionDataSource: null,
    target1Pct: t1,
    target2Pct: t2,
    target3Pct: t3,
    t1Hit: false,
    t2Hit: false,
    t3Hit: false,
    t1HitAtIso: null,
    t2HitAtIso: null,
    t3HitAtIso: null,
    t1HitDateIst: null,
    t1HitTimeIst: null,
    t2HitDateIst: null,
    t2HitTimeIst: null,
    t3HitDateIst: null,
    t3HitTimeIst: null,
    peakOptionPrice: null,
    peakOptionGainPct: null,
    peakOptionAtDateIst: null,
    peakOptionAtTimeIst: null,
    peakOptionAtTimestampMs: null,
    optionCurrentGainPct: null,
    optionExitGainPct: null,
    scaledExitsCount: 0,
    remainingThirds: 3,
    realizedScaleOutPct: null,
    scaledOptionPnlPct: null,
    peakBeforeExitGainPct: null,
    rollCount: 0,
    realizedRollPnlPct: 0,
    rollHistory: [],
    vgmScoreAtEntry,
    vgmGradeAtEntry,
    rrgQuadrantAtEntry,
    intelAlignmentAtEntry,
    intelScoreAtEntry,
    updatedAtIso: nowIso,
  };
}

function closeTrade(
  open: HmLifecycleTrade,
  incoming: IncomingLifecycleSignal,
  reason: LifecycleExitReason,
  flippedToTradeId: string | null = null
): HmLifecycleTrade {
  const updated = updateSpotExcursions(open, incoming.spotPrice, incoming.timestampMs);
  const exitPct = computeSpotPct(updated.entrySpotPrice, incoming.spotPrice, updated.side);
  const optExitPx = updated.currentOptionPrice;
  const optExitGain =
    updated.entryOptionPrice && updated.entryOptionPrice > 0 && optExitPx && optExitPx > 0
      ? round2(
          updated.realizedRollPnlPct +
            ((optExitPx - updated.entryOptionPrice) / updated.entryOptionPrice) * 100
        )
      : updated.optionCurrentGainPct;
  const closed: HmLifecycleTrade = {
    ...updated,
    status: 'CLOSED',
    exitSignal: incoming.signal,
    exitReason: reason,
    exitDateIst: incoming.dateIst,
    exitTimeIst: incoming.timeIst,
    exitTimestampMs: incoming.timestampMs,
    exitSpotPrice: incoming.spotPrice,
    spotExitPct: exitPct,
    flippedToTradeId,
    exitOptionPrice: optExitPx,
    optionExitGainPct: optExitGain,
    updatedAtIso: incoming.nowIso ?? new Date().toISOString(),
  };
  const scaled = computeScaledExitMetrics(closed);
  return {
    ...closed,
    scaledExitsCount: scaled.scaledExitsCount,
    remainingThirds: scaled.remainingThirds,
    realizedScaleOutPct: scaled.realizedScaleOutPct,
    scaledOptionPnlPct: scaled.scaledOptionPnlPct,
    peakBeforeExitGainPct:
      closed.peakBeforeExitGainPct ?? closed.peakOptionGainPct ?? null,
  };
}

export function applySignalToOpenPosition(
  open: HmLifecycleTrade | null,
  incoming: IncomingLifecycleSignal
): TransitionOutcome {
  const action = classifyHmSignalAction(incoming.signal);

  if (!open) {
    if (action === 'LONG_ENTRY') {
      return { kind: 'OPEN', opened: makeOpenTrade(incoming, 'LONG') };
    }
    if (action === 'SHORT_ENTRY') {
      return { kind: 'OPEN', opened: makeOpenTrade(incoming, 'SHORT') };
    }
    return { kind: 'NOOP' };
  }

  // Always refresh spot excursions even on neutral/ignored bars
  const refreshed = updateSpotExcursions(open, incoming.spotPrice, incoming.timestampMs);

  // Explicit exit signals close flat (same timeframe only)
  if (
    action === 'EXIT_ANY' ||
    (action === 'EXIT_LONG' && open.side === 'LONG') ||
    (action === 'EXIT_SHORT' && open.side === 'SHORT')
  ) {
    return { kind: 'CLOSE', closed: closeTrade(refreshed, incoming, 'EXIT_SIGNAL') };
  }

  // Same-direction entry -> Pyramid / Add count (avoid duplicate adds on exact same bar)
  if (
    (open.side === 'LONG' && action === 'LONG_ENTRY') ||
    (open.side === 'SHORT' && action === 'SHORT_ENTRY')
  ) {
    const alreadyAddedOnBar =
      open.entryTimestampMs === incoming.timestampMs ||
      open.pyramidAdds.some((a) => a.timestampMs === incoming.timestampMs);
    if (alreadyAddedOnBar) {
      return { kind: 'NOOP', updatedOpen: refreshed };
    }
    const adds: LifecyclePyramidAdd[] = [
      ...refreshed.pyramidAdds,
      {
        dateIst: incoming.dateIst,
        timeIst: incoming.timeIst,
        timestampMs: incoming.timestampMs,
        signal: incoming.signal,
        spotPrice: incoming.spotPrice,
        stars: incoming.stars,
      },
    ];
    return {
      kind: 'PYRAMID',
      updatedOpen: {
        ...refreshed,
        addCount: adds.length,
        pyramidAdds: adds,
        updatedAtIso: incoming.nowIso ?? new Date().toISOString(),
      },
    };
  }

  // Opposite-direction entry -> Close current & immediately flip
  if (
    (open.side === 'LONG' && action === 'SHORT_ENTRY') ||
    (open.side === 'SHORT' && action === 'LONG_ENTRY')
  ) {
    const newSide: LifecycleSide = action === 'LONG_ENTRY' ? 'LONG' : 'SHORT';
    const flipId = incoming.flippedId ?? `${incoming.id}_flip`;
    const closed = closeTrade(refreshed, incoming, 'OPPOSITE_FLIP', flipId);
    const opened = makeOpenTrade({ ...incoming, id: flipId }, newSide, open.id);
    return { kind: 'CLOSE_AND_FLIP', closed, opened };
  }

  return { kind: 'NOOP', updatedOpen: refreshed };
}

export function evaluateOptionTargetHits(
  trade: HmLifecycleTrade,
  params: {
    currentOptionPrice?: number | null;
    highAfterEntry?: number | null;
    hitTimestampIso?: string;
    dataSource?: string | null;
  }
): HmLifecycleTrade {
  const entryPx = trade.entryOptionPrice;
  if (!trade.isFno || !entryPx || entryPx <= 0) {
    return trade;
  }
  const next = { ...trade };
  const stamp = params.hitTimestampIso ?? new Date().toISOString();
  if (params.dataSource) next.optionDataSource = params.dataSource;

  const curPx =
    typeof params.currentOptionPrice === 'number' && params.currentOptionPrice > 0
      ? params.currentOptionPrice
      : next.currentOptionPrice;
  if (curPx && curPx > 0) {
    next.currentOptionPrice = round2(curPx);
    next.optionPriceStatus = 'LIVE';
    const legGainPct = ((curPx - entryPx) / entryPx) * 100;
    next.optionCurrentGainPct = round2(next.realizedRollPnlPct + legGainPct);
    if (next.status === 'CLOSED' && next.exitOptionPrice === null) {
      next.exitOptionPrice = round2(curPx);
      next.optionExitGainPct = next.optionCurrentGainPct;
    }
  }

  const candidateHigh = Math.max(
    params.highAfterEntry && params.highAfterEntry > 0 ? params.highAfterEntry : 0,
    curPx && curPx > 0 ? curPx : 0,
    next.peakOptionPrice ?? 0
  );

  if (candidateHigh > 0) {
    next.peakOptionPrice = round2(candidateHigh);
    const legPeakGain = ((candidateHigh - entryPx) / entryPx) * 100;
    const totalPeakGain = round2(next.realizedRollPnlPct + legPeakGain);
    if (next.peakOptionGainPct === null || totalPeakGain > next.peakOptionGainPct) {
      next.peakOptionGainPct = totalPeakGain;
    }
    const peak = next.peakOptionGainPct ?? 0;
    if (!next.t1Hit && peak >= next.target1Pct) {
      next.t1Hit = true;
      next.t1HitAtIso = stamp;
    }
    if (!next.t2Hit && peak >= next.target2Pct) {
      next.t2Hit = true;
      next.t2HitAtIso = stamp;
    }
    if (!next.t3Hit && peak >= next.target3Pct) {
      next.t3Hit = true;
      next.t3HitAtIso = stamp;
    }
  }

  const scaled = computeScaledExitMetrics(next);
  next.scaledExitsCount = scaled.scaledExitsCount;
  next.remainingThirds = scaled.remainingThirds;
  next.realizedScaleOutPct = scaled.realizedScaleOutPct;
  next.scaledOptionPnlPct = scaled.scaledOptionPnlPct;
  if (next.status === 'OPEN') {
    next.peakBeforeExitGainPct = next.peakOptionGainPct;
  } else if (next.peakBeforeExitGainPct === null || next.peakBeforeExitGainPct === undefined) {
    next.peakBeforeExitGainPct = next.peakOptionGainPct;
  }

  next.updatedAtIso = stamp;
  return next;
}

export interface OptionCandleBar {
  timestamp: number;
  open?: number;
  high: number;
  low?: number;
  close: number;
  volume?: number;
}

function barEpochMs(ts: number): number {
  return ts > 1e12 ? ts : ts * 1000;
}

export interface ScaledExitBreakdown {
  t1Exited: boolean;
  t2Exited: boolean;
  t3Exited: boolean;
  scaledExitsCount: number;
  openThirds: number; // thirds not exited via targets (still open OR exited on reversal)
  remainingThirds: number; // thirds still actively held right now (0 once CLOSED)
  realizedScaleOutPct: number | null;
  scaledOptionPnlPct: number | null;
  t1ExitPrice: number | null;
  t2ExitPrice: number | null;
  t3ExitPrice: number | null;
}

function isTargetFilledBeforeReversal(
  trade: Pick<
    HmLifecycleTrade,
    'status' | 'timeframe' | 'exitTimestampMs' | 'exitDateIst'
  >,
  hit: boolean,
  hitAtIso?: string | null,
  hitDateIst?: string | null
): boolean {
  if (!hit) return false;
  if (trade.status !== 'CLOSED') return true;
  const isDailyOrHigher =
    trade.timeframe === '1d' || trade.timeframe === '1w' || trade.timeframe === '1M';
  if (isDailyOrHigher && hitDateIst && trade.exitDateIst) {
    return hitDateIst <= trade.exitDateIst;
  }
  if (hitAtIso && typeof trade.exitTimestampMs === 'number') {
    const hitMs = Date.parse(hitAtIso);
    if (Number.isFinite(hitMs)) {
      return hitMs <= trade.exitTimestampMs;
    }
  }
  return true;
}

/**
 * Computes the 1/3-1/3-1/3 scaled exit breakdown:
 * - Exits 1/3 at T1, 1/3 at T2, 1/3 at T3 (only counting targets hit at or before reversal on closed trades).
 * - Any remaining thirds value at current option gain (if OPEN) or reversal exit gain (if CLOSED).
 * - Post-reversal target hits remain marked sticky by the tracker without inflating realized exit P&L.
 */
export function computeScaledExitMetrics(
  trade: Pick<
    HmLifecycleTrade,
    | 'isFno'
    | 'status'
    | 'timeframe'
    | 'entryOptionPrice'
    | 'optionCurrentGainPct'
    | 'optionExitGainPct'
    | 'exitTimestampMs'
    | 'exitDateIst'
    | 'target1Pct'
    | 'target2Pct'
    | 'target3Pct'
    | 't1Hit'
    | 't2Hit'
    | 't3Hit'
    | 't1HitAtIso'
    | 't2HitAtIso'
    | 't3HitAtIso'
    | 't1HitDateIst'
    | 't2HitDateIst'
    | 't3HitDateIst'
  >
): ScaledExitBreakdown {
  const t1Exited = isTargetFilledBeforeReversal(
    trade,
    trade.t1Hit,
    trade.t1HitAtIso,
    trade.t1HitDateIst
  );
  const t2Exited = isTargetFilledBeforeReversal(
    trade,
    trade.t2Hit,
    trade.t2HitAtIso,
    trade.t2HitDateIst
  );
  const t3Exited = isTargetFilledBeforeReversal(
    trade,
    trade.t3Hit,
    trade.t3HitAtIso,
    trade.t3HitDateIst
  );

  const scaledExitsCount = (t1Exited ? 1 : 0) + (t2Exited ? 1 : 0) + (t3Exited ? 1 : 0);
  const openThirds = 3 - scaledExitsCount;
  const remainingThirds = trade.status === 'CLOSED' ? 0 : openThirds;

  const entryPx = trade.entryOptionPrice;
  if (!trade.isFno || !entryPx || entryPx <= 0) {
    return {
      t1Exited,
      t2Exited,
      t3Exited,
      scaledExitsCount,
      openThirds,
      remainingThirds,
      realizedScaleOutPct: null,
      scaledOptionPnlPct: null,
      t1ExitPrice: null,
      t2ExitPrice: null,
      t3ExitPrice: null,
    };
  }

  const realizedSumPct =
    (t1Exited ? trade.target1Pct : 0) +
    (t2Exited ? trade.target2Pct : 0) +
    (t3Exited ? trade.target3Pct : 0);
  const realizedScaleOutPct = round2(realizedSumPct / 3);

  const residualGain =
    openThirds === 0
      ? 0
      : trade.status === 'CLOSED'
        ? (trade.optionExitGainPct ?? trade.optionCurrentGainPct ?? 0)
        : (trade.optionCurrentGainPct ?? 0);
  const scaledOptionPnlPct = round2((realizedSumPct + openThirds * residualGain) / 3);

  return {
    t1Exited,
    t2Exited,
    t3Exited,
    scaledExitsCount,
    openThirds,
    remainingThirds,
    realizedScaleOutPct,
    scaledOptionPnlPct,
    t1ExitPrice: round2(entryPx * (1 + trade.target1Pct / 100)),
    t2ExitPrice: round2(entryPx * (1 + trade.target2Pct / 100)),
    t3ExitPrice: round2(entryPx * (1 + trade.target3Pct / 100)),
  };
}

/**
 * Returns true when a trade's recorded peak or any sticky target hit occurred at or before
 * the signal entry candle timestamp (an artifact of the older inclusive >= filter).
 */
export function hasTaintedOptionPeakOrTarget(
  trade: Pick<
    HmLifecycleTrade,
    | 'entryTimestampMs'
    | 'entryDateIst'
    | 'entryTimeIst'
    | 'peakOptionAtTimestampMs'
    | 't1Hit'
    | 't1HitDateIst'
    | 't1HitTimeIst'
    | 't2Hit'
    | 't2HitDateIst'
    | 't2HitTimeIst'
    | 't3Hit'
    | 't3HitDateIst'
    | 't3HitTimeIst'
  >,
  sinceMsOverride?: number
): boolean {
  const sinceMs = sinceMsOverride ?? trade.entryTimestampMs;
  if (
    typeof trade.peakOptionAtTimestampMs === 'number' &&
    trade.peakOptionAtTimestampMs <= sinceMs
  ) {
    return true;
  }
  const sameEntryStamp = (hit: boolean, d?: string | null, t?: string | null) =>
    hit && Boolean(d) && Boolean(t) && d === trade.entryDateIst && t === trade.entryTimeIst;
  return (
    sameEntryStamp(trade.t1Hit, trade.t1HitDateIst, trade.t1HitTimeIst) ||
    sameEntryStamp(trade.t2Hit, trade.t2HitDateIst, trade.t2HitTimeIst) ||
    sameEntryStamp(trade.t3Hit, trade.t3HitDateIst, trade.t3HitTimeIst)
  );
}

/**
 * Single-pass evaluator over option OHLC candles:
 * 1. Locks entryOptionPrice to the option candle `close` matching the exact signal timestamp `sinceMs`
 *    (or liveLtp if no matching historical bar exists).
 * 2. Scans strictly `barMs > sinceMs` (or `dateIst > entryDateIst` on daily+) chronologically
 *    so the entry candle's pre-close high NEVER leaks into peak/targets, while still never freezing
 *    at exit/flip. Live LTP still counts when it exceeds entryOptionPrice.
 */
export function evaluateOptionPathFromBars(
  trade: HmLifecycleTrade,
  bars: OptionCandleBar[],
  opts?: {
    sinceTimestampMs?: number;
    liveLtp?: number | null;
    dataSource?: string | null;
    nowIso?: string;
    forceEntryFromBars?: boolean;
    resetPeakAndTargets?: boolean;
  }
): HmLifecycleTrade {
  if (!trade.isFno || !trade.optionType) return trade;
  const next: HmLifecycleTrade = { ...trade };
  const stampIso = opts?.nowIso ?? new Date().toISOString();
  const sinceMs = opts?.sinceTimestampMs ?? next.entryTimestampMs;
  if (opts?.dataSource) next.optionDataSource = opts.dataSource;

  const sorted = [...bars]
    .filter((b) => Number.isFinite(b.timestamp) && b.high > 0 && b.close > 0)
    .map((b) => ({ ...b, tsMs: barEpochMs(b.timestamp) }))
    .sort((a, b) => a.tsMs - b.tsMs);

  const isDailyOrHigher =
    next.timeframe === '1d' || next.timeframe === '1w' || next.timeframe === '1M';
  const sinceIst = resolveCanonicalSignalTimestamp(sinceMs, next.timeframe);

  const hasValidLiveLtp = typeof opts?.liveLtp === 'number' && opts.liveLtp > 0;
  const shouldReset =
    Boolean(opts?.resetPeakAndTargets) || hasTaintedOptionPeakOrTarget(next, sinceMs);
  if (shouldReset && (sorted.length > 0 || hasValidLiveLtp)) {
    next.peakOptionPrice = null;
    next.peakOptionGainPct = null;
    next.peakOptionAtDateIst = null;
    next.peakOptionAtTimeIst = null;
    next.peakOptionAtTimestampMs = null;
    next.peakBeforeExitGainPct = null;
    next.t1Hit = false;
    next.t1HitAtIso = null;
    next.t1HitDateIst = null;
    next.t1HitTimeIst = null;
    next.t2Hit = false;
    next.t2HitAtIso = null;
    next.t2HitDateIst = null;
    next.t2HitTimeIst = null;
    next.t3Hit = false;
    next.t3HitAtIso = null;
    next.t3HitDateIst = null;
    next.t3HitTimeIst = null;
  }

  // 1. Resolve entryOptionPrice from the exact candle at signal time `sinceMs` (candle close at T).
  // STRICT: never fall back to a future trading day's bar (sorted[0]) — missing entry-day bars
  // must remain unquoted rather than inventing identical returns across different entry times.
  const needsEntry =
    opts?.forceEntryFromBars || !next.entryOptionPrice || next.entryOptionPrice <= 0;
  if (needsEntry && sorted.length > 0) {
    let entryBar: (typeof sorted)[number] | null = null;
    if (isDailyOrHigher) {
      // Match same IST trading date first, else latest bar <= entryDateIst (never a future bar).
      const sameDay = sorted.find(
        (b) => resolveCanonicalSignalTimestamp(b.tsMs, next.timeframe).dateIst === sinceIst.dateIst
      );
      if (sameDay) {
        entryBar = sameDay;
      } else {
        const beforeOrAt = sorted.filter(
          (b) => resolveCanonicalSignalTimestamp(b.tsMs, '1d').dateIst <= sinceIst.dateIst
        );
        entryBar = beforeOrAt.length > 0 ? beforeOrAt[beforeOrAt.length - 1] : null;
      }
    } else {
      // Intraday: require a candle at/before sinceMs on the EXACT same IST trading day.
      const atOrBefore = sorted.filter(
        (b) =>
          b.tsMs <= sinceMs &&
          resolveCanonicalSignalTimestamp(b.tsMs, '1d').dateIst === sinceIst.dateIst
      );
      entryBar = atOrBefore.length > 0 ? atOrBefore[atOrBefore.length - 1] : null;
    }

    if (entryBar && entryBar.close > 0) {
      next.entryOptionPrice = round2(entryBar.close);
      next.optionQuoteReason = null;
      next.optionPriceStatus = 'LIVE';
    }
  }

  // Live LTP fallback only for OPEN trades initiated today (never price historical CLOSED trades with today's LTP).
  const todayIst = resolveCanonicalSignalTimestamp(Date.now(), '1d').dateIst;
  const allowLiveLtpAsEntry =
    next.status === 'OPEN' && next.entryDateIst === todayIst;
  if ((!next.entryOptionPrice || next.entryOptionPrice <= 0) && hasValidLiveLtp && allowLiveLtpAsEntry) {
    next.entryOptionPrice = round2(opts!.liveLtp!);
    next.optionQuoteReason = null;
    next.optionPriceStatus = 'LIVE';
  }

  const entryPx = next.entryOptionPrice;
  if (!entryPx || entryPx <= 0) {
    return next;
  }

  // 2. Filter strictly post-entry candles (> sinceMs; on daily+ strictly after entryDateIst).
  // Entry is taken at the CLOSE of candle T, so candle T's own high occurred BEFORE entry.
  const postEntryBars = sorted.filter((b) => {
    if (isDailyOrHigher) {
      return resolveCanonicalSignalTimestamp(b.tsMs, '1d').dateIst > sinceIst.dateIst;
    }
    return b.tsMs > sinceMs;
  });

  // 3. Walk chronologically: never uncheck valid post-entry targets, never freeze at exit/flip
  let curPx = next.currentOptionPrice;
  if (postEntryBars.length > 0) {
    curPx = postEntryBars[postEntryBars.length - 1].close;
  } else if (sorted.length > 0) {
    curPx = sorted[sorted.length - 1].close;
  }
  if (hasValidLiveLtp) {
    curPx = opts!.liveLtp!;
  }

  if (curPx && curPx > 0) {
    next.currentOptionPrice = round2(curPx);
    next.optionPriceStatus = 'LIVE';
    next.optionQuoteReason = null;
    const legGain = ((curPx - entryPx) / entryPx) * 100;
    next.optionCurrentGainPct = round2(next.realizedRollPnlPct + legGain);
    if (next.status === 'CLOSED' && next.exitOptionPrice === null) {
      next.exitOptionPrice = round2(curPx);
      next.optionExitGainPct = next.optionCurrentGainPct;
    }
  }

  // Evaluate each strictly post-entry candle high in chronological order for peak & exact target hit time
  const evalBars: Array<{ tsMs: number; high: number }> = postEntryBars.map((b) => ({
    tsMs: b.tsMs,
    high: b.high,
  }));
  // Include live LTP whenever it exceeds entryOptionPrice (even outside market hours, per user preference)
  if (hasValidLiveLtp && opts!.liveLtp! > entryPx) {
    evalBars.push({ tsMs: Date.now(), high: opts!.liveLtp! });
  }

  let peakBeforeExit: number | null =
    typeof next.peakBeforeExitGainPct === 'number' ? next.peakBeforeExitGainPct : null;

  for (const bar of evalBars) {
    const legPeakGain = ((bar.high - entryPx) / entryPx) * 100;
    const totalPeakGain = round2(next.realizedRollPnlPct + legPeakGain);
    const barIst = resolveCanonicalSignalTimestamp(bar.tsMs, next.timeframe);
    const barIso = new Date(barIst.timestampMs).toISOString();

    const beforeOrAtReversal =
      next.status !== 'CLOSED' ||
      (isDailyOrHigher && next.exitDateIst
        ? barIst.dateIst <= next.exitDateIst
        : typeof next.exitTimestampMs === 'number'
          ? barIst.timestampMs <= next.exitTimestampMs
          : true);
    if (beforeOrAtReversal) {
      peakBeforeExit =
        peakBeforeExit === null ? totalPeakGain : Math.max(peakBeforeExit, totalPeakGain);
    }

    if (
      next.peakOptionPrice === null ||
      bar.high > next.peakOptionPrice ||
      next.peakOptionGainPct === null ||
      totalPeakGain > next.peakOptionGainPct
    ) {
      next.peakOptionPrice = round2(Math.max(bar.high, next.peakOptionPrice ?? 0));
      next.peakOptionGainPct =
        next.peakOptionGainPct === null
          ? totalPeakGain
          : Math.max(totalPeakGain, next.peakOptionGainPct);
      next.peakOptionAtDateIst = barIst.dateIst;
      next.peakOptionAtTimeIst = barIst.timeIst;
      next.peakOptionAtTimestampMs = barIst.timestampMs;
    }

    if (!next.t1Hit && totalPeakGain >= next.target1Pct) {
      next.t1Hit = true;
      next.t1HitAtIso = barIso;
      next.t1HitDateIst = barIst.dateIst;
      next.t1HitTimeIst = barIst.timeIst;
    }
    if (!next.t2Hit && totalPeakGain >= next.target2Pct) {
      next.t2Hit = true;
      next.t2HitAtIso = barIso;
      next.t2HitDateIst = barIst.dateIst;
      next.t2HitTimeIst = barIst.timeIst;
    }
    if (!next.t3Hit && totalPeakGain >= next.target3Pct) {
      next.t3Hit = true;
      next.t3HitAtIso = barIso;
      next.t3HitDateIst = barIst.dateIst;
      next.t3HitTimeIst = barIst.timeIst;
    }
  }

  // Ensure peak is at least max(entryOptionPrice, currentOptionPrice) once quoted (with null hit time while awaiting next bar)
  const floorPeakPx = Math.max(entryPx, next.currentOptionPrice ?? 0);
  if (entryPx > 0 && (next.peakOptionPrice === null || floorPeakPx > next.peakOptionPrice)) {
    next.peakOptionPrice = round2(floorPeakPx);
    const floorGain = round2(
      next.realizedRollPnlPct + ((floorPeakPx - entryPx) / entryPx) * 100
    );
    next.peakOptionGainPct =
      next.peakOptionGainPct === null
        ? floorGain
        : Math.max(next.peakOptionGainPct, floorGain);
  }
  next.peakBeforeExitGainPct =
    peakBeforeExit !== null ? round2(peakBeforeExit) : round2(next.realizedRollPnlPct);

  // Recompute 1/3 at T1, 1/3 at T2, 1/3 at T3 scaled exit metrics
  const scaled = computeScaledExitMetrics(next);
  next.scaledExitsCount = scaled.scaledExitsCount;
  next.remainingThirds = scaled.remainingThirds;
  next.realizedScaleOutPct = scaled.realizedScaleOutPct;
  next.scaledOptionPnlPct = scaled.scaledOptionPnlPct;

  next.updatedAtIso = stampIso;
  return next;
}

export function applyOptionRollover(
  trade: HmLifecycleTrade,
  params: {
    rolledAtDateIst: string;
    rolledAtTimeIst: string;
    oldCloseOptionPrice: number | null;
    newTradingSymbol: string | null;
    newStrike: number;
    newExpiry: string;
    newEntryOptionPrice: number | null;
    dataSource?: string | null;
  }
): HmLifecycleTrade {
  const legGainPct =
    trade.entryOptionPrice &&
    trade.entryOptionPrice > 0 &&
    params.oldCloseOptionPrice &&
    params.oldCloseOptionPrice > 0
      ? round2(
          ((params.oldCloseOptionPrice - trade.entryOptionPrice) /
            trade.entryOptionPrice) *
            100
        )
      : null;

  const rollEntry: LifecycleOptionRoll = {
    rolledAtDateIst: params.rolledAtDateIst,
    rolledAtTimeIst: params.rolledAtTimeIst,
    oldTradingSymbol: trade.tradingSymbol,
    oldStrike: trade.strike ?? 0,
    oldExpiry: trade.expiry ?? '',
    oldEntryOptionPrice: trade.entryOptionPrice,
    oldCloseOptionPrice: params.oldCloseOptionPrice,
    legGainPct,
    newTradingSymbol: params.newTradingSymbol,
    newStrike: params.newStrike,
    newExpiry: params.newExpiry,
    newEntryOptionPrice: params.newEntryOptionPrice,
  };

  return {
    ...trade,
    rollCount: trade.rollCount + 1,
    realizedRollPnlPct: round2(trade.realizedRollPnlPct + (legGainPct ?? 0)),
    rollHistory: [...trade.rollHistory, rollEntry],
    tradingSymbol: params.newTradingSymbol,
    strike: params.newStrike,
    expiry: params.newExpiry,
    entryOptionPrice: params.newEntryOptionPrice,
    currentOptionPrice: params.newEntryOptionPrice,
    peakOptionPrice: params.newEntryOptionPrice,
    optionPriceStatus:
      params.newEntryOptionPrice && params.newEntryOptionPrice > 0
        ? 'LIVE'
        : 'AWAITING_QUOTE',
    optionDataSource: params.dataSource ?? trade.optionDataSource,
    updatedAtIso: new Date().toISOString(),
  };
}

export interface LifecycleTimeframeSummary {
  timeframe: string;
  targets: [number, number, number];
  total: number;
  openCount: number;
  closedCount: number;
  flippedCount: number;
  fnoCount: number;
  optionEvaluatedCount: number;
  winRatePct: number;
  avgSpotExitPct: number;
  avgOptionExitPct: number | null;
  avgOptionPeakPct: number | null;
  avgScaledOptionPnlPct: number | null;
  scaledOutFullCount: number;
  t1HitCount: number;
  t2HitCount: number;
  t3HitCount: number;
  t1HitRatePct: number;
  t2HitRatePct: number;
  t3HitRatePct: number;
  avgAdds: number;
  totalRolls: number;
  futLiveCount?: number;
  avgFutCurrPct?: number | null;
  avgFutPeakPct?: number | null;
  avgFutMarginPeakPct?: number | null;
}

function summarizeGroup(
  label: string,
  targets: [number, number, number],
  trades: HmLifecycleTrade[]
): LifecycleTimeframeSummary {
  const openCount = trades.filter((t) => t.status === 'OPEN').length;
  const closed = trades.filter((t) => t.status === 'CLOSED');
  const flippedCount = closed.filter((t) => t.exitReason === 'OPPOSITE_FLIP').length;
  const wins = closed.filter((t) => (t.spotExitPct ?? 0) > 0).length;
  const winRatePct = closed.length > 0 ? round1((wins / closed.length) * 100) : 0;
  const avgSpotExitPct =
    closed.length > 0
      ? round2(closed.reduce((a, t) => a + (t.spotExitPct ?? 0), 0) / closed.length)
      : 0;

  const fnoTrades = trades.filter((t) => t.isFno);
  const optEval = fnoTrades.filter(
    (t) => t.entryOptionPrice !== null && t.entryOptionPrice > 0
  );
  const optClosed = closed.filter((t) => t.optionExitGainPct !== null);
  const avgOptionExitPct =
    optClosed.length > 0
      ? round2(
          optClosed.reduce((a, t) => a + (t.optionExitGainPct ?? 0), 0) / optClosed.length
        )
      : null;
  const optWithPeak = optEval.filter((t) => t.peakOptionGainPct !== null);
  const avgOptionPeakPct =
    optWithPeak.length > 0
      ? round2(
          optWithPeak.reduce((a, t) => a + (t.peakOptionGainPct ?? 0), 0) / optWithPeak.length
        )
      : null;
  const scaledValues = optEval
    .map((t) =>
      typeof t.scaledOptionPnlPct === 'number'
        ? t.scaledOptionPnlPct
        : computeScaledExitMetrics(t).scaledOptionPnlPct
    )
    .filter((v): v is number => v !== null);
  const avgScaledOptionPnlPct =
    scaledValues.length > 0
      ? round2(scaledValues.reduce((a, v) => a + v, 0) / scaledValues.length)
      : null;
  const scaledOutFullCount = optEval.filter(
    (t) => (t.scaledExitsCount ?? computeScaledExitMetrics(t).scaledExitsCount) === 3
  ).length;

  const t1HitCount = optEval.filter((t) => t.t1Hit).length;
  const t2HitCount = optEval.filter((t) => t.t2Hit).length;
  const t3HitCount = optEval.filter((t) => t.t3Hit).length;

  return {
    timeframe: label,
    targets,
    total: trades.length,
    openCount,
    closedCount: closed.length,
    flippedCount,
    fnoCount: fnoTrades.length,
    optionEvaluatedCount: optEval.length,
    winRatePct,
    avgSpotExitPct,
    avgOptionExitPct,
    avgOptionPeakPct,
    avgScaledOptionPnlPct,
    scaledOutFullCount,
    t1HitCount,
    t2HitCount,
    t3HitCount,
    t1HitRatePct: optEval.length > 0 ? round1((t1HitCount / optEval.length) * 100) : 0,
    t2HitRatePct: optEval.length > 0 ? round1((t2HitCount / optEval.length) * 100) : 0,
    t3HitRatePct: optEval.length > 0 ? round1((t3HitCount / optEval.length) * 100) : 0,
    avgAdds:
      trades.length > 0
        ? round2(trades.reduce((a, t) => a + t.addCount, 0) / trades.length)
        : 0,
    totalRolls: trades.reduce((a, t) => a + t.rollCount, 0),
  };
}

export function summarizeLifecycleTrades(trades: HmLifecycleTrade[]): {
  overall: LifecycleTimeframeSummary;
  byTimeframe: LifecycleTimeframeSummary[];
} {
  const orderedTfs: LifecycleTimeframe[] = ['15m', '1h', '1d', '1w'];
  const byTimeframe = orderedTfs.map((tf) =>
    summarizeGroup(
      tf,
      getOptionTargetsForTimeframe(tf),
      trades.filter((t) => t.timeframe === tf)
    )
  );
  return {
    overall: summarizeGroup('ALL', [10, 20, 30], trades),
    byTimeframe,
  };
}

export type SignalEdgeVerdict =
  | 'STRONG_EDGE'
  | 'POSITIVE'
  | 'NEUTRAL'
  | 'NEGATIVE'
  | 'LOW_SAMPLE';

export interface LifecycleSignalEdgeRow {
  key: string;
  label: string;
  signal: string | null;
  timeframe: string | null;
  side: string | null;
  total: number;
  openCount: number;
  closedCount: number;
  flippedCount: number;
  winCount: number;
  lossCount: number;
  winRatePct: number;
  expectancyPct: number;
  avgWinPct: number;
  avgLossPct: number;
  payoffRatio: number | null;
  profitFactor: number | null;
  avgMfePct: number;
  avgMaePct: number;
  edgeRatio: number | null;
  captureRatioPct: number | null;
  avgHoldBars: number;
  avgAdds: number;
  fnoCount: number;
  optionEvaluatedCount: number;
  avgOptionPeakPct: number | null;
  avgOptionExitPct: number | null;
  avgScaledOptionPnlPct: number | null;
  t1HitRatePct: number;
  t2HitRatePct: number;
  t3HitRatePct: number;
  verdict: SignalEdgeVerdict;
}

export interface LifecycleSignalEdgeBundle {
  bySignal: LifecycleSignalEdgeRow[];
  bySignalTimeframe: LifecycleSignalEdgeRow[];
  byStarTier: LifecycleSignalEdgeRow[];
  bySide: LifecycleSignalEdgeRow[];
  byVgmGrade: LifecycleSignalEdgeRow[];
  byRrgQuadrant: LifecycleSignalEdgeRow[];
  byIntelAlignment: LifecycleSignalEdgeRow[];
}

function classifyEdgeVerdict(params: {
  closedCount: number;
  expectancyPct: number;
  profitFactor: number | null;
  winRatePct: number;
}): SignalEdgeVerdict {
  if (params.closedCount < 5) return 'LOW_SAMPLE';
  const pf = params.profitFactor ?? (params.expectancyPct > 0 ? 3 : 0);
  if (params.expectancyPct >= 1.5 && pf >= 1.8 && params.winRatePct >= 50) {
    return 'STRONG_EDGE';
  }
  if (params.expectancyPct > 0 && pf >= 1.2) return 'POSITIVE';
  if (params.expectancyPct < -0.5 || pf < 0.85) return 'NEGATIVE';
  return 'NEUTRAL';
}

function buildEdgeRow(
  meta: {
    key: string;
    label: string;
    signal?: string | null;
    timeframe?: string | null;
    side?: string | null;
  },
  trades: HmLifecycleTrade[]
): LifecycleSignalEdgeRow {
  const openCount = trades.filter((t) => t.status === 'OPEN').length;
  const closed = trades.filter((t) => t.status === 'CLOSED');
  const flippedCount = closed.filter((t) => t.exitReason === 'OPPOSITE_FLIP').length;

  const winners = closed.filter((t) => (t.spotExitPct ?? 0) > 0);
  const losers = closed.filter((t) => (t.spotExitPct ?? 0) < 0);
  const winCount = winners.length;
  const lossCount = losers.length;
  const winRatePct = closed.length > 0 ? round1((winCount / closed.length) * 100) : 0;

  const grossWin = winners.reduce((a, t) => a + (t.spotExitPct ?? 0), 0);
  const grossLoss = losers.reduce((a, t) => a + Math.abs(t.spotExitPct ?? 0), 0);
  const avgWinPct = winCount > 0 ? round2(grossWin / winCount) : 0;
  const avgLossPct = lossCount > 0 ? round2(-(grossLoss / lossCount)) : 0;
  const payoffRatio =
    lossCount > 0 && grossLoss > 0
      ? round2((grossWin / Math.max(1, winCount)) / (grossLoss / lossCount))
      : null;
  const profitFactor = grossLoss > 0 ? round2(grossWin / grossLoss) : null;
  const expectancyPct =
    closed.length > 0
      ? round2(closed.reduce((a, t) => a + (t.spotExitPct ?? 0), 0) / closed.length)
      : 0;

  const avgMfePct =
    trades.length > 0
      ? round2(trades.reduce((a, t) => a + Math.max(0, t.spotMfePct), 0) / trades.length)
      : 0;
  const avgMaePct =
    trades.length > 0
      ? round2(trades.reduce((a, t) => a + Math.min(0, t.spotMaePct), 0) / trades.length)
      : 0;
  const absMae = Math.abs(avgMaePct);
  const edgeRatio = absMae > 0.01 ? round2(avgMfePct / absMae) : null;

  const winWithMfe = winners.filter((t) => t.spotMfePct > 0.01);
  const captureRatioPct =
    winWithMfe.length > 0
      ? round1(
          (winWithMfe.reduce(
            (a, t) => a + Math.min(1, Math.max(0, (t.spotExitPct ?? 0) / t.spotMfePct)),
            0
          ) /
            winWithMfe.length) *
            100
        )
      : null;

  const avgHoldBars =
    trades.length > 0
      ? round1(trades.reduce((a, t) => a + t.barsHeld, 0) / trades.length)
      : 0;
  const avgAdds =
    trades.length > 0
      ? round2(trades.reduce((a, t) => a + t.addCount, 0) / trades.length)
      : 0;

  const fnoTrades = trades.filter((t) => t.isFno);
  const optEval = fnoTrades.filter(
    (t) => t.entryOptionPrice !== null && t.entryOptionPrice > 0
  );
  const optPeak = optEval.filter((t) => t.peakOptionGainPct !== null);
  const optClosed = closed.filter((t) => t.optionExitGainPct !== null);

  const avgOptionPeakPct =
    optPeak.length > 0
      ? round2(optPeak.reduce((a, t) => a + (t.peakOptionGainPct ?? 0), 0) / optPeak.length)
      : null;
  const avgOptionExitPct =
    optClosed.length > 0
      ? round2(
          optClosed.reduce((a, t) => a + (t.optionExitGainPct ?? 0), 0) / optClosed.length
        )
      : null;
  const scaledValues = optEval
    .map((t) =>
      typeof t.scaledOptionPnlPct === 'number'
        ? t.scaledOptionPnlPct
        : computeScaledExitMetrics(t).scaledOptionPnlPct
    )
    .filter((v): v is number => v !== null);
  const avgScaledOptionPnlPct =
    scaledValues.length > 0
      ? round2(scaledValues.reduce((a, v) => a + v, 0) / scaledValues.length)
      : null;

  const t1HitRatePct =
    optEval.length > 0
      ? round1((optEval.filter((t) => t.t1Hit).length / optEval.length) * 100)
      : 0;
  const t2HitRatePct =
    optEval.length > 0
      ? round1((optEval.filter((t) => t.t2Hit).length / optEval.length) * 100)
      : 0;
  const t3HitRatePct =
    optEval.length > 0
      ? round1((optEval.filter((t) => t.t3Hit).length / optEval.length) * 100)
      : 0;

  return {
    key: meta.key,
    label: meta.label,
    signal: meta.signal ?? null,
    timeframe: meta.timeframe ?? null,
    side: meta.side ?? null,
    total: trades.length,
    openCount,
    closedCount: closed.length,
    flippedCount,
    winCount,
    lossCount,
    winRatePct,
    expectancyPct,
    avgWinPct,
    avgLossPct,
    payoffRatio,
    profitFactor,
    avgMfePct,
    avgMaePct,
    edgeRatio,
    captureRatioPct,
    avgHoldBars,
    avgAdds,
    fnoCount: fnoTrades.length,
    optionEvaluatedCount: optEval.length,
    avgOptionPeakPct,
    avgOptionExitPct,
    avgScaledOptionPnlPct,
    t1HitRatePct,
    t2HitRatePct,
    t3HitRatePct,
    verdict: classifyEdgeVerdict({
      closedCount: closed.length,
      expectancyPct,
      profitFactor,
      winRatePct,
    }),
  };
}

function groupAndBuildEdge(
  trades: HmLifecycleTrade[],
  keyFn: (t: HmLifecycleTrade) => {
    key: string;
    label: string;
    signal?: string | null;
    timeframe?: string | null;
    side?: string | null;
  }
): LifecycleSignalEdgeRow[] {
  const map = new Map<
    string,
    { meta: ReturnType<typeof keyFn>; list: HmLifecycleTrade[] }
  >();
  for (const t of trades) {
    const meta = keyFn(t);
    const existing = map.get(meta.key);
    if (existing) existing.list.push(t);
    else map.set(meta.key, { meta, list: [t] });
  }
  return Array.from(map.values())
    .map(({ meta, list }) => buildEdgeRow(meta, list))
    .sort((a, b) => {
      if (b.expectancyPct !== a.expectancyPct) return b.expectancyPct - a.expectancyPct;
      if (b.winRatePct !== a.winRatePct) return b.winRatePct - a.winRatePct;
      return b.total - a.total;
    });
}

export function computeSignalEdgeMetrics(
  trades: HmLifecycleTrade[]
): LifecycleSignalEdgeBundle {
  return {
    bySignal: groupAndBuildEdge(trades, (t) => ({
      key: t.entrySignal,
      label: t.entrySignal,
      signal: t.entrySignal,
      side: t.side,
    })),
    bySignalTimeframe: groupAndBuildEdge(trades, (t) => ({
      key: `${t.entrySignal}::${t.timeframe}`,
      label: `${t.entrySignal} · ${t.timeframe.toUpperCase()}`,
      signal: t.entrySignal,
      timeframe: t.timeframe,
      side: t.side,
    })),
    byStarTier: groupAndBuildEdge(trades, (t) => ({
      key: `STAR_${t.entryStars}`,
      label: `${t.entryStars}★ Setups`,
    })).sort((a, b) => b.key.localeCompare(a.key)),
    bySide: groupAndBuildEdge(trades, (t) => ({
      key: t.side,
      label: t.side === 'LONG' ? 'LONG · ATM CE' : 'SHORT · ATM PE',
      side: t.side,
    })),
    byVgmGrade: groupAndBuildEdge(trades, (t) => {
      const grade = normalizeVgmGrade(t.vgmGradeAtEntry);
      if (!grade) {
        return { key: 'UNKNOWN', label: 'Legacy (No VGM)' };
      }
      return { key: grade, label: `VGM ${grade}` };
    }).sort((a, b) => {
      const order: Record<string, number> = { A: 0, B: 1, C: 2, D: 3, F: 4, UNKNOWN: 5 };
      return (order[a.key] ?? 9) - (order[b.key] ?? 9);
    }),
    byRrgQuadrant: groupAndBuildEdge(trades, (t) => {
      const quad = normalizeRrgQuadrant(t.rrgQuadrantAtEntry);
      if (!quad) {
        return { key: 'UNKNOWN', label: 'Legacy (No RRG)' };
      }
      return { key: quad, label: `RRG ${quad}` };
    }).sort((a, b) => {
      const order: Record<string, number> = {
        LEADING: 0,
        IMPROVING: 1,
        WEAKENING: 2,
        LAGGING: 3,
        UNKNOWN: 4,
      };
      return (order[a.key] ?? 9) - (order[b.key] ?? 9);
    }),
    byIntelAlignment: groupAndBuildEdge(trades, (t) => {
      const raw = (t.intelAlignmentAtEntry || '').trim().toUpperCase();
      if (raw === 'ALIGNED') return { key: 'ALIGNED', label: 'Aligned (Tailwind / Headwind)' };
      if (raw === 'NEUTRAL') return { key: 'NEUTRAL', label: 'Neutral / Mixed' };
      if (raw === 'CONFLICT') return { key: 'CONFLICT', label: 'Conflict (Counter-Intel)' };
      return { key: 'UNKNOWN', label: 'Legacy (Unscored)' };
    }).sort((a, b) => {
      const order: Record<string, number> = {
        ALIGNED: 0,
        NEUTRAL: 1,
        CONFLICT: 2,
        UNKNOWN: 3,
      };
      return (order[a.key] ?? 9) - (order[b.key] ?? 9);
    }),
  };
}
