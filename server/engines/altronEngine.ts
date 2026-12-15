import type { ChartOhlcvBar } from '../../src/types/market.ts';

export type AltronOrPreset = 'EQUITY_0915_0930' | 'COMMODITY_0900_0915' | 'CUSTOM';
export type AltronMtfMode = '1D_PLUS_3_OF_4' | 'ALL_4';
export type AltronEntryFilter = '1D_ONLY' | 'ALL_5_STAR' | 'ALL_7_STAR' | 'STAR_SCORE' | 'NONE';
export type AltronSlMode = 'SNIPER_LINE' | 'BREAKOUT_CANDLES';
export type AltronTgtMode = 'CONFLUENCE_ZONES' | 'RISK_MULTIPLE' | 'ATR_MULTIPLE';
export type AltronVolMode = 'SLOT' | 'SMA';
export type AltronRatchetMode = 'OFF' | 'RATCHET_PREV_TARGET' | 'SNIPER_TRAIL' | 'TIGHTER_OF_BOTH';
export type AltronBudgetMode = 'OFF' | 'DIM' | 'DROP_KEEP_T1';

export interface AltronParams {
  // Opening range & signal window
  orPreset: AltronOrPreset;
  orCustom: string; // HHMM-HHMM in IST
  sigSess: string; // HHMM-HHMM in IST
  lineSess: string; // HHMM-HHMM in IST
  // Sniper Supertrend
  stFactor: number;
  stLen: number;
  // Star 1-3 filters
  mtfMode: AltronMtfMode;
  noRepaint: boolean;
  emaFast: number;
  emaSlow: number;
  rsiLen: number;
  rsiBull: number;
  rsiBear: number;
  advTf: '15m' | '1H';
  volMode: AltronVolMode;
  volDays: number;
  volLen: number;
  volMult: number;
  // Entry & star gate
  entryFilter: AltronEntryFilter;
  minStars: number; // Used when entryFilter === 'STAR_SCORE' (5, 6, or 7)
  require1dTrend: boolean; // When true, 1D trend must also align on STAR_SCORE entries
  slMode: AltronSlMode;
  onePerSide: boolean;
  allowLong: boolean;
  allowShort: boolean;
  // Level families & Confluence (Star 6 & Targets)
  showCls: boolean;
  showFib: boolean;
  showCam: boolean;
  showPD: boolean;
  showPW: boolean;
  confTol: number;
  farAtr: number;
  tgtMode: AltronTgtMode;
  m1: number;
  m2: number;
  m3: number;
  tgtGapAtr: number;
  minScore: number;
  bk1: number;
  bk2: number;
  bk3: number;
  noRunner: boolean; // User-selected: full exit across available targets, 0% runner
  budgetMode: AltronBudgetMode;
  budgetMult: number;
  // Star 5: Gap & Risk Sanity
  gapWithAtr: number;
  gapAgainstAtr: number;
  orMaxAtr: number;
  stopMaxAtr: number;
  // Star 6: Room to run
  roomAtr: number;
  roomScore: number;
  // Star 7: Market context
  useIdx15: boolean;
  useIdxD: boolean;
  useRS: boolean;
  rsMargin: number;
  autoSector: boolean;
  // Dynamic exits
  beAfterT1: boolean; // Legacy alias for ratchetMode
  ratchetMode: AltronRatchetMode;
  exitFail: boolean;
  exitFlip: boolean;
  exitTimeOn: boolean;
  exitSess: string;
  useReject: boolean;
  rejScore: number;
  rejWick: number;
  // Optional Ichimoku BUY gate (OFF by default per user)
  useIchi: boolean;
  ichiTenkan: number;
  ichiKijun: number;
  ichiSenkouB: number;
  ichiDisp: number;
  ichiChikouBars: number;
  ichiChikouAtr: number;
  // UI Panels
  showHud: boolean;
  showTrnd: boolean;
  showHeat: boolean;
  showFund: boolean;
  showZones: boolean;
  showLog: boolean;
}

export const DEFAULT_ALTRON_PARAMS: AltronParams = {
  orPreset: 'EQUITY_0915_0930',
  orCustom: '0915-0930',
  sigSess: '0930-1500',
  lineSess: '0915-1530',
  stFactor: 3.0,
  stLen: 10,
  mtfMode: '1D_PLUS_3_OF_4',
  noRepaint: true,
  emaFast: 20,
  emaSlow: 50,
  rsiLen: 14,
  rsiBull: 55,
  rsiBear: 45,
  advTf: '15m',
  volMode: 'SLOT',
  volDays: 10,
  volLen: 20,
  volMult: 1.0,
  entryFilter: 'STAR_SCORE',
  minStars: 7,
  require1dTrend: false,
  slMode: 'SNIPER_LINE',
  onePerSide: true,
  allowLong: true,
  allowShort: true,
  showCls: true,
  showFib: true,
  showCam: true,
  showPD: true,
  showPW: true,
  confTol: 0.1,
  farAtr: 1.5,
  tgtMode: 'CONFLUENCE_ZONES',
  m1: 1.0,
  m2: 2.0,
  m3: 3.0,
  tgtGapAtr: 0.5,
  minScore: 1,
  bk1: 40,
  bk2: 30,
  bk3: 30,
  noRunner: true,
  budgetMode: 'OFF',
  budgetMult: 1.0,
  gapWithAtr: 1.0,
  gapAgainstAtr: 0.3,
  orMaxAtr: 0.6,
  stopMaxAtr: 0.6,
  roomAtr: 1.0,
  roomScore: 2,
  useIdx15: true,
  useIdxD: true,
  useRS: true,
  rsMargin: 0.0,
  autoSector: true,
  beAfterT1: true,
  ratchetMode: 'RATCHET_PREV_TARGET',
  exitFail: true,
  exitFlip: false,
  exitTimeOn: true,
  exitSess: '1515-1530',
  useReject: true,
  rejScore: 3,
  rejWick: 0.5,
  useIchi: false,
  ichiTenkan: 9,
  ichiKijun: 26,
  ichiSenkouB: 52,
  ichiDisp: 26,
  ichiChikouBars: 5,
  ichiChikouAtr: 1.5,
  showHud: true,
  showTrnd: true,
  showHeat: false,
  showFund: false,
  showZones: true,
  showLog: true,
};

export function normalizeAltronParams(
  raw?: Record<string, unknown> | Partial<AltronParams> | null
): AltronParams {
  const src = (raw ?? {}) as Record<string, unknown>;
  const num = (k: keyof AltronParams, fallback: number, min: number, max: number) => {
    const v = Number(src[k]);
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  };
  const bool = (k: keyof AltronParams, fallback: boolean) =>
    typeof src[k] === 'boolean' ? (src[k] as boolean) : fallback;
  const str = (k: keyof AltronParams, fallback: string) =>
    typeof src[k] === 'string' && (src[k] as string).trim() ? (src[k] as string).trim() : fallback;

  const orPresetRaw = str('orPreset', DEFAULT_ALTRON_PARAMS.orPreset);
  const orPreset: AltronOrPreset =
    orPresetRaw === 'COMMODITY_0900_0915' || orPresetRaw === 'CUSTOM'
      ? orPresetRaw
      : 'EQUITY_0915_0930';

  const mtfModeRaw = str('mtfMode', DEFAULT_ALTRON_PARAMS.mtfMode);
  const mtfMode: AltronMtfMode = mtfModeRaw === 'ALL_4' ? 'ALL_4' : '1D_PLUS_3_OF_4';

  const entryFilterRaw = str('entryFilter', DEFAULT_ALTRON_PARAMS.entryFilter);
  const entryFilter: AltronEntryFilter =
    entryFilterRaw === '1D_ONLY' ||
    entryFilterRaw === 'ALL_5_STAR' ||
    entryFilterRaw === 'ALL_7_STAR' ||
    entryFilterRaw === 'STAR_SCORE' ||
    entryFilterRaw === 'NONE'
      ? entryFilterRaw
      : DEFAULT_ALTRON_PARAMS.entryFilter;

  const slModeRaw = str('slMode', DEFAULT_ALTRON_PARAMS.slMode);
  const slMode: AltronSlMode =
    slModeRaw === 'BREAKOUT_CANDLES' ? 'BREAKOUT_CANDLES' : 'SNIPER_LINE';

  const tgtModeRaw = str('tgtMode', DEFAULT_ALTRON_PARAMS.tgtMode);
  const tgtMode: AltronTgtMode =
    tgtModeRaw === 'RISK_MULTIPLE' || tgtModeRaw === 'ATR_MULTIPLE'
      ? tgtModeRaw
      : 'CONFLUENCE_ZONES';

  const volModeRaw = str('volMode', DEFAULT_ALTRON_PARAMS.volMode);
  const volMode: AltronVolMode = volModeRaw === 'SMA' ? 'SMA' : 'SLOT';

  const ratchetRaw = str('ratchetMode', DEFAULT_ALTRON_PARAMS.ratchetMode);
  const beAfterT1 = bool('beAfterT1', DEFAULT_ALTRON_PARAMS.beAfterT1);
  const ratchetMode: AltronRatchetMode = !beAfterT1 && src.ratchetMode === undefined
    ? 'OFF'
    : ratchetRaw === 'OFF' ||
        ratchetRaw === 'SNIPER_TRAIL' ||
        ratchetRaw === 'TIGHTER_OF_BOTH'
      ? ratchetRaw
      : 'RATCHET_PREV_TARGET';

  const budgetRaw = str('budgetMode', DEFAULT_ALTRON_PARAMS.budgetMode);
  const budgetMode: AltronBudgetMode =
    budgetRaw === 'DIM' || budgetRaw === 'DROP_KEEP_T1' ? budgetRaw : 'OFF';

  const advTfRaw = str('advTf', DEFAULT_ALTRON_PARAMS.advTf);
  const advTf: '15m' | '1H' = advTfRaw === '1H' ? '1H' : '15m';

  return {
    orPreset,
    orCustom: str('orCustom', DEFAULT_ALTRON_PARAMS.orCustom),
    sigSess: str('sigSess', DEFAULT_ALTRON_PARAMS.sigSess),
    lineSess: str('lineSess', DEFAULT_ALTRON_PARAMS.lineSess),
    stFactor: num('stFactor', DEFAULT_ALTRON_PARAMS.stFactor, 0.5, 10),
    stLen: Math.round(num('stLen', DEFAULT_ALTRON_PARAMS.stLen, 1, 100)),
    mtfMode,
    noRepaint: bool('noRepaint', DEFAULT_ALTRON_PARAMS.noRepaint),
    emaFast: Math.round(num('emaFast', DEFAULT_ALTRON_PARAMS.emaFast, 2, 200)),
    emaSlow: Math.round(num('emaSlow', DEFAULT_ALTRON_PARAMS.emaSlow, 5, 400)),
    rsiLen: Math.round(num('rsiLen', DEFAULT_ALTRON_PARAMS.rsiLen, 2, 100)),
    rsiBull: num('rsiBull', DEFAULT_ALTRON_PARAMS.rsiBull, 30, 85),
    rsiBear: num('rsiBear', DEFAULT_ALTRON_PARAMS.rsiBear, 15, 70),
    advTf,
    volMode,
    volDays: Math.round(num('volDays', DEFAULT_ALTRON_PARAMS.volDays, 3, 30)),
    volLen: Math.round(num('volLen', DEFAULT_ALTRON_PARAMS.volLen, 1, 200)),
    volMult: num('volMult', DEFAULT_ALTRON_PARAMS.volMult, 0.5, 5),
    entryFilter,
    minStars: Math.round(num('minStars', DEFAULT_ALTRON_PARAMS.minStars, 1, 7)),
    require1dTrend: bool('require1dTrend', DEFAULT_ALTRON_PARAMS.require1dTrend),
    slMode,
    onePerSide: bool('onePerSide', DEFAULT_ALTRON_PARAMS.onePerSide),
    allowLong: bool('allowLong', DEFAULT_ALTRON_PARAMS.allowLong),
    allowShort: bool('allowShort', DEFAULT_ALTRON_PARAMS.allowShort),
    showCls: bool('showCls', DEFAULT_ALTRON_PARAMS.showCls),
    showFib: bool('showFib', DEFAULT_ALTRON_PARAMS.showFib),
    showCam: bool('showCam', DEFAULT_ALTRON_PARAMS.showCam),
    showPD: bool('showPD', DEFAULT_ALTRON_PARAMS.showPD),
    showPW: bool('showPW', DEFAULT_ALTRON_PARAMS.showPW),
    confTol: num('confTol', DEFAULT_ALTRON_PARAMS.confTol, 0.01, 0.5),
    farAtr: num('farAtr', DEFAULT_ALTRON_PARAMS.farAtr, 0, 5),
    tgtMode,
    m1: num('m1', DEFAULT_ALTRON_PARAMS.m1, 0.25, 10),
    m2: num('m2', DEFAULT_ALTRON_PARAMS.m2, 0.5, 15),
    m3: num('m3', DEFAULT_ALTRON_PARAMS.m3, 1.0, 20),
    tgtGapAtr: num('tgtGapAtr', DEFAULT_ALTRON_PARAMS.tgtGapAtr, 0, 3),
    minScore: Math.round(num('minScore', DEFAULT_ALTRON_PARAMS.minScore, 1, 10)),
    bk1: Math.round(num('bk1', DEFAULT_ALTRON_PARAMS.bk1, 0, 100)),
    bk2: Math.round(num('bk2', DEFAULT_ALTRON_PARAMS.bk2, 0, 100)),
    bk3: Math.round(num('bk3', DEFAULT_ALTRON_PARAMS.bk3, 0, 100)),
    noRunner: bool('noRunner', DEFAULT_ALTRON_PARAMS.noRunner),
    budgetMode,
    budgetMult: num('budgetMult', DEFAULT_ALTRON_PARAMS.budgetMult, 0.3, 3),
    gapWithAtr: num('gapWithAtr', DEFAULT_ALTRON_PARAMS.gapWithAtr, 0, 5),
    gapAgainstAtr: num('gapAgainstAtr', DEFAULT_ALTRON_PARAMS.gapAgainstAtr, 0, 5),
    orMaxAtr: num('orMaxAtr', DEFAULT_ALTRON_PARAMS.orMaxAtr, 0.1, 3),
    stopMaxAtr: num('stopMaxAtr', DEFAULT_ALTRON_PARAMS.stopMaxAtr, 0.1, 3),
    roomAtr: num('roomAtr', DEFAULT_ALTRON_PARAMS.roomAtr, 0.1, 5),
    roomScore: Math.round(num('roomScore', DEFAULT_ALTRON_PARAMS.roomScore, 1, 10)),
    useIdx15: bool('useIdx15', DEFAULT_ALTRON_PARAMS.useIdx15),
    useIdxD: bool('useIdxD', DEFAULT_ALTRON_PARAMS.useIdxD),
    useRS: bool('useRS', DEFAULT_ALTRON_PARAMS.useRS),
    rsMargin: num('rsMargin', DEFAULT_ALTRON_PARAMS.rsMargin, 0, 5),
    autoSector: bool('autoSector', DEFAULT_ALTRON_PARAMS.autoSector),
    beAfterT1,
    ratchetMode,
    exitFail: bool('exitFail', DEFAULT_ALTRON_PARAMS.exitFail),
    exitFlip: bool('exitFlip', DEFAULT_ALTRON_PARAMS.exitFlip),
    exitTimeOn: bool('exitTimeOn', DEFAULT_ALTRON_PARAMS.exitTimeOn),
    exitSess: str('exitSess', DEFAULT_ALTRON_PARAMS.exitSess),
    useReject: bool('useReject', DEFAULT_ALTRON_PARAMS.useReject),
    rejScore: Math.round(num('rejScore', DEFAULT_ALTRON_PARAMS.rejScore, 1, 10)),
    rejWick: num('rejWick', DEFAULT_ALTRON_PARAMS.rejWick, 0.1, 0.9),
    useIchi: bool('useIchi', DEFAULT_ALTRON_PARAMS.useIchi),
    ichiTenkan: Math.round(num('ichiTenkan', DEFAULT_ALTRON_PARAMS.ichiTenkan, 1, 50)),
    ichiKijun: Math.round(num('ichiKijun', DEFAULT_ALTRON_PARAMS.ichiKijun, 1, 100)),
    ichiSenkouB: Math.round(num('ichiSenkouB', DEFAULT_ALTRON_PARAMS.ichiSenkouB, 1, 200)),
    ichiDisp: Math.round(num('ichiDisp', DEFAULT_ALTRON_PARAMS.ichiDisp, 2, 60)),
    ichiChikouBars: Math.round(num('ichiChikouBars', DEFAULT_ALTRON_PARAMS.ichiChikouBars, 1, 30)),
    ichiChikouAtr: num('ichiChikouAtr', DEFAULT_ALTRON_PARAMS.ichiChikouAtr, 0.1, 5),
    showHud: bool('showHud', DEFAULT_ALTRON_PARAMS.showHud),
    showTrnd: bool('showTrnd', DEFAULT_ALTRON_PARAMS.showTrnd),
    showHeat: bool('showHeat', DEFAULT_ALTRON_PARAMS.showHeat),
    showFund: bool('showFund', DEFAULT_ALTRON_PARAMS.showFund),
    showZones: bool('showZones', DEFAULT_ALTRON_PARAMS.showZones),
    showLog: bool('showLog', DEFAULT_ALTRON_PARAMS.showLog),
  };
}

export type AltronTrendVal = -1 | 0 | 1;

export interface AltronTfSeriesPoint {
  timestamp: number; // ms epoch of bar start
  val: AltronTrendVal;
}

export interface AltronMtfBundle {
  symbol: string;
  asOfIso: string;
  tf15m: AltronTfSeriesPoint[];
  tf1h: AltronTfSeriesPoint[];
  tf4h: AltronTfSeriesPoint[];
  tf1d: AltronTfSeriesPoint[];
  advMacd1h: AltronTfSeriesPoint[];
  dailyBars?: ChartOhlcvBar[];
  weeklyBars?: ChartOhlcvBar[];
  indexBars15m?: ChartOhlcvBar[];
  indexBars1d?: ChartOhlcvBar[];
  indexSymbol?: string;
  sectorBars15m?: ChartOhlcvBar[];
  sectorSymbol?: string | null;
  sectorName?: string | null;
  trendTable: {
    t3m: AltronTrendVal | null;
    t5m: AltronTrendVal | null;
    t15m: AltronTrendVal | null;
    t1h: AltronTrendVal | null;
    t4h: AltronTrendVal | null;
    t1d: AltronTrendVal | null;
    t1w: AltronTrendVal | null;
  };
}

export interface AltronConfluenceZone {
  zLo: number;
  zHi: number;
  mid: number;
  score: number;
  count: number;
  label: string;
  starsLabel: string;
  memberNames: string[];
}

export interface AltronStarBreakdown {
  mtf: boolean; // ★1
  trend: boolean; // ★2
  momentum: boolean; // ★3
  orbClose: boolean; // ★4
  gapRisk: boolean; // ★5
  room: boolean; // ★6
  context: boolean; // ★7
}

export interface AltronSecondCloseEvent {
  barIndex: number;
  timestamp: number;
  timeIst: string;
  dayKey: string;
  direction: -1 | 1;
  stars: number;
  gapAtr: number | null;
  fired: boolean;
  resultText: string;
  failedStars: string[];
  postHandoff?: boolean;
  breakdown: AltronStarBreakdown;
}

export interface AltronTradeExitLeg {
  label: string;
  weightPct: number;
  price: number;
  timestamp: number;
}

export interface AltronExecutedTrade {
  tradeId: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryTimestampMs: number;
  entryDayKey: string;
  entryTimeIst: string;
  entryPrice: number;
  initialSl: number;
  finalSl: number;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  tn1: string;
  tn2: string;
  tn3: string;
  w1Pct: number;
  w2Pct: number;
  w3Pct: number;
  runPct: number;
  targetSource: 'CONFLUENCE_ZONE' | 'RISK_MULTIPLE_FALLBACK' | 'RISK_MULTIPLE' | 'ATR_MULTIPLE';
  stars: number;
  starBreakdown: AltronStarBreakdown;
  failedStars: string[];
  ichiOk: boolean;
  gapAtr: number | null;
  orWidthAtr: number | null;
  stopDistAtr: number | null;
  rsDiffPct: number | null;
  idxTr15: AltronTrendVal;
  idxTr1d: AltronTrendVal;
  secTr15: AltronTrendVal;
  t1dAtEntry: AltronTrendVal;
  exitTimestampMs: number;
  exitTimeIst: string;
  weightedExitPrice: number;
  exitReason:
    | 'TARGET_FULL_EXIT'
    | 'STOP_LOSS_HIT'
    | 'BE_OR_RATCHET_STOP'
    | 'RUNNER_STOP'
    | 'FAILED_BREAKOUT'
    | 'TREND_FLIP'
    | 'TIME_EXIT'
    | 'EOD_OPEN_MARK';
  status: 'CLOSED' | 'OPEN';
  hits: number;
  exitLegs: AltronTradeExitLeg[];
  grossReturnPct: number;
  realizedRMultiple: number;
  mfePct: number;
  maePct: number;
  holdingBars: number;
}

export type AltronMarkerKind =
  | 'ARMED_LONG'
  | 'ARMED_SHORT'
  | 'SECOND_CLOSE_SKIP'
  | 'BUY'
  | 'SELL'
  | 'R1_HIT'
  | 'R2_HIT'
  | 'R3_HIT'
  | 'S1_HIT'
  | 'S2_HIT'
  | 'S3_HIT'
  | 'BE_EXIT'
  | 'SL_HIT'
  | 'FAILED_BO_EXIT'
  | 'TREND_FLIP_EXIT'
  | 'TIME_EXIT'
  | 'REJECTION_TIGHTEN';

export interface AltronMarker {
  barIndex: number;
  timestamp: number;
  price: number;
  kind: AltronMarkerKind;
  text: string;
  tooltip?: string;
  below: boolean;
  color: string;
}

export interface AltronBarPoint {
  timestamp: number;
  dayKey: string;
  orH: number | null;
  orL: number | null;
  stUpLine: number | null;
  stDnLine: number | null;
  stLine: number | null;
  stUp: boolean;
  entry: number | null;
  sl: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  tradeDir: -1 | 0 | 1;
  upRun: number;
  dnRun: number;
  longArmed: boolean;
  shortArmed: boolean;
  longSig: boolean;
  shortSig: boolean;
  t15m: AltronTrendVal;
  t1h: AltronTrendVal;
  t4h: AltronTrendVal;
  t1d: AltronTrendVal;
  advMacd: AltronTrendVal;
  rsi: number | null;
  volRatio: number | null;
  bullStars: number;
  bearStars: number;
  gapAtr: number | null;
  orW: number | null;
  roomBull: boolean;
  roomBear: boolean;
  ctxBull: boolean;
  ctxBear: boolean;
  rsDiff: number | null;
}

export interface AltronHudSnapshot {
  t15m: AltronTrendVal;
  t1h: AltronTrendVal;
  t4h: AltronTrendVal;
  t1d: AltronTrendVal;
  primTrend: AltronTrendVal;
  rsi: number | null;
  advMacd: AltronTrendVal;
  volRatio: number | null;
  volOk: boolean;
  volMode: AltronVolMode;
  orH: number | null;
  orL: number | null;
  inOR: boolean;
  orStatus: 'NONE' | 'BUILDING' | 'ABOVE' | 'BELOW' | 'INSIDE';
  sniperLine: number | null;
  stUp: boolean;
  side: -1 | 1;
  stars: number;
  maxStars: number;
  starBreakdown: AltronStarBreakdown;
  gapAtr: number | null;
  orW: number | null;
  stopAtr: number | null;
  roomOk: boolean;
  roomDistAtr: number | null;
  ctxOk: boolean;
  idxTr: AltronTrendVal;
  idxD: AltronTrendVal;
  secTr: AltronTrendVal;
  sectorSymbol: string | null;
  rsDiff: number | null;
  ichiOk: boolean;
  ichiStatusText: string;
  nearestUpZone: string;
  nearestDnZone: string;
  nextTargetText: string;
  exitPlanText: string;
  dayZones: AltronConfluenceZone[];
  secondCloseLog: AltronSecondCloseEvent[];
  last2Close: AltronSecondCloseEvent | null;
  tradeDir: -1 | 0 | 1;
  upRun: number;
  dnRun: number;
  entry: number | null;
  sl: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  hits: number;
  positionText: string;
  trendTable: AltronMtfBundle['trendTable'];
}

export interface AltronComputationResult {
  points: AltronBarPoint[];
  markers: AltronMarker[];
  hud: AltronHudSnapshot | null;
  trades: AltronExecutedTrade[];
  dayZonesByDay: Map<string, AltronConfluenceZone[]>;
}

// =============================================================================
// IST TIME HELPERS (Asia/Kolkata = UTC +05:30 fixed, no DST)
// =============================================================================
const IST_OFFSET_MS = 330 * 60 * 1000;

export function getIstDayAndMinute(timestampMs: number): {
  dayKey: string;
  minuteOfDay: number;
  timeIst: string;
  weekKey: string;
} {
  const d = new Date(timestampMs + IST_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  const minuteOfDay = hh * 60 + mm;
  const timeIst = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

  // ISO week key in IST for PWH / PWL / PWC tracking
  const tmp = new Date(Date.UTC(y, d.getUTCMonth(), d.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  const weekKey = `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;

  return { dayKey: `${y}-${m}-${day}`, minuteOfDay, timeIst, weekKey };
}

function parseSessionMinutes(sess: string, fallbackStart: number, fallbackEnd: number): {
  startMin: number;
  endMin: number;
} {
  const m = /^(\d{2})(\d{2})\s*-\s*(\d{2})(\d{2})$/.exec(sess.trim());
  if (!m) return { startMin: fallbackStart, endMin: fallbackEnd };
  const s = Number(m[1]) * 60 + Number(m[2]);
  const e = Number(m[3]) * 60 + Number(m[4]);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) {
    return { startMin: fallbackStart, endMin: fallbackEnd };
  }
  return { startMin: s, endMin: e };
}

// =============================================================================
// PINE-EQUIVALENT MATH: EMA, SMA, RMA (WILDER ATR), RSI, MACD, SUPERTREND, ICHI
// =============================================================================

export function computeEmaArray(values: number[], period: number): Array<number | null> {
  const n = values.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (n === 0 || period <= 0) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  let ema: number | null = null;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (ema === null) {
      sum += v;
      if (i === period - 1) {
        ema = sum / period;
        out[i] = ema;
      }
    } else {
      ema = v * k + ema * (1 - k);
      out[i] = ema;
    }
  }
  return out;
}

export function computeSmaArray(values: number[], period: number): Array<number | null> {
  const n = values.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (n === 0 || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i] ?? 0;
    if (i >= period) sum -= values[i - period] ?? 0;
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function computeAtrWilder(bars: ChartOhlcvBar[], period: number): Array<number | null> {
  const n = bars.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (n === 0 || period <= 0) return out;
  const trs: number[] = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const h = bars[i].high;
    const l = bars[i].low;
    const pc = i > 0 ? bars[i - 1].close : bars[i].close;
    trs[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  let rma: number | null = null;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    if (rma === null) {
      sum += trs[i];
      if (i === period - 1) {
        rma = sum / period;
        out[i] = rma;
      }
    } else {
      rma = (rma * (period - 1) + trs[i]) / period;
      out[i] = rma;
    }
  }
  return out;
}

export function computeRsiWilder(closes: number[], period: number): Array<number | null> {
  const n = closes.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (n <= period || period <= 0) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const chg = closes[i] - closes[i - 1];
    if (chg > 0) gainSum += chg;
    else lossSum += -chg;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const chg = closes[i] - closes[i - 1];
    const g = chg > 0 ? chg : 0;
    const l = chg < 0 ? -chg : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

/**
 * Exact TradingView Pine `ta.supertrend(factor, atrPeriod)`:
 * dir = -1 => UPTREND (bullish, lowerBand active)
 * dir = +1 => DOWNTREND (bearish, upperBand active)
 */
export function computeAltronSupertrend(
  bars: ChartOhlcvBar[],
  factor: number,
  atrLen: number
): { line: Array<number | null>; dir: Array<number> } {
  const n = bars.length;
  const line: Array<number | null> = new Array(n).fill(null);
  const dir: Array<number> = new Array(n).fill(1);
  if (n === 0) return { line, dir };

  const atr = computeAtrWilder(bars, atrLen);
  const finalUpper: number[] = new Array(n).fill(NaN);
  const finalLower: number[] = new Array(n).fill(NaN);

  for (let i = 0; i < n; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (bars[i].high + bars[i].low) / 2;
    let upper = hl2 + factor * a;
    let lower = hl2 - factor * a;

    const prevLower = i > 0 ? finalLower[i - 1] : NaN;
    const prevUpper = i > 0 ? finalUpper[i - 1] : NaN;
    const prevClose = i > 0 ? bars[i - 1].close : bars[i].close;

    if (Number.isFinite(prevLower)) {
      lower = lower > prevLower || prevClose < prevLower ? lower : prevLower;
    }
    if (Number.isFinite(prevUpper)) {
      upper = upper < prevUpper || prevClose > prevUpper ? upper : prevUpper;
    }
    finalUpper[i] = upper;
    finalLower[i] = lower;

    const prevSt = i > 0 ? line[i - 1] : null;
    let d: number;
    if (prevSt === null) {
      d = 1;
    } else if (prevSt === prevUpper) {
      d = bars[i].close > upper ? -1 : 1;
    } else {
      d = bars[i].close < lower ? 1 : -1;
    }
    dir[i] = d;
    line[i] = d === -1 ? lower : upper;
  }

  return { line, dir };
}

/**
 * Pine `f_trend(fac, len)`:
 * d < 0 and close > ema(close, 50) ? 1 : d > 0 and close < ema(close, 50) ? -1 : 0
 */
export function computeAltronTrendSeries(
  bars: ChartOhlcvBar[],
  factor: number,
  atrLen: number
): AltronTfSeriesPoint[] {
  if (bars.length === 0) return [];
  const closes = bars.map((b) => b.close);
  const { dir, line } = computeAltronSupertrend(bars, factor, atrLen);
  const ema50 = computeEmaArray(closes, 50);

  return bars.map((b, i) => {
    const e = ema50[i];
    const st = line[i];
    let val: AltronTrendVal = 0;
    if (e !== null && st !== null) {
      if (dir[i] < 0 && b.close > e) val = 1;
      else if (dir[i] > 0 && b.close < e) val = -1;
    }
    return { timestamp: b.timestamp, val };
  });
}

/**
 * Pine `f_macd()`:
 * [m, s, h] = ta.macd(close, 12, 26, 9)
 * m > s and m > 0 ? 1 : m < s and m < 0 ? -1 : 0
 */
export function computeAltronMacdSeries(bars: ChartOhlcvBar[]): AltronTfSeriesPoint[] {
  if (bars.length === 0) return [];
  const closes = bars.map((b) => b.close);
  const ema12 = computeEmaArray(closes, 12);
  const ema26 = computeEmaArray(closes, 26);

  const macdRaw: number[] = [];
  const macdIdx: number[] = [];
  for (let i = 0; i < bars.length; i++) {
    const e12 = ema12[i];
    const e26 = ema26[i];
    if (e12 !== null && e26 !== null) {
      macdRaw.push(e12 - e26);
      macdIdx.push(i);
    }
  }
  const sigArr = computeEmaArray(macdRaw, 9);
  const out: AltronTfSeriesPoint[] = bars.map((b) => ({ timestamp: b.timestamp, val: 0 }));

  for (let k = 0; k < macdRaw.length; k++) {
    const sig = sigArr[k];
    if (sig === null) continue;
    const m = macdRaw[k];
    const barIdx = macdIdx[k];
    out[barIdx].val = m > sig && m > 0 ? 1 : m < sig && m < 0 ? -1 : 0;
  }
  return out;
}

/**
 * Resample 1H NSE bars into IST session-aligned 4H candles:
 * Block 0: 09:15–13:14 IST, Block 1: 13:15–17:14 IST, Block 2: 17:15+ IST (MCX)
 */
export function resampleBarsTo4hIst(bars1h: ChartOhlcvBar[]): ChartOhlcvBar[] {
  if (bars1h.length === 0) return [];
  const sorted = [...bars1h].sort((a, b) => a.timestamp - b.timestamp);
  const out: ChartOhlcvBar[] = [];
  let curKey = '';
  for (const b of sorted) {
    const { dayKey, minuteOfDay } = getIstDayAndMinute(b.timestamp);
    const block = minuteOfDay < 13 * 60 + 15 ? 0 : minuteOfDay < 17 * 60 + 15 ? 1 : 2;
    const key = `${dayKey}#${block}`;
    if (key !== curKey) {
      curKey = key;
      out.push({ ...b });
    } else {
      const last = out[out.length - 1];
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume = (last.volume ?? 0) + (b.volume ?? 0);
    }
  }
  return out;
}

/**
 * Resample 1m bars into 3m bars aligned to IST 3-minute buckets.
 */
export function resampleBarsTo3m(bars1m: ChartOhlcvBar[]): ChartOhlcvBar[] {
  if (bars1m.length === 0) return [];
  const sorted = [...bars1m].sort((a, b) => a.timestamp - b.timestamp);
  const out: ChartOhlcvBar[] = [];
  let curKey = '';
  for (const b of sorted) {
    const { dayKey, minuteOfDay } = getIstDayAndMinute(b.timestamp);
    const bucket = Math.floor(minuteOfDay / 3);
    const key = `${dayKey}#${bucket}`;
    if (key !== curKey) {
      curKey = key;
      out.push({ ...b });
    } else {
      const last = out[out.length - 1];
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume = (last.volume ?? 0) + (b.volume ?? 0);
    }
  }
  return out;
}

/**
 * Aligns a higher-timeframe series onto base bars.
 * When `noRepaint = true`, mirrors Pine `request.security(..., expr[1], lookahead_on)`:
 * uses the last CLOSED HTF bar strictly before the current HTF period containing the base bar.
 */
export function alignHigherTfSeriesToBase(
  baseBars: ChartOhlcvBar[],
  htfSeries: AltronTfSeriesPoint[] | undefined,
  noRepaint: boolean,
  isSameOrLowerTf = false
): AltronTrendVal[] {
  const n = baseBars.length;
  const res: AltronTrendVal[] = new Array(n).fill(0);
  if (!htfSeries || htfSeries.length === 0 || n === 0) return res;

  let j = -1;
  for (let i = 0; i < n; i++) {
    const ts = baseBars[i].timestamp;
    while (j + 1 < htfSeries.length && htfSeries[j + 1].timestamp <= ts) {
      j++;
    }
    if (j < 0) {
      res[i] = 0;
      continue;
    }
    if (noRepaint && !isSameOrLowerTf) {
      res[i] = j - 1 >= 0 ? htfSeries[j - 1].val : 0;
    } else {
      res[i] = htfSeries[j].val;
    }
  }
  return res;
}

function aggregateDailyFromIntraday(bars: ChartOhlcvBar[]): ChartOhlcvBar[] {
  const byDay = new Map<string, ChartOhlcvBar>();
  for (const b of bars) {
    const { dayKey } = getIstDayAndMinute(b.timestamp);
    const existing = byDay.get(dayKey);
    if (!existing) {
      byDay.set(dayKey, { ...b });
    } else {
      existing.high = Math.max(existing.high, b.high);
      existing.low = Math.min(existing.low, b.low);
      existing.close = b.close;
      existing.volume = (existing.volume ?? 0) + (b.volume ?? 0);
    }
  }
  return Array.from(byDay.values()).sort((a, b) => a.timestamp - b.timestamp);
}

interface DailyContextInfo {
  pdH: number;
  pdL: number;
  pdC: number;
  dAtr: number | null;
  pwH: number | null;
  pwL: number | null;
  pwC: number | null;
}

function buildDailyContextMap(
  dailyBars: ChartOhlcvBar[],
  weeklyBars?: ChartOhlcvBar[]
): Map<string, DailyContextInfo> {
  const out = new Map<string, DailyContextInfo>();
  if (dailyBars.length < 2) return out;
  const sortedDaily = [...dailyBars].sort((a, b) => a.timestamp - b.timestamp);
  const dAtrArr = computeAtrWilder(sortedDaily, 14);

  // Build completed weekly summary by IST weekKey
  const weekBuckets = new Map<string, ChartOhlcvBar>();
  const srcForWeek = weeklyBars && weeklyBars.length >= 2 ? weeklyBars : sortedDaily;
  for (const b of srcForWeek) {
    const { weekKey } = getIstDayAndMinute(b.timestamp);
    const cur = weekBuckets.get(weekKey);
    if (!cur) {
      weekBuckets.set(weekKey, { ...b });
    } else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
    }
  }
  const sortedWeeks = Array.from(weekBuckets.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  const prevWeekMap = new Map<string, ChartOhlcvBar | null>();
  for (let w = 0; w < sortedWeeks.length; w++) {
    prevWeekMap.set(sortedWeeks[w][0], w > 0 ? sortedWeeks[w - 1][1] : null);
  }

  for (let i = 1; i < sortedDaily.length; i++) {
    const { dayKey, weekKey } = getIstDayAndMinute(sortedDaily[i].timestamp);
    const prevD = sortedDaily[i - 1];
    // Fallback to simple average TR if < 14 daily bars exist
    let dAtr = dAtrArr[i - 1];
    if (dAtr === null && i >= 2) {
      let trSum = 0;
      const count = Math.min(14, i - 1);
      for (let k = i - count; k < i; k++) {
        const h = sortedDaily[k].high;
        const l = sortedDaily[k].low;
        const pc = k > 0 ? sortedDaily[k - 1].close : sortedDaily[k].close;
        trSum += Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
      }
      dAtr = count > 0 ? trSum / count : null;
    }
    const prevW = prevWeekMap.get(weekKey) ?? null;
    out.set(dayKey, {
      pdH: prevD.high,
      pdL: prevD.low,
      pdC: prevD.close,
      dAtr,
      pwH: prevW ? prevW.high : null,
      pwL: prevW ? prevW.low : null,
      pwC: prevW ? prevW.close : null,
    });
  }

  return out;
}

// =============================================================================
// 27-LEVEL CONFLUENCE ZONE ENGINE (EXACT PINE V6 PORT)
// =============================================================================

const LEVEL_NAMES = [
  'Cls P', 'Cls R1', 'Cls R2', 'Cls R3', 'Cls S1', 'Cls S2', 'Cls S3',
  'Fib R1', 'Fib R2', 'Fib R3', 'Fib S1', 'Fib S2', 'Fib S3',
  'Cam R1', 'Cam R2', 'Cam R3', 'Cam R4', 'Cam S1', 'Cam S2', 'Cam S3', 'Cam S4',
  'PDH', 'PDL', 'PDC', 'PWH', 'PWL', 'PWC',
] as const;

const LEVEL_FAMILIES = [
  0, 0, 0, 0, 0, 0, 0,
  1, 1, 1, 1, 1, 1,
  2, 2, 2, 2, 2, 2, 2, 2,
  3, 3, 3,
  4, 4, 4,
] as const;

const LEVEL_WEIGHTS = [
  2, 1, 1, 1, 1, 1, 1,
  1, 2, 1, 1, 2, 1,
  1, 1, 3, 3, 1, 1, 3, 3,
  3, 3, 2, 3, 3, 2,
] as const;

function zoneStarsLabel(score: number): string {
  return score >= 5 ? '★★★' : score >= 3 ? '★★' : '★';
}

export function buildConfluenceZones(
  ctx: DailyContextInfo,
  params: AltronParams
): AltronConfluenceZone[] {
  if (!ctx.dAtr || ctx.dAtr <= 0) return [];
  const { pdH, pdL, pdC, dAtr, pwH, pwL, pwC } = ctx;
  const rg = pdH - pdL;
  const pP = (pdH + pdL + pdC) / 3;
  const pR1 = 2 * pP - pdL;
  const pS1 = 2 * pP - pdH;
  const pR2 = pP + rg;
  const pS2 = pP - rg;
  const pR3 = pdH + 2 * (pP - pdL);
  const pS3 = pdL - 2 * (pdH - pP);

  const fbR1 = pP + 0.382 * rg;
  const fbR2 = pP + 0.618 * rg;
  const fbR3 = pP + 1.0 * rg;
  const fbS1 = pP - 0.382 * rg;
  const fbS2 = pP - 0.618 * rg;
  const fbS3 = pP - 1.0 * rg;

  const cmR1 = pdC + (rg * 1.1) / 12;
  const cmR2 = pdC + (rg * 1.1) / 6;
  const cmR3 = pdC + (rg * 1.1) / 4;
  const cmR4 = pdC + (rg * 1.1) / 2;
  const cmS1 = pdC - (rg * 1.1) / 12;
  const cmS2 = pdC - (rg * 1.1) / 6;
  const cmS3 = pdC - (rg * 1.1) / 4;
  const cmS4 = pdC - (rg * 1.1) / 2;

  const famOn = [params.showCls, params.showFib, params.showCam, params.showPD, params.showPW];
  const prices: Array<number | null> = [
    pP, pR1, pR2, pR3, pS1, pS2, pS3,
    fbR1, fbR2, fbR3, fbS1, fbS2, fbS3,
    cmR1, cmR2, cmR3, cmR4, cmS1, cmS2, cmS3, cmS4,
    pdH, pdL, pdC, pwH, pwL, pwC,
  ];

  const entries: Array<{ price: number; idx: number }> = [];
  for (let i = 0; i < 27; i++) {
    const pv = prices[i];
    if (typeof pv === 'number' && Number.isFinite(pv) && famOn[LEVEL_FAMILIES[i]]) {
      entries.push({ price: pv, idx: i });
    }
  }
  if (entries.length === 0) return [];
  entries.sort((a, b) => a.price - b.price);

  const tol = params.confTol * dAtr;
  const zones: AltronConfluenceZone[] = [];

  let gLo = entries[0].price;
  let gHi = entries[0].price;
  let gSc = 0;
  let gNames: string[] = [];

  const flush = () => {
    const ct = gNames.length;
    if (ct === 0) return;
    const head = gNames.slice(0, 3).join(' + ');
    const baseLabel = ct > 3 ? `${head} +${ct - 3}` : head;
    const stars = zoneStarsLabel(gSc);
    zones.push({
      zLo: gLo,
      zHi: gHi,
      mid: (gLo + gHi) / 2,
      score: gSc,
      count: ct,
      label: `${baseLabel}  ${stars}`,
      starsLabel: stars,
      memberNames: [...gNames],
    });
  };

  for (const e of entries) {
    if (gNames.length > 0 && e.price - gLo > tol) {
      flush();
      gLo = e.price;
      gHi = e.price;
      gSc = 0;
      gNames = [];
    }
    if (gNames.length === 0) gLo = e.price;
    gHi = e.price;
    gSc += LEVEL_WEIGHTS[e.idx];
    gNames.push(LEVEL_NAMES[e.idx]);
  }
  flush();

  return zones;
}

function pickTargetsFromZones(
  zones: AltronConfluenceZone[],
  entry: number,
  gap: number,
  isLong: boolean,
  minScore: number
): Array<{ price: number; name: string; score: number }> {
  const picked: Array<{ price: number; name: string; score: number }> = [];
  const n = zones.length;
  for (let q = 0; q < n; q++) {
    const z = zones[isLong ? q : n - 1 - q];
    const px = isLong ? z.zLo : z.zHi;
    if (z.score >= minScore && (isLong ? px > entry + gap : px < entry - gap)) {
      picked.push({ price: px, name: z.label, score: z.score });
      if (picked.length >= 3) break;
    }
  }
  return picked;
}

function checkRoomToRun(
  zones: AltronConfluenceZone[],
  close: number,
  atr: number,
  isLong: boolean,
  params: AltronParams
): { ok: boolean; distAtr: number | null } {
  if (zones.length === 0 || atr <= 0) {
    // When confluence zones are absent (e.g. insufficient prior daily history), fall back to true only if not strict CONFLUENCE_ZONES
    return {
      ok: params.tgtMode !== 'CONFLUENCE_ZONES',
      distAtr: null,
    };
  }
  let nearest: number | null = null;
  let tgt: number | null = null;
  const n = zones.length;
  for (let q = 0; q < n; q++) {
    const z = zones[isLong ? q : n - 1 - q];
    const px = isLong ? z.zLo : z.zHi;
    const ahead = isLong ? px > close : px < close;
    if (ahead && z.score >= params.roomScore && nearest === null) {
      nearest = Math.abs(px - close);
    }
    const okTgt =
      z.score >= params.minScore &&
      (isLong ? px > close + params.tgtGapAtr * atr : px < close - params.tgtGapAtr * atr);
    if (okTgt && tgt === null) {
      tgt = px;
    }
  }
  const distAtr = nearest !== null ? nearest / atr : null;
  const ok = tgt !== null && (nearest === null || nearest >= params.roomAtr * atr);
  return { ok, distAtr };
}

// =============================================================================
// ICHIMOKU CONFIRMATION (BUY ONLY, OPTIONAL GATE)
// =============================================================================

function computeIchimokuBuySeries(bars: ChartOhlcvBar[], params: AltronParams): boolean[] {
  const n = bars.length;
  const res = new Array<boolean>(n).fill(false);
  if (n === 0) return res;

  const atr14 = computeAtrWilder(bars, 14);
  const highestHigh = (endIdx: number, len: number): number | null => {
    if (endIdx < len - 1) return null;
    let hi = -Infinity;
    for (let k = endIdx - len + 1; k <= endIdx; k++) {
      if (bars[k].high > hi) hi = bars[k].high;
    }
    return hi;
  };
  const lowestLow = (endIdx: number, len: number): number | null => {
    if (endIdx < len - 1) return null;
    let lo = Infinity;
    for (let k = endIdx - len + 1; k <= endIdx; k++) {
      if (bars[k].low < lo) lo = bars[k].low;
    }
    return lo;
  };

  const saArr = new Array<number | null>(n).fill(null);
  const sbArr = new Array<number | null>(n).fill(null);

  for (let i = 0; i < n; i++) {
    const tkH = highestHigh(i, params.ichiTenkan);
    const tkL = lowestLow(i, params.ichiTenkan);
    const kjH = highestHigh(i, params.ichiKijun);
    const kjL = lowestLow(i, params.ichiKijun);
    const sbH = highestHigh(i, params.ichiSenkouB);
    const sbL = lowestLow(i, params.ichiSenkouB);
    if (tkH !== null && tkL !== null && kjH !== null && kjL !== null) {
      saArr[i] = ((tkH + tkL) / 2 + (kjH + kjL) / 2) / 2;
    }
    if (sbH !== null && sbL !== null) {
      sbArr[i] = (sbH + sbL) / 2;
    }
  }

  const off = Math.max(1, params.ichiDisp - 1);
  for (let i = 0; i < n; i++) {
    const refIdx = params.noRepaint ? i - 1 : i;
    if (refIdx - off < 0 || refIdx - params.ichiChikouBars < 0) continue;
    const sa = saArr[refIdx - off];
    const sb = sbArr[refIdx - off];
    const a = atr14[refIdx];
    if (sa === null || sb === null || a === null || a <= 0) continue;
    const ichTop = Math.max(sa, sb);
    const steep = bars[refIdx].close - bars[refIdx - params.ichiChikouBars].close >= params.ichiChikouAtr * a;
    const clear = bars[refIdx].close > bars[refIdx - off].high;
    res[i] = bars[i].close > ichTop && steep && clear;
  }

  return res;
}

// =============================================================================
// INDEX & SECTOR SERIES ALIGNMENT (FOR ★7 MARKET CONTEXT)
// =============================================================================

interface AlignedMarketContext {
  idxTr: AltronTrendVal[];
  idxD: AltronTrendVal[];
  idxDayPct: Array<number | null>;
  secTr: AltronTrendVal[];
}

function alignDayPctToBase(
  baseBars: ChartOhlcvBar[],
  refBars: ChartOhlcvBar[] | undefined
): Array<number | null> {
  const n = baseBars.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (!refBars || refBars.length === 0 || n === 0) return out;

  const sortedRef = [...refBars].sort((a, b) => a.timestamp - b.timestamp);
  let rDay = '';
  let rOpen = 0;
  const refPct: Array<{ ts: number; dayKey: string; pct: number }> = [];
  for (const rb of sortedRef) {
    const { dayKey } = getIstDayAndMinute(rb.timestamp);
    if (dayKey !== rDay) {
      rDay = dayKey;
      rOpen = rb.open > 0 ? rb.open : rb.close;
    }
    refPct.push({
      ts: rb.timestamp,
      dayKey,
      pct: rOpen > 0 ? ((rb.close - rOpen) / rOpen) * 100 : 0,
    });
  }

  let j = -1;
  for (let i = 0; i < n; i++) {
    const b = baseBars[i];
    const { dayKey } = getIstDayAndMinute(b.timestamp);
    while (j + 1 < refPct.length && refPct[j + 1].ts <= b.timestamp) {
      j++;
    }
    if (j >= 0 && refPct[j].dayKey === dayKey) {
      out[i] = refPct[j].pct;
    } else if (i === n - 1 && refPct.length > 0) {
      // Fallback to latest available index session % if latest bar timestamps differ slightly
      out[i] = refPct[refPct.length - 1].pct;
    }
  }
  return out;
}

function computeAlignedContext(
  baseBars: ChartOhlcvBar[],
  mtfBundle: AltronMtfBundle | null | undefined,
  params: AltronParams
): AlignedMarketContext {
  const n = baseBars.length;
  const zeros = () => new Array<AltronTrendVal>(n).fill(0);
  if (!mtfBundle || n === 0) {
    return {
      idxTr: zeros(),
      idxD: zeros(),
      idxDayPct: new Array<number | null>(n).fill(null),
      secTr: zeros(),
    };
  }

  const idx15Trend =
    mtfBundle.indexBars15m && mtfBundle.indexBars15m.length > 0
      ? computeAltronTrendSeries(mtfBundle.indexBars15m, params.stFactor, params.stLen)
      : [];
  const idx1dSource =
    mtfBundle.indexBars1d && mtfBundle.indexBars1d.length > 0
      ? mtfBundle.indexBars1d
      : mtfBundle.indexBars15m
      ? aggregateDailyFromIntraday(mtfBundle.indexBars15m)
      : [];
  const idx1dTrend =
    idx1dSource.length > 0 ? computeAltronTrendSeries(idx1dSource, params.stFactor, params.stLen) : [];
  const sec15Trend =
    mtfBundle.sectorBars15m && mtfBundle.sectorBars15m.length > 0
      ? computeAltronTrendSeries(mtfBundle.sectorBars15m, params.stFactor, params.stLen)
      : [];

  return {
    idxTr: alignHigherTfSeriesToBase(baseBars, idx15Trend, false, true),
    idxD: alignHigherTfSeriesToBase(baseBars, idx1dTrend, true, false),
    idxDayPct: alignDayPctToBase(baseBars, mtfBundle.indexBars15m),
    secTr: alignHigherTfSeriesToBase(baseBars, sec15Trend, false, true),
  };
}

function formatTick(v: number): string {
  if (!Number.isFinite(v)) return '—';
  return v >= 1000 ? v.toFixed(1) : v.toFixed(2);
}

// =============================================================================
// CORE ALTRON 7-STAR ORB OVERLAY & TRADE ENGINE (EXACT PINE V6 PORT)
// =============================================================================

export function computeAltronOverlay(
  bars: ChartOhlcvBar[],
  mtfBundle: AltronMtfBundle | null | undefined,
  rawParams?: Partial<AltronParams> | Record<string, unknown> | null,
  options?: { closeOpenAtEnd?: boolean; symbol?: string }
): AltronComputationResult {
  const params = normalizeAltronParams(rawParams);
  const symbol = (options?.symbol ?? mtfBundle?.symbol ?? 'UNKNOWN').toUpperCase();
  const n = bars.length;
  if (n === 0) {
    return { points: [], markers: [], hud: null, trades: [], dayZonesByDay: new Map() };
  }

  const closes = bars.map((b) => b.close);
  const volumes = bars.map((b) => b.volume ?? 0);

  // Opening range, signal, line, and time-exit session windows (IST)
  const orSessStr =
    params.orPreset === 'EQUITY_0915_0930'
      ? '0915-0930'
      : params.orPreset === 'COMMODITY_0900_0915'
      ? '0900-0915'
      : params.orCustom;

  const { startMin: orStart, endMin: orEnd } = parseSessionMinutes(orSessStr, 9 * 60 + 15, 9 * 60 + 30);
  const { startMin: sigStart, endMin: sigEnd } = parseSessionMinutes(params.sigSess, 9 * 60 + 30, 15 * 60);
  const { startMin: exitStart, endMin: exitEnd } = parseSessionMinutes(params.exitSess, 15 * 60 + 15, 15 * 60 + 30);

  // Indicators on base 15m bars
  const { line: stLineArr, dir: stDirArr } = computeAltronSupertrend(bars, params.stFactor, params.stLen);
  const atr14 = computeAtrWilder(bars, 14);
  const emaFastArr = computeEmaArray(closes, params.emaFast);
  const emaSlowArr = computeEmaArray(closes, params.emaSlow);
  const rsiArr = computeRsiWilder(closes, params.rsiLen);
  const volSmaArr = computeSmaArray(volumes, params.volLen);

  const selfTrend = computeAltronTrendSeries(bars, params.stFactor, params.stLen);
  const selfMacd = computeAltronMacdSeries(bars);

  const t1Arr =
    mtfBundle && mtfBundle.tf15m.length > 0
      ? alignHigherTfSeriesToBase(bars, mtfBundle.tf15m, params.noRepaint, true)
      : selfTrend.map((p) => p.val);
  const t2Arr = alignHigherTfSeriesToBase(bars, mtfBundle?.tf1h, params.noRepaint, false);
  const t3Arr = alignHigherTfSeriesToBase(bars, mtfBundle?.tf4h, params.noRepaint, false);
  const t4Arr = alignHigherTfSeriesToBase(bars, mtfBundle?.tf1d, params.noRepaint, false);

  const advArr =
    params.advTf === '1H' && mtfBundle && mtfBundle.advMacd1h.length > 0
      ? alignHigherTfSeriesToBase(bars, mtfBundle.advMacd1h, params.noRepaint, false)
      : selfMacd.map((p) => p.val);

  // Daily/Weekly pivots + ATR(14)[1] + Confluence Zones
  const dailySource =
    mtfBundle?.dailyBars && mtfBundle.dailyBars.length >= 2
      ? mtfBundle.dailyBars
      : aggregateDailyFromIntraday(bars);
  const dailyCtxMap = buildDailyContextMap(dailySource, mtfBundle?.weeklyBars);
  const dayZonesCache = new Map<string, AltronConfluenceZone[]>();
  const getZonesForDay = (dayKey: string): { zones: AltronConfluenceZone[]; ctx: DailyContextInfo | null } => {
    const ctx = dailyCtxMap.get(dayKey) ?? null;
    if (!ctx) return { zones: [], ctx: null };
    let cached = dayZonesCache.get(dayKey);
    if (!cached) {
      cached = buildConfluenceZones(ctx, params);
      dayZonesCache.set(dayKey, cached);
    }
    return { zones: cached, ctx };
  };

  // Market context & Ichimoku
  const mktCtx = computeAlignedContext(bars, mtfBundle, params);
  const ichiSeries = computeIchimokuBuySeries(bars, params);
  const needMtf = params.mtfMode === 'ALL_4' ? 4 : 3;

  // Same-clock-slot volume history (IST minuteOfDay -> ring buffer up to volDays)
  const slotHist = new Map<number, number[]>();

  // Per-day / trade state
  let prevDayKey = '';
  let orH: number | null = null;
  let orL: number | null = null;
  let dayOpen = 0;
  let dayH = 0;
  let dayL = 0;
  let upRun = 0;
  let dnRun = 0;
  let structUpRun = 0;
  let structDnRun = 0;
  let longDone = false;
  let shortDone = false;
  let tradeDir: -1 | 0 | 1 = 0;
  let entry: number | null = null;
  let sl: number | null = null;
  let initialSl = 0;
  let tp1: number | null = null;
  let tp2: number | null = null;
  let tp3: number | null = null;
  let tn1 = '';
  let tn2 = '';
  let tn3 = '';
  let ts1 = 0;
  let ts2 = 0;
  let ts3 = 0;
  let hits = 0;
  let nT = 0;
  let w1 = 0;
  let w2 = 0;
  let w3 = 0;
  let runPct = 0;
  let isRunner = false;
  let secondCloseLog: AltronSecondCloseEvent[] = [];
  let activeTrade: AltronExecutedTrade | null = null;
  let activeTradeEntryIdx = -1;
  let remainingWeightPct = 100;
  let activeLegs: AltronTradeExitLeg[] = [];
  let maxFav = 0;
  let maxAdv = 0;

  const trades: AltronExecutedTrade[] = [];
  const points: AltronBarPoint[] = new Array(n);
  const markers: AltronMarker[] = [];

  let lastPrimTrend: AltronTrendVal = 0;
  let lastInOR = false;
  let lastVolOk = false;
  let lastBreakdown: AltronStarBreakdown = {
    mtf: false,
    trend: false,
    momentum: false,
    orbClose: false,
    gapRisk: false,
    room: false,
    context: false,
  };
  let lastGapAtr: number | null = null;
  let lastOrW: number | null = null;
  let lastStopAtr: number | null = null;
  let lastRoomOk = false;
  let lastRoomDist: number | null = null;
  let lastCtxOk = false;
  let lastIdxTr: AltronTrendVal = 0;
  let lastIdxD: AltronTrendVal = 0;
  let lastSecTr: AltronTrendVal = 0;
  let lastRsDiff: number | null = null;
  let lastIchiOk = true;
  let lastZones: AltronConfluenceZone[] = [];

  const finalizeTrade = (
    reason: AltronExecutedTrade['exitReason'],
    fallbackExitPrice: number,
    exitTs: number,
    exitTimeIst: string,
    endIdx: number,
    isOpenAtEnd = false
  ) => {
    if (!activeTrade) return;
    if (remainingWeightPct > 0.0001) {
      activeLegs.push({
        label: reason === 'TIME_EXIT' ? 'TIME' : reason === 'FAILED_BREAKOUT' ? 'FAIL_BO' : 'EXIT',
        weightPct: remainingWeightPct,
        price: fallbackExitPrice,
        timestamp: exitTs,
      });
      remainingWeightPct = 0;
    }
    const totalW = activeLegs.reduce((a, l) => a + l.weightPct, 0);
    const weightedExit =
      totalW > 0
        ? activeLegs.reduce((a, l) => a + l.price * l.weightPct, 0) / totalW
        : fallbackExitPrice;
    const isLong = activeTrade.direction === 'LONG';
    const retPct =
      activeTrade.entryPrice > 0
        ? ((isLong ? weightedExit - activeTrade.entryPrice : activeTrade.entryPrice - weightedExit) /
            activeTrade.entryPrice) *
          100
        : 0;
    const riskPerShare = Math.max(0.05, Math.abs(activeTrade.entryPrice - activeTrade.initialSl));
    const realizedR = isLong
      ? (weightedExit - activeTrade.entryPrice) / riskPerShare
      : (activeTrade.entryPrice - weightedExit) / riskPerShare;

    activeTrade.finalSl = sl ?? activeTrade.initialSl;
    activeTrade.exitTimestampMs = exitTs;
    activeTrade.exitTimeIst = exitTimeIst;
    activeTrade.weightedExitPrice = Number(weightedExit.toFixed(4));
    activeTrade.exitReason = reason;
    activeTrade.status = isOpenAtEnd ? 'OPEN' : 'CLOSED';
    activeTrade.hits = hits;
    activeTrade.exitLegs = [...activeLegs];
    activeTrade.grossReturnPct = Number(retPct.toFixed(4));
    activeTrade.realizedRMultiple = Number(realizedR.toFixed(3));
    activeTrade.mfePct = Number(maxFav.toFixed(3));
    activeTrade.maePct = Number(maxAdv.toFixed(3));
    activeTrade.holdingBars = Math.max(1, endIdx - activeTradeEntryIdx + 1);
    trades.push(activeTrade);
    activeTrade = null;
    tradeDir = 0;
  };

  for (let i = 0; i < n; i++) {
    const b = bars[i];
    const { dayKey, minuteOfDay, timeIst } = getIstDayAndMinute(b.timestamp);
    const newDay = dayKey !== prevDayKey;
    prevDayKey = dayKey;

    if (newDay) {
      if (activeTrade) {
        const prevB = bars[Math.max(0, i - 1)];
        const prevMeta = getIstDayAndMinute(prevB.timestamp);
        finalizeTrade('EOD_OPEN_MARK', prevB.close, prevB.timestamp, prevMeta.timeIst, i - 1, false);
      }
      orH = null;
      orL = null;
      dayOpen = b.open > 0 ? b.open : b.close;
      dayH = b.high;
      dayL = b.low;
      upRun = 0;
      dnRun = 0;
      structUpRun = 0;
      structDnRun = 0;
      longDone = false;
      shortDone = false;
      tradeDir = 0;
      entry = null;
      sl = null;
      tp1 = null;
      tp2 = null;
      tp3 = null;
      hits = 0;
      isRunner = false;
      secondCloseLog = [];
    } else {
      dayH = Math.max(dayH, b.high);
      dayL = Math.min(dayL, b.low);
    }

    const inOR = minuteOfDay >= orStart && minuteOfDay < orEnd;
    const inSig = minuteOfDay >= sigStart && minuteOfDay < sigEnd;
    const inExit = minuteOfDay >= exitStart && minuteOfDay <= exitEnd;
    lastInOR = inOR;

    if (inOR) {
      orH = orH === null ? b.high : Math.max(orH, b.high);
      orL = orL === null ? b.low : Math.min(orL, b.low);
    }
    const orReady = !inOR && orH !== null && orL !== null;

    const stLine = stLineArr[i];
    const stUp = stDirArr[i] < 0;
    const atr = atr14[i] ?? Math.max(0.05, b.high - b.low);

    // Daily context & confluence zones
    const { zones: dayZones, ctx: dailyCtx } = getZonesForDay(dayKey);
    lastZones = dayZones;
    const dAtr = dailyCtx?.dAtr ?? null;
    const pdC = dailyCtx?.pdC ?? null;
    const dOk = dAtr !== null && dAtr > 0 && pdC !== null && pdC > 0;

    // Update active trade excursion & manage open trade BEFORE evaluating new signals
    if (activeTrade) {
      const isLong = activeTrade.direction === 'LONG';
      const fav = isLong
        ? ((b.high - activeTrade.entryPrice) / activeTrade.entryPrice) * 100
        : ((activeTrade.entryPrice - b.low) / activeTrade.entryPrice) * 100;
      const advExc = isLong
        ? ((b.low - activeTrade.entryPrice) / activeTrade.entryPrice) * 100
        : ((activeTrade.entryPrice - b.high) / activeTrade.entryPrice) * 100;
      maxFav = Math.max(maxFav, fav);
      maxAdv = Math.min(maxAdv, advExc);
    }

    if (tradeDir === 1 && sl !== null && entry !== null) {
      const prevHits = hits;
      if (b.low <= sl) {
        const exitKind = isRunner ? 'RUNNER_STOP' : hits > 0 ? 'BE_OR_RATCHET_STOP' : 'STOP_LOSS_HIT';
        markers.push({
          barIndex: i,
          timestamp: b.timestamp,
          price: b.low,
          kind: hits > 0 ? 'BE_EXIT' : 'SL_HIT',
          text: isRunner ? 'Runner stop' : hits > 0 ? 'BE exit' : 'SL hit',
          below: true,
          color: '#dc2626',
        });
        finalizeTrade(exitKind, sl, b.timestamp, timeIst, i);
      } else {
        if (hits < 1 && tp1 !== null && b.high >= tp1) {
          hits = 1;
          markers.push({
            barIndex: i,
            timestamp: b.timestamp,
            price: b.high,
            kind: 'R1_HIT',
            text: w1 > 0 ? `T1 ✓ ${w1}%` : 'R1 ✓',
            below: false,
            color: '#16a34a',
          });
          if (w1 > 0) {
            const book = Math.min(remainingWeightPct, w1);
            if (book > 0) {
              activeLegs.push({ label: 'T1', weightPct: book, price: tp1, timestamp: b.timestamp });
              remainingWeightPct -= book;
            }
          }
        }
        if (hits < 2 && tp2 !== null && b.high >= tp2) {
          hits = 2;
          markers.push({
            barIndex: i,
            timestamp: b.timestamp,
            price: b.high,
            kind: 'R2_HIT',
            text: w2 > 0 ? `T2 ✓ ${w2}%` : 'R2 ✓',
            below: false,
            color: '#16a34a',
          });
          if (w2 > 0) {
            const book = Math.min(remainingWeightPct, w2);
            if (book > 0) {
              activeLegs.push({ label: 'T2', weightPct: book, price: tp2, timestamp: b.timestamp });
              remainingWeightPct -= book;
            }
          }
        }
        if (hits < 3 && tp3 !== null && b.high >= tp3) {
          hits = 3;
          markers.push({
            barIndex: i,
            timestamp: b.timestamp,
            price: b.high,
            kind: 'R3_HIT',
            text: w3 > 0 ? `T3 ✓ ${w3}%` : 'R3 ✓ done',
            below: false,
            color: '#16a34a',
          });
          if (w3 > 0) {
            const book = Math.min(remainingWeightPct, w3);
            if (book > 0) {
              activeLegs.push({ label: 'T3', weightPct: book, price: tp3, timestamp: b.timestamp });
              remainingWeightPct -= book;
            }
          }
        }

        if (nT > 0 && hits >= nT && !isRunner) {
          if (runPct > 0 && remainingWeightPct > 0.01) {
            isRunner = true;
          } else {
            finalizeTrade('TARGET_FULL_EXIT', tp3 ?? tp2 ?? tp1 ?? b.close, b.timestamp, timeIst, i);
          }
        }

        if (tradeDir === 1 && sl !== null) {
          // Strong-zone rejection on target hit bar -> tighten SL to bar low
          if (params.useReject && hits > prevHits) {
            const lvlHit = hits === 1 ? tp1 : hits === 2 ? tp2 : tp3;
            const scHit = hits === 1 ? ts1 : hits === 2 ? ts2 : ts3;
            const rng = b.high - b.low;
            if (
              lvlHit !== null &&
              scHit >= params.rejScore &&
              b.close < lvlHit &&
              rng > 0 &&
              b.high - b.close >= params.rejWick * rng
            ) {
              sl = Math.max(sl, b.low);
              markers.push({
                barIndex: i,
                timestamp: b.timestamp,
                price: b.low,
                kind: 'REJECTION_TIGHTEN',
                text: 'Rej → SL↑',
                below: true,
                color: '#475569',
              });
            }
          }

          // Ratchet / Sniper trail
          if (params.ratchetMode !== 'OFF' && hits >= 1) {
            sl = Math.max(sl, entry);
          }
          if (
            (params.ratchetMode === 'RATCHET_PREV_TARGET' || params.ratchetMode === 'TIGHTER_OF_BOTH') &&
            hits >= 2
          ) {
            const lockLvl = hits >= 3 && tp2 !== null ? tp2 : tp1 ?? entry;
            sl = Math.max(sl, lockLvl);
          }
          if (
            (params.ratchetMode === 'SNIPER_TRAIL' || params.ratchetMode === 'TIGHTER_OF_BOTH') &&
            hits >= 1 &&
            stUp &&
            stLine !== null
          ) {
            sl = Math.max(sl, stLine);
          }
          if (isRunner && stUp && stLine !== null) {
            sl = Math.max(sl, stLine);
          }

          // Close-based dynamic exits
          if (params.exitFail && hits === 0 && orReady && orH !== null && b.close < orH) {
            markers.push({
              barIndex: i,
              timestamp: b.timestamp,
              price: b.low,
              kind: 'FAILED_BO_EXIT',
              text: 'Failed BO',
              below: true,
              color: '#dc2626',
            });
            finalizeTrade('FAILED_BREAKOUT', b.close, b.timestamp, timeIst, i);
          } else if (params.exitFlip && !stUp) {
            markers.push({
              barIndex: i,
              timestamp: b.timestamp,
              price: b.low,
              kind: 'TREND_FLIP_EXIT',
              text: 'Flip exit',
              below: true,
              color: '#dc2626',
            });
            finalizeTrade('TREND_FLIP', b.close, b.timestamp, timeIst, i);
          } else if (params.exitTimeOn && inExit) {
            markers.push({
              barIndex: i,
              timestamp: b.timestamp,
              price: b.low,
              kind: 'TIME_EXIT',
              text: 'Time exit',
              below: true,
              color: '#475569',
            });
            finalizeTrade('TIME_EXIT', b.close, b.timestamp, timeIst, i);
          }
        }
      }
    } else if (tradeDir === -1 && sl !== null && entry !== null) {
      const prevHits = hits;
      if (b.high >= sl) {
        const exitKind = isRunner ? 'RUNNER_STOP' : hits > 0 ? 'BE_OR_RATCHET_STOP' : 'STOP_LOSS_HIT';
        markers.push({
          barIndex: i,
          timestamp: b.timestamp,
          price: b.high,
          kind: hits > 0 ? 'BE_EXIT' : 'SL_HIT',
          text: isRunner ? 'Runner stop' : hits > 0 ? 'BE exit' : 'SL hit',
          below: false,
          color: '#dc2626',
        });
        finalizeTrade(exitKind, sl, b.timestamp, timeIst, i);
      } else {
        if (hits < 1 && tp1 !== null && b.low <= tp1) {
          hits = 1;
          markers.push({
            barIndex: i,
            timestamp: b.timestamp,
            price: b.low,
            kind: 'S1_HIT',
            text: w1 > 0 ? `T1 ✓ ${w1}%` : 'S1 ✓',
            below: true,
            color: '#16a34a',
          });
          if (w1 > 0) {
            const book = Math.min(remainingWeightPct, w1);
            if (book > 0) {
              activeLegs.push({ label: 'T1', weightPct: book, price: tp1, timestamp: b.timestamp });
              remainingWeightPct -= book;
            }
          }
        }
        if (hits < 2 && tp2 !== null && b.low <= tp2) {
          hits = 2;
          markers.push({
            barIndex: i,
            timestamp: b.timestamp,
            price: b.low,
            kind: 'S2_HIT',
            text: w2 > 0 ? `T2 ✓ ${w2}%` : 'S2 ✓',
            below: true,
            color: '#16a34a',
          });
          if (w2 > 0) {
            const book = Math.min(remainingWeightPct, w2);
            if (book > 0) {
              activeLegs.push({ label: 'T2', weightPct: book, price: tp2, timestamp: b.timestamp });
              remainingWeightPct -= book;
            }
          }
        }
        if (hits < 3 && tp3 !== null && b.low <= tp3) {
          hits = 3;
          markers.push({
            barIndex: i,
            timestamp: b.timestamp,
            price: b.low,
            kind: 'S3_HIT',
            text: w3 > 0 ? `T3 ✓ ${w3}%` : 'S3 ✓ done',
            below: true,
            color: '#16a34a',
          });
          if (w3 > 0) {
            const book = Math.min(remainingWeightPct, w3);
            if (book > 0) {
              activeLegs.push({ label: 'T3', weightPct: book, price: tp3, timestamp: b.timestamp });
              remainingWeightPct -= book;
            }
          }
        }

        if (nT > 0 && hits >= nT && !isRunner) {
          if (runPct > 0 && remainingWeightPct > 0.01) {
            isRunner = true;
          } else {
            finalizeTrade('TARGET_FULL_EXIT', tp3 ?? tp2 ?? tp1 ?? b.close, b.timestamp, timeIst, i);
          }
        }

        if (tradeDir === -1 && sl !== null) {
          if (params.useReject && hits > prevHits) {
            const lvlHit = hits === 1 ? tp1 : hits === 2 ? tp2 : tp3;
            const scHit = hits === 1 ? ts1 : hits === 2 ? ts2 : ts3;
            const rng = b.high - b.low;
            if (
              lvlHit !== null &&
              scHit >= params.rejScore &&
              b.close > lvlHit &&
              rng > 0 &&
              b.close - b.low >= params.rejWick * rng
            ) {
              sl = Math.min(sl, b.high);
              markers.push({
                barIndex: i,
                timestamp: b.timestamp,
                price: b.high,
                kind: 'REJECTION_TIGHTEN',
                text: 'Rej → SL↓',
                below: false,
                color: '#475569',
              });
            }
          }

          if (params.ratchetMode !== 'OFF' && hits >= 1) {
            sl = Math.min(sl, entry);
          }
          if (
            (params.ratchetMode === 'RATCHET_PREV_TARGET' || params.ratchetMode === 'TIGHTER_OF_BOTH') &&
            hits >= 2
          ) {
            const lockLvl = hits >= 3 && tp2 !== null ? tp2 : tp1 ?? entry;
            sl = Math.min(sl, lockLvl);
          }
          if (
            (params.ratchetMode === 'SNIPER_TRAIL' || params.ratchetMode === 'TIGHTER_OF_BOTH') &&
            hits >= 1 &&
            !stUp &&
            stLine !== null
          ) {
            sl = Math.min(sl, stLine);
          }
          if (isRunner && !stUp && stLine !== null) {
            sl = Math.min(sl, stLine);
          }

          if (params.exitFail && hits === 0 && orReady && orL !== null && b.close > orL) {
            markers.push({
              barIndex: i,
              timestamp: b.timestamp,
              price: b.high,
              kind: 'FAILED_BO_EXIT',
              text: 'Failed BO',
              below: false,
              color: '#dc2626',
            });
            finalizeTrade('FAILED_BREAKOUT', b.close, b.timestamp, timeIst, i);
          } else if (params.exitFlip && stUp) {
            markers.push({
              barIndex: i,
              timestamp: b.timestamp,
              price: b.high,
              kind: 'TREND_FLIP_EXIT',
              text: 'Flip exit',
              below: false,
              color: '#dc2626',
            });
            finalizeTrade('TREND_FLIP', b.close, b.timestamp, timeIst, i);
          } else if (params.exitTimeOn && inExit) {
            markers.push({
              barIndex: i,
              timestamp: b.timestamp,
              price: b.high,
              kind: 'TIME_EXIT',
              text: 'Time exit',
              below: false,
              color: '#475569',
            });
            finalizeTrade('TIME_EXIT', b.close, b.timestamp, timeIst, i);
          }
        }
      }
    }

    // ───────── Star 1: MTF ─────────
    const t1v = t1Arr[i];
    const t2v = t2Arr[i];
    const t3v = t3Arr[i];
    const t4v = t4Arr[i];
    const bullCount = (t1v === 1 ? 1 : 0) + (t2v === 1 ? 1 : 0) + (t3v === 1 ? 1 : 0) + (t4v === 1 ? 1 : 0);
    const bearCount = (t1v === -1 ? 1 : 0) + (t2v === -1 ? 1 : 0) + (t3v === -1 ? 1 : 0) + (t4v === -1 ? 1 : 0);
    const mtfBull = t4v === 1 && bullCount >= needMtf;
    const mtfBear = t4v === -1 && bearCount >= needMtf;

    // ───────── Star 2: Primary trend ─────────
    const eF = emaFastArr[i];
    const eS = emaSlowArr[i];
    const primBull = eF !== null && eS !== null && b.close > eF && eF > eS;
    const primBear = eF !== null && eS !== null && b.close < eF && eF < eS;
    lastPrimTrend = primBull ? 1 : primBear ? -1 : 0;

    // ───────── Star 3: Momentum & Same-Slot Volume ─────────
    const rsi = rsiArr[i];
    const adv = advArr[i];
    const rawVol = b.volume ?? 0;
    // Incomplete/forming latest 15m bars from Yahoo/broker feeds often report volume = 0 right after bar open.
    // Fall back to the last confirmed bar's volume so Star 3 doesn't falsely fail with Vol 0.00x.
    const vol =
      i === bars.length - 1 && rawVol <= 0 && i > 0
        ? Math.max(0, bars[i - 1].volume ?? 0)
        : rawVol;
    let slotArr = slotHist.get(minuteOfDay);
    if (!slotArr) {
      slotArr = [];
      slotHist.set(minuteOfDay, slotArr);
    }
    const slotAvg =
      slotArr.length >= 3 ? slotArr.reduce((acc, v) => acc + v, 0) / slotArr.length : null;
    const volSma = volSmaArr[i];
    const volAvg = params.volMode === 'SLOT' && slotAvg !== null ? slotAvg : volSma;
    const volOk = volAvg !== null && volAvg > 0 && vol > volAvg * params.volMult;
    const volRatio = volAvg !== null && volAvg > 0 ? vol / volAvg : null;
    lastVolOk = volOk;

    // Push current bar's volume after lookup so current bar is NOT compared against itself
    // (skip zero-volume forming/missing bars so they don't drag down historical slot averages)
    if (rawVol > 0) {
      slotArr.push(rawVol);
      if (slotArr.length > params.volDays) slotArr.shift();
    }

    const momBull = rsi !== null && rsi > params.rsiBull && adv === 1 && volOk;
    const momBear = rsi !== null && rsi < params.rsiBear && adv === -1 && volOk;

    // ───────── Star 4: Close outside ORB ─────────
    const orUp = orReady && orH !== null && b.close > orH;
    const orDn = orReady && orL !== null && b.close < orL;

    // ───────── Star 5: Gap & Risk Sanity ─────────
    const pairLow = i > 0 ? Math.min(b.low, bars[i - 1].low) : b.low;
    const pairHigh = i > 0 ? Math.max(b.high, bars[i - 1].high) : b.high;
    const longSlCand = params.slMode === 'SNIPER_LINE' && stUp && stLine !== null ? stLine : pairLow;
    const shortSlCand = params.slMode === 'SNIPER_LINE' && !stUp && stLine !== null ? stLine : pairHigh;
    const longStopPx = longSlCand < b.close ? longSlCand : pairLow;
    const shortStopPx = shortSlCand > b.close ? shortSlCand : pairHigh;
    const stopDistL = Math.max(0.05, b.close - longStopPx);
    const stopDistS = Math.max(0.05, shortStopPx - b.close);

    const gapAtr = dOk ? (dayOpen - pdC!) / dAtr! : null;
    const orW = dOk && orReady && orH !== null && orL !== null ? (orH - orL) / dAtr! : null;
    const stopLA = dOk ? stopDistL / dAtr! : null;
    const stopSA = dOk ? stopDistS / dAtr! : null;

    const gapOkL = gapAtr === null || (gapAtr >= 0 ? gapAtr <= params.gapWithAtr : -gapAtr <= params.gapAgainstAtr);
    const gapOkS = gapAtr === null || (gapAtr <= 0 ? -gapAtr <= params.gapWithAtr : gapAtr <= params.gapAgainstAtr);
    const orWOk = orW === null || orW <= params.orMaxAtr;
    const gapBull = gapOkL && orWOk && (stopLA === null || stopLA <= params.stopMaxAtr);
    const gapBear = gapOkS && orWOk && (stopSA === null || stopSA <= params.stopMaxAtr);

    // ───────── Star 6: Room to run ─────────
    const roomResBull = checkRoomToRun(dayZones, b.close, atr, true, params);
    const roomResBear = checkRoomToRun(dayZones, b.close, atr, false, params);
    const roomBull = roomResBull.ok;
    const roomBear = roomResBear.ok;

    // ───────── Star 7: Market Context ─────────
    const hasIdxFeed = Boolean(mtfBundle?.indexBars15m && mtfBundle.indexBars15m.length > 0);
    const hasSecFeed = Boolean(params.autoSector && mtfBundle?.sectorBars15m && mtfBundle.sectorBars15m.length > 0);
    const idxTr = mktCtx.idxTr[i];
    const idxD = mktCtx.idxD[i];
    const idxPct = mktCtx.idxDayPct[i];
    const secTr = mktCtx.secTr[i];
    const stkPct = dayOpen > 0 ? ((b.close - dayOpen) / dayOpen) * 100 : 0;
    const rsDiff = idxPct !== null ? stkPct - idxPct : null;

    const secAllowsBull = !hasSecFeed || secTr === 1 || secTr === 0;
    const secAllowsBear = !hasSecFeed || secTr === -1 || secTr === 0;

    const ctxBull =
      (!params.useIdx15 || (hasIdxFeed && idxTr === 1)) &&
      (!params.useIdxD || (hasIdxFeed && idxD === 1)) &&
      (!params.useRS || (rsDiff !== null && rsDiff > params.rsMargin)) &&
      secAllowsBull;
    const ctxBear =
      (!params.useIdx15 || (hasIdxFeed && idxTr === -1)) &&
      (!params.useIdxD || (hasIdxFeed && idxD === -1)) &&
      (!params.useRS || (rsDiff !== null && -rsDiff > params.rsMargin)) &&
      secAllowsBear;

    // Count consecutive closes outside opening range (exact Pine `upRun` / `dnRun`)
    const prevUpRun = upRun;
    const prevDnRun = dnRun;
    if (orReady && inSig && orH !== null && orL !== null) {
      upRun = b.close > orH ? upRun + 1 : 0;
      dnRun = b.close < orL ? dnRun + 1 : 0;
    } else {
      upRun = 0;
      dnRun = 0;
    }

    const inSessionAfterOr = minuteOfDay >= sigStart && minuteOfDay <= exitEnd;
    if (orReady && inSessionAfterOr && orH !== null && orL !== null) {
      structUpRun = b.close > orH ? structUpRun + 1 : 0;
      structDnRun = b.close < orL ? structDnRun + 1 : 0;
    } else {
      structUpRun = 0;
      structDnRun = 0;
    }

    const longArmed = upRun === 1;
    const shortArmed = dnRun === 1;
    if (longArmed && prevUpRun !== 1) {
      markers.push({
        barIndex: i,
        timestamp: b.timestamp,
        price: b.low,
        kind: 'ARMED_LONG',
        text: '▲',
        below: true,
        color: '#38bdf8',
      });
    }
    if (shortArmed && prevDnRun !== 1) {
      markers.push({
        barIndex: i,
        timestamp: b.timestamp,
        price: b.high,
        kind: 'ARMED_SHORT',
        text: '▼',
        below: false,
        color: '#f472b6',
      });
    }

    // Rated 2nd-close scores (always computed out of 7)
    const sigStarsL =
      (mtfBull ? 1 : 0) +
      (primBull ? 1 : 0) +
      (momBull ? 1 : 0) +
      1 +
      (gapBull ? 1 : 0) +
      (roomBull ? 1 : 0) +
      (ctxBull ? 1 : 0);
    const sigStarsS =
      (mtfBear ? 1 : 0) +
      (primBear ? 1 : 0) +
      (momBear ? 1 : 0) +
      1 +
      (gapBear ? 1 : 0) +
      (roomBear ? 1 : 0) +
      (ctxBear ? 1 : 0);

    const ichiOk = !params.useIchi || ichiSeries[i];

    const bullOk =
      params.entryFilter === 'NONE'
        ? true
        : params.entryFilter === '1D_ONLY'
        ? t4v === 1
        : params.entryFilter === 'ALL_5_STAR'
        ? mtfBull && primBull && momBull
        : params.entryFilter === 'ALL_7_STAR'
        ? mtfBull && primBull && momBull && gapBull && roomBull && ctxBull
        : sigStarsL >= params.minStars && (!params.require1dTrend || t4v === 1);

    const bearOk =
      params.entryFilter === 'NONE'
        ? true
        : params.entryFilter === '1D_ONLY'
        ? t4v === -1
        : params.entryFilter === 'ALL_5_STAR'
        ? mtfBear && primBear && momBear
        : params.entryFilter === 'ALL_7_STAR'
        ? mtfBear && primBear && momBear && gapBear && roomBear && ctxBear
        : sigStarsS >= params.minStars && (!params.require1dTrend || t4v === -1);

    const longSig =
      params.allowLong &&
      tradeDir === 0 &&
      upRun === 2 &&
      bullOk &&
      ichiOk &&
      !(params.onePerSide && longDone);
    const shortSig =
      params.allowShort &&
      tradeDir === 0 &&
      dnRun === 2 &&
      bearOk &&
      !(params.onePerSide && shortDone);

    const second2L = orReady && (upRun === 2 || (!inSig && structUpRun === 2));
    const second2S = orReady && (dnRun === 2 || (!inSig && structDnRun === 2));

    if (second2L) {
      const failed: string[] = [];
      if (!mtfBull) failed.push('MTF');
      if (!primBull) failed.push('TRD');
      if (!momBull) failed.push('MOM');
      if (!gapBull) failed.push('GAP');
      if (!roomBull) failed.push('ROOM');
      if (!ctxBull) failed.push('CTX');
      const why = longSig
        ? 'ENTRY'
        : !params.allowLong
        ? 'longs disabled'
        : tradeDir !== 0
        ? 'trade open'
        : params.onePerSide && longDone
        ? 'already traded today'
        : !ichiOk
        ? 'Ichimoku gate'
        : `stars ${sigStarsL}/7`;
      const ev: AltronSecondCloseEvent = {
        barIndex: i,
        timestamp: b.timestamp,
        timeIst,
        dayKey,
        direction: 1,
        stars: sigStarsL,
        gapAtr,
        fired: longSig,
        postHandoff: !inSig,
        resultText: why,
        failedStars: failed,
        breakdown: {
          mtf: mtfBull,
          trend: primBull,
          momentum: momBull,
          orbClose: true,
          gapRisk: gapBull,
          room: roomBull,
          context: ctxBull,
        },
      };
      secondCloseLog.push(ev);
      if (secondCloseLog.length > 12) secondCloseLog.shift();

      if (!longSig) {
        markers.push({
          barIndex: i,
          timestamp: b.timestamp,
          price: b.low,
          kind: 'SECOND_CLOSE_SKIP',
          text: `2nd ▲ ${sigStarsL}/7\n${why}`,
          tooltip: `Failed: ${failed.join(', ') || 'Filter'}`,
          below: true,
          color: '#0369a1',
        });
      }
    }

    if (second2S) {
      const failed: string[] = [];
      if (!mtfBear) failed.push('MTF');
      if (!primBear) failed.push('TRD');
      if (!momBear) failed.push('MOM');
      if (!gapBear) failed.push('GAP');
      if (!roomBear) failed.push('ROOM');
      if (!ctxBear) failed.push('CTX');
      const why = shortSig
        ? 'ENTRY'
        : !params.allowShort
        ? 'shorts disabled'
        : tradeDir !== 0
        ? 'trade open'
        : params.onePerSide && shortDone
        ? 'already traded today'
        : `stars ${sigStarsS}/7`;
      const ev: AltronSecondCloseEvent = {
        barIndex: i,
        timestamp: b.timestamp,
        timeIst,
        dayKey,
        direction: -1,
        stars: sigStarsS,
        gapAtr,
        fired: shortSig,
        postHandoff: !inSig,
        resultText: why,
        failedStars: failed,
        breakdown: {
          mtf: mtfBear,
          trend: primBear,
          momentum: momBear,
          orbClose: true,
          gapRisk: gapBear,
          room: roomBear,
          context: ctxBear,
        },
      };
      secondCloseLog.push(ev);
      if (secondCloseLog.length > 12) secondCloseLog.shift();

      if (!shortSig) {
        markers.push({
          barIndex: i,
          timestamp: b.timestamp,
          price: b.high,
          kind: 'SECOND_CLOSE_SKIP',
          text: `2nd ▼ ${sigStarsS}/7\n${why}`,
          tooltip: `Failed: ${failed.join(', ') || 'Filter'}`,
          below: false,
          color: '#9d174d',
        });
      }
    }

    const setupTargets = (isLong: boolean, ent: number, riskDist: number) => {
      let a1: number | null = null;
      let a2: number | null = null;
      let a3: number | null = null;
      let q1 = '';
      let q2 = '';
      let q3 = '';
      let c1 = 0;
      let c2 = 0;
      let c3 = 0;
      let source: AltronExecutedTrade['targetSource'] = 'CONFLUENCE_ZONE';

      if (params.tgtMode === 'CONFLUENCE_ZONES') {
        const picked = pickTargetsFromZones(dayZones, ent, params.tgtGapAtr * atr, isLong, params.minScore);
        if (picked[0]) {
          a1 = picked[0].price;
          q1 = picked[0].name;
          c1 = picked[0].score;
        }
        if (picked[1]) {
          a2 = picked[1].price;
          q2 = picked[1].name;
          c2 = picked[1].score;
        }
        if (picked[2]) {
          a3 = picked[2].price;
          q3 = picked[2].name;
          c3 = picked[2].score;
        }
        if (params.budgetMode === 'DROP_KEEP_T1' && dOk) {
          const rem = Math.max(0, dAtr! * params.budgetMult - (dayH - dayL));
          const dist2 = a2 !== null ? Math.abs(a2 - ent) : 0;
          const dist3 = a3 !== null ? Math.abs(a3 - ent) : 0;
          if (a2 !== null && dist2 > rem) {
            a2 = null;
            a3 = null;
          } else if (a3 !== null && dist3 > rem) {
            a3 = null;
          }
        }
        // If no confluence zones ahead (e.g. breakout into ATH or uncached history), fall back cleanly
        if (a1 === null) {
          const unit = Math.max(0.05, riskDist);
          a1 = isLong ? ent + unit * params.m1 : ent - unit * params.m1;
          a2 = isLong ? ent + unit * params.m2 : ent - unit * params.m2;
          a3 = isLong ? ent + unit * params.m3 : ent - unit * params.m3;
          q1 = `${params.m1}R`;
          q2 = `${params.m2}R`;
          q3 = `${params.m3}R`;
          source = 'RISK_MULTIPLE_FALLBACK';
        }
      } else {
        const unit = params.tgtMode === 'RISK_MULTIPLE' ? Math.max(0.05, riskDist) : Math.max(0.05, atr);
        a1 = isLong ? ent + unit * params.m1 : ent - unit * params.m1;
        a2 = isLong ? ent + unit * params.m2 : ent - unit * params.m2;
        a3 = isLong ? ent + unit * params.m3 : ent - unit * params.m3;
        q1 = `${params.m1}${params.tgtMode === 'RISK_MULTIPLE' ? 'R' : ' ATR'}`;
        q2 = `${params.m2}${params.tgtMode === 'RISK_MULTIPLE' ? 'R' : ' ATR'}`;
        q3 = `${params.m3}${params.tgtMode === 'RISK_MULTIPLE' ? 'R' : ' ATR'}`;
        source = params.tgtMode;
      }

      const countT = (a1 !== null ? 1 : 0) + (a2 !== null ? 1 : 0) + (a3 !== null ? 1 : 0);
      let bw1 = a1 !== null ? params.bk1 : 0;
      let bw2 = a2 !== null ? params.bk2 : 0;
      let bw3 = a3 !== null ? params.bk3 : 0;
      let run = 0;

      if (params.noRunner) {
        if (countT === 3) {
          const sum = bw1 + bw2 + bw3;
          if (sum > 0 && sum !== 100) {
            bw1 = Math.round((bw1 / sum) * 100);
            bw2 = Math.round((bw2 / sum) * 100);
            bw3 = Math.max(0, 100 - bw1 - bw2);
          } else if (sum === 0) {
            bw1 = 40;
            bw2 = 30;
            bw3 = 30;
          }
        } else if (countT === 2) {
          bw1 = Math.min(100, Math.max(0, params.bk1));
          bw2 = 100 - bw1;
          bw3 = 0;
        } else if (countT === 1) {
          bw1 = 100;
          bw2 = 0;
          bw3 = 0;
        }
        run = 0;
      } else {
        run = Math.max(0, 100 - (bw1 + bw2 + bw3));
      }

      return { a1, a2, a3, q1, q2, q3, c1, c2, c3, countT, bw1, bw2, bw3, run, source };
    };

    if (longSig) {
      tradeDir = 1;
      entry = b.close;
      sl = longStopPx;
      initialSl = sl;
      const tgt = setupTargets(true, entry, entry - sl);
      tp1 = tgt.a1;
      tp2 = tgt.a2;
      tp3 = tgt.a3;
      tn1 = tgt.q1;
      tn2 = tgt.q2;
      tn3 = tgt.q3;
      ts1 = tgt.c1;
      ts2 = tgt.c2;
      ts3 = tgt.c3;
      nT = tgt.countT;
      w1 = tgt.bw1;
      w2 = tgt.bw2;
      w3 = tgt.bw3;
      runPct = tgt.run;
      isRunner = nT === 0 && !params.noRunner;
      hits = 0;
      longDone = true;
      remainingWeightPct = 100;
      activeLegs = [];
      maxFav = 0;
      maxAdv = 0;
      activeTradeEntryIdx = i;

      const failedStars: string[] = [];
      if (!mtfBull) failedStars.push('MTF');
      if (!primBull) failedStars.push('TRD');
      if (!momBull) failedStars.push('MOM');
      if (!gapBull) failedStars.push('GAP');
      if (!roomBull) failedStars.push('ROOM');
      if (!ctxBull) failedStars.push('CTX');

      activeTrade = {
        tradeId: `altron_${symbol}_${b.timestamp}_L`,
        symbol,
        direction: 'LONG',
        entryTimestampMs: b.timestamp,
        entryDayKey: dayKey,
        entryTimeIst: timeIst,
        entryPrice: entry,
        initialSl: sl,
        finalSl: sl,
        tp1,
        tp2,
        tp3,
        tn1,
        tn2,
        tn3,
        w1Pct: w1,
        w2Pct: w2,
        w3Pct: w3,
        runPct,
        targetSource: tgt.source,
        stars: sigStarsL,
        starBreakdown: {
          mtf: mtfBull,
          trend: primBull,
          momentum: momBull,
          orbClose: true,
          gapRisk: gapBull,
          room: roomBull,
          context: ctxBull,
        },
        failedStars,
        ichiOk,
        gapAtr,
        orWidthAtr: orW,
        stopDistAtr: stopLA,
        rsDiffPct: rsDiff,
        idxTr15: idxTr,
        idxTr1d: idxD,
        secTr15: secTr,
        t1dAtEntry: t4v,
        exitTimestampMs: b.timestamp,
        exitTimeIst: timeIst,
        weightedExitPrice: entry,
        exitReason: 'EOD_OPEN_MARK',
        status: 'OPEN',
        hits: 0,
        exitLegs: [],
        grossReturnPct: 0,
        realizedRMultiple: 0,
        mfePct: 0,
        maePct: 0,
        holdingBars: 1,
      };

      markers.push({
        barIndex: i,
        timestamp: b.timestamp,
        price: b.low,
        kind: 'BUY',
        text: `BUY ${sigStarsL}/7\nE ${formatTick(entry)}  SL ${formatTick(sl)}${tp1 !== null ? `\nT1 ${formatTick(tp1)}` : ''}`,
        below: true,
        color: '#16a34a',
      });
    }

    if (shortSig) {
      tradeDir = -1;
      entry = b.close;
      sl = shortStopPx;
      initialSl = sl;
      const tgt = setupTargets(false, entry, sl - entry);
      tp1 = tgt.a1;
      tp2 = tgt.a2;
      tp3 = tgt.a3;
      tn1 = tgt.q1;
      tn2 = tgt.q2;
      tn3 = tgt.q3;
      ts1 = tgt.c1;
      ts2 = tgt.c2;
      ts3 = tgt.c3;
      nT = tgt.countT;
      w1 = tgt.bw1;
      w2 = tgt.bw2;
      w3 = tgt.bw3;
      runPct = tgt.run;
      isRunner = nT === 0 && !params.noRunner;
      hits = 0;
      shortDone = true;
      remainingWeightPct = 100;
      activeLegs = [];
      maxFav = 0;
      maxAdv = 0;
      activeTradeEntryIdx = i;

      const failedStars: string[] = [];
      if (!mtfBear) failedStars.push('MTF');
      if (!primBear) failedStars.push('TRD');
      if (!momBear) failedStars.push('MOM');
      if (!gapBear) failedStars.push('GAP');
      if (!roomBear) failedStars.push('ROOM');
      if (!ctxBear) failedStars.push('CTX');

      activeTrade = {
        tradeId: `altron_${symbol}_${b.timestamp}_S`,
        symbol,
        direction: 'SHORT',
        entryTimestampMs: b.timestamp,
        entryDayKey: dayKey,
        entryTimeIst: timeIst,
        entryPrice: entry,
        initialSl: sl,
        finalSl: sl,
        tp1,
        tp2,
        tp3,
        tn1,
        tn2,
        tn3,
        w1Pct: w1,
        w2Pct: w2,
        w3Pct: w3,
        runPct,
        targetSource: tgt.source,
        stars: sigStarsS,
        starBreakdown: {
          mtf: mtfBear,
          trend: primBear,
          momentum: momBear,
          orbClose: true,
          gapRisk: gapBear,
          room: roomBear,
          context: ctxBear,
        },
        failedStars,
        ichiOk: true,
        gapAtr,
        orWidthAtr: orW,
        stopDistAtr: stopSA,
        rsDiffPct: rsDiff !== null ? -rsDiff : null,
        idxTr15: idxTr,
        idxTr1d: idxD,
        secTr15: secTr,
        t1dAtEntry: t4v,
        exitTimestampMs: b.timestamp,
        exitTimeIst: timeIst,
        weightedExitPrice: entry,
        exitReason: 'EOD_OPEN_MARK',
        status: 'OPEN',
        hits: 0,
        exitLegs: [],
        grossReturnPct: 0,
        realizedRMultiple: 0,
        mfePct: 0,
        maePct: 0,
        holdingBars: 1,
      };

      markers.push({
        barIndex: i,
        timestamp: b.timestamp,
        price: b.high,
        kind: 'SELL',
        text: `SELL ${sigStarsS}/7\nE ${formatTick(entry)}  SL ${formatTick(sl)}${tp1 !== null ? `\nT1 ${formatTick(tp1)}` : ''}`,
        below: false,
        color: '#dc2626',
      });
    }

    const bullStars =
      (mtfBull ? 1 : 0) +
      (primBull ? 1 : 0) +
      (momBull ? 1 : 0) +
      (orUp || longArmed ? 1 : 0) +
      (gapBull ? 1 : 0) +
      (roomBull ? 1 : 0) +
      (ctxBull ? 1 : 0);
    const bearStars =
      (mtfBear ? 1 : 0) +
      (primBear ? 1 : 0) +
      (momBear ? 1 : 0) +
      (orDn || shortArmed ? 1 : 0) +
      (gapBear ? 1 : 0) +
      (roomBear ? 1 : 0) +
      (ctxBear ? 1 : 0);

    const activeLevels = tradeDir !== 0;
    points[i] = {
      timestamp: b.timestamp,
      dayKey,
      orH: inOR || orReady ? orH : null,
      orL: inOR || orReady ? orL : null,
      stUpLine: stUp && stLine !== null ? stLine : null,
      stDnLine: !stUp && stLine !== null ? stLine : null,
      stLine,
      stUp,
      entry: activeLevels ? entry : null,
      sl: activeLevels ? sl : null,
      tp1: activeLevels ? tp1 : null,
      tp2: activeLevels ? tp2 : null,
      tp3: activeLevels ? tp3 : null,
      tradeDir,
      upRun,
      dnRun,
      longArmed,
      shortArmed,
      longSig,
      shortSig,
      t15m: t1v,
      t1h: t2v,
      t4h: t3v,
      t1d: t4v,
      advMacd: adv,
      rsi,
      volRatio,
      bullStars,
      bearStars,
      gapAtr,
      orW,
      roomBull,
      roomBear,
      ctxBull,
      ctxBear,
      rsDiff,
    };

    if (i === n - 1) {
      const hudSide: -1 | 1 =
        tradeDir !== 0
          ? tradeDir
          : orUp
          ? 1
          : orDn
          ? -1
          : t4v === 1
          ? 1
          : t4v === -1
          ? -1
          : bullStars >= bearStars
          ? 1
          : -1;
      const isLongSide = hudSide === 1;
      lastBreakdown = {
        mtf: isLongSide ? mtfBull : mtfBear,
        trend: isLongSide ? primBull : primBear,
        momentum: isLongSide ? momBull : momBear,
        orbClose: isLongSide ? orUp || structUpRun >= 1 : orDn || structDnRun >= 1,
        gapRisk: isLongSide ? gapBull : gapBear,
        room: isLongSide ? roomBull : roomBear,
        context: isLongSide ? ctxBull : ctxBear,
      };
      lastGapAtr = gapAtr;
      lastOrW = orW;
      lastStopAtr = isLongSide ? stopLA : stopSA;
      lastRoomOk = isLongSide ? roomBull : roomBear;
      lastRoomDist = isLongSide ? roomResBull.distAtr : roomResBear.distAtr;
      lastCtxOk = isLongSide ? ctxBull : ctxBear;
      lastIdxTr = idxTr;
      lastIdxD = idxD;
      lastSecTr = secTr;
      lastRsDiff = rsDiff;
      lastIchiOk = ichiSeries[i];
    }
  }

  // Close open trade at last bar if still active
  if (activeTrade) {
    const lastB = bars[n - 1];
    const lastMeta = getIstDayAndMinute(lastB.timestamp);
    finalizeTrade(
      'EOD_OPEN_MARK',
      lastB.close,
      lastB.timestamp,
      lastMeta.timeIst,
      n - 1,
      !options?.closeOpenAtEnd
    );
  }

  const last = points[n - 1];
  const lastBar = bars[n - 1];
  const orStatus: AltronHudSnapshot['orStatus'] =
    last.orH === null || last.orL === null
      ? 'NONE'
      : lastInOR
      ? 'BUILDING'
      : lastBar.close > last.orH
      ? 'ABOVE'
      : lastBar.close < last.orL
      ? 'BELOW'
      : 'INSIDE';
  const side: -1 | 1 =
    last.tradeDir !== 0
      ? last.tradeDir
      : orStatus === 'ABOVE'
      ? 1
      : orStatus === 'BELOW'
      ? -1
      : last.t1d === 1
      ? 1
      : last.t1d === -1
      ? -1
      : last.bullStars >= last.bearStars
      ? 1
      : -1;
  const stars = side === 1 ? last.bullStars : last.bearStars;

  const positionText =
    last.tradeDir === 1 && last.entry !== null
      ? `LONG @ ${formatTick(last.entry)}`
      : last.tradeDir === -1 && last.entry !== null
      ? `SHORT @ ${formatTick(last.entry)}`
      : last.upRun === 1
      ? '1st close above ORB'
      : last.dnRun === 1
      ? '1st close below ORB'
      : 'Flat';

  let nearestUpZone = '—';
  let nearestDnZone = '—';
  for (const z of lastZones) {
    if (z.zLo > lastBar.close && nearestUpZone === '—') {
      nearestUpZone = `${z.label} ${formatTick(z.zLo)}`;
    }
    if (z.zHi < lastBar.close) {
      nearestDnZone = `${z.label} ${formatTick(z.zHi)}`;
    }
  }

  let nextTargetText = '—';
  let exitPlanText = '—';
  if (last.tradeDir !== 0) {
    const nIdx = hits + 1;
    const nP = nIdx === 1 ? last.tp1 : nIdx === 2 ? last.tp2 : last.tp3;
    const nN = nIdx === 1 ? tn1 : nIdx === 2 ? tn2 : tn3;
    const curAtr = atr14[n - 1] ?? Math.max(0.05, lastBar.high - lastBar.low);
    nextTargetText =
      nP !== null
        ? `T${nIdx} ${nN} ${formatTick(nP)} (${(Math.abs(nP - lastBar.close) / curAtr).toFixed(1)} ATR)`
        : '—';
    exitPlanText = `SL ${formatTick(last.sl ?? 0)} · book ${w1}/${w2}/${w3}%${runPct > 0 ? ` · runner ${runPct}%` : ' · Full exit'}`;
  }

  const trendTable: AltronMtfBundle['trendTable'] = mtfBundle?.trendTable ?? {
    t3m: null,
    t5m: null,
    t15m: last.t15m,
    t1h: last.t1h,
    t4h: last.t4h,
    t1d: last.t1d,
    t1w: null,
  };

  const hud: AltronHudSnapshot = {
    t15m: last.t15m,
    t1h: last.t1h,
    t4h: last.t4h,
    t1d: last.t1d,
    primTrend: lastPrimTrend,
    rsi: last.rsi,
    advMacd: last.advMacd,
    volRatio: last.volRatio,
    volOk: lastVolOk,
    volMode: params.volMode,
    orH: last.orH,
    orL: last.orL,
    inOR: lastInOR,
    orStatus,
    sniperLine: last.stLine,
    stUp: last.stUp,
    side,
    stars,
    maxStars: 7,
    starBreakdown: lastBreakdown,
    gapAtr: lastGapAtr,
    orW: lastOrW,
    stopAtr: lastStopAtr,
    roomOk: lastRoomOk,
    roomDistAtr: lastRoomDist,
    ctxOk: lastCtxOk,
    idxTr: lastIdxTr,
    idxD: lastIdxD,
    secTr: lastSecTr,
    sectorSymbol: mtfBundle?.sectorSymbol ?? null,
    rsDiff: lastRsDiff,
    ichiOk: lastIchiOk,
    ichiStatusText: lastIchiOk ? 'Above cloud + Chikou' : 'Not confirmed',
    nearestUpZone,
    nearestDnZone,
    nextTargetText,
    exitPlanText,
    dayZones: lastZones,
    secondCloseLog,
    last2Close: [...secondCloseLog].reverse().find((e) => e.direction === side) ?? null,
    tradeDir: last.tradeDir,
    upRun: Math.max(last.upRun, structUpRun),
    dnRun: Math.max(last.dnRun, structDnRun),
    entry: last.entry,
    sl: last.sl,
    tp1: last.tp1,
    tp2: last.tp2,
    tp3: last.tp3,
    hits,
    positionText,
    trendTable,
  };

  return { points, markers, hud, trades, dayZonesByDay: dayZonesCache };
}

// =============================================================================
// 9-STAR BTST / STBT MODULE (13:00–15:20 IST Hand-off · Provisional & FINAL)
// =============================================================================

export interface AltronBtstStarItem {
  key: 'MTF' | 'TRD' | 'MOM' | 'CLOSE' | 'VOL' | 'STRUCT' | 'MKT' | 'ROOM' | 'RISK';
  label: string;
  passed: boolean;
  detail: string;
}

export type AltronBtstStage = 'PROVISIONAL' | 'FINAL' | 'LIVE';
export type AltronBtstVerdict = 'CANDIDATE' | 'BLOCKED' | 'BELOW_MIN' | 'INVALIDATED';

export interface AltronBtstSideRating {
  side: 'BTST' | 'STBT';
  score: number; // 0..9
  maxStars: 9;
  stage: AltronBtstStage;
  verdict: AltronBtstVerdict;
  blockReason: string | null;
  provisionalScore: number | null;
  provisionalTimeIst: string | null;
  finalScore: number | null;
  stars: AltronBtstStarItem[];
  missingLabels: string[];
  nextWallLabel: string | null;
  nextWallDistAtr: number | null;
  invalidationPrice: number;
  riskDistAtr: number | null;
  tomorrowPlan: string;
}

export interface AltronBtstSnapshot {
  inWindow: boolean;
  isFinalBar: boolean;
  activeSide: 'BTST' | 'STBT';
  best: AltronBtstSideRating;
  btst: AltronBtstSideRating;
  stbt: AltronBtstSideRating;
  intradayOpenWarning: boolean;
  clvPct: number;
  dayCumVolRatio: number | null;
  recentVolRatio: number | null;
  ema20StretchAtr: number | null;
  avgGap10dAtr: number | null;
}

function getIstMinutesOfDay(tsMs: number): number {
  const ist = new Date(tsMs + 330 * 60_000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function getIstDateKey(tsMs: number): string {
  return new Date(tsMs + 330 * 60_000).toISOString().slice(0, 10);
}

function getIstTimeLabel(tsMs: number): string {
  const ist = new Date(tsMs + 330 * 60_000);
  return `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')}`;
}

export function computeAltronBtstSnapshot(params: {
  bars15m: ChartOhlcvBar[];
  bars1d: ChartOhlcvBar[];
  orbOverlay: AltronComputationResult;
  mtfBundle?: AltronMtfBundle;
  isFnoBanned?: boolean;
  hasEventSoon?: boolean;
  minScore?: number;
  blockExtended?: boolean;
  exhaustAtr?: number;
}): AltronBtstSnapshot | null {
  const { bars15m, bars1d, orbOverlay, mtfBundle } = params;
  const hud = orbOverlay.hud;
  if (bars15m.length < 15 || bars1d.length < 22 || !hud) return null;

  const minScore = params.minScore ?? 6;
  const blockExtended = params.blockExtended ?? false;
  const exhaustAtr = params.exhaustAtr ?? 2.5;

  const n = bars15m.length;
  const lastBar = bars15m[n - 1];
  const lastPt = orbOverlay.points[orbOverlay.points.length - 1];

  const todayKey = getIstDateKey(lastBar.timestamp);
  const todayBars: Array<{ bar: ChartOhlcvBar; idx: number }> = [];
  for (let i = 0; i < n; i++) {
    if (getIstDateKey(bars15m[i].timestamp) === todayKey) {
      todayBars.push({ bar: bars15m[i], idx: i });
    }
  }
  if (todayBars.length === 0) return null;

  const dayOpen = todayBars[0].bar.open;
  let dayH = -Infinity;
  let dayL = Infinity;
  let dayCumVol = 0;
  let pvSum = 0;
  for (const { bar } of todayBars) {
    if (bar.high > dayH) dayH = bar.high;
    if (bar.low < dayL) dayL = bar.low;
    const tp = (bar.high + bar.low + bar.close) / 3;
    const v = Math.max(0, bar.volume ?? 0);
    dayCumVol += v;
    pvSum += tp * v;
  }
  const vwap = dayCumVol > 0 ? pvSum / dayCumVol : lastBar.close;
  const dayRng = dayH - dayL;
  const clv = dayRng > 0 ? (lastBar.close - dayL) / dayRng : 0.5;

  // Daily stats (PDH, PDL, PDC, dAtr14, dEma20, 10D avg gap)
  const dLen = bars1d.length;
  const prevDaily =
    getIstDateKey(bars1d[dLen - 1].timestamp) === todayKey && dLen >= 2
      ? bars1d[dLen - 2]
      : bars1d[dLen - 1];
  const pdH = prevDaily.high;
  const pdL = prevDaily.low;
  const pdC = prevDaily.close;

  // Daily ATR(14) & EMA(20)
  const dEndIdx = getIstDateKey(bars1d[dLen - 1].timestamp) === todayKey ? dLen - 1 : dLen;
  let dAtr = 0;
  if (dEndIdx >= 15) {
    let trSum = 0;
    for (let i = dEndIdx - 14; i < dEndIdx; i++) {
      const b = bars1d[i];
      const pc = i > 0 ? bars1d[i - 1].close : b.open;
      trSum += Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    }
    dAtr = trSum / 14;
  }
  if (dAtr <= 0) dAtr = Math.max(0.05, pdH - pdL);

  let dEma20 = bars1d[Math.max(0, dEndIdx - 20)].close;
  const k20 = 2 / 21;
  for (let i = Math.max(1, dEndIdx - 19); i < dEndIdx; i++) {
    dEma20 = bars1d[i].close * k20 + dEma20 * (1 - k20);
  }
  const bEmaNow = dEma20 + k20 * (lastBar.close - dEma20);
  const ema20StretchAtr = dAtr > 0 ? (lastBar.close - bEmaNow) / dAtr : null;

  // 10D typical overnight gap
  let gapSum = 0;
  let gapCnt = 0;
  for (let i = Math.max(1, dEndIdx - 10); i < dEndIdx; i++) {
    gapSum += Math.abs(bars1d[i].open - bars1d[i - 1].close);
    gapCnt += 1;
  }
  const avgGap10dAtr = gapCnt > 0 && dAtr > 0 ? gapSum / gapCnt / dAtr : null;

  // Same-slot participation ratios
  const curSlot = getIstMinutesOfDay(lastBar.timestamp);
  const prevSlotVols: number[] = [];
  const prevCumVols = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const dk = getIstDateKey(bars15m[i].timestamp);
    if (dk === todayKey) continue;
    const sm = getIstMinutesOfDay(bars15m[i].timestamp);
    if (sm === curSlot) {
      prevSlotVols.push(bars15m[i].volume ?? 0);
    }
    if (sm <= curSlot) {
      prevCumVols.set(dk, (prevCumVols.get(dk) ?? 0) + (bars15m[i].volume ?? 0));
    }
  }
  const slotAvg =
    prevSlotVols.length >= 3
      ? prevSlotVols.slice(-10).reduce((a, b) => a + b, 0) / Math.min(10, prevSlotVols.length)
      : null;
  const cumAvgList = Array.from(prevCumVols.values()).slice(-10);
  const cumAvg =
    cumAvgList.length >= 3
      ? cumAvgList.reduce((a, b) => a + b, 0) / cumAvgList.length
      : null;
  const dayCumVolRatio = cumAvg && cumAvg > 0 ? dayCumVol / cumAvg : null;

  const recent4 = bars15m.slice(Math.max(0, n - 4), n);
  const recentVolSum = recent4.reduce((a, b) => a + (b.volume ?? 0), 0);
  const recentVolRatio =
    slotAvg && slotAvg > 0
      ? recentVolSum / (slotAvg * recent4.length)
      : hud.volRatio;

  // BTST window checks (13:00 - 15:20 IST; 15m final bar opens >= 15:00 -> closes 15:15)
  const barOpenM = curSlot;
  const barCloseM = curSlot + 15;
  const winStartM = 13 * 60;
  const winEndM = 15 * 60 + 20;
  const inWindow = barOpenM >= winStartM && barCloseM <= winEndM;
  const isFinalBar = inWindow && barCloseM + 15 > winEndM;

  // Provisional tracking across today's bars inside [13:00, 15:20)
  const orH = hud.orH;
  const orL = hud.orL;
  let bUpRun = 0;
  let bDnRun = 0;
  let provLongTimeIst: string | null = null;
  let provShortTimeIst: string | null = null;
  for (const { bar } of todayBars) {
    const m = getIstMinutesOfDay(bar.timestamp);
    if (orH !== null && orL !== null && m >= 9 * 60 + 30) {
      bUpRun = bar.close > orH ? bUpRun + 1 : 0;
      bDnRun = bar.close < orL ? bDnRun + 1 : 0;
    }
    if (m >= winStartM && m + 15 <= winEndM && !(m + 30 > winEndM)) {
      if (bUpRun === 2 && !provLongTimeIst) provLongTimeIst = getIstTimeLabel(bar.timestamp);
      if (bDnRun === 2 && !provShortTimeIst) provShortTimeIst = getIstTimeLabel(bar.timestamp);
    }
  }

  // Tomorrow's level walls from TODAY's H, L, C
  const rT = dayH - dayL;
  const ppT = (dayH + dayL + lastBar.close) / 3;
  const tomorrowLevels: Array<{ name: string; px: number; weight: number }> = [
    { name: 'Cls P', px: ppT, weight: 2 },
    { name: 'Cls R1', px: 2 * ppT - dayL, weight: 1 },
    { name: 'Cls R2', px: ppT + rT, weight: 1 },
    { name: 'Cls S1', px: 2 * ppT - dayH, weight: 1 },
    { name: 'Cls S2', px: ppT - rT, weight: 1 },
    { name: 'Fib R2', px: ppT + 0.618 * rT, weight: 2 },
    { name: 'Fib S2', px: ppT - 0.618 * rT, weight: 2 },
    { name: 'Cam R3', px: lastBar.close + (rT * 1.1) / 4, weight: 3 },
    { name: 'Cam R4', px: lastBar.close + (rT * 1.1) / 2, weight: 3 },
    { name: 'Cam S3', px: lastBar.close - (rT * 1.1) / 4, weight: 3 },
    { name: 'Cam S4', px: lastBar.close - (rT * 1.1) / 2, weight: 3 },
    { name: 'Day H', px: dayH, weight: 3 },
    { name: 'Day L', px: dayL, weight: 3 },
    { name: 'Day C', px: lastBar.close, weight: 2 },
  ];

  const findNextWall = (isLong: boolean) => {
    let best: { name: string; px: number; distAtr: number } | null = null;
    for (const lv of tomorrowLevels) {
      if (lv.weight < 2) continue;
      const ahead = isLong ? lv.px > lastBar.close : lv.px < lastBar.close;
      if (!ahead) continue;
      const distAtr = Math.abs(lv.px - lastBar.close) / dAtr;
      if (!best || distAtr < best.distAtr) {
        best = { name: lv.name, px: lv.px, distAtr };
      }
    }
    return best;
  };

  // Market & Index day location
  const idx15 = mtfBundle?.indexBars15m ?? [];
  let idxH = -Infinity;
  let idxL = Infinity;
  let idxOpen = 0;
  let idxClose = 0;
  for (const b of idx15) {
    if (getIstDateKey(b.timestamp) === todayKey) {
      if (idxOpen === 0) idxOpen = b.open;
      if (b.high > idxH) idxH = b.high;
      if (b.low < idxL) idxL = b.low;
      idxClose = b.close;
    }
  }
  const idxLoc = idxH > idxL ? (idxClose - idxL) / (idxH - idxL) : 0.5;
  const rsDiff =
    idxOpen > 0 && dayOpen > 0
      ? ((lastBar.close - dayOpen) / dayOpen - (idxClose - idxOpen) / idxOpen) * 100
      : hud.rsDiff ?? 0;

  // Sector 5D return
  const secBars = mtfBundle?.sectorBars15m ?? [];
  let sec5dPct: number | null = null;
  if (secBars.length >= 25) {
    const firstS = secBars[0].close;
    const lastS = secBars[secBars.length - 1].close;
    if (firstS > 0) sec5dPct = ((lastS - firstS) / firstS) * 100;
  }

  const mvAtr = dAtr > 0 ? (lastBar.close - pdC) / dAtr : 0;
  const fadeRefClose = n >= 4 ? bars15m[n - 4].close : todayBars[0].bar.open;
  const mtfBull = hud.t1d === 1 && [hud.t15m, hud.t1h, hud.t4h, hud.t1d].filter((x) => x === 1).length >= 3;
  const mtfBear = hud.t1d === -1 && [hud.t15m, hud.t1h, hud.t4h, hud.t1d].filter((x) => x === -1).length >= 3;

  const rateSide = (isLong: boolean): AltronBtstSideRating => {
    const side = isLong ? 'BTST' : 'STBT';
    const wall = findNextWall(isLong);
    const invPrice = isLong ? dayL : dayH;
    const riskDistAtr = dAtr > 0 ? Math.abs(lastBar.close - invPrice) / dAtr : null;

    const s1 = isLong ? mtfBull : mtfBear;
    const s2 = hud.primTrend === (isLong ? 1 : -1);
    const s3 = isLong
      ? (hud.rsi ?? 50) > 55 && hud.advMacd === 1
      : (hud.rsi ?? 50) < 45 && hud.advMacd === -1;
    const s4 = isLong
      ? clv >= 0.75 && lastBar.close >= vwap && lastBar.close > fadeRefClose
      : clv <= 0.25 && lastBar.close <= vwap && lastBar.close < fadeRefClose;
    const s5 =
      (dayCumVolRatio === null || dayCumVolRatio >= 1.0) &&
      (recentVolRatio === null || recentVolRatio >= 1.0);
    const s6 = isLong
      ? lastBar.close > pdH && (ema20StretchAtr === null || ema20StretchAtr <= 2.0)
      : lastBar.close < pdL && (ema20StretchAtr === null || ema20StretchAtr >= -2.0);
    const s7 = isLong
      ? (hud.idxTr ?? 1) === 1 &&
        (hud.idxD ?? 1) === 1 &&
        idxLoc >= 0.6 &&
        rsDiff > 0 &&
        (sec5dPct === null || sec5dPct > 0)
      : (hud.idxTr ?? -1) === -1 &&
        (hud.idxD ?? -1) === -1 &&
        idxLoc <= 0.4 &&
        rsDiff < 0 &&
        (sec5dPct === null || sec5dPct < 0);
    const s8 = wall === null || wall.distAtr >= 0.5;
    const s9 =
      (avgGap10dAtr === null || avgGap10dAtr <= 0.5) &&
      (riskDistAtr === null || riskDistAtr <= 1.0);

    const stars: AltronBtstStarItem[] = [
      { key: 'MTF', label: '1 MTF', passed: s1, detail: `1D=${hud.t1d}` },
      { key: 'TRD', label: '2 Trend', passed: s2, detail: hud.primTrend === 1 ? 'EMA20>50' : 'EMA20<50' },
      { key: 'MOM', label: '3 Momentum', passed: s3, detail: `RSI ${hud.rsi?.toFixed(1) ?? '—'}` },
      { key: 'CLOSE', label: '4 Close Strength', passed: s4, detail: `CLV ${Math.round(clv * 100)}%` },
      {
        key: 'VOL',
        label: '5 Participation',
        passed: s5,
        detail: `Cum ${dayCumVolRatio ? dayCumVolRatio.toFixed(2) : '—'}x · Rec ${recentVolRatio ? recentVolRatio.toFixed(2) : '—'}x`,
      },
      {
        key: 'STRUCT',
        label: '6 Daily Structure',
        passed: s6,
        detail: `EMA20 ${ema20StretchAtr !== null ? ema20StretchAtr.toFixed(2) : '—'} ATR`,
      },
      {
        key: 'MKT',
        label: '7 Market & Sector',
        passed: s7,
        detail: `IdxLoc ${Math.round(idxLoc * 100)}% · RS ${rsDiff >= 0 ? '+' : ''}${rsDiff.toFixed(2)}%`,
      },
      {
        key: 'ROOM',
        label: '8 Room Tomorrow',
        passed: s8,
        detail: wall ? `${wall.name} ${wall.distAtr.toFixed(2)} ATR` : 'Open sky',
      },
      {
        key: 'RISK',
        label: '9 Overnight Risk',
        passed: s9,
        detail: `Gap ${avgGap10dAtr !== null ? avgGap10dAtr.toFixed(2) : '—'} · Stop ${riskDistAtr !== null ? riskDistAtr.toFixed(2) : '—'} ATR`,
      },
    ];

    const score = stars.filter((s) => s.passed).length;
    const missingLabels = stars.filter((s) => !s.passed).map((s) => s.key);

    const blocks: string[] = [];
    if (blockExtended && (isLong ? mvAtr >= exhaustAtr : -mvAtr >= exhaustAtr)) {
      blocks.push(`Extended ${Math.abs(mvAtr).toFixed(1)} ATR`);
    }
    if (params.hasEventSoon) blocks.push('Results / Ex-Div');
    if (params.isFnoBanned) blocks.push('F&O Ban List');
    const blockReason = blocks.length > 0 ? blocks.join(' · ') : null;

    const provTime = isLong ? provLongTimeIst : provShortTimeIst;
    const stillOutside = isLong ? (orH !== null ? lastBar.close > orH : true) : orL !== null ? lastBar.close < orL : true;
    const stage: AltronBtstStage = isFinalBar ? 'FINAL' : provTime ? 'PROVISIONAL' : 'LIVE';

    let verdict: AltronBtstVerdict = 'BELOW_MIN';
    if (isFinalBar && provTime && !stillOutside) verdict = 'INVALIDATED';
    else if (blockReason) verdict = 'BLOCKED';
    else if (score >= minScore) verdict = 'CANDIDATE';

    const tomorrowPlan = isLong
      ? `Next wall: ${wall ? `${wall.name} @ ₹${wall.px.toFixed(1)}` : 'None'} · Invalidation: Day Low ₹${dayL.toFixed(1)}`
      : `Next wall: ${wall ? `${wall.name} @ ₹${wall.px.toFixed(1)}` : 'None'} · Invalidation: Day High ₹${dayH.toFixed(1)}`;

    return {
      side,
      score,
      maxStars: 9,
      stage,
      verdict,
      blockReason,
      provisionalScore: provTime ? score : null,
      provisionalTimeIst: provTime,
      finalScore: isFinalBar ? score : null,
      stars,
      missingLabels,
      nextWallLabel: wall ? `${wall.name} (₹${wall.px.toFixed(1)})` : null,
      nextWallDistAtr: wall ? Number(wall.distAtr.toFixed(2)) : null,
      invalidationPrice: Number(invPrice.toFixed(2)),
      riskDistAtr: riskDistAtr !== null ? Number(riskDistAtr.toFixed(2)) : null,
      tomorrowPlan,
    };
  };

  const btst = rateSide(true);
  const stbt = rateSide(false);
  const activeSide: 'BTST' | 'STBT' = btst.score >= stbt.score ? 'BTST' : 'STBT';
  const best = activeSide === 'BTST' ? btst : stbt;

  return {
    inWindow,
    isFinalBar,
    activeSide,
    best,
    btst,
    stbt,
    intradayOpenWarning: lastPt?.tradeDir !== 0,
    clvPct: Math.round(clv * 100),
    dayCumVolRatio: dayCumVolRatio !== null ? Number(dayCumVolRatio.toFixed(2)) : null,
    recentVolRatio: recentVolRatio !== null ? Number(recentVolRatio.toFixed(2)) : null,
    ema20StretchAtr: ema20StretchAtr !== null ? Number(ema20StretchAtr.toFixed(2)) : null,
    avgGap10dAtr: avgGap10dAtr !== null ? Number(avgGap10dAtr.toFixed(2)) : null,
  };
}
