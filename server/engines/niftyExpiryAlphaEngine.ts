/**
 * Pure TypeScript port of the NIFTY & SENSEX Expiry Alpha Suite [v6.0]
 * and Companion CE/PE Option Execution Indicator [v5.0].
 *
 * Strictly zero spot volume reliance: uses equal-weighted cumulative hlc3 TWAP on spot.
 * Companion option execution uses real exchange volume-weighted VWAP when available,
 * hard -35% option SL, and mandatory Option-BE (trail to option entry price).
 */

export type ExpiryAlphaIndexSymbol = 'NIFTY' | 'SENSEX';
export type ExpiryAlphaScaleMode = 'AUTO' | 'FIXED_NIFTY_PTS' | 'PCT_OF_SPOT';
export type ExpiryAlphaTrailMode = '2-Bar Swing' | '9 EMA' | 'Static BE';
export type ExpiryAlphaSleeveId = 'A' | 'B' | 'E' | 'C';
export type ExpiryAlphaSignalCode = -3 | -2 | -1 | 0 | 1;
export type ExpiryAlphaVixStructCode = 1 | 2 | 3;

export interface ExpiryAlphaBar {
  /** Epoch milliseconds */
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface ExpiryAlphaConfig {
  symbol: ExpiryAlphaIndexSymbol;
  onlyExpiryDays: boolean;
  holidayMonMode: boolean;
  gammaOnlyMode: boolean;
  useOrbCap: boolean;
  maxOrbPct: number;
  bullThresh: number;
  bearThresh: number;
  gamma2dThresh: number;
  gamma3dThresh: number;
  wideGapThresh: number;
  scaleMode: ExpiryAlphaScaleMode;
  longTrailMode: ExpiryAlphaTrailMode;
  shortTrailMode: ExpiryAlphaTrailMode;
  baseQty: number;
  useShortRP: boolean;
  shortRiskBudget: number;
  maxRpMult: number;
  multSetupA: number;
  multSetupB: number;
  multSetupC: number;
  multSetupE: number;
  multGammaBoost: number;
  monthlyBoost: number;
  enableAB: boolean;
  enableE: boolean;
  enableC: boolean;
  swingLen: number;
  maxAttempts: number;
  useOrbKillSw: boolean;
  useMaxSlCap: boolean;
  useEarlyBEShort: boolean;
  useEarlyBELong: boolean;
}

export const DEFAULT_EXPIRY_ALPHA_CONFIG: ExpiryAlphaConfig = {
  symbol: 'NIFTY',
  onlyExpiryDays: true,
  holidayMonMode: false,
  gammaOnlyMode: false,
  useOrbCap: true,
  maxOrbPct: 0.65,
  bullThresh: 0.4,
  bearThresh: -0.4,
  gamma2dThresh: 1.0,
  gamma3dThresh: 1.2,
  wideGapThresh: 0.5,
  scaleMode: 'AUTO',
  longTrailMode: '2-Bar Swing',
  shortTrailMode: 'Static BE',
  baseQty: 10,
  useShortRP: true,
  shortRiskBudget: 500,
  maxRpMult: 3.0,
  multSetupA: 1.0,
  multSetupB: 1.5,
  multSetupC: 1.5,
  multSetupE: 1.5,
  multGammaBoost: 1.5,
  monthlyBoost: 0.25,
  enableAB: true,
  enableE: true,
  enableC: true,
  swingLen: 4,
  maxAttempts: 2,
  useOrbKillSw: true,
  useMaxSlCap: true,
  useEarlyBEShort: true,
  useEarlyBELong: false,
};

export interface IstClock {
  ymd: number;
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  /** 1=Sun, 2=Mon, 3=Tue, 4=Wed, 5=Thu, 6=Fri, 7=Sat (matches Pine dayofweek) */
  dow: number;
  hour: number;
  minute: number;
  tMin: number;
  dateKey: string;
}

export interface ExpiryCalendarInfo {
  isSensex: boolean;
  isPreSep25: boolean;
  isHolidayShift: boolean;
  expiryDow: number;
  isExpiryDay: boolean;
  isMonthlyExpiry: boolean;
  isActiveDay: boolean;
  label: string;
}

export interface VixStructureAssessment {
  vixLevel: number | null;
  code: ExpiryAlphaVixStructCode;
  label: string;
  morningVehicle: string;
  setupCVehicle: string;
  debitSpreadWidthPts: string;
}

export interface SleeveReadiness {
  sleeve: ExpiryAlphaSleeveId;
  name: string;
  side: 'CE' | 'PE';
  windowLabel: string;
  eodExitLabel: string;
  status: 'ACTIVE' | 'ARMED' | 'WAITING' | 'BLOCKED' | 'DONE' | 'DISABLED';
  reason: string;
  rpMultiplier: number;
  recommendedLots: number;
  estimatedSlPts: number;
  t1Pts: number;
  t2Pts: number | null;
  trailMode: string;
  entryPx: number | null;
  slPx: number | null;
  t1Px: number | null;
  t2Px: number | null;
  t1Hit: boolean;
  beMoved: boolean;
}

export interface OptionExecGuard {
  optionType: 'CE' | 'PE' | null;
  optionEntryPx: number | null;
  optionVwap: number | null;
  hardSlPct: number;
  hardSlPx: number | null;
  activeSlPx: number | null;
  optionBeActive: boolean;
  ruleSummary: string;
}

export interface ExpiryAlphaActivePosition {
  sleeve: ExpiryAlphaSleeveId;
  side: 'CE' | 'PE';
  direction: 'LONG' | 'SHORT';
  entryTimeMs: number;
  entryPx: number;
  slPx: number;
  t1Px: number;
  t2Px: number | null;
  qtyTotal: number;
  q1: number;
  q2: number;
  q3: number;
  q1Open: boolean;
  q2Open: boolean;
  q3Open: boolean;
  t1Hit: boolean;
  beMoved: boolean;
  rpMultiplier: number;
}

export interface ExpiryAlphaSnapshot {
  symbol: ExpiryAlphaIndexSymbol;
  asOfMs: number;
  spotPrice: number;
  dayOpen: number;
  dayHigh: number;
  dayLow: number;
  twap: number;
  ema9: number;
  orbHigh: number | null;
  orbLow: number | null;
  orbLocked: boolean;
  orbRangePct: number;
  orbNotExhausted: boolean;
  orbTrendUpLock: boolean;
  orbTrendDnLock: boolean;
  consecAboveOrb: number;
  consecBelowOrb: number;
  boxHigh: number | null;
  boxLow: number | null;
  boxMid: number | null;
  boxBars: number;
  boxReady: boolean;
  gapPct: number;
  prior2dRet: number | null;
  prior3dRet: number | null;
  regimeLabel: 'BULL 2D' | 'BEAR 2D' | 'SIDEWAYS 2D' | 'GAMMA LONG SQZ' | 'GAMMA SHORT COV' | 'UNKNOWN';
  isWideMode: boolean;
  isGammaLongSqz: boolean;
  isGammaShortCov: boolean;
  calendar: ExpiryCalendarInfo;
  vixStructure: VixStructureAssessment;
  /** Pine v6 data_window mirror */
  agSignalCode: ExpiryAlphaSignalCode;
  agSignalLabel: string;
  agRpMultiplier: number;
  agOrbPct: number;
  agVixStructCode: ExpiryAlphaVixStructCode;
  agOptHardSL: number | null;
  activeMorning: ExpiryAlphaActivePosition | null;
  activeC: ExpiryAlphaActivePosition | null;
  sleeves: SleeveReadiness[];
  optionGuard: OptionExecGuard;
  eodMinutesToMorningExit: number;
  eodMinutesToHeroZeroExit: number;
}

export interface ExpiryAlphaThresholds {
  usePct: boolean;
  pxRef: number;
  minPullbackPts: number;
  slBuf: number;
  maxSlPts: number;
  beTrigPts: number;
  t1Pts: number;
  t2Pts: number;
  cSlMin: number;
  cSlCap: number;
  cT1Pts: number;
  eTouchBuf: number;
  minEffDist: number;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const NIFTY_HOLIDAY_SHIFT_YMDS = new Set<number>([
  20250409,
  20250430,
  20251020,
  20260302,
  20260330,
  20260413,
  20261019,
  20261109,
  20261123,
]);

export function toIstClock(timestampMs: number): IstClock {
  const d = new Date(timestampMs + IST_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const dow = d.getUTCDay() + 1; // 1=Sun .. 7=Sat (Pine dayofweek convention)
  const ymd = year * 10000 + month * 100 + day;
  const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { ymd, year, month, day, dow, hour, minute, tMin: hour * 60 + minute, dateKey };
}

export function resolveExpiryCalendar(
  timestampMs: number,
  symbol: ExpiryAlphaIndexSymbol,
  opts: { onlyExpiryDays?: boolean; holidayMonMode?: boolean } = {},
): ExpiryCalendarInfo {
  const ist = toIstClock(timestampMs);
  const isSensex = symbol === 'SENSEX';
  const isPreSep25 = ist.ymd < 20250901;
  const isKnownHol = !isSensex && NIFTY_HOLIDAY_SHIFT_YMDS.has(ist.ymd);
  const isHolidayShift =
    isKnownHol || (Boolean(opts.holidayMonMode) && (ist.dow === 2 || ist.dow === 4));

  // Pine: dayofweek.monday=2, tuesday=3, wednesday=4, thursday=5, friday=6
  const expiryDow = isSensex
    ? ist.ymd <= 20241231
      ? 6 // Friday
      : isPreSep25
        ? 3 // Tuesday
        : 5 // Thursday
    : isPreSep25
      ? 5 // Thursday
      : 3; // Tuesday

  const isExpiryDay = ist.dow === expiryDow || isHolidayShift;
  const nextWeekIst = toIstClock(timestampMs + 604_800_000);
  const isMonthlyExpiry = isExpiryDay && nextWeekIst.month !== ist.month;
  const onlyExpiryDays = opts.onlyExpiryDays ?? true;
  const isActiveDay = onlyExpiryDays ? isExpiryDay : true;

  const dowLabel =
    expiryDow === 3 ? 'Tue' : expiryDow === 5 ? 'Thu' : expiryDow === 6 ? 'Fri' : `D${expiryDow}`;
  const label = isMonthlyExpiry
    ? `${symbol} Monthly Expiry (${isHolidayShift ? 'Holiday Shift' : dowLabel})`
    : isExpiryDay
      ? `${symbol} Weekly Expiry (${isHolidayShift ? 'Holiday Shift' : dowLabel})`
      : `${symbol} Non-Expiry (Next: ${dowLabel})`;

  return {
    isSensex,
    isPreSep25,
    isHolidayShift,
    expiryDow,
    isExpiryDay,
    isMonthlyExpiry,
    isActiveDay,
    label,
  };
}

export function evaluateVixStructureGate(vixLevel: number | null): VixStructureAssessment {
  const v = typeof vixLevel === 'number' && Number.isFinite(vixLevel) && vixLevel > 0 ? vixLevel : null;
  if (v === null || v < 15.0) {
    return {
      vixLevel: v,
      code: 1,
      label: 'LOW IV · Naked ATM / OTM-1',
      morningVehicle: 'Naked ATM / OTM-1 Option',
      setupCVehicle: 'Naked ATM / OTM-1 PE',
      debitSpreadWidthPts: '—',
    };
  }
  if (v < 16.5) {
    return {
      vixLevel: v,
      code: 2,
      label: 'MODERATE IV · ATM Naked',
      morningVehicle: 'Naked ATM Option',
      setupCVehicle: 'Naked ATM PE',
      debitSpreadWidthPts: '—',
    };
  }
  return {
    vixLevel: v,
    code: 3,
    label: 'HIGH IV · AM Debit Spread / C Naked',
    morningVehicle: '100–150 pt Debit Spread',
    setupCVehicle: 'Naked PE (Hero-Zero)',
    debitSpreadWidthPts: '100–150 pts',
  };
}

export function computeExpiryAlphaThresholds(
  symbol: ExpiryAlphaIndexSymbol,
  scaleMode: ExpiryAlphaScaleMode,
  pxRef: number,
  isWideMode: boolean,
): ExpiryAlphaThresholds {
  const isSensex = symbol === 'SENSEX';
  const usePct = scaleMode === 'PCT_OF_SPOT' || (scaleMode === 'AUTO' && isSensex);
  const safePx = pxRef > 0 ? pxRef : isSensex ? 80000 : 24000;

  return {
    usePct,
    pxRef: safePx,
    minPullbackPts: usePct ? safePx * 0.0014 : 35.0,
    slBuf: usePct ? safePx * (isWideMode ? 0.0011 : 0.0007) : isWideMode ? 28.0 : 18.0,
    maxSlPts: usePct ? safePx * (isWideMode ? 0.0038 : 0.0026) : isWideMode ? 95.0 : 65.0,
    beTrigPts: usePct ? safePx * (isWideMode ? 0.003 : 0.0022) : isWideMode ? 75.0 : 55.0,
    t1Pts: usePct ? safePx * (isWideMode ? 0.0048 : 0.0034) : isWideMode ? 120.0 : 85.0,
    t2Pts: usePct ? safePx * (isWideMode ? 0.0096 : 0.007) : isWideMode ? 240.0 : 175.0,
    cSlMin: usePct ? safePx * 0.001 : 25.0,
    cSlCap: usePct ? safePx * 0.0016 : 40.0,
    cT1Pts: usePct ? safePx * 0.003 : 75.0,
    eTouchBuf: usePct ? safePx * 0.0004 : 10.0,
    minEffDist: usePct ? safePx * 0.0006 : 15.0,
  };
}

export function calcShortRiskParityQty(params: {
  slDist: number;
  sleeveMult: number;
  cfg: ExpiryAlphaConfig;
  thresholds: ExpiryAlphaThresholds;
}): { qty: number; rpMultiplier: number } {
  const { slDist, sleeveMult, cfg, thresholds } = params;
  const effDist = Math.max(thresholds.minEffDist, slDist);
  const rawQty = cfg.useShortRP
    ? (cfg.shortRiskBudget * sleeveMult) / effDist
    : cfg.baseQty * sleeveMult;
  const capQty = Math.round(cfg.baseQty * cfg.maxRpMult);
  const qty = Math.min(capQty, Math.max(3, Math.round(rawQty)));
  const rpMultiplier = Number((qty / cfg.baseQty).toFixed(2));
  return { qty, rpMultiplier };
}

export function evaluateOptionExecGuard(params: {
  optionType: 'CE' | 'PE' | null;
  optionEntryPx: number | null;
  optionBars?: ExpiryAlphaBar[];
  spotBeActive: boolean;
  hardSlPct?: number;
}): OptionExecGuard {
  const hardSlPct = params.hardSlPct ?? 35;
  const entry =
    typeof params.optionEntryPx === 'number' &&
    Number.isFinite(params.optionEntryPx) &&
    params.optionEntryPx > 0
      ? params.optionEntryPx
      : null;

  let optionVwap: number | null = null;
  if (params.optionBars && params.optionBars.length > 0) {
    let pv = 0;
    let volSum = 0;
    for (const b of params.optionBars) {
      const hlc3 = (b.high + b.low + b.close) / 3;
      const v = Math.max(0, b.volume ?? 0);
      pv += hlc3 * v;
      volSum += v;
    }
    if (volSum > 0) {
      optionVwap = Number((pv / volSum).toFixed(2));
    }
  }

  const hardSlPx = entry !== null ? Number((entry * (1 - hardSlPct / 100)).toFixed(2)) : null;
  const activeSlPx =
    entry !== null ? (params.spotBeActive ? Number(entry.toFixed(2)) : hardSlPx) : null;

  const ruleSummary =
    entry === null
      ? 'Enter your filled option premium to compute exact -35% hard SL & Option-BE.'
      : params.spotBeActive
        ? `OPTION-BE LOCKED: Move broker SL to ₹${entry.toFixed(2)} (entry price), NOT spot entry.`
        : `Hard SL at ₹${hardSlPx?.toFixed(2)} (-${hardSlPct}%). Flip SL to ₹${entry.toFixed(2)} immediately on Early BE or T1.`;

  return {
    optionType: params.optionType,
    optionEntryPx: entry,
    optionVwap,
    hardSlPct,
    hardSlPx,
    activeSlPx,
    optionBeActive: params.spotBeActive,
    ruleSummary,
  };
}

export function signalCodeLabel(code: ExpiryAlphaSignalCode): string {
  switch (code) {
    case 1:
      return 'Setup B (CE Flush Reversal)';
    case -1:
      return 'Setup A (PE Morning Fade)';
    case -2:
      return 'Setup E (PE ORB Down-Lock Trend)';
    case -3:
      return 'Setup C (PE Hero-Zero Box)';
    default:
      return 'None (Flat / Waiting)';
  }
}

export interface DailyContextMap {
  /** dateKey YYYY-MM-DD -> prior day stats */
  byDate: Map<
    string,
    { t1Close: number | null; t3Close: number | null; t4Close: number | null }
  >;
}

/**
 * Builds non-repainting prior-day close lookup (`close[1]`, `close[3]`, `close[4]`)
 * matching Pine's `request.security(..., "1D", [close[1], close[3], close[4]], lookahead_on)`.
 */
export function buildDailyContextMap(dailyBars: ExpiryAlphaBar[]): DailyContextMap {
  const sorted = [...dailyBars].sort((a, b) => a.timestamp - b.timestamp);
  const byDate = new Map<
    string,
    { t1Close: number | null; t3Close: number | null; t4Close: number | null }
  >();
  for (let i = 0; i < sorted.length; i += 1) {
    const key = toIstClock(sorted[i].timestamp).dateKey;
    byDate.set(key, {
      t1Close: i >= 1 ? sorted[i - 1].close : null,
      t3Close: i >= 3 ? sorted[i - 3].close : null,
      t4Close: i >= 4 ? sorted[i - 4].close : null,
    });
  }
  return { byDate };
}

export function resolveDailyReturns(
  dateKey: string,
  dailyCtx: DailyContextMap | null,
): { t1Close: number | null; prior2dRet: number | null; prior3dRet: number | null } {
  const entry = dailyCtx?.byDate.get(dateKey);
  if (!entry || !entry.t1Close) {
    return { t1Close: null, prior2dRet: null, prior3dRet: null };
  }
  const prior2dRet =
    entry.t3Close && entry.t3Close !== 0
      ? ((entry.t1Close - entry.t3Close) / entry.t3Close) * 100
      : null;
  const prior3dRet =
    entry.t4Close && entry.t4Close !== 0
      ? ((entry.t1Close - entry.t4Close) / entry.t4Close) * 100
      : null;
  return { t1Close: entry.t1Close, prior2dRet, prior3dRet };
}

function splitThreeLegs(total: number): [number, number, number] {
  const q1 = Math.max(1, Math.round(total * 0.5));
  const q2 = Math.max(1, Math.round(total * 0.3));
  const q3 = Math.max(1, total - q1 - q2);
  return [q1, q2, q3];
}

function splitTwoLegs(total: number): [number, number] {
  const q1 = Math.max(1, Math.round(total * 0.5));
  const q2 = Math.max(1, total - q1);
  return [q1, q2];
}

export interface AlphaReplayBarResult {
  bar: ExpiryAlphaBar;
  ist: IstClock;
  twap: number;
  ema9: number;
  orbHigh: number | null;
  orbLow: number | null;
  orbLocked: boolean;
  orbRangePct: number;
  orbNotExhausted: boolean;
  orbTrendUpLock: boolean;
  orbTrendDnLock: boolean;
  boxHigh: number | null;
  boxLow: number | null;
  boxMid: number | null;
  boxBars: number;
  boxReady: boolean;
  signalCode: ExpiryAlphaSignalCode;
  rpMultiplier: number;
}

export interface AlphaTradeLegEvent {
  dateKey: string;
  sleeve: ExpiryAlphaSleeveId;
  side: 'CE' | 'PE';
  direction: 'LONG' | 'SHORT';
  leg: string;
  entryTimeMs: number;
  exitTimeMs: number;
  entryPx: number;
  exitPx: number;
  qty: number;
  rpMultiplier: number;
  rawPts: number;
  equivPts: number; // rawPts * (qty / baseQty)
  reason: string;
}

export interface AlphaSimulationResult {
  snapshot: ExpiryAlphaSnapshot;
  legEvents: AlphaTradeLegEvent[];
  lastSignalCode: ExpiryAlphaSignalCode;
  lastRpMultiplier: number;
}

/**
 * Steps through an ordered series of 5m spot bars, maintaining exact Pine v6
 * intraday state, generating both the live snapshot (at final bar) and all
 * closed trade leg events (for the backtester).
 */
export function simulateExpiryAlphaBars(params: {
  bars: ExpiryAlphaBar[];
  dailyBars?: ExpiryAlphaBar[];
  config?: Partial<ExpiryAlphaConfig>;
  vixLevel?: number | null;
  baseLots?: number;
  optionEntryPx?: number | null;
  optionBars?: ExpiryAlphaBar[];
}): AlphaSimulationResult {
  const cfg: ExpiryAlphaConfig = { ...DEFAULT_EXPIRY_ALPHA_CONFIG, ...params.config };
  const bars = [...params.bars].sort((a, b) => a.timestamp - b.timestamp);
  const dailyCtx =
    params.dailyBars && params.dailyBars.length > 0
      ? buildDailyContextMap(params.dailyBars)
      : null;

  const legEvents: AlphaTradeLegEvent[] = [];
  const emaAlpha = 2 / (9 + 1);
  let ema9 = bars[0]?.close ?? 0;

  let prevYmd = -1;
  let dayOpen = 0;
  let dayHigh = 0;
  let dayLow = 0;
  let orbHigh: number | null = null;
  let orbLow: number | null = null;
  let orbLocked = false;
  let sweptOrbHigh = false;
  let sweptOrbLow = false;
  let twapSum = 0;
  let twapCnt = 0;
  let consecAboveOrb = 0;
  let consecBelowOrb = 0;
  let orbTrendUpLock = false;
  let orbTrendDnLock = false;
  let attemptsToday = 0;

  let eTraded = false;
  let boxHigh: number | null = null;
  let boxLow: number | null = null;
  let boxBars = 0;
  let cTraded = false;

  let activeMorning: ExpiryAlphaActivePosition | null = null;
  let activeC: ExpiryAlphaActivePosition | null = null;

  let lastSignalCode: ExpiryAlphaSignalCode = 0;
  let lastRpMultiplier = 1.0;

  const closeLeg = (
    pos: ExpiryAlphaActivePosition,
    leg: string,
    qty: number,
    exitPx: number,
    exitTimeMs: number,
    reason: string,
  ) => {
    const rawPts =
      pos.direction === 'LONG' ? exitPx - pos.entryPx : pos.entryPx - exitPx;
    const equivPts = rawPts * (qty / cfg.baseQty);
    legEvents.push({
      dateKey: toIstClock(pos.entryTimeMs).dateKey,
      sleeve: pos.sleeve,
      side: pos.side,
      direction: pos.direction,
      leg,
      entryTimeMs: pos.entryTimeMs,
      exitTimeMs,
      entryPx: pos.entryPx,
      exitPx,
      qty,
      rpMultiplier: pos.rpMultiplier,
      rawPts,
      equivPts,
      reason,
    });
  };

  const forceClosePos = (
    pos: ExpiryAlphaActivePosition,
    exitPx: number,
    exitTimeMs: number,
    reason: string,
  ) => {
    if (pos.q1Open) closeLeg(pos, `${pos.sleeve}-T1`, pos.q1, exitPx, exitTimeMs, reason);
    if (pos.q2Open) closeLeg(pos, `${pos.sleeve}-T2`, pos.q2, exitPx, exitTimeMs, reason);
    if (pos.q3Open) closeLeg(pos, `${pos.sleeve}-Run`, pos.q3, exitPx, exitTimeMs, reason);
  };

  let lastCalendar = resolveExpiryCalendar(bars[bars.length - 1]?.timestamp ?? Date.now(), cfg.symbol, {
    onlyExpiryDays: cfg.onlyExpiryDays,
    holidayMonMode: cfg.holidayMonMode,
  });
  let lastThresholds = computeExpiryAlphaThresholds(cfg.symbol, cfg.scaleMode, bars[bars.length - 1]?.close ?? 24000, false);
  let lastGapPct = 0;
  let lastPrior2dRet: number | null = null;
  let lastPrior3dRet: number | null = null;
  let lastIsGammaLongSqz = false;
  let lastIsGammaShortCov = false;
  let lastIsWideMode = false;
  let lastIsBull2D = false;
  let lastIsBear2D = false;
  let lastIsSide2D = false;
  let lastOrbRangePct = 0;
  let lastOrbNotExhausted = true;
  let lastBoxReady = false;
  let lastBoxMid: number | null = null;
  let lastTwap = bars[bars.length - 1]?.close ?? 0;
  let lastIst = toIstClock(bars[bars.length - 1]?.timestamp ?? Date.now());

  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i];
    const ist = toIstClock(bar.timestamp);
    lastIst = ist;
    const hlc3 = (bar.high + bar.low + bar.close) / 3;
    const isNewDay = ist.ymd !== prevYmd;

    if (isNewDay) {
      if (activeMorning) {
        forceClosePos(activeMorning, bars[i - 1]?.close ?? bar.open, bar.timestamp, 'EOD Failsafe');
        activeMorning = null;
      }
      if (activeC) {
        forceClosePos(activeC, bars[i - 1]?.close ?? bar.open, bar.timestamp, 'EOD Failsafe');
        activeC = null;
      }
      prevYmd = ist.ymd;
      dayOpen = bar.open;
      dayHigh = bar.high;
      dayLow = bar.low;
      orbHigh = null;
      orbLow = null;
      orbLocked = false;
      sweptOrbHigh = false;
      sweptOrbLow = false;
      twapSum = hlc3;
      twapCnt = 1;
      consecAboveOrb = 0;
      consecBelowOrb = 0;
      orbTrendUpLock = false;
      orbTrendDnLock = false;
      attemptsToday = 0;
      eTraded = false;
      boxHigh = null;
      boxLow = null;
      boxBars = 0;
      cTraded = false;
    } else {
      dayHigh = Math.max(dayHigh, bar.high);
      dayLow = Math.min(dayLow, bar.low);
      twapSum += hlc3;
      twapCnt += 1;
    }

    const twap = twapCnt > 0 ? twapSum / twapCnt : bar.close;
    ema9 = i === 0 ? bar.close : emaAlpha * bar.close + (1 - emaAlpha) * ema9;
    lastTwap = twap;

    const cal = resolveExpiryCalendar(bar.timestamp, cfg.symbol, {
      onlyExpiryDays: cfg.onlyExpiryDays,
      holidayMonMode: cfg.holidayMonMode,
    });
    lastCalendar = cal;

    if (ist.tMin >= 555 && ist.tMin < 570) {
      orbHigh = orbHigh === null ? bar.high : Math.max(orbHigh, bar.high);
      orbLow = orbLow === null ? bar.low : Math.min(orbLow, bar.low);
    }
    if (ist.tMin >= 570 && orbHigh !== null) {
      orbLocked = true;
    }

    const orbRangePct =
      orbLocked && orbHigh !== null && orbLow !== null && dayOpen > 0
        ? ((orbHigh - orbLow) / dayOpen) * 100
        : 0;
    const orbNotExhausted = !cfg.useOrbCap || !orbLocked || orbRangePct <= cfg.maxOrbPct;
    lastOrbRangePct = orbRangePct;
    lastOrbNotExhausted = orbNotExhausted;

    if (orbLocked && orbHigh !== null && orbLow !== null) {
      if (bar.high > orbHigh) sweptOrbHigh = true;
      if (bar.low < orbLow) sweptOrbLow = true;
      if (bar.low > orbHigh) {
        consecAboveOrb += 1;
        consecBelowOrb = 0;
      } else if (bar.high < orbLow) {
        consecBelowOrb += 1;
        consecAboveOrb = 0;
      } else {
        consecAboveOrb = 0;
        consecBelowOrb = 0;
      }
      if (consecAboveOrb >= 3) orbTrendUpLock = true;
      if (consecBelowOrb >= 3) orbTrendDnLock = true;
    }

    if (cal.isActiveDay && cfg.enableC && ist.tMin >= 690 && ist.tMin < 780) {
      boxHigh = boxHigh === null ? bar.high : Math.max(boxHigh, bar.high);
      boxLow = boxLow === null ? bar.low : Math.min(boxLow, bar.low);
      boxBars += 1;
    }
    const boxReady = cal.isActiveDay && boxHigh !== null && boxLow !== null && boxBars >= 6;
    const boxMid = boxReady && boxHigh !== null && boxLow !== null ? (boxHigh + boxLow) * 0.5 : null;
    lastBoxReady = boxReady;
    lastBoxMid = boxMid;

    const { t1Close, prior2dRet, prior3dRet } = resolveDailyReturns(ist.dateKey, dailyCtx);
    const gapPct =
      dayOpen > 0 && t1Close && t1Close > 0 ? ((dayOpen - t1Close) / t1Close) * 100 : 0;
    const isBull2D = prior2dRet !== null && prior2dRet >= cfg.bullThresh;
    const isBear2D = prior2dRet !== null && prior2dRet <= cfg.bearThresh;
    const isSide2D = prior2dRet !== null && !isBull2D && !isBear2D;
    const isGammaShortCov =
      (prior2dRet !== null && prior2dRet <= -cfg.gamma2dThresh) ||
      (prior3dRet !== null && prior3dRet <= -cfg.gamma3dThresh);
    const isGammaLongSqz =
      (prior2dRet !== null && prior2dRet >= cfg.gamma2dThresh) ||
      (prior3dRet !== null && prior3dRet >= cfg.gamma3dThresh);
    const isWideMode = cal.isHolidayShift || Math.abs(gapPct) >= cfg.wideGapThresh;
    const thresholds = computeExpiryAlphaThresholds(
      cfg.symbol,
      cfg.scaleMode,
      dayOpen || bar.close,
      isWideMode,
    );

    lastGapPct = gapPct;
    lastPrior2dRet = prior2dRet;
    lastPrior3dRet = prior3dRet;
    lastIsGammaLongSqz = isGammaLongSqz;
    lastIsGammaShortCov = isGammaShortCov;
    lastIsWideMode = isWideMode;
    lastIsBull2D = isBull2D;
    lastIsBear2D = isBear2D;
    lastIsSide2D = isSide2D;
    lastThresholds = thresholds;

    // ------------------------------------------------------------------------
    // MANAGE OPEN POSITIONS FIRST (EOD immediate exits, SL, T1, T2, Trailing)
    // ------------------------------------------------------------------------
    const prev2High =
      i >= 2 ? Math.max(bars[i - 1].high, bars[i - 2].high) : bars[Math.max(0, i - 1)].high;
    const prev2Low =
      i >= 2 ? Math.min(bars[i - 1].low, bars[i - 2].low) : bars[Math.max(0, i - 1)].low;

    const shortTrailRef = cfg.shortTrailMode === '9 EMA' ? ema9 : prev2High;
    const longTrailRef = cfg.longTrailMode === '9 EMA' ? ema9 : prev2Low;

    if (activeMorning) {
      if (ist.tMin >= 885) {
        forceClosePos(activeMorning, bar.close, bar.timestamp, '14:45 AM Exit');
        activeMorning = null;
      } else {
        const p = activeMorning;
        if (p.direction === 'SHORT') {
          if (p.q1Open && bar.low <= p.t1Px) {
            closeLeg(p, `${p.sleeve}-T1`, p.q1, p.t1Px, bar.timestamp, 'T1 Target');
            p.q1Open = false;
            p.t1Hit = true;
            p.beMoved = true;
            p.slPx = p.entryPx;
          }
          if (p.q2Open && p.t2Px !== null && bar.low <= p.t2Px) {
            closeLeg(p, `${p.sleeve}-T2`, p.q2, p.t2Px, bar.timestamp, 'T2 Target');
            p.q2Open = false;
          }
          if (bar.high >= p.slPx) {
            forceClosePos(p, p.slPx, bar.timestamp, p.beMoved || p.t1Hit ? 'BE/Trail Stop' : 'Stop Loss');
            activeMorning = null;
          } else {
            if (p.sleeve === 'A' && cfg.useEarlyBEShort && !p.beMoved && bar.low <= p.entryPx - thresholds.beTrigPts) {
              p.beMoved = true;
              p.slPx = p.entryPx;
            }
            if (p.t1Hit && cfg.shortTrailMode !== 'Static BE') {
              const cand = Math.min(p.slPx, Math.min(p.entryPx, shortTrailRef));
              if (cand < p.slPx) p.slPx = cand;
            }
            if (!p.q1Open && !p.q2Open && !p.q3Open) activeMorning = null;
          }
        } else {
          // LONG (Setup B)
          if (p.q1Open && bar.high >= p.t1Px) {
            closeLeg(p, 'B-T1', p.q1, p.t1Px, bar.timestamp, 'T1 Target');
            p.q1Open = false;
            p.t1Hit = true;
            p.beMoved = true;
            p.slPx = p.entryPx;
          }
          if (p.q2Open && p.t2Px !== null && bar.high >= p.t2Px) {
            closeLeg(p, 'B-T2', p.q2, p.t2Px, bar.timestamp, 'T2 Target');
            p.q2Open = false;
          }
          if (bar.low <= p.slPx) {
            forceClosePos(p, p.slPx, bar.timestamp, p.beMoved || p.t1Hit ? 'BE/Trail Stop' : 'Stop Loss');
            activeMorning = null;
          } else {
            if (cfg.useEarlyBELong && !p.beMoved && bar.high >= p.entryPx + thresholds.beTrigPts) {
              p.beMoved = true;
              p.slPx = p.entryPx;
            }
            if (p.t1Hit && cfg.longTrailMode !== 'Static BE') {
              const cand = Math.max(p.slPx, Math.max(p.entryPx, longTrailRef));
              if (cand > p.slPx) p.slPx = cand;
            }
            if (!p.q1Open && !p.q2Open && !p.q3Open) activeMorning = null;
          }
        }
      }
    }

    if (activeC) {
      if (ist.tMin >= 910) {
        forceClosePos(activeC, bar.close, bar.timestamp, '15:15 HZ Exit');
        activeC = null;
      } else {
        const p = activeC;
        if (p.q1Open && bar.low <= p.t1Px) {
          closeLeg(p, 'C-T1', p.q1, p.t1Px, bar.timestamp, 'T1 Target');
          p.q1Open = false;
          p.t1Hit = true;
          p.beMoved = true;
          p.slPx = p.entryPx;
        }
        if (bar.high >= p.slPx) {
          forceClosePos(p, p.slPx, bar.timestamp, p.beMoved || p.t1Hit ? 'BE/Trail Stop' : 'Stop Loss');
          activeC = null;
        } else if (p.t1Hit && cfg.shortTrailMode !== 'Static BE') {
          const cand = Math.min(p.slPx, Math.min(p.entryPx, shortTrailRef));
          if (cand < p.slPx) p.slPx = cand;
        }
      }
    }

    // ------------------------------------------------------------------------
    // NEW ENTRY SIGNALS (4 Sleeves)
    // ------------------------------------------------------------------------
    const swStart = Math.max(0, i - cfg.swingLen);
    const prevStart = Math.max(0, i - cfg.swingLen);
    const prevEnd = i;
    let prevSwingLow = Infinity;
    let prevSwingHigh = -Infinity;
    for (let k = prevStart; k < prevEnd; k += 1) {
      if (bars[k].low < prevSwingLow) prevSwingLow = bars[k].low;
      if (bars[k].high > prevSwingHigh) prevSwingHigh = bars[k].high;
    }
    let recentHigh = -Infinity;
    let recentLow = Infinity;
    for (let k = swStart; k <= i; k += 1) {
      if (bars[k].high > recentHigh) recentHigh = bars[k].high;
      if (bars[k].low < recentLow) recentLow = bars[k].low;
    }

    const prevBar = i >= 1 ? bars[i - 1] : null;
    const prevEma9 = i >= 1 ? ema9 : bar.close;
    const mAdd = cal.isMonthlyExpiry ? cfg.monthlyBoost : 0;
    const hasMorning = activeMorning !== null;
    const hasB = activeMorning?.sleeve === 'B';
    const hasC = activeC !== null;

    let barSignalCode: ExpiryAlphaSignalCode = 0;
    let barRpMult = 1.0;

    const cutoffMinA = cfg.gammaOnlyMode ? 750 : 780;
    const regimeOkA = cfg.gammaOnlyMode
      ? isGammaLongSqz
      : isBull2D || isSide2D || gapPct >= cfg.wideGapThresh;
    const allowA =
      cfg.enableAB &&
      cal.isActiveDay &&
      orbLocked &&
      orbNotExhausted &&
      ist.tMin >= 585 &&
      ist.tMin < cutoffMinA &&
      regimeOkA &&
      attemptsToday < cfg.maxAttempts &&
      !hasMorning &&
      !hasC &&
      (!cfg.useOrbKillSw || !orbTrendUpLock);
    const sigA =
      allowA &&
      dayHigh - bar.close >= thresholds.minPullbackPts &&
      ((sweptOrbHigh &&
        orbHigh !== null &&
        bar.close < orbHigh &&
        prevBar !== null &&
        prevBar.close >= orbHigh) ||
        bar.close < prevSwingLow) &&
      bar.close < twap &&
      bar.close < ema9;

    const regimeOkB = cfg.gammaOnlyMode
      ? isGammaShortCov
      : isBear2D || gapPct <= -cfg.wideGapThresh;
    const allowB =
      cfg.enableAB &&
      cal.isActiveDay &&
      orbNotExhausted &&
      ist.tMin >= 560 &&
      ist.tMin <= 750 &&
      regimeOkB &&
      attemptsToday < cfg.maxAttempts &&
      !hasMorning &&
      !hasC &&
      (!cfg.useOrbKillSw || !orbTrendDnLock);
    const sigB =
      allowB &&
      bar.close - dayLow >= thresholds.minPullbackPts &&
      bar.close > prevSwingHigh &&
      ((orbLocked && orbLow !== null && bar.close > orbLow) || bar.close > twap) &&
      bar.close > ema9;

    const inEWin =
      cfg.enableE &&
      cal.isActiveDay &&
      orbLocked &&
      orbTrendDnLock &&
      ist.tMin >= 585 &&
      ist.tMin <= 810 &&
      !eTraded &&
      !hasMorning &&
      !hasC &&
      orbLow !== null;
    const sigE =
      inEWin &&
      (bar.high >= ema9 - thresholds.eTouchBuf ||
        (prevBar !== null && prevBar.high >= prevEma9 - thresholds.eTouchBuf)) &&
      bar.close < bar.open &&
      bar.close < ema9 &&
      bar.close < twap &&
      orbLow !== null &&
      bar.close < orbLow;

    if (sigA) {
      attemptsToday += 1;
      const rawSl = recentHigh + thresholds.slBuf;
      const slPx = cfg.useMaxSlCap ? Math.min(rawSl, bar.close + thresholds.maxSlPts) : rawSl;
      const multA = (isGammaLongSqz ? cfg.multGammaBoost : cfg.multSetupA) + mAdd;
      const { qty, rpMultiplier } = calcShortRiskParityQty({
        slDist: slPx - bar.close,
        sleeveMult: multA,
        cfg,
        thresholds,
      });
      const [q1, q2, q3] = splitThreeLegs(qty);
      activeMorning = {
        sleeve: 'A',
        side: 'PE',
        direction: 'SHORT',
        entryTimeMs: bar.timestamp,
        entryPx: bar.close,
        slPx,
        t1Px: bar.close - thresholds.t1Pts,
        t2Px: bar.close - thresholds.t2Pts,
        qtyTotal: qty,
        q1,
        q2,
        q3,
        q1Open: true,
        q2Open: true,
        q3Open: true,
        t1Hit: false,
        beMoved: false,
        rpMultiplier,
      };
      barSignalCode = -1;
      barRpMult = rpMultiplier;
    } else if (sigB) {
      attemptsToday += 1;
      const rawSl = recentLow - thresholds.slBuf;
      const slPx = cfg.useMaxSlCap ? Math.max(rawSl, bar.close - thresholds.maxSlPts) : rawSl;
      const multB = (isGammaShortCov ? Math.max(cfg.multSetupB, cfg.multGammaBoost) : cfg.multSetupB) + mAdd;
      const qty = Math.max(3, Math.round(cfg.baseQty * multB));
      const rpMultiplier = Number((qty / cfg.baseQty).toFixed(2));
      const [q1, q2, q3] = splitThreeLegs(qty);
      activeMorning = {
        sleeve: 'B',
        side: 'CE',
        direction: 'LONG',
        entryTimeMs: bar.timestamp,
        entryPx: bar.close,
        slPx,
        t1Px: bar.close + thresholds.t1Pts,
        t2Px: bar.close + thresholds.t2Pts,
        qtyTotal: qty,
        q1,
        q2,
        q3,
        q1Open: true,
        q2Open: true,
        q3Open: true,
        t1Hit: false,
        beMoved: false,
        rpMultiplier,
      };
      barSignalCode = 1;
      barRpMult = rpMultiplier;
    } else if (sigE) {
      eTraded = true;
      const rawSl = recentHigh + thresholds.slBuf;
      const slPx = cfg.useMaxSlCap ? Math.min(rawSl, bar.close + thresholds.maxSlPts) : rawSl;
      const { qty, rpMultiplier } = calcShortRiskParityQty({
        slDist: slPx - bar.close,
        sleeveMult: cfg.multSetupE + mAdd,
        cfg,
        thresholds,
      });
      const [q1, q2, q3] = splitThreeLegs(qty);
      activeMorning = {
        sleeve: 'E',
        side: 'PE',
        direction: 'SHORT',
        entryTimeMs: bar.timestamp,
        entryPx: bar.close,
        slPx,
        t1Px: bar.close - thresholds.t1Pts,
        t2Px: bar.close - thresholds.t2Pts,
        qtyTotal: qty,
        q1,
        q2,
        q3,
        q1Open: true,
        q2Open: true,
        q3Open: true,
        t1Hit: false,
        beMoved: false,
        rpMultiplier,
      };
      barSignalCode = -2;
      barRpMult = rpMultiplier;
    }

    const inCWin =
      cfg.enableC &&
      cal.isActiveDay &&
      boxReady &&
      boxLow !== null &&
      boxMid !== null &&
      ist.tMin >= 780 &&
      ist.tMin <= 895 &&
      !cTraded &&
      !hasC &&
      !hasB;
    const sigC =
      inCWin &&
      boxLow !== null &&
      bar.close < boxLow &&
      bar.close < twap &&
      bar.close < ema9 &&
      bar.close < bar.open;

    if (sigC && boxMid !== null) {
      cTraded = true;
      const rawSl = Math.max(boxMid, bar.close + thresholds.cSlMin);
      const slPx = Math.min(rawSl, bar.close + thresholds.cSlCap);
      const { qty, rpMultiplier } = calcShortRiskParityQty({
        slDist: slPx - bar.close,
        sleeveMult: cfg.multSetupC + mAdd,
        cfg,
        thresholds,
      });
      const [q1, q2] = splitTwoLegs(qty);
      activeC = {
        sleeve: 'C',
        side: 'PE',
        direction: 'SHORT',
        entryTimeMs: bar.timestamp,
        entryPx: bar.close,
        slPx,
        t1Px: bar.close - thresholds.cT1Pts,
        t2Px: null,
        qtyTotal: qty,
        q1,
        q2,
        q3: 0,
        q1Open: true,
        q2Open: true,
        q3Open: false,
        t1Hit: false,
        beMoved: false,
        rpMultiplier,
      };
      barSignalCode = -3;
      barRpMult = rpMultiplier;
    }

    lastSignalCode = barSignalCode;
    if (barSignalCode !== 0) {
      lastRpMultiplier = barRpMult;
    } else if (activeMorning) {
      lastRpMultiplier = activeMorning.rpMultiplier;
    } else if (activeC) {
      lastRpMultiplier = activeC.rpMultiplier;
    } else {
      lastRpMultiplier = 1.0;
    }
  }

  // --------------------------------------------------------------------------
  // BUILD FINAL SNAPSHOT FOR THE 6-ROW HUD & 4-SLEEVE PLAYBOOK
  // --------------------------------------------------------------------------
  const lastBar = bars[bars.length - 1];
  const baseLots = Math.max(1, params.baseLots ?? 1);
  const vixStructure = evaluateVixStructureGate(params.vixLevel ?? null);
  const spotBeActive = Boolean(activeMorning?.beMoved || activeC?.beMoved);
  const activePos = activeC ?? activeMorning;
  const optionGuard = evaluateOptionExecGuard({
    optionType: activePos?.side ?? null,
    optionEntryPx: params.optionEntryPx ?? null,
    optionBars: params.optionBars,
    spotBeActive,
  });

  const mAdd = lastCalendar.isMonthlyExpiry ? cfg.monthlyBoost : 0;
  const estSlAM = Math.round(lastThresholds.maxSlPts * 0.78);
  const estSlC = Math.round((lastThresholds.cSlMin + lastThresholds.cSlCap) / 2);

  const rpA = calcShortRiskParityQty({
    slDist: estSlAM,
    sleeveMult: (lastIsGammaLongSqz ? cfg.multGammaBoost : cfg.multSetupA) + mAdd,
    cfg,
    thresholds: lastThresholds,
  }).rpMultiplier;
  const rpB = Number(
    (
      (lastIsGammaShortCov ? Math.max(cfg.multSetupB, cfg.multGammaBoost) : cfg.multSetupB) + mAdd
    ).toFixed(2),
  );
  const rpE = calcShortRiskParityQty({
    slDist: estSlAM,
    sleeveMult: cfg.multSetupE + mAdd,
    cfg,
    thresholds: lastThresholds,
  }).rpMultiplier;
  const rpC = calcShortRiskParityQty({
    slDist: estSlC,
    sleeveMult: cfg.multSetupC + mAdd,
    cfg,
    thresholds: lastThresholds,
  }).rpMultiplier;

  const regimeLabel: ExpiryAlphaSnapshot['regimeLabel'] = lastIsGammaLongSqz
    ? 'GAMMA LONG SQZ'
    : lastIsGammaShortCov
      ? 'GAMMA SHORT COV'
      : lastIsBull2D
        ? 'BULL 2D'
        : lastIsBear2D
          ? 'BEAR 2D'
          : lastIsSide2D
            ? 'SIDEWAYS 2D'
            : 'UNKNOWN';

  const makeSleeveStatus = (id: ExpiryAlphaSleeveId): SleeveReadiness => {
    const isAM = activeMorning?.sleeve === id;
    const isCOpen = id === 'C' && activeC !== null;
    const pos = isAM ? activeMorning : isCOpen ? activeC : null;

    if (id === 'A') {
      const enabled = cfg.enableAB;
      const regimeOk = cfg.gammaOnlyMode
        ? lastIsGammaLongSqz
        : lastIsBull2D || lastIsSide2D || lastGapPct >= cfg.wideGapThresh;
      let status: SleeveReadiness['status'] = 'WAITING';
      let reason = 'Waiting for 09:45–13:00 pullback fade';
      if (!enabled) {
        status = 'DISABLED';
        reason = 'Disabled in config';
      } else if (pos) {
        status = 'ACTIVE';
        reason = pos.beMoved ? 'Active · Static BE locked' : 'Active PE fade';
      } else if (!lastCalendar.isActiveDay) {
        status = 'BLOCKED';
        reason = 'Non-expiry day';
      } else if (!lastOrbNotExhausted) {
        status = 'BLOCKED';
        reason = `ORB ${lastOrbRangePct.toFixed(2)}% > ${cfg.maxOrbPct}% cap`;
      } else if (cfg.useOrbKillSw && orbTrendUpLock) {
        status = 'BLOCKED';
        reason = '3-bar ORB UP lock active';
      } else if (!regimeOk) {
        status = 'WAITING';
        reason = 'Regime favors CE / not bull-sideways';
      } else if (lastIst.tMin >= 585 && lastIst.tMin < (cfg.gammaOnlyMode ? 750 : 780) && !activeMorning && !activeC) {
        status = 'ARMED';
        reason = 'Ready on ORB sweep / swing low break below TWAP & 9 EMA';
      } else if (lastIst.tMin >= (cfg.gammaOnlyMode ? 750 : 780)) {
        status = 'DONE';
        reason = 'Morning window closed';
      }
      return {
        sleeve: 'A',
        name: 'Morning Fade',
        side: 'PE',
        windowLabel: cfg.gammaOnlyMode ? '09:45–12:30' : '09:45–13:00',
        eodExitLabel: '14:45 IST',
        status,
        reason,
        rpMultiplier: pos?.rpMultiplier ?? rpA,
        recommendedLots: Math.max(1, Math.round(baseLots * (pos?.rpMultiplier ?? rpA))),
        estimatedSlPts: Math.round(lastThresholds.maxSlPts),
        t1Pts: Math.round(lastThresholds.t1Pts),
        t2Pts: Math.round(lastThresholds.t2Pts),
        trailMode: cfg.shortTrailMode,
        entryPx: pos?.entryPx ?? null,
        slPx: pos?.slPx ?? null,
        t1Px: pos?.t1Px ?? null,
        t2Px: pos?.t2Px ?? null,
        t1Hit: pos?.t1Hit ?? false,
        beMoved: pos?.beMoved ?? false,
      };
    }

    if (id === 'B') {
      const enabled = cfg.enableAB;
      const regimeOk = cfg.gammaOnlyMode
        ? lastIsGammaShortCov
        : lastIsBear2D || lastGapPct <= -cfg.wideGapThresh;
      let status: SleeveReadiness['status'] = 'WAITING';
      let reason = 'Waiting for 09:20–12:30 CE flush reversal';
      if (!enabled) {
        status = 'DISABLED';
        reason = 'Disabled in config';
      } else if (pos) {
        status = 'ACTIVE';
        reason = pos.t1Hit ? 'Active · 2-Bar Swing trail' : 'Active CE reversal';
      } else if (!lastCalendar.isActiveDay) {
        status = 'BLOCKED';
        reason = 'Non-expiry day';
      } else if (!lastOrbNotExhausted) {
        status = 'BLOCKED';
        reason = `ORB ${lastOrbRangePct.toFixed(2)}% > ${cfg.maxOrbPct}% cap`;
      } else if (cfg.useOrbKillSw && orbTrendDnLock) {
        status = 'BLOCKED';
        reason = '3-bar ORB DOWN lock active';
      } else if (!regimeOk) {
        status = 'WAITING';
        reason = 'Requires Bear 2D or gap down';
      } else if (lastIst.tMin >= 560 && lastIst.tMin <= 750 && !activeMorning && !activeC) {
        status = 'ARMED';
        reason = 'Ready on swing high reclaim above TWAP & 9 EMA';
      } else if (lastIst.tMin > 750) {
        status = 'DONE';
        reason = 'Morning window closed';
      }
      return {
        sleeve: 'B',
        name: 'Flush Reversal',
        side: 'CE',
        windowLabel: '09:20–12:30',
        eodExitLabel: '14:45 IST',
        status,
        reason,
        rpMultiplier: pos?.rpMultiplier ?? rpB,
        recommendedLots: Math.max(1, Math.round(baseLots * (pos?.rpMultiplier ?? rpB))),
        estimatedSlPts: Math.round(lastThresholds.maxSlPts),
        t1Pts: Math.round(lastThresholds.t1Pts),
        t2Pts: Math.round(lastThresholds.t2Pts),
        trailMode: cfg.longTrailMode,
        entryPx: pos?.entryPx ?? null,
        slPx: pos?.slPx ?? null,
        t1Px: pos?.t1Px ?? null,
        t2Px: pos?.t2Px ?? null,
        t1Hit: pos?.t1Hit ?? false,
        beMoved: pos?.beMoved ?? false,
      };
    }

    if (id === 'E') {
      let status: SleeveReadiness['status'] = 'WAITING';
      let reason = 'Needs 3 consecutive 5m bars below ORB Low';
      if (!cfg.enableE) {
        status = 'DISABLED';
        reason = 'Disabled in config';
      } else if (pos) {
        status = 'ACTIVE';
        reason = pos.t1Hit ? 'Active · Static BE locked' : 'Active ORB trend PE';
      } else if (!lastCalendar.isActiveDay) {
        status = 'BLOCKED';
        reason = 'Non-expiry day';
      } else if (eTraded) {
        status = 'DONE';
        reason = 'Already traded today';
      } else if (orbTrendDnLock && lastIst.tMin >= 585 && lastIst.tMin <= 810 && !activeMorning && !activeC) {
        status = 'ARMED';
        reason = 'Down-Lock ON · awaiting red EMA9 rejection';
      } else if (lastIst.tMin > 810) {
        status = 'DONE';
        reason = 'Trend window closed';
      }
      return {
        sleeve: 'E',
        name: 'ORB Down-Lock Trend',
        side: 'PE',
        windowLabel: '09:45–13:30',
        eodExitLabel: '14:45 IST',
        status,
        reason,
        rpMultiplier: pos?.rpMultiplier ?? rpE,
        recommendedLots: Math.max(1, Math.round(baseLots * (pos?.rpMultiplier ?? rpE))),
        estimatedSlPts: Math.round(lastThresholds.maxSlPts),
        t1Pts: Math.round(lastThresholds.t1Pts),
        t2Pts: Math.round(lastThresholds.t2Pts),
        trailMode: cfg.shortTrailMode,
        entryPx: pos?.entryPx ?? null,
        slPx: pos?.slPx ?? null,
        t1Px: pos?.t1Px ?? null,
        t2Px: pos?.t2Px ?? null,
        t1Hit: pos?.t1Hit ?? false,
        beMoved: pos?.beMoved ?? false,
      };
    }

    // Setup C
    let status: SleeveReadiness['status'] = 'WAITING';
    let reason = 'Coiling midday box (11:30–13:00, ≥6 bars)';
    if (!cfg.enableC) {
      status = 'DISABLED';
      reason = 'Disabled in config';
    } else if (pos) {
      status = 'ACTIVE';
      reason = pos.t1Hit ? 'Active · BE locked (15:15 flat)' : 'Active Hero-Zero PE';
    } else if (!lastCalendar.isActiveDay) {
      status = 'BLOCKED';
      reason = 'Non-expiry day';
    } else if (activeMorning?.sleeve === 'B') {
      status = 'BLOCKED';
      reason = 'Blocked while Setup B CE is open';
    } else if (cTraded) {
      status = 'DONE';
      reason = 'Already traded today';
    } else if (lastBoxReady && lastIst.tMin >= 780 && lastIst.tMin <= 895) {
      status = 'ARMED';
      reason = 'Box ready · awaiting break below Box Low, TWAP & EMA9';
    } else if (lastIst.tMin > 895) {
      status = 'DONE';
      reason = 'Afternoon window closed';
    }
    return {
      sleeve: 'C',
      name: 'Hero-Zero Box',
      side: 'PE',
      windowLabel: '13:00–14:55',
      eodExitLabel: '15:15 IST',
      status,
      reason,
      rpMultiplier: pos?.rpMultiplier ?? rpC,
      recommendedLots: Math.max(1, Math.round(baseLots * (pos?.rpMultiplier ?? rpC))),
      estimatedSlPts: Math.round(lastThresholds.cSlCap),
      t1Pts: Math.round(lastThresholds.cT1Pts),
      t2Pts: null,
      trailMode: cfg.shortTrailMode,
      entryPx: pos?.entryPx ?? null,
      slPx: pos?.slPx ?? null,
      t1Px: pos?.t1Px ?? null,
      t2Px: null,
      t1Hit: pos?.t1Hit ?? false,
      beMoved: pos?.beMoved ?? false,
    };
  };

  const snapshot: ExpiryAlphaSnapshot = {
    symbol: cfg.symbol,
    asOfMs: lastBar?.timestamp ?? Date.now(),
    spotPrice: lastBar?.close ?? 0,
    dayOpen,
    dayHigh,
    dayLow,
    twap: Number(lastTwap.toFixed(2)),
    ema9: Number(ema9.toFixed(2)),
    orbHigh: orbHigh !== null ? Number(orbHigh.toFixed(2)) : null,
    orbLow: orbLow !== null ? Number(orbLow.toFixed(2)) : null,
    orbLocked,
    orbRangePct: Number(lastOrbRangePct.toFixed(2)),
    orbNotExhausted: lastOrbNotExhausted,
    orbTrendUpLock,
    orbTrendDnLock,
    consecAboveOrb,
    consecBelowOrb,
    boxHigh: boxHigh !== null ? Number(boxHigh.toFixed(2)) : null,
    boxLow: boxLow !== null ? Number(boxLow.toFixed(2)) : null,
    boxMid: lastBoxMid !== null ? Number(lastBoxMid.toFixed(2)) : null,
    boxBars,
    boxReady: lastBoxReady,
    gapPct: Number(lastGapPct.toFixed(2)),
    prior2dRet: lastPrior2dRet !== null ? Number(lastPrior2dRet.toFixed(2)) : null,
    prior3dRet: lastPrior3dRet !== null ? Number(lastPrior3dRet.toFixed(2)) : null,
    regimeLabel,
    isWideMode: lastIsWideMode,
    isGammaLongSqz: lastIsGammaLongSqz,
    isGammaShortCov: lastIsGammaShortCov,
    calendar: lastCalendar,
    vixStructure,
    agSignalCode: lastSignalCode,
    agSignalLabel: signalCodeLabel(lastSignalCode),
    agRpMultiplier: lastRpMultiplier,
    agOrbPct: Number(lastOrbRangePct.toFixed(2)),
    agVixStructCode: vixStructure.code,
    agOptHardSL: optionGuard.activeSlPx,
    activeMorning,
    activeC,
    sleeves: [
      makeSleeveStatus('A'),
      makeSleeveStatus('B'),
      makeSleeveStatus('E'),
      makeSleeveStatus('C'),
    ],
    optionGuard,
    eodMinutesToMorningExit: Math.max(0, 885 - lastIst.tMin),
    eodMinutesToHeroZeroExit: Math.max(0, 910 - lastIst.tMin),
  };

  return {
    snapshot,
    legEvents,
    lastSignalCode,
    lastRpMultiplier,
  };
}
