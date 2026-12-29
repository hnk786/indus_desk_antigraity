export type Suite5TimeframeKey = 'M' | 'W' | 'D' | '240' | '60' | '15' | '5';

export interface Suite5Bar {
  /** Epoch milliseconds */
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Suite5Config {
  fastLen: number;
  slowLen: number;
  signalLen: number;
  pivLB: number;
  noRepaint: boolean;
  rtMtf: boolean;
  confN: number;
  compactMode: boolean;
  ema1Len: number;
  ema2Len: number;
  ema3Len: number;
  rsiLen: number;
  rsiOB: number;
  rsiOS: number;
  adxLen: number;
  macdRkLen: number;
  preXWarn: boolean;
  preXPct: number;
  rvolLen: number;
  atrPctLen: number;
  lrLen: number;
  bbLen: number;
  bbMult: number;
  pocLen: number;
  htfCandleFilter: boolean;
  htfWickThresh: number;
  xoFastLen: number;
  xoSlowLen: number;
  xoLookback: number;
  xoAtrLen: number;
  xoSqzLen: number;
  ema7Len: number;
  ema50Len: number;
  ema200Len: number;
  reCloudBuf: number;
  slCandleCount: number;
  macdFilterMode: 'Strict (3/3)' | 'Relaxed (2/3)';
  useVolFilter: boolean;
  trailStop: boolean;
  scoreTrendLen: number;
  acctSize: number;
  riskPct: number;
  pointValue: number;
  lotSize: number;
  usePartial: boolean;
  partialPct: number;
  beAfterT1: boolean;
  exitOnStopLine: boolean;
  minGrade: 'Off' | 'B' | 'A';
  wConf: number;
  gwAdx: number;
  wVolG: number;
  wFibG: number;
  wCndl: number;
  wRankG: number;
  wSentG: number;
  regimeMode: 'Off' | 'Block RANGE' | 'Block RANGE + VOLATILE';
  rgAdxMin: number;
  rgVolMult: number;
  fibGate: 'Off' | 'Golden (38.2-61.8)' | 'Wide (23.6-78.6)';
  sessFilter: boolean;
  sessNSE: boolean;
  sessMCX: boolean;
  sessCDS: boolean;
  skipOpen: number;
  noEntryEnd: number;
  eodExit: boolean;
  eodMin: number;
  snOn: boolean;
  snGate: 'Off' | 'Block counter-sentiment' | 'Only with sentiment';
  snThr: number;
  snInvert: boolean;
  srLen: number;
  srMax: number;
  srMergeAtr: number;
  srPadAtr: number;
  lqLen: number;
  lqReqFade: boolean;
  lqFadeWin: number;
  pnUsePct: boolean;
  pnOvSel: 'None' | Suite5TimeframeKey;
}

export const DEFAULT_SUITE5_CONFIG: Suite5Config = {
  fastLen: 12,
  slowLen: 26,
  signalLen: 9,
  pivLB: 8,
  noRepaint: true,
  rtMtf: false, // Closed-bar non-repainting default per handover rule
  confN: 3,
  compactMode: false,
  ema1Len: 21,
  ema2Len: 50,
  ema3Len: 200,
  rsiLen: 14,
  rsiOB: 70,
  rsiOS: 30,
  adxLen: 14,
  macdRkLen: 100,
  preXWarn: true,
  preXPct: 0.05,
  rvolLen: 20,
  atrPctLen: 14,
  lrLen: 20,
  bbLen: 20,
  bbMult: 2.0,
  pocLen: 50,
  htfCandleFilter: true,
  htfWickThresh: 0.6,
  xoFastLen: 9,
  xoSlowLen: 21,
  xoLookback: 500,
  xoAtrLen: 14,
  xoSqzLen: 20,
  ema7Len: 7,
  ema50Len: 50,
  ema200Len: 200,
  reCloudBuf: 0.5,
  slCandleCount: 5,
  macdFilterMode: 'Strict (3/3)',
  useVolFilter: false,
  trailStop: true,
  scoreTrendLen: 3,
  acctSize: 100000,
  riskPct: 1.0,
  pointValue: 1.0,
  lotSize: 1,
  usePartial: true,
  partialPct: 50,
  beAfterT1: true,
  exitOnStopLine: true,
  minGrade: 'Off',
  wConf: 30,
  gwAdx: 20,
  wVolG: 10,
  wFibG: 15,
  wCndl: 15,
  wRankG: 10,
  wSentG: 10,
  regimeMode: 'Off',
  rgAdxMin: 20,
  rgVolMult: 1.5,
  fibGate: 'Off',
  sessFilter: false,
  sessNSE: true,
  sessMCX: false,
  sessCDS: false,
  skipOpen: 15,
  noEntryEnd: 30,
  eodExit: false,
  eodMin: 10,
  snOn: true,
  snGate: 'Off',
  snThr: 25,
  snInvert: false,
  srLen: 5,
  srMax: 6,
  srMergeAtr: 0.5,
  srPadAtr: 0.15,
  lqLen: 5,
  lqReqFade: true,
  lqFadeWin: 2,
  pnUsePct: true,
  pnOvSel: 'None',
};

export interface Suite5TfRow {
  tf: Suite5TimeframeKey;
  tfLabel: string;
  signal: 'PCO' | 'NCO' | '-' | '!PreX' | 'PCO!' | 'NCO!';
  co: 'PCO' | 'NCO' | '';
  preX: boolean;
  aboveZero: boolean;
  macdUp: boolean;
  bullMacd: boolean;
  macd: number | null;
  signalLine: number | null;
  hist: number | null;
  macdZeroPct: number | null;
  regime: '^^' | '^' | 'vv' | 'v' | '-' | '?';
  histPeak: -1 | 0 | 1;
  sq: number; // 0..10
  barsSinceCo: number | null;
  distE50Pct: number | null;
  distE200Pct: number | null;
  macdRankPct: number | null;
  divCode: -2 | -1 | 0 | 1 | 2;
  divStrength: number;
  emaAlign: 'B+++' | 'B++' | 'B+' | 'S+++' | 'S++' | 'S+' | 'Mix';
  rsi: number | null;
  rsiRising: boolean;
  adx: number | null;
  adxRising: boolean;
  rVol: number | null;
  atrPct: number | null;
  lrSlopePct: number | null;
  distResPct: number | null;
  distSupPct: number | null;
  zeroCrossBars: number | null;
  pocDistPct: number | null;
  abovePoc: boolean;
  htfAlignScore: number;
  htfAlignTotal: number;
  vwapDistPct: number | null;
  bbPctB: number | null;
  candleLabel: string;
  candleBias: -1 | 0 | 1;
  candleRej: boolean;
  candleRejDir: -1 | 0 | 1;
  bodyPct: number | null;
  fibHigh: number | null;
  fibLow: number | null;
  fibDir: -1 | 1;
  fibZone: number; // -1..8
  fibZoneLabel: string;
  xoState: 'PCO' | 'NCO' | '';
  xoBull: boolean;
  xoBear: boolean;
  xoSqueeze: boolean;
  xoBars: number | null;
}

export interface Suite5SrZone {
  type: 'R' | 'S';
  center: number;
  low: number;
  high: number;
  tags: string;
  touches: number;
}

export interface Suite5FibLevel {
  ratio: number;
  label: string;
  price: number;
  isGolden: boolean;
  isExtension: boolean;
}

export interface Suite5SweepEvent {
  timestamp: number;
  direction: 'BULL' | 'BEAR';
  level: number;
  close: number;
}

export interface Suite5MacdPoint {
  timestamp: number;
  dateLabel: string;
  close: number;
  macd: number;
  signal: number;
  hist: number;
  htfMacd?: number | null;
  htfSignal?: number | null;
  fade: -1 | 0 | 1;
  cross: 'PCO' | 'NCO' | null;
  preX: boolean;
  divCode: -2 | -1 | 0 | 1 | 2;
  ema7: number | null;
  ema50: number | null;
  ema200: number | null;
}

export interface Suite5SentimentProxy {
  id: string;
  label: string;
  price: number | null;
  chgPct: number | null;
  component: number | null; // -1..+1
  invertRiskOff: boolean;
  weight: number;
}

export interface Suite5SentimentSummary {
  score: number | null; // -100..+100
  label: 'RISK-ON' | 'RISK-OFF' | 'NEUTRAL' | 'N/A';
  detail: string;
  proxies: Suite5SentimentProxy[];
}

export interface Suite5TradeLogItem {
  type: string;
  entryTimeMs: number;
  exitTimeMs: number | null;
  entryPx: number;
  exitPx: number | null;
  outcome: 'OPEN' | 'TP' | 'SL';
  pnlPct: number | null;
  grade: string;
}

export interface Suite5PositionSummary {
  direction: 'BULL' | 'BEAR' | '';
  barsInTrade: number;
  avgEntry: number | null;
  pnlPct: number | null;
  activeT1: number | null;
  activeT2: number | null;
  activeSL: number | null;
  rrT1: number | null;
  rrT2: number | null;
  partialDone: boolean;
  qtyUnits: number | null;
  qtyLots: number | null;
  riskAmtInr: number;
  gradeLetter: 'A' | 'B' | 'C' | '';
  gradeScore: number | null;
  regimeTxt: 'TREND' | 'RANGE' | 'VOLATILE';
  sessionTxt: string;
  stats: {
    trades: number;
    wins: number;
    winRatePct: number | null;
    avgR: number | null;
    profitFactor: number | null;
    maxDrawdownR: number;
    equityR: number;
  };
  log: Suite5TradeLogItem[];
}

export interface Suite5AnalysisResult {
  symbol: string;
  chartInterval: string;
  asOfMs: number;
  spotPrice: number;
  score: number; // -21..+21
  scoreTrend: '+' | '-' | '=';
  bias: 'BULL' | 'BEAR' | 'MIXED';
  bullCount: number;
  bearCount: number;
  bullConfluence: boolean;
  bearConfluence: boolean;
  bullCascade: number;
  bearCascade: number;
  avgSQ: number;
  maxSQ: number;
  candleAlignScore: number;
  xoState: 'PCO' | 'NCO' | '';
  xoAlign: 'XO=BIAS' | 'XO#BIAS' | '-';
  xoSqueeze: boolean;
  rows: Suite5TfRow[];
  chartFibLevels: Suite5FibLevel[];
  chartFibDir: -1 | 1;
  chartFibZoneLabel: string;
  srZones: Suite5SrZone[];
  sweeps: Suite5SweepEvent[];
  macdSeries: Suite5MacdPoint[];
  sentiment: Suite5SentimentSummary;
  position: Suite5PositionSummary;
  gradeBull: number;
  gradeBear: number;
  maxScore: number;
  tfCount: number;
  htfOverlayTf: 'None' | Suite5TimeframeKey;
  nonRepaintingMode: boolean;
}

export interface Suite5ScanRow {
  symbol: string;
  spotPrice: number;
  score: number;
  maxScore: number;
  bias: 'BULL' | 'BEAR' | 'MIXED';
  bullCount: number;
  bearCount: number;
  cascade: number;
  avgSQ: number;
  emaAlign: Suite5TfRow['emaAlign'];
  signal1d: string;
  signal1h: string;
  signal15m: string;
  signal5m: string;
  fibZoneLabel: string;
  fibDir: -1 | 1;
  gradeBull: number;
  gradeBear: number;
  regime: 'TREND' | 'RANGE' | 'VOLATILE';
  activeSignal: string;
}
