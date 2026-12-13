import {
  CANDLESTICK_META_BY_ID,
  type CandlestickPatternHit,
  type CandlestickPatternId,
} from '../../server/engines/candlestickEngine';
import type { GfsWatchlistScanItem } from '../../server/services/gfsService';
import {
  computeWeightedVgmScore,
  extractStockVgmFactors,
  getStockSwingRvol,
} from '../../server/engines/vgmEngine';
import {
  computeScenarioDcf,
  deriveBaseDcfFundamentals,
} from '../../server/engines/valuationEngine';
import type {
  Grade,
  InstitutionalDeal,
  NlScreenerPill,
  Reg30Disclosure,
  RrgQuadrant,
  ScreenerHorizon,
  ScreenerTimeframe,
  StockMfOwnership,
  StockRecord,
  TechnicalScanRecord,
  VgmFactorFilterState,
} from '../types/market';
import type { StockStageAnalysis } from './stageAnalysisEngine';
import type { ConvictionRow } from './phase4Engines';
import { getDisplaySector, getStockPiotroskiScore } from './stockDisplay';

export const SCREENER_TIMEFRAMES: ScreenerTimeframe[] = [
  '5m',
  '15m',
  '1h',
  '4h',
  '1D',
  '1W',
  '1M',
];

export const HORIZON_TIMEFRAMES: Record<ScreenerHorizon, ScreenerTimeframe[]> = {
  INTRADAY: ['5m', '15m', '1h'],
  SWING: ['1h', '4h', '1D', '1W'],
  INVESTING: ['1D', '1W', '1M'],
};

export const HORIZON_META: Record<
  ScreenerHorizon,
  {
    id: ScreenerHorizon;
    label: string;
    shortLabel: string;
    topDownFlow: string[];
    defaultScanTf: ScreenerTimeframe;
    description: string;
  }
> = {
  INTRADAY: {
    id: 'INTRADAY',
    label: 'Intraday Top-Down',
    shortLabel: 'Intraday',
    topDownFlow: ['1h Bias', '15m Structure', '5m Trigger'],
    defaultScanTf: '15m',
    description: '1h regime bias → 15m CPR/VWAP structure → 5m momentum trigger',
  },
  SWING: {
    id: 'SWING',
    label: 'Swing Top-Down',
    shortLabel: 'Swing',
    topDownFlow: ['1W Tide', '1D Trend', '4h Setup', '1h Entry'],
    defaultScanTf: '1D',
    description: '1W trend tide → 1D structure & Fib → 4h/1h execution timing',
  },
  INVESTING: {
    id: 'INVESTING',
    label: 'Investing Top-Down',
    shortLabel: 'Investing',
    topDownFlow: ['1M Secular', '1W Accumulation', '1D Timing'],
    defaultScanTf: '1W',
    description: '1M primary bull trend → 1W institutional OBV/Ichimoku → 1D value entry',
  },
};

export type ScreenerPillar = 'FUNDAMENTAL' | 'TECHNICAL' | 'INTELLIGENCE';
export type RuleOperator =
  | 'gte'
  | 'lte'
  | 'eq'
  | 'in'
  | 'bool'
  | 'between'
  | 'cross_up'
  | 'cross_down';

export type CrossPillarFieldKey =
  // Pillar 1: Fundamental
  | 'marketCapCr'
  | 'fwdPe'
  | 'trailingPe'
  | 'pbRatio'
  | 'evEbitda'
  | 'dividendYieldPct'
  | 'roePct'
  | 'rocePct'
  | 'opmPct'
  | 'epsGrowthPct'
  | 'revGrowthPct'
  | 'revenueCagr3yPct'
  | 'patCagr3yPct'
  | 'deliveryPct'
  | 'promoterHoldingPct'
  | 'bfsiNimPct'
  | 'bfsiGnpaPct'
  | 'bfsiCasaPct'
  // Pillar 2: Technical & Candlesticks
  | 'stage'
  | 'rsRating'
  | 'breakoutStatus'
  | 'above50Dma'
  | 'above200Dma'
  | 'pctFrom52wHigh'
  | 'rvol20d'
  | 'change1dPct'
  | 'change5dPct'
  | 'change1mPct'
  | 'change3mPct'
  | 'rsi14'
  | 'stochK'
  | 'cci20'
  | 'williamsR'
  | 'mfi14'
  | 'cmf20'
  | 'roc12'
  | 'atrPct'
  | 'adx14'
  | 'techRating'
  | 'maScore'
  | 'oscScore'
  | 'emaStack'
  | 'supertrendDir'
  | 'macdState'
  | 'ichimokuCloud'
  | 'aboveVwap20'
  | 'vwapDistPct'
  | 'supertrendDistPct'
  | 'diBias'
  | 'obvTrend'
  | 'cprPosition'
  | 'cprWidthPct'
  | 'fibZone'
  | 'fibRetracementPct'
  | 'bbSqueezePct'
  | 'bbPercentB'
  | 'ttmSqueezeOn'
  | 'isNr7'
  | 'rsiDivergence'
  | 'donchian20Breakout'
  | 'donchianPosPct'
  | 'crossoverEvent'
  | 'chartPattern'
  | 'candlestickPattern'
  | 'gfsStage'
  | 'gfsRsiM'
  | 'gfsRsiW'
  | 'gfsRsiD'
  // Pillar 3: Proprietary Intelligence
  | 'vgmGrade'
  | 'vScore'
  | 'gScore'
  | 'mScore'
  | 'vMinusM'
  | 'piotroskiScore'
  | 'beneishZone'
  | 'altmanZone'
  | 'cfoToEbitdaPct'
  | 'promoterPledgePct'
  | 'hasForensicFlags'
  | 'dcfUpsidePct'
  | 'valuationBandRegime'
  | 'sectorRrgQuadrant'
  | 'convictionScore'
  | 'convictionTier'
  | 'mfNetBuy'
  | 'hasBulkDeal'
  | 'hasReg30Beat';

export interface CrossPillarRule {
  id: string;
  field: CrossPillarFieldKey;
  pillar: ScreenerPillar;
  op: RuleOperator;
  value: number | string | boolean | string[];
  valueMax?: number;
  timeframe?: ScreenerTimeframe;
  label: string;
}

export interface CrossPillarFieldDef {
  field: CrossPillarFieldKey;
  pillar: ScreenerPillar;
  label: string;
  shortLabel: string;
  unit: string;
  valueType: 'number' | 'enum' | 'boolean';
  defaultOp: RuleOperator;
  defaultValue: number | string | boolean | string[];
  defaultValueMax?: number;
  step?: number;
  options?: Array<{ value: string; label: string }>;
  requiresTechScan?: boolean;
  requiresGfsScan?: boolean;
  supportsTimeframe?: boolean;
  supportsCross?: boolean;
}

export type UnifiedColumnSetId =
  | 'OVERVIEW'
  | 'THREE_PILLAR'
  | 'FUNDAMENTAL'
  | 'TECHNICAL'
  | 'CANDLESTICKS'
  | 'PATTERNS'
  | 'GFS'
  | 'INTELLIGENCE';

export type UnifiedSortKey =
  | 'ticker'
  | 'cmp'
  | 'change1dPct'
  | 'change1mPct'
  | 'change3mPct'
  | 'marketCapCr'
  | 'fwdPe'
  | 'evEbitda'
  | 'roePct'
  | 'rocePct'
  | 'patCagr3yPct'
  | 'deliveryPct'
  | 'vScore'
  | 'gScore'
  | 'mScore'
  | 'weightedVgm'
  | 'rsRating'
  | 'rvol20d'
  | 'rsi14'
  | 'stochK'
  | 'cci20'
  | 'williamsR'
  | 'mfi14'
  | 'cmf20'
  | 'roc12'
  | 'atrPct'
  | 'adx14'
  | 'maScore'
  | 'oscScore'
  | 'techScore'
  | 'cprWidthPct'
  | 'fibRetracementPct'
  | 'bbPercentB'
  | 'donchianPosPct'
  | 'vwapDistPct'
  | 'supertrendDistPct'
  | 'candlestickStrength'
  | 'patternConfidence'
  | 'gfsPriority'
  | 'dcfUpsidePct'
  | 'piotroskiScore'
  | 'convictionScore'
  | 'threePillarScore';

export interface VelaChartIntent {
  timeframe?: ScreenerTimeframe;
  showMAs: boolean;
  maPeriods?: [number, number, number, number];
  showVolume: boolean;
  showRsi: boolean;
  rsiPeriod?: number;
  showMacd: boolean;
  macdFast?: number;
  macdSlow?: number;
  macdSignal?: number;
  showSupertrend: boolean;
  stPeriod?: number;
  stMultiplier?: number;
  showBoll: boolean;
  bbPeriod?: number;
  bbStdDev?: number;
  showGfs: boolean;
  showPatterns: boolean;
  showCandlesticks: boolean;
  showDcfLine: boolean;
  showVwap?: boolean;
  showIchimoku?: boolean;
  showAdx?: boolean;
  showSqueeze?: boolean;
  showStochRsi?: boolean;
  showObv?: boolean;
  showAtr?: boolean;
  showCpr?: boolean;
  showFib?: boolean;
  showDonchian?: boolean;
  focusedCandleIds?: CandlestickPatternId[];
}

export interface UnifiedScreenPreset {
  id: string;
  name: string;
  shortName: string;
  description: string;
  horizon: ScreenerHorizon;
  badge:
    | 'Core'
    | '3-Pillar'
    | 'Technical'
    | 'Candles'
    | 'GFS'
    | 'Patterns'
    | 'Intelligence'
    | 'Intraday'
    | 'Swing'
    | 'Investing';
  rules: CrossPillarRule[];
  defaultColumnSet: UnifiedColumnSetId;
  defaultSortBy: UnifiedSortKey;
  defaultSortDir: 'asc' | 'desc';
  autoScanTech?: boolean;
  autoScanGfs?: boolean;
  velaIntent: VelaChartIntent;
}

export interface StockDcfQuickSummary {
  fairValuePerShare: number;
  upsidePct: number;
  bearValue: number;
  bullValue: number;
}

export interface ScreenerEvaluationContext {
  stageByTicker: Map<string, StockStageAnalysis>;
  techByTicker: Record<string, TechnicalScanRecord>;
  techByTimeframe?: Partial<Record<ScreenerTimeframe, Record<string, TechnicalScanRecord>>>;
  gfsByTicker: Record<string, GfsWatchlistScanItem>;
  sectorRrgBySector: Map<string, RrgQuadrant>;
  convictionByTicker: Map<string, ConvictionRow>;
  dcfByTicker: Map<string, StockDcfQuickSummary>;
  mfOwnership?: Record<string, StockMfOwnership>;
  dealTickers: Set<string>;
  reg30BeatTickers: Set<string>;
  vgmState: VgmFactorFilterState;
}

export interface EvaluatedScreenerRow {
  stock: StockRecord;
  stage: StockStageAnalysis | null;
  tech: TechnicalScanRecord | null;
  gfs: GfsWatchlistScanItem | null;
  conviction: ConvictionRow | null;
  dcf: StockDcfQuickSummary | null;
  sectorQuadrant: RrgQuadrant | null;
  piotroski: number | null;
  vScore: number | null;
  gScore: number | null;
  mScore: number | null;
  weightedVgm: number | null;
  topCandle: CandlestickPatternHit | null;
  candleCount: number;
  topPattern: NonNullable<TechnicalScanRecord['structuralPatterns']>[number] | null;
  patternCount: number;
  // 3-pillar composite (0-100)
  fundamentalScore: number;
  technicalScore: number;
  intelligenceScore: number;
  threePillarScore: number;
  // Active filter diagnostics
  matchedRulesCount: number;
  totalRulesCount: number;
  failedRuleLabels: string[];
  ruleAudit: Array<{ rule: CrossPillarRule; passed: boolean; actualText: string }>;
}

export const CROSS_PILLAR_FIELD_CATALOG: CrossPillarFieldDef[] = [
  // FUNDAMENTAL
  {
    field: 'fwdPe',
    pillar: 'FUNDAMENTAL',
    label: 'Forward P/E Multiple',
    shortLabel: 'Fwd P/E',
    unit: 'x',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: 25,
    step: 1,
  },
  {
    field: 'rocePct',
    pillar: 'FUNDAMENTAL',
    label: 'Return on Capital Employed (ROCE %)',
    shortLabel: 'ROCE',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 18,
    step: 1,
  },
  {
    field: 'roePct',
    pillar: 'FUNDAMENTAL',
    label: 'Return on Equity (ROE %)',
    shortLabel: 'ROE',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 16,
    step: 1,
  },
  {
    field: 'epsGrowthPct',
    pillar: 'FUNDAMENTAL',
    label: 'Forward EPS Growth %',
    shortLabel: 'EPS Gr',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 15,
    step: 1,
  },
  {
    field: 'patCagr3yPct',
    pillar: 'FUNDAMENTAL',
    label: '3-Year PAT CAGR %',
    shortLabel: '3Y PAT',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 18,
    step: 1,
  },
  {
    field: 'revenueCagr3yPct',
    pillar: 'FUNDAMENTAL',
    label: '3-Year Sales CAGR %',
    shortLabel: '3Y Sales',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 15,
    step: 1,
  },
  {
    field: 'opmPct',
    pillar: 'FUNDAMENTAL',
    label: 'Operating Margin (OPM %)',
    shortLabel: 'OPM',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 18,
    step: 1,
  },
  {
    field: 'evEbitda',
    pillar: 'FUNDAMENTAL',
    label: 'EV / EBITDA Multiple',
    shortLabel: 'EV/EB',
    unit: 'x',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: 16,
    step: 0.5,
  },
  {
    field: 'pbRatio',
    pillar: 'FUNDAMENTAL',
    label: 'Price to Book (P/B)',
    shortLabel: 'P/B',
    unit: 'x',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: 3.5,
    step: 0.2,
  },
  {
    field: 'marketCapCr',
    pillar: 'FUNDAMENTAL',
    label: 'Market Cap (₹ Cr)',
    shortLabel: 'MCap',
    unit: ' Cr',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 5000,
    step: 500,
  },
  {
    field: 'deliveryPct',
    pillar: 'FUNDAMENTAL',
    label: 'NSE Delivery %',
    shortLabel: 'Deliv%',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 55,
    step: 2,
  },
  {
    field: 'dividendYieldPct',
    pillar: 'FUNDAMENTAL',
    label: 'Dividend Yield %',
    shortLabel: 'DivYld',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 1.5,
    step: 0.25,
  },
  {
    field: 'bfsiNimPct',
    pillar: 'FUNDAMENTAL',
    label: 'BFSI Net Interest Margin (NIM %)',
    shortLabel: 'NIM%',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 3.4,
    step: 0.1,
  },
  {
    field: 'bfsiGnpaPct',
    pillar: 'FUNDAMENTAL',
    label: 'BFSI Gross NPA %',
    shortLabel: 'GNPA%',
    unit: '%',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: 2.5,
    step: 0.1,
  },

  // TECHNICAL & CANDLESTICKS
  {
    field: 'stage',
    pillar: 'TECHNICAL',
    label: 'Weinstein Market Stage',
    shortLabel: 'Stage',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['STAGE_2', 'STAGE_1B'],
    options: [
      { value: 'STAGE_2', label: 'Stage 2 Uptrend' },
      { value: 'STAGE_1B', label: 'Stage 1B Base Breakout' },
      { value: 'STAGE_1', label: 'Stage 1 Accumulation' },
      { value: 'STAGE_3', label: 'Stage 3 Distribution' },
      { value: 'STAGE_4', label: 'Stage 4 Downtrend' },
    ],
  },
  {
    field: 'rsRating',
    pillar: 'TECHNICAL',
    label: 'Mansfield RS Rating (1–99)',
    shortLabel: 'RS',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 75,
    step: 1,
  },
  {
    field: 'breakoutStatus',
    pillar: 'TECHNICAL',
    label: '55-Session Pivot Breakout Status',
    shortLabel: 'Breakout',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['CONFIRMED', 'PENDING'],
    options: [
      { value: 'CONFIRMED', label: 'Confirmed Breakout' },
      { value: 'PENDING', label: 'Pending Vol Confirmation' },
      { value: 'NEAR_PIVOT', label: 'Coiling Near Pivot' },
    ],
  },
  {
    field: 'above200Dma',
    pillar: 'TECHNICAL',
    label: 'Price Above 200-DMA',
    shortLabel: '>200D',
    unit: '',
    valueType: 'boolean',
    defaultOp: 'bool',
    defaultValue: true,
  },
  {
    field: 'above50Dma',
    pillar: 'TECHNICAL',
    label: 'Price Above 50-DMA',
    shortLabel: '>50D',
    unit: '',
    valueType: 'boolean',
    defaultOp: 'bool',
    defaultValue: true,
  },
  {
    field: 'candlestickPattern',
    pillar: 'TECHNICAL',
    label: 'Candlestick Pattern (Live OHLC)',
    shortLabel: 'Candle',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['ANY_BULL'],
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'ANY', label: 'Any Candlestick Pattern' },
      { value: 'ANY_BULL', label: 'Any Bullish Reversal / Continuation' },
      { value: 'ANY_BEAR', label: 'Any Bearish Reversal' },
      { value: 'HAMMER', label: 'Hammer' },
      { value: 'BULL_ENGULF', label: 'Bullish Engulfing' },
      { value: 'MORNING_STAR', label: 'Morning Star' },
      { value: 'PIERCING_LINE', label: 'Piercing Line' },
      { value: 'THREE_WHITE_SOLDIERS', label: 'Three White Soldiers' },
      { value: 'BULL_MARUBOZU', label: 'Bullish Marubozu' },
      { value: 'BULL_HARAMI', label: 'Bullish Harami' },
      { value: 'DRAGONFLY_DOJI', label: 'Dragonfly Doji' },
      { value: 'INVERTED_HAMMER', label: 'Inverted Hammer' },
      { value: 'SHOOTING_STAR', label: 'Shooting Star' },
      { value: 'BEAR_ENGULF', label: 'Bearish Engulfing' },
      { value: 'EVENING_STAR', label: 'Evening Star' },
      { value: 'DARK_CLOUD_COVER', label: 'Dark Cloud Cover' },
      { value: 'GRAVESTONE_DOJI', label: 'Gravestone Doji' },
      { value: 'INSIDE_BAR', label: 'Inside Bar Coil' },
      { value: 'DOJI', label: 'Classic Doji' },
    ],
  },
  {
    field: 'chartPattern',
    pillar: 'TECHNICAL',
    label: 'Structural Chart Pattern',
    shortLabel: 'Chart Pat',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['ANY_BULL'],
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'ANY', label: 'Any Chart Pattern' },
      { value: 'ANY_BULL', label: 'Any Bullish Base / Breakout' },
      { value: 'ANY_BEAR', label: 'Any Bearish Top / Breakdown' },
      { value: 'VCP', label: 'VCP (Volatility Contraction)' },
      { value: 'CUP_HANDLE', label: 'Cup & Handle' },
      { value: 'DOUBLE_BOTTOM', label: 'Double Bottom (W)' },
      { value: 'INV_HEAD_SHOULDERS', label: 'Inv. Head & Shoulders' },
      { value: 'ASC_TRIANGLE', label: 'Ascending Triangle' },
      { value: 'SYM_TRIANGLE', label: 'Symmetrical Triangle' },
      { value: 'FALLING_WEDGE', label: 'Falling Wedge' },
      { value: 'BULL_FLAG', label: 'Bull Flag' },
      { value: 'FLAT_BASE', label: 'Flat Base Box' },
      { value: 'HEAD_SHOULDERS', label: 'Head & Shoulders' },
      { value: 'DOUBLE_TOP', label: 'Double Top (M)' },
    ],
  },
  {
    field: 'crossoverEvent',
    pillar: 'TECHNICAL',
    label: 'MA / MACD / Stoch / VWAP Crossover',
    shortLabel: 'Crossover',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['CLOSE_X_ABOVE_EMA20'],
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'CLOSE_X_ABOVE_EMA20', label: 'Price Crosses Above EMA 20' },
      { value: 'CLOSE_X_BELOW_EMA20', label: 'Price Crosses Below EMA 20' },
      { value: 'CLOSE_X_ABOVE_EMA50', label: 'Price Crosses Above EMA 50' },
      { value: 'CLOSE_X_BELOW_EMA50', label: 'Price Crosses Below EMA 50' },
      { value: 'CLOSE_X_ABOVE_SMA50', label: 'Price Crosses Above SMA 50' },
      { value: 'CLOSE_X_BELOW_SMA50', label: 'Price Crosses Below SMA 50' },
      { value: 'CLOSE_X_ABOVE_SMA200', label: 'Price Crosses Above SMA 200' },
      { value: 'CLOSE_X_BELOW_SMA200', label: 'Price Crosses Below SMA 200' },
      { value: 'CLOSE_X_ABOVE_VWAP', label: 'Price Crosses Above VWAP' },
      { value: 'CLOSE_X_BELOW_VWAP', label: 'Price Crosses Below VWAP' },
      { value: 'EMA20_X_ABOVE_EMA50', label: 'EMA 20 Crosses Above EMA 50' },
      { value: 'EMA20_X_BELOW_EMA50', label: 'EMA 20 Crosses Below EMA 50' },
      { value: 'MACD_X_ABOVE_SIGNAL', label: 'MACD Crosses Above Signal' },
      { value: 'MACD_X_BELOW_SIGNAL', label: 'MACD Crosses Below Signal' },
      { value: 'STOCH_K_X_ABOVE_D', label: 'Stochastic %K Crosses Above %D' },
      { value: 'STOCH_K_X_BELOW_D', label: 'Stochastic %K Crosses Below %D' },
      { value: 'SUPERTREND_FLIP_BULL', label: 'SuperTrend Flips Bullish' },
      { value: 'SUPERTREND_FLIP_BEAR', label: 'SuperTrend Flips Bearish' },
      { value: 'CLOSE_X_ABOVE_CPR_TC', label: 'Price Crosses Above CPR Top (TC)' },
      { value: 'CLOSE_X_BELOW_CPR_BC', label: 'Price Crosses Below CPR Bottom (BC)' },
      { value: 'OBV_BREAKOUT', label: 'OBV 20-Bar High Breakout' },
    ],
  },
  {
    field: 'gfsStage',
    pillar: 'TECHNICAL',
    label: 'GFS RSI (M/W/D) Setup Stage',
    shortLabel: 'GFS Setup',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['ANY_ACTIONABLE'],
    requiresGfsScan: true,
    options: [
      { value: 'ANY_ACTIONABLE', label: 'Any Actionable (Active/Pending/Sig/Zone)' },
      { value: 'LONG_ACTIONABLE', label: 'Bullish GFS Actionable (M>60, W>60, D Pullback)' },
      { value: 'SHORT_ACTIONABLE', label: 'Bearish GFS Actionable (M<40, W<40, D Bounce)' },
      { value: 'ACTIVE_LONG', label: 'Active Long Position' },
      { value: 'PENDING_LONG', label: 'Pending Long Trigger' },
      { value: 'SIG_LONG', label: 'Fresh Bullish Signal' },
      { value: 'ZONE_WATCH_LONG', label: 'Zone Watch Long (RSI D 38-45)' },
      { value: 'ACTIVE_SHORT', label: 'Active Short Position' },
      { value: 'SIG_SHORT', label: 'Fresh Bearish Signal' },
    ],
  },
  {
    field: 'rsi14',
    pillar: 'TECHNICAL',
    label: 'RSI (14) Wilder',
    shortLabel: 'RSI 14',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 55,
    defaultValueMax: 70,
    step: 1,
    requiresTechScan: true,
    supportsTimeframe: true,
    supportsCross: true,
  },
  {
    field: 'stochK',
    pillar: 'TECHNICAL',
    label: 'Stochastic %K (14,3,3)',
    shortLabel: 'Stoch %K',
    unit: '',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: 25,
    defaultValueMax: 80,
    step: 1,
    requiresTechScan: true,
    supportsTimeframe: true,
    supportsCross: true,
  },
  {
    field: 'cci20',
    pillar: 'TECHNICAL',
    label: 'CCI (20) Commodity Channel Index',
    shortLabel: 'CCI 20',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 100,
    defaultValueMax: 200,
    step: 10,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'williamsR',
    pillar: 'TECHNICAL',
    label: 'Williams %R (14)',
    shortLabel: 'Will %R',
    unit: '',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: -80,
    defaultValueMax: -20,
    step: 5,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'mfi14',
    pillar: 'TECHNICAL',
    label: 'Money Flow Index MFI (14)',
    shortLabel: 'MFI 14',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 60,
    defaultValueMax: 80,
    step: 5,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'cmf20',
    pillar: 'TECHNICAL',
    label: 'Chaikin Money Flow CMF (20)',
    shortLabel: 'CMF 20',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 0.05,
    defaultValueMax: 0.4,
    step: 0.02,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'roc12',
    pillar: 'TECHNICAL',
    label: 'Rate of Change ROC (12)',
    shortLabel: 'ROC 12',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 5,
    defaultValueMax: 25,
    step: 1,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'atrPct',
    pillar: 'TECHNICAL',
    label: 'ATR (14) Volatility %',
    shortLabel: 'ATR %',
    unit: '%',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: 3.5,
    defaultValueMax: 5,
    step: 0.25,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'techRating',
    pillar: 'TECHNICAL',
    label: 'TradingView Overall Tech Rating',
    shortLabel: 'TV Rating',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['STRONG BUY', 'BUY'],
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'STRONG BUY', label: 'Strong Buy' },
      { value: 'BUY', label: 'Buy' },
      { value: 'NEUTRAL', label: 'Neutral' },
      { value: 'SELL', label: 'Sell' },
      { value: 'STRONG SELL', label: 'Strong Sell' },
    ],
  },
  {
    field: 'maScore',
    pillar: 'TECHNICAL',
    label: 'Moving Averages Score (-100 to +100)',
    shortLabel: 'MA Score',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 50,
    defaultValueMax: 100,
    step: 10,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'oscScore',
    pillar: 'TECHNICAL',
    label: 'Oscillators Composite Score (-100 to +100)',
    shortLabel: 'Osc Score',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 30,
    defaultValueMax: 100,
    step: 10,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'gfsRsiM',
    pillar: 'TECHNICAL',
    label: 'Monthly RSI (14) — Grandfather',
    shortLabel: 'M-RSI',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 60,
    step: 1,
    requiresGfsScan: true,
  },
  {
    field: 'gfsRsiW',
    pillar: 'TECHNICAL',
    label: 'Weekly RSI (14) — Father',
    shortLabel: 'W-RSI',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 60,
    step: 1,
    requiresGfsScan: true,
  },
  {
    field: 'gfsRsiD',
    pillar: 'TECHNICAL',
    label: 'Daily RSI (14) — Son',
    shortLabel: 'D-RSI',
    unit: '',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: 45,
    step: 1,
    requiresGfsScan: true,
  },
  {
    field: 'rvol20d',
    pillar: 'TECHNICAL',
    label: 'Relative Volume (20-Bar)',
    shortLabel: 'RVol',
    unit: 'x',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 1.5,
    defaultValueMax: 5,
    step: 0.1,
    supportsTimeframe: true,
  },
  {
    field: 'pctFrom52wHigh',
    pillar: 'TECHNICAL',
    label: 'Distance Below 52W High (%)',
    shortLabel: 'From 52H',
    unit: '%',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: 5,
    defaultValueMax: 15,
    step: 0.5,
    supportsTimeframe: true,
  },
  {
    field: 'emaStack',
    pillar: 'TECHNICAL',
    label: 'EMA Alignment (20 / 50 / 200)',
    shortLabel: 'EMA Stack',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['BULL_STACK', 'RECLAIM_20'],
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'BULL_STACK', label: 'Bull Stack (C>20>50>200)' },
      { value: 'RECLAIM_20', label: 'Fresh 20-EMA Reclaim' },
      { value: 'ABOVE_200', label: 'Above 200-EMA' },
      { value: 'BEAR_STACK', label: 'Bear Stack (C<20<50<200)' },
    ],
  },
  {
    field: 'supertrendDir',
    pillar: 'TECHNICAL',
    label: 'Supertrend Direction (10,3)',
    shortLabel: 'Supertrend',
    unit: '',
    valueType: 'enum',
    defaultOp: 'eq',
    defaultValue: 'BULLISH',
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'BULLISH', label: 'Bullish' },
      { value: 'BEARISH', label: 'Bearish' },
    ],
  },
  {
    field: 'macdState',
    pillar: 'TECHNICAL',
    label: 'MACD (12,26,9) Signal State',
    shortLabel: 'MACD',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['BULL_CROSS', 'ABOVE_ZERO'],
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'BULL_CROSS', label: 'Bullish Crossover' },
      { value: 'ABOVE_ZERO', label: 'Above Zero & Bullish' },
      { value: 'RISING', label: 'Histogram Rising' },
      { value: 'BEAR_CROSS', label: 'Bearish Crossover' },
      { value: 'BELOW_ZERO', label: 'Below Zero' },
    ],
  },
  {
    field: 'ichimokuCloud',
    pillar: 'TECHNICAL',
    label: 'Ichimoku Cloud (9,26,52) Position',
    shortLabel: 'Ichimoku',
    unit: '',
    valueType: 'enum',
    defaultOp: 'eq',
    defaultValue: 'ABOVE_CLOUD',
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'ABOVE_CLOUD', label: 'Above Kumo Cloud' },
      { value: 'IN_CLOUD', label: 'Inside Cloud' },
      { value: 'BELOW_CLOUD', label: 'Below Kumo Cloud' },
    ],
  },
  {
    field: 'aboveVwap20',
    pillar: 'TECHNICAL',
    label: 'Price Above 20-Session VWAP',
    shortLabel: '>VWAP',
    unit: '',
    valueType: 'boolean',
    defaultOp: 'bool',
    defaultValue: true,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'rsiDivergence',
    pillar: 'TECHNICAL',
    label: 'RSI (14) Price Divergence',
    shortLabel: 'RSI Div',
    unit: '',
    valueType: 'enum',
    defaultOp: 'eq',
    defaultValue: 'BULLISH',
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'BULLISH', label: 'Bullish RSI Divergence' },
      { value: 'BEARISH', label: 'Bearish RSI Divergence' },
    ],
  },
  {
    field: 'donchian20Breakout',
    pillar: 'TECHNICAL',
    label: '20-Bar Donchian Breakout',
    shortLabel: 'Donchian 20',
    unit: '',
    valueType: 'enum',
    defaultOp: 'eq',
    defaultValue: 'HIGH_BREAK',
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'HIGH_BREAK', label: '20-Bar High Breakout' },
      { value: 'LOW_BREAK', label: '20-Bar Low Breakdown' },
    ],
  },
  {
    field: 'bbSqueezePct',
    pillar: 'TECHNICAL',
    label: 'Bollinger Squeeze Percentile (20,2)',
    shortLabel: 'BB Squeeze',
    unit: 'p',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: 25,
    defaultValueMax: 35,
    step: 5,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'adx14',
    pillar: 'TECHNICAL',
    label: 'Trend Strength ADX (14)',
    shortLabel: 'ADX 14',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 22,
    defaultValueMax: 45,
    step: 1,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'diBias',
    pillar: 'TECHNICAL',
    label: 'Directional Index (+DI vs -DI)',
    shortLabel: '+DI/-DI',
    unit: '',
    valueType: 'enum',
    defaultOp: 'eq',
    defaultValue: 'BULL_DI',
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'BULL_DI', label: 'Bullish (+DI > -DI)' },
      { value: 'BEAR_DI', label: 'Bearish (-DI > +DI)' },
    ],
  },
  {
    field: 'supertrendDistPct',
    pillar: 'TECHNICAL',
    label: 'Distance from SuperTrend Line (%)',
    shortLabel: 'ST Dist%',
    unit: '%',
    valueType: 'number',
    defaultOp: 'between',
    defaultValue: 0,
    defaultValueMax: 4,
    step: 0.5,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'vwapDistPct',
    pillar: 'TECHNICAL',
    label: 'Distance from VWAP (%)',
    shortLabel: 'VWAP Dist%',
    unit: '%',
    valueType: 'number',
    defaultOp: 'between',
    defaultValue: 0,
    defaultValueMax: 2.5,
    step: 0.25,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'cprPosition',
    pillar: 'TECHNICAL',
    label: 'CPR Pivot Zone Position',
    shortLabel: 'CPR Zone',
    unit: '',
    valueType: 'enum',
    defaultOp: 'eq',
    defaultValue: 'ABOVE_TC',
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'ABOVE_TC', label: 'Above Top CPR (TC · Bullish)' },
      { value: 'INSIDE_CPR', label: 'Inside CPR Range (Neutral/Coil)' },
      { value: 'BELOW_BC', label: 'Below Bottom CPR (BC · Bearish)' },
    ],
  },
  {
    field: 'cprWidthPct',
    pillar: 'TECHNICAL',
    label: 'CPR Width % (Narrow ≤ 0.5% Breakout Coil)',
    shortLabel: 'CPR Width%',
    unit: '%',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: 0.5,
    defaultValueMax: 0.8,
    step: 0.05,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'fibZone',
    pillar: 'TECHNICAL',
    label: 'Fibonacci Retracement Zone (60-Bar Swing)',
    shortLabel: 'Fib Zone',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['GOLDEN_POCKET', 'SHALLOW_382'],
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'ABOVE_HIGH', label: 'Above Swing High Breakout (< 0%)' },
      { value: 'SHALLOW_382', label: 'Shallow Pullback (0–38.2%)' },
      { value: 'GOLDEN_POCKET', label: 'Golden Pocket (38.2–61.8%)' },
      { value: 'DEEP_786', label: 'Deep Retracement (61.8–78.6%)' },
      { value: 'BROKEN_LOW', label: 'Below 78.6% Support' },
    ],
  },
  {
    field: 'fibRetracementPct',
    pillar: 'TECHNICAL',
    label: 'Fibonacci Retracement Depth (%)',
    shortLabel: 'Fib %',
    unit: '%',
    valueType: 'number',
    defaultOp: 'between',
    defaultValue: 35,
    defaultValueMax: 65,
    step: 1,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'bbPercentB',
    pillar: 'TECHNICAL',
    label: 'Bollinger Bands %B (20,2)',
    shortLabel: 'BB %B',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 0.8,
    defaultValueMax: 1.1,
    step: 0.05,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'ttmSqueezeOn',
    pillar: 'TECHNICAL',
    label: 'TTM Squeeze Active (BB Inside Keltner)',
    shortLabel: 'TTM Squeeze',
    unit: '',
    valueType: 'boolean',
    defaultOp: 'bool',
    defaultValue: true,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'donchianPosPct',
    pillar: 'TECHNICAL',
    label: 'Donchian 20-Bar Channel Position (%)',
    shortLabel: 'Donchian %',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 85,
    defaultValueMax: 100,
    step: 5,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'obvTrend',
    pillar: 'TECHNICAL',
    label: 'On-Balance Volume (OBV) Trend',
    shortLabel: 'OBV Trend',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['BREAKOUT_HIGH', 'RISING'],
    requiresTechScan: true,
    supportsTimeframe: true,
    options: [
      { value: 'BREAKOUT_HIGH', label: '20-Bar OBV High Breakout' },
      { value: 'RISING', label: 'Rising (Above OBV EMA 20)' },
      { value: 'FALLING', label: 'Distribution (Below OBV EMA 20)' },
    ],
  },
  {
    field: 'isNr7',
    pillar: 'TECHNICAL',
    label: 'NR7 Narrowest Range of Last 7 Bars',
    shortLabel: 'NR7 Coil',
    unit: '',
    valueType: 'boolean',
    defaultOp: 'bool',
    defaultValue: true,
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    field: 'change1mPct',
    pillar: 'TECHNICAL',
    label: '1-Month Price Return %',
    shortLabel: '1M%',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 3,
    defaultValueMax: 25,
    step: 1,
  },

  // PROPRIETARY INTELLIGENCE
  {
    field: 'vgmGrade',
    pillar: 'INTELLIGENCE',
    label: 'VGM Composite Grade',
    shortLabel: 'VGM Grade',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['A', 'B'],
    options: [
      { value: 'A', label: 'Grade A' },
      { value: 'B', label: 'Grade B' },
      { value: 'C', label: 'Grade C' },
      { value: 'D', label: 'Grade D' },
      { value: 'F', label: 'Grade F' },
    ],
  },
  {
    field: 'vScore',
    pillar: 'INTELLIGENCE',
    label: 'Value Factor Percentile (V)',
    shortLabel: 'V-Score',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 65,
    step: 5,
  },
  {
    field: 'gScore',
    pillar: 'INTELLIGENCE',
    label: 'Growth Factor Percentile (G)',
    shortLabel: 'G-Score',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 65,
    step: 5,
  },
  {
    field: 'mScore',
    pillar: 'INTELLIGENCE',
    label: 'Momentum Factor Percentile (M)',
    shortLabel: 'M-Score',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 65,
    step: 5,
  },
  {
    field: 'vMinusM',
    pillar: 'INTELLIGENCE',
    label: 'Value minus Momentum Spread (V − M)',
    shortLabel: 'V−M',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 20,
    step: 5,
  },
  {
    field: 'piotroskiScore',
    pillar: 'INTELLIGENCE',
    label: 'Piotroski F-Score (0–9)',
    shortLabel: 'Piotroski',
    unit: '/9',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 7,
    step: 1,
  },
  {
    field: 'beneishZone',
    pillar: 'INTELLIGENCE',
    label: 'Beneish M-Score Accounting Zone',
    shortLabel: 'Beneish',
    unit: '',
    valueType: 'enum',
    defaultOp: 'eq',
    defaultValue: 'CLEAN',
    options: [
      { value: 'CLEAN', label: 'CLEAN (Low Manipulation Risk)' },
      { value: 'GREY', label: 'GREY / WATCH' },
      { value: 'HIGH_RISK', label: 'HIGH RISK Flagged' },
    ],
  },
  {
    field: 'altmanZone',
    pillar: 'INTELLIGENCE',
    label: 'Altman Z-Score Solvency Zone',
    shortLabel: 'Altman Z',
    unit: '',
    valueType: 'enum',
    defaultOp: 'eq',
    defaultValue: 'SAFE',
    options: [
      { value: 'SAFE', label: 'SAFE (> 2.99)' },
      { value: 'GREY', label: 'GREY (1.81–2.99)' },
      { value: 'DISTRESS', label: 'DISTRESS (< 1.81)' },
    ],
  },
  {
    field: 'cfoToEbitdaPct',
    pillar: 'INTELLIGENCE',
    label: '3Y CFO / EBITDA Cash Conversion %',
    shortLabel: 'CFO/EB%',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 70,
    step: 5,
  },
  {
    field: 'promoterPledgePct',
    pillar: 'INTELLIGENCE',
    label: 'Promoter Share Pledge %',
    shortLabel: 'Pledge%',
    unit: '%',
    valueType: 'number',
    defaultOp: 'lte',
    defaultValue: 2,
    step: 0.5,
  },
  {
    field: 'hasForensicFlags',
    pillar: 'INTELLIGENCE',
    label: 'Active Forensic Red Flags',
    shortLabel: 'Forensic Flags',
    unit: '',
    valueType: 'boolean',
    defaultOp: 'bool',
    defaultValue: true,
  },
  {
    field: 'dcfUpsidePct',
    pillar: 'INTELLIGENCE',
    label: 'Blended DCF Fair Value Upside %',
    shortLabel: 'DCF Upside',
    unit: '%',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 15,
    step: 5,
  },
  {
    field: 'valuationBandRegime',
    pillar: 'INTELLIGENCE',
    label: '5-Year Historical Valuation Band',
    shortLabel: '5Y Band',
    unit: '',
    valueType: 'enum',
    defaultOp: 'eq',
    defaultValue: 'Deep Discount < -1σ',
    options: [
      { value: 'Deep Discount < -1σ', label: 'Deep Discount (< -1σ)' },
      { value: 'Fair Zone', label: 'Fair Zone' },
      { value: 'Expensive > +1σ', label: 'Expensive (> +1σ)' },
    ],
  },
  {
    field: 'sectorRrgQuadrant',
    pillar: 'INTELLIGENCE',
    label: 'Sector Rotation RRG Quadrant',
    shortLabel: 'RRG Quad',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['LEADING', 'IMPROVING'],
    options: [
      { value: 'LEADING', label: 'Leading (RS>100, Mom>100)' },
      { value: 'IMPROVING', label: 'Improving (RS<100, Mom>100)' },
      { value: 'WEAKENING', label: 'Weakening (RS>100, Mom<100)' },
      { value: 'LAGGING', label: 'Lagging (RS<100, Mom<100)' },
    ],
  },
  {
    field: 'convictionScore',
    pillar: 'INTELLIGENCE',
    label: 'Conviction Leaderboard Score (0–100)',
    shortLabel: 'Conviction',
    unit: '',
    valueType: 'number',
    defaultOp: 'gte',
    defaultValue: 68,
    step: 2,
  },
  {
    field: 'convictionTier',
    pillar: 'INTELLIGENCE',
    label: 'Institutional Conviction Tier',
    shortLabel: 'Conv Tier',
    unit: '',
    valueType: 'enum',
    defaultOp: 'in',
    defaultValue: ['TIER_1_CONVICTION', 'ACTIONABLE_SETUP'],
    options: [
      { value: 'TIER_1_CONVICTION', label: 'Tier-1 Conviction Leader' },
      { value: 'ACTIONABLE_SETUP', label: 'Actionable Setup' },
      { value: 'WATCHLIST_COIL', label: 'Watchlist Coil' },
    ],
  },
  {
    field: 'mfNetBuy',
    pillar: 'INTELLIGENCE',
    label: 'Mutual Fund Net Accumulation',
    shortLabel: 'MF Net Buy',
    unit: '',
    valueType: 'boolean',
    defaultOp: 'bool',
    defaultValue: true,
  },
  {
    field: 'hasBulkDeal',
    pillar: 'INTELLIGENCE',
    label: 'Recent FII/DII Bulk or Block Deal',
    shortLabel: 'Bulk Deal',
    unit: '',
    valueType: 'boolean',
    defaultOp: 'bool',
    defaultValue: true,
  },
  {
    field: 'hasReg30Beat',
    pillar: 'INTELLIGENCE',
    label: 'Positive Reg. 30 Catalyst',
    shortLabel: 'Reg.30 Beat',
    unit: '',
    valueType: 'boolean',
    defaultOp: 'bool',
    defaultValue: true,
  },
];

export const FIELD_DEF_BY_KEY: Record<CrossPillarFieldKey, CrossPillarFieldDef> =
  Object.fromEntries(CROSS_PILLAR_FIELD_CATALOG.map((d) => [d.field, d])) as Record<
    CrossPillarFieldKey,
    CrossPillarFieldDef
  >;

export function formatCrossPillarRuleLabel(
  field: CrossPillarFieldKey,
  op: RuleOperator,
  value: number | string | boolean | string[],
  valueMax?: number,
  timeframe?: ScreenerTimeframe
): string {
  const def = FIELD_DEF_BY_KEY[field];
  const basePrefix = def.pillar === 'FUNDAMENTAL' ? 'F' : def.pillar === 'TECHNICAL' ? 'T' : 'I';
  const effTf = def.supportsTimeframe ? timeframe ?? '1D' : undefined;
  const prefix = effTf && effTf !== '1D' ? `${basePrefix}·${effTf}` : basePrefix;

  if (def.valueType === 'boolean') {
    if (field === 'above200Dma') return `[${prefix}] ${value ? '>200 DMA' : '<200 DMA'}`;
    if (field === 'above50Dma') return `[${prefix}] ${value ? '>50 DMA' : '<50 DMA'}`;
    return `[${prefix}] ${def.shortLabel}: ${value ? 'Yes' : 'No'}`;
  }
  if (op === 'in' || Array.isArray(value)) {
    const arr = Array.isArray(value) ? value : [String(value)];
    const pretty = arr.slice(0, 2).join('/');
    const extra = arr.length > 2 ? `+${arr.length - 2}` : '';
    return `[${prefix}] ${def.shortLabel}: ${pretty}${extra}`;
  }
  if (op === 'eq') {
    return `[${prefix}] ${def.shortLabel}: ${String(value)}`;
  }
  if (op === 'between') {
    const lo = Number(value);
    const hi = Number(valueMax ?? def.defaultValueMax ?? lo + 10);
    return `[${prefix}] ${def.shortLabel} ${Math.min(lo, hi)}–${Math.max(lo, hi)}${def.unit}`;
  }
  if (op === 'cross_up') {
    return `[${prefix}] ${def.shortLabel} ↗ ${value}${def.unit}`;
  }
  if (op === 'cross_down') {
    return `[${prefix}] ${def.shortLabel} ↘ ${value}${def.unit}`;
  }
  const sym = op === 'gte' ? '≥' : '≤';
  if (field === 'marketCapCr' && typeof value === 'number') {
    return `[${prefix}] MCap ${sym} ₹${value.toLocaleString('en-IN')}Cr`;
  }
  return `[${prefix}] ${def.shortLabel} ${sym} ${value}${def.unit}`;
}

export function buildCrossPillarRule(
  field: CrossPillarFieldKey,
  op?: RuleOperator,
  value?: number | string | boolean | string[],
  valueMax?: number,
  timeframe?: ScreenerTimeframe
): CrossPillarRule {
  const def = FIELD_DEF_BY_KEY[field];
  const effOp = op ?? def.defaultOp;
  const effVal = value ?? def.defaultValue;
  const effMax = effOp === 'between' ? valueMax ?? def.defaultValueMax : undefined;
  const effTf = def.supportsTimeframe ? timeframe ?? '1D' : undefined;
  return {
    id: `rule_${field}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    field,
    pillar: def.pillar,
    op: effOp,
    value: effVal,
    ...(effMax !== undefined ? { valueMax: effMax } : {}),
    ...(effTf ? { timeframe: effTf } : {}),
    label: formatCrossPillarRuleLabel(field, effOp, effVal, effMax, effTf),
  };
}

export function nlPillsToCrossPillarRules(pills: NlScreenerPill[]): CrossPillarRule[] {
  const mapField: Partial<Record<NlScreenerPill['field'], CrossPillarFieldKey>> = {
    vgmGrade: 'vgmGrade',
    rocePct: 'rocePct',
    roePct: 'roePct',
    fwdPe: 'fwdPe',
    pbRatio: 'pbRatio',
    evEbitda: 'evEbitda',
    deliveryPct: 'deliveryPct',
    above200Dma: 'above200Dma',
    above50Dma: 'above50Dma',
    beneishZone: 'beneishZone',
    piotroskiScore: 'piotroskiScore',
    altmanZone: 'altmanZone',
    promoterPledgePct: 'promoterPledgePct',
    dividendYieldPct: 'dividendYieldPct',
    marketCapCr: 'marketCapCr',
    patCagr3yPct: 'patCagr3yPct',
    epsGrowthPct: 'epsGrowthPct',
    change1mPct: 'change1mPct',
    change5dPct: 'change5dPct',
    swingRvol: 'rvol20d',
  };

  const out: CrossPillarRule[] = [];
  for (const p of pills) {
    const mapped = mapField[p.field];
    if (!mapped) continue;
    const def = FIELD_DEF_BY_KEY[mapped];
    const op: RuleOperator =
      def.valueType === 'boolean'
        ? 'bool'
        : p.operator === 'in'
        ? 'in'
        : p.operator === 'eq'
        ? 'eq'
        : p.operator === 'lte'
        ? 'lte'
        : 'gte';
    out.push({
      id: p.id,
      field: mapped,
      pillar: def.pillar,
      op,
      value: p.value,
      label: formatCrossPillarRuleLabel(mapped, op, p.value),
    });
  }
  return out;
}

export const UNIFIED_SCREEN_PRESETS: UnifiedScreenPreset[] = [
  {
    id: 'ALL_STOCKS',
    name: 'All Equities · VGM & 3-Pillar Desk',
    shortName: 'All Equities',
    description: 'Full NSE universe ranked by VGM Composite Score (Value · Growth · Momentum) & 3-Pillar Intelligence',
    horizon: 'SWING',
    badge: 'Core',
    rules: [],
    defaultColumnSet: 'OVERVIEW',
    defaultSortBy: 'weightedVgm',
    defaultSortDir: 'desc',
    velaIntent: {
      showMAs: true,
      maPeriods: [20, 50, 150, 200],
      showVolume: true,
      showRsi: true,
      showMacd: false,
      showSupertrend: false,
      showBoll: false,
      showGfs: false,
      showPatterns: false,
      showCandlesticks: true,
      showDcfLine: true,
    },
  },
  // INTRADAY TOP-DOWN PLAYBOOKS (5m / 15m / 1h)
  {
    id: 'INTRADAY_TOP_DOWN_VWAP_CPR',
    name: 'Intraday Top-Down: 1h SuperTrend + 15m CPR/VWAP + 5m RSI',
    shortName: '1h·15m·5m CPR/VWAP',
    description: '[1h] Bullish SuperTrend → [15m] Above Top CPR & VWAP → [5m] Momentum RSI (52–72)',
    horizon: 'INTRADAY',
    badge: 'Intraday',
    rules: [
      buildCrossPillarRule('supertrendDir', 'eq', 'BULLISH', undefined, '1h'),
      buildCrossPillarRule('cprPosition', 'eq', 'ABOVE_TC', undefined, '15m'),
      buildCrossPillarRule('aboveVwap20', 'bool', true, undefined, '15m'),
      buildCrossPillarRule('rsi14', 'between', 52, 72, '5m'),
    ],
    defaultColumnSet: 'TECHNICAL',
    defaultSortBy: 'rvol20d',
    defaultSortDir: 'desc',
    autoScanTech: true,
    velaIntent: {
      timeframe: '15m',
      showMAs: true,
      maPeriods: [20, 50, 200, 0],
      showVolume: true,
      showRsi: true,
      showMacd: false,
      showSupertrend: true,
      showVwap: true,
      showCpr: true,
      showBoll: false,
      showGfs: false,
      showPatterns: false,
      showCandlesticks: true,
      showDcfLine: false,
    },
  },
  {
    id: 'INTRADAY_ORB_BB_DONCHIAN',
    name: 'Intraday Volatility Expansion: 1h ADX + 15m Donchian + 5m OBV',
    shortName: '1h·15m·5m Donchian/OBV',
    description: '[1h] ADX ≥ 20 & +DI > -DI → [15m] Donchian Upper Channel ≥ 80% → [5m] OBV Rising',
    horizon: 'INTRADAY',
    badge: 'Intraday',
    rules: [
      buildCrossPillarRule('adx14', 'gte', 20, undefined, '1h'),
      buildCrossPillarRule('diBias', 'eq', 'BULL_DI', undefined, '1h'),
      buildCrossPillarRule('donchianPosPct', 'gte', 80, undefined, '15m'),
      buildCrossPillarRule('obvTrend', 'in', ['BREAKOUT_HIGH', 'RISING'], undefined, '5m'),
    ],
    defaultColumnSet: 'TECHNICAL',
    defaultSortBy: 'donchianPosPct',
    defaultSortDir: 'desc',
    autoScanTech: true,
    velaIntent: {
      timeframe: '15m',
      showMAs: false,
      showVolume: true,
      showRsi: true,
      showMacd: false,
      showSupertrend: false,
      showBoll: true,
      showDonchian: true,
      showAdx: true,
      showObv: true,
      showGfs: false,
      showPatterns: false,
      showCandlesticks: true,
      showDcfLine: false,
    },
  },
  // SWING TOP-DOWN PLAYBOOKS (1h / 4h / 1D / 1W)
  {
    id: 'SWING_TOP_DOWN_FIB_MACD',
    name: 'Swing Top-Down: 1W EMA Stack + 1D Golden Fib + 4h RSI + 1h MACD',
    shortName: '1W·1D·4h·1h Fib+MACD',
    description: '[1W] EMA Bull Stack → [1D] Fibonacci Retracement 30–65% → [4h] RSI 38–60 → [1h] MACD Bullish',
    horizon: 'SWING',
    badge: 'Swing',
    rules: [
      buildCrossPillarRule('emaStack', 'in', ['BULL_STACK', 'ABOVE_200'], undefined, '1W'),
      buildCrossPillarRule('fibRetracementPct', 'between', 25, 65, '1D'),
      buildCrossPillarRule('rsi14', 'between', 38, 62, '4h'),
      buildCrossPillarRule('macdState', 'in', ['BULL_CROSS', 'ABOVE_ZERO', 'RISING'], undefined, '1h'),
    ],
    defaultColumnSet: 'TECHNICAL',
    defaultSortBy: 'fibRetracementPct',
    defaultSortDir: 'asc',
    autoScanTech: true,
    velaIntent: {
      timeframe: '1D',
      showMAs: true,
      maPeriods: [20, 50, 200, 0],
      showVolume: true,
      showRsi: true,
      showMacd: true,
      showSupertrend: false,
      showFib: true,
      showBoll: false,
      showGfs: false,
      showPatterns: true,
      showCandlesticks: true,
      showDcfLine: false,
    },
  },
  {
    id: 'SWING_DONCHIAN_ADX_BREAKOUT',
    name: 'Swing Trend Breakout: 1W Ichimoku + 1D Donchian + ADX + OBV',
    shortName: '1W·1D Donchian+ADX',
    description: '[1W] Above Ichimoku Cloud → [1D] Donchian 20-Bar High & ADX ≥ 22 (+DI>-DI) & OBV Accumulation',
    horizon: 'SWING',
    badge: 'Swing',
    rules: [
      buildCrossPillarRule('ichimokuCloud', 'eq', 'ABOVE_CLOUD', undefined, '1W'),
      buildCrossPillarRule('donchianPosPct', 'gte', 85, undefined, '1D'),
      buildCrossPillarRule('adx14', 'gte', 22, undefined, '1D'),
      buildCrossPillarRule('diBias', 'eq', 'BULL_DI', undefined, '1D'),
      buildCrossPillarRule('obvTrend', 'in', ['BREAKOUT_HIGH', 'RISING'], undefined, '1D'),
    ],
    defaultColumnSet: 'TECHNICAL',
    defaultSortBy: 'adx14',
    defaultSortDir: 'desc',
    autoScanTech: true,
    velaIntent: {
      timeframe: '1D',
      showMAs: false,
      showVolume: true,
      showRsi: true,
      showMacd: true,
      showSupertrend: false,
      showIchimoku: true,
      showDonchian: true,
      showAdx: true,
      showObv: true,
      showBoll: false,
      showGfs: false,
      showPatterns: false,
      showCandlesticks: true,
      showDcfLine: false,
    },
  },
  {
    id: 'SWING_NR7_CPR_COIL',
    name: 'Swing Narrow CPR & Volatility Squeeze Coil',
    shortName: 'Narrow CPR + BB Coil',
    description: '[1D] Narrow CPR ≤ 0.65% & BB Squeeze ≤ 30p with Stage 2 / 1B Uptrend Support',
    horizon: 'SWING',
    badge: 'Swing',
    rules: [
      buildCrossPillarRule('cprWidthPct', 'lte', 0.65, undefined, '1D'),
      buildCrossPillarRule('bbSqueezePct', 'lte', 30, undefined, '1D'),
      buildCrossPillarRule('stage', 'in', ['STAGE_2', 'STAGE_1B']),
    ],
    defaultColumnSet: 'TECHNICAL',
    defaultSortBy: 'cprWidthPct',
    defaultSortDir: 'asc',
    autoScanTech: true,
    velaIntent: {
      timeframe: '1D',
      showMAs: true,
      maPeriods: [20, 50, 200, 0],
      showVolume: true,
      showRsi: true,
      showMacd: false,
      showSupertrend: true,
      showCpr: true,
      showBoll: true,
      showAtr: true,
      showGfs: false,
      showPatterns: true,
      showCandlesticks: true,
      showDcfLine: false,
    },
  },
  {
    id: 'STAGE2_BREAKOUTS',
    name: 'Weinstein Stage 2 & 55D Pivot Breakouts',
    shortName: 'Stage 2 Breakouts',
    description: 'Stage 2 / 1B leaders with RS ≥ 72 above key DMAs & tight pivots',
    horizon: 'SWING',
    badge: 'Technical',
    rules: [
      buildCrossPillarRule('stage', 'in', ['STAGE_2', 'STAGE_1B']),
      buildCrossPillarRule('rsRating', 'gte', 72),
      buildCrossPillarRule('above200Dma', 'bool', true),
    ],
    defaultColumnSet: 'TECHNICAL',
    defaultSortBy: 'rsRating',
    defaultSortDir: 'desc',
    autoScanTech: true,
    velaIntent: {
      timeframe: '1D',
      showMAs: true,
      maPeriods: [20, 50, 150, 200],
      showVolume: true,
      showRsi: true,
      showMacd: false,
      showSupertrend: true,
      showBoll: false,
      showGfs: false,
      showPatterns: true,
      showCandlesticks: true,
      showDcfLine: false,
    },
  },
  {
    id: 'CANDLESTICK_REVERSALS',
    name: 'Candlestick Reversals & Price Action',
    shortName: 'Candlestick Patterns',
    description: 'Live Hammer, Morning Star, Bullish/Bearish Engulfing, Shooting Star & Inside Bar detections',
    horizon: 'SWING',
    badge: 'Candles',
    rules: [buildCrossPillarRule('candlestickPattern', 'in', ['ANY'], undefined, '1D')],
    defaultColumnSet: 'CANDLESTICKS',
    defaultSortBy: 'candlestickStrength',
    defaultSortDir: 'desc',
    autoScanTech: true,
    velaIntent: {
      timeframe: '1D',
      showMAs: true,
      maPeriods: [20, 50, 200, 0],
      showVolume: true,
      showRsi: true,
      showMacd: false,
      showSupertrend: false,
      showBoll: false,
      showGfs: false,
      showPatterns: false,
      showCandlesticks: true,
      showDcfLine: false,
    },
  },
  {
    id: 'CHART_PATTERNS',
    name: 'Structural Chart Patterns (VCP · Cup · W · Triangles)',
    shortName: 'Chart Patterns',
    description: 'Automated multi-pivot structural formations with measured targets & risk-reward',
    horizon: 'SWING',
    badge: 'Patterns',
    rules: [buildCrossPillarRule('chartPattern', 'in', ['ANY'], undefined, '1D')],
    defaultColumnSet: 'PATTERNS',
    defaultSortBy: 'patternConfidence',
    defaultSortDir: 'desc',
    autoScanTech: true,
    velaIntent: {
      timeframe: '1D',
      showMAs: true,
      maPeriods: [20, 50, 150, 0],
      showVolume: true,
      showRsi: false,
      showMacd: false,
      showSupertrend: false,
      showBoll: false,
      showGfs: false,
      showPatterns: true,
      showCandlesticks: false,
      showDcfLine: false,
    },
  },
  // INVESTING TOP-DOWN PLAYBOOKS (1D / 1W / 1M)
  {
    id: 'INVEST_TOP_DOWN_COMPOUNDER',
    name: 'Investing Top-Down: 1M RSI + 1W Ichimoku + 1D Fib + Quality',
    shortName: '1M·1W·1D Compounder',
    description: '[1M] RSI ≥ 52 → [1W] Above Ichimoku Cloud → [1D] Fib ≤ 55% + ROCE ≥ 18% & Piotroski ≥ 6',
    horizon: 'INVESTING',
    badge: 'Investing',
    rules: [
      buildCrossPillarRule('rsi14', 'gte', 52, undefined, '1M'),
      buildCrossPillarRule('ichimokuCloud', 'eq', 'ABOVE_CLOUD', undefined, '1W'),
      buildCrossPillarRule('fibRetracementPct', 'lte', 55, undefined, '1D'),
      buildCrossPillarRule('rocePct', 'gte', 18),
      buildCrossPillarRule('piotroskiScore', 'gte', 6),
    ],
    defaultColumnSet: 'THREE_PILLAR',
    defaultSortBy: 'threePillarScore',
    defaultSortDir: 'desc',
    autoScanTech: true,
    velaIntent: {
      timeframe: '1W',
      showMAs: true,
      maPeriods: [20, 50, 200, 0],
      showVolume: true,
      showRsi: true,
      showMacd: false,
      showSupertrend: false,
      showIchimoku: true,
      showFib: true,
      showBoll: false,
      showGfs: false,
      showPatterns: false,
      showCandlesticks: false,
      showDcfLine: true,
    },
  },
  {
    id: 'INVEST_DCF_WEEKLY_OBV',
    name: 'Investing Accumulation: 1W OBV + EMA Stack + DCF Safety',
    shortName: '1W OBV + DCF Value',
    description: '[1W] Rising OBV & Above 200-EMA + [I] DCF Upside ≥ 20% & Clean Beneish Accounting',
    horizon: 'INVESTING',
    badge: 'Investing',
    rules: [
      buildCrossPillarRule('obvTrend', 'in', ['BREAKOUT_HIGH', 'RISING'], undefined, '1W'),
      buildCrossPillarRule('emaStack', 'in', ['BULL_STACK', 'ABOVE_200'], undefined, '1W'),
      buildCrossPillarRule('dcfUpsidePct', 'gte', 20),
      buildCrossPillarRule('beneishZone', 'eq', 'CLEAN'),
    ],
    defaultColumnSet: 'INTELLIGENCE',
    defaultSortBy: 'dcfUpsidePct',
    defaultSortDir: 'desc',
    autoScanTech: true,
    velaIntent: {
      timeframe: '1W',
      showMAs: true,
      maPeriods: [20, 50, 200, 0],
      showVolume: true,
      showRsi: true,
      showMacd: true,
      showSupertrend: false,
      showObv: true,
      showBoll: false,
      showGfs: false,
      showPatterns: false,
      showCandlesticks: false,
      showDcfLine: true,
    },
  },
  {
    id: 'CROSS_PILLAR_GARP_STAGE2',
    name: '3-Pillar Flagship: Clean GARP + Stage 2',
    shortName: 'Clean GARP + S2',
    description: '[F] ROCE ≥18%, Fwd P/E ≤28x + [T] Stage 2 & RS ≥70 + [I] VGM A/B, Clean Beneish & Leading/Improving RRG',
    horizon: 'INVESTING',
    badge: '3-Pillar',
    rules: [
      buildCrossPillarRule('rocePct', 'gte', 18),
      buildCrossPillarRule('fwdPe', 'lte', 28),
      buildCrossPillarRule('stage', 'in', ['STAGE_2']),
      buildCrossPillarRule('rsRating', 'gte', 70),
      buildCrossPillarRule('vgmGrade', 'in', ['A', 'B']),
      buildCrossPillarRule('beneishZone', 'eq', 'CLEAN'),
    ],
    defaultColumnSet: 'THREE_PILLAR',
    defaultSortBy: 'threePillarScore',
    defaultSortDir: 'desc',
    velaIntent: {
      timeframe: '1D',
      showMAs: true,
      maPeriods: [20, 50, 150, 200],
      showVolume: true,
      showRsi: true,
      showMacd: false,
      showSupertrend: false,
      showBoll: false,
      showGfs: false,
      showPatterns: true,
      showCandlesticks: true,
      showDcfLine: true,
    },
  },
  {
    id: 'GFS_RSI_MWD',
    name: 'GFS Multi-Timeframe RSI (M / W / D)',
    shortName: 'GFS RSI (M/W/D)',
    description: 'Grandfather (Monthly) > 60 · Father (Weekly) > 60 · Son (Daily) pullback zone with trigger, SL & T1 levels',
    horizon: 'INVESTING',
    badge: 'GFS',
    rules: [buildCrossPillarRule('gfsStage', 'in', ['ANY_ACTIONABLE'])],
    defaultColumnSet: 'GFS',
    defaultSortBy: 'gfsPriority',
    defaultSortDir: 'desc',
    autoScanGfs: true,
    velaIntent: {
      timeframe: '1D',
      showMAs: false,
      showVolume: true,
      showRsi: true,
      showMacd: false,
      showSupertrend: false,
      showBoll: false,
      showGfs: true,
      showPatterns: false,
      showCandlesticks: true,
      showDcfLine: false,
    },
  },
  {
    id: 'DEEP_DCF_GFS_PULLBACK',
    name: 'Deep DCF Margin of Safety + Bullish Trend',
    shortName: 'DCF Value + Pullback',
    description: '[F] ROE ≥15% + [T] Above 200-DMA, RSI ≤52 pullback + [I] DCF Upside ≥20%, Piotroski ≥6',
    horizon: 'INVESTING',
    badge: '3-Pillar',
    rules: [
      buildCrossPillarRule('roePct', 'gte', 15),
      buildCrossPillarRule('above200Dma', 'bool', true),
      buildCrossPillarRule('dcfUpsidePct', 'gte', 20),
      buildCrossPillarRule('piotroskiScore', 'gte', 6),
    ],
    defaultColumnSet: 'INTELLIGENCE',
    defaultSortBy: 'dcfUpsidePct',
    defaultSortDir: 'desc',
    autoScanTech: true,
    velaIntent: {
      timeframe: '1D',
      showMAs: true,
      maPeriods: [20, 50, 200, 0],
      showVolume: true,
      showRsi: true,
      showMacd: true,
      showSupertrend: false,
      showBoll: false,
      showGfs: false,
      showPatterns: false,
      showCandlesticks: true,
      showDcfLine: true,
    },
  },
  {
    id: 'CONVICTION_LEADERS',
    name: 'Conviction Studio · Institutional Smart Money',
    shortName: 'Conviction & Flow',
    description: '[T] Stage 2 + RVol + [I] Tier-1/Actionable Conviction, Leading/Improving RRG & High Delivery',
    horizon: 'INVESTING',
    badge: 'Intelligence',
    rules: [
      buildCrossPillarRule('convictionScore', 'gte', 65),
      buildCrossPillarRule('sectorRrgQuadrant', 'in', ['LEADING', 'IMPROVING']),
      buildCrossPillarRule('deliveryPct', 'gte', 45),
    ],
    defaultColumnSet: 'INTELLIGENCE',
    defaultSortBy: 'convictionScore',
    defaultSortDir: 'desc',
    velaIntent: {
      timeframe: '1D',
      showMAs: true,
      maPeriods: [20, 50, 150, 200],
      showVolume: true,
      showRsi: true,
      showMacd: false,
      showSupertrend: true,
      showBoll: false,
      showGfs: false,
      showPatterns: true,
      showCandlesticks: true,
      showDcfLine: true,
    },
  },
  {
    id: 'FORENSIC_RED_FLAGS',
    name: 'Short / Forensic Red-Flag Radar',
    shortName: 'Forensic Warnings',
    description: 'Active Beneish/Altman/Pledge/CFO governance flags or Stage 4 structural breakdown',
    horizon: 'INVESTING',
    badge: 'Intelligence',
    rules: [buildCrossPillarRule('hasForensicFlags', 'bool', true)],
    defaultColumnSet: 'INTELLIGENCE',
    defaultSortBy: 'mScore',
    defaultSortDir: 'asc',
    velaIntent: {
      timeframe: '1D',
      showMAs: true,
      maPeriods: [20, 50, 200, 0],
      showVolume: true,
      showRsi: true,
      showMacd: true,
      showSupertrend: true,
      showBoll: false,
      showGfs: false,
      showPatterns: false,
      showCandlesticks: true,
      showDcfLine: true,
    },
  },
];

export const PRESET_BY_ID: Record<string, UnifiedScreenPreset> = Object.fromEntries(
  UNIFIED_SCREEN_PRESETS.map((p) => [p.id, p])
);

const dcfQuickMemo = new Map<string, StockDcfQuickSummary>();

export function getQuickDcfSummary(stock: StockRecord): StockDcfQuickSummary | null {
  if (!stock || stock.marketCapCr <= 0 || stock.cmp <= 0) return null;
  const cacheKey = `${stock.ticker}|${stock.cmp.toFixed(1)}|${stock.evEbitda.toFixed(1)}`;
  const hit = dcfQuickMemo.get(cacheKey);
  if (hit) return hit;

  try {
    const fundamentals = deriveBaseDcfFundamentals({
      ticker: stock.ticker,
      sector: stock.sector,
      cmp: stock.cmp,
      marketCapCr: stock.marketCapCr,
      trailingPe: stock.trailingPe,
      fwdPe: stock.fwdPe,
      evEbitda: stock.evEbitda,
      opmPct: stock.opmPct,
      revenueCagr3yPct: stock.revenueCagr3yPct,
      revenueCagr5yPct: stock.revenueCagr5yPct,
      patCagr3yPct: stock.patCagr3yPct,
      roePct: stock.roePct,
      vgmScore: stock.vgmScore,
    });
    const { scenarios } = computeScenarioDcf(
      fundamentals,
      stock.cmp,
      fundamentals.defaultAssumptions
    );
    const bear = scenarios.find((s) => s.scenario === 'Bear');
    const base = scenarios.find((s) => s.scenario === 'Base');
    const bull = scenarios.find((s) => s.scenario === 'Bull');
    if (!base) return null;

    const summary: StockDcfQuickSummary = {
      fairValuePerShare: base.fairValuePerShare,
      upsidePct: base.upsidePct,
      bearValue: bear?.fairValuePerShare ?? base.fairValuePerShare,
      bullValue: bull?.fairValuePerShare ?? base.fairValuePerShare,
    };
    if (dcfQuickMemo.size > 2500) dcfQuickMemo.clear();
    dcfQuickMemo.set(cacheKey, summary);
    return summary;
  } catch {
    return null;
  }
}

function compareNum(
  actual: number | null | undefined,
  op: RuleOperator,
  target: number,
  targetMax?: number,
  prevActual?: number | null
): boolean {
  if (actual === null || actual === undefined || !Number.isFinite(actual)) return false;
  if (op === 'between') {
    const lo = Math.min(target, targetMax ?? target);
    const hi = Math.max(target, targetMax ?? target);
    return actual >= lo && actual <= hi;
  }
  if (op === 'cross_up') {
    if (prevActual === null || prevActual === undefined || !Number.isFinite(prevActual)) {
      return false;
    }
    return actual > target && prevActual <= target;
  }
  if (op === 'cross_down') {
    if (prevActual === null || prevActual === undefined || !Number.isFinite(prevActual)) {
      return false;
    }
    return actual < target && prevActual >= target;
  }
  if (op === 'lte') return actual <= target;
  if (op === 'eq') return Math.abs(actual - target) < 0.001;
  return actual >= target;
}

function matchCandlestickFilter(
  hits: CandlestickPatternHit[],
  selectedValues: string[]
): boolean {
  if (!hits || hits.length === 0) return false;
  if (selectedValues.includes('ANY')) return true;
  if (selectedValues.includes('ANY_BULL') && hits.some((h) => h.bias === 'BULLISH')) return true;
  if (selectedValues.includes('ANY_BEAR') && hits.some((h) => h.bias === 'BEARISH')) return true;
  return hits.some((h) => selectedValues.includes(h.id));
}

function matchChartPatternFilter(
  tech: TechnicalScanRecord | null,
  selectedValues: string[]
): boolean {
  const sp = tech?.structuralPatterns ?? [];
  if (sp.length === 0) return false;
  if (selectedValues.includes('ANY')) return true;
  if (selectedValues.includes('ANY_BULL') && sp.some((p) => p.polarity === 'BULLISH')) return true;
  if (selectedValues.includes('ANY_BEAR') && sp.some((p) => p.polarity === 'BEARISH')) return true;
  return sp.some((p) => selectedValues.includes(p.patternType));
}

function matchGfsStageFilter(
  gfs: GfsWatchlistScanItem | null,
  selectedValues: string[]
): boolean {
  if (!gfs) return false;
  const st = gfs.setupStage;
  for (const val of selectedValues) {
    if (val === 'ANY_ACTIONABLE') {
      if (st !== 'NEUTRAL' && !st.startsWith('TREND_')) return true;
    } else if (val === 'LONG_ACTIONABLE') {
      if (
        st === 'ACTIVE_LONG' ||
        st === 'PENDING_LONG' ||
        st === 'SIG_LONG' ||
        st === 'ZONE_WATCH_LONG'
      ) {
        return true;
      }
    } else if (val === 'SHORT_ACTIONABLE') {
      if (
        st === 'ACTIVE_SHORT' ||
        st === 'PENDING_SHORT' ||
        st === 'SIG_SHORT' ||
        st === 'ZONE_WATCH_SHORT'
      ) {
        return true;
      }
    } else if (st === val) {
      return true;
    }
  }
  return false;
}

export function gfsStagePriorityScore(gfs: GfsWatchlistScanItem | null): number {
  if (!gfs) return 0;
  switch (gfs.setupStage) {
    case 'ACTIVE_LONG':
    case 'ACTIVE_SHORT':
      return 100;
    case 'SIG_LONG':
    case 'SIG_SHORT':
      return 90;
    case 'PENDING_LONG':
    case 'PENDING_SHORT':
      return 80;
    case 'ZONE_WATCH_LONG':
    case 'ZONE_WATCH_SHORT':
      return 65;
    case 'TREND_LONG':
    case 'TREND_SHORT':
      return 45;
    default:
      return 10;
  }
}

function evaluateSingleRule(
  rule: CrossPillarRule,
  s: StockRecord,
  ctx: ScreenerEvaluationContext,
  rowHelpers: {
    stage: StockStageAnalysis | null;
    tech: TechnicalScanRecord | null;
    gfs: GfsWatchlistScanItem | null;
    conviction: ConvictionRow | null;
    dcf: StockDcfQuickSummary | null;
    sectorQuadrant: RrgQuadrant | null;
    piotroski: number | null;
    vScore: number | null;
    gScore: number | null;
    mScore: number | null;
  }
): { passed: boolean; actualText: string } {
  const { stage, tech, gfs, conviction, dcf, sectorQuadrant, piotroski, vScore, gScore, mScore } =
    rowHelpers;
  const val = rule.value;
  const vMax = rule.valueMax;
  const targetArr = Array.isArray(val) ? val.map(String) : [String(val)];
  const sym = s.ticker.toUpperCase();
  const tf: ScreenerTimeframe = rule.timeframe ?? '1D';
  const ruleTech = ctx.techByTimeframe?.[tf]?.[sym] ?? (tf === '1D' ? tech : null);
  const scanReqLabel = tf === '1D' ? 'Scan req' : `Scan ${tf}`;

  switch (rule.field) {
    case 'marketCapCr':
      return {
        passed: compareNum(s.marketCapCr, rule.op, Number(val), vMax),
        actualText: `₹${Math.round(s.marketCapCr).toLocaleString('en-IN')} Cr`,
      };
    case 'fwdPe':
      return {
        passed: s.fwdPe > 0 && compareNum(s.fwdPe, rule.op, Number(val), vMax),
        actualText: s.fwdPe > 0 ? `${s.fwdPe.toFixed(1)}x` : '—',
      };
    case 'trailingPe':
      return {
        passed: s.trailingPe > 0 && compareNum(s.trailingPe, rule.op, Number(val), vMax),
        actualText: s.trailingPe > 0 ? `${s.trailingPe.toFixed(1)}x` : '—',
      };
    case 'pbRatio':
      return {
        passed: s.pbRatio > 0 && compareNum(s.pbRatio, rule.op, Number(val), vMax),
        actualText: s.pbRatio > 0 ? `${s.pbRatio.toFixed(2)}x` : '—',
      };
    case 'evEbitda':
      return {
        passed: s.evEbitda > 0 && compareNum(s.evEbitda, rule.op, Number(val), vMax),
        actualText: s.evEbitda > 0 ? `${s.evEbitda.toFixed(1)}x` : '—',
      };
    case 'dividendYieldPct':
      return {
        passed: compareNum(s.dividendYieldPct, rule.op, Number(val), vMax),
        actualText: `${s.dividendYieldPct.toFixed(2)}%`,
      };
    case 'roePct':
      return {
        passed: compareNum(s.roePct, rule.op, Number(val), vMax),
        actualText: `${s.roePct.toFixed(1)}%`,
      };
    case 'rocePct':
      return {
        passed: compareNum(s.rocePct, rule.op, Number(val), vMax),
        actualText: `${s.rocePct.toFixed(1)}%`,
      };
    case 'opmPct':
      return {
        passed: compareNum(s.opmPct, rule.op, Number(val), vMax),
        actualText: `${s.opmPct.toFixed(1)}%`,
      };
    case 'epsGrowthPct':
      return {
        passed: compareNum(s.epsGrowthPct, rule.op, Number(val), vMax),
        actualText: `${s.epsGrowthPct.toFixed(1)}%`,
      };
    case 'revGrowthPct':
      return {
        passed: compareNum(s.revGrowthPct, rule.op, Number(val), vMax),
        actualText: `${s.revGrowthPct.toFixed(1)}%`,
      };
    case 'revenueCagr3yPct':
      return {
        passed: compareNum(s.revenueCagr3yPct, rule.op, Number(val), vMax),
        actualText: `${s.revenueCagr3yPct.toFixed(1)}%`,
      };
    case 'patCagr3yPct':
      return {
        passed: compareNum(s.patCagr3yPct, rule.op, Number(val), vMax),
        actualText: `${s.patCagr3yPct.toFixed(1)}%`,
      };
    case 'deliveryPct':
      return {
        passed: compareNum(s.deliveryPct, rule.op, Number(val), vMax),
        actualText: `${s.deliveryPct.toFixed(1)}%`,
      };
    case 'promoterHoldingPct':
      return {
        passed: compareNum(s.promoterHoldingPct, rule.op, Number(val), vMax),
        actualText: `${s.promoterHoldingPct.toFixed(1)}%`,
      };
    case 'bfsiNimPct': {
      const nim = s.forensicProfile?.bfsiMetrics?.nimPct ?? null;
      return {
        passed: compareNum(nim, rule.op, Number(val), vMax),
        actualText: nim !== null ? `${nim.toFixed(2)}%` : 'N/A',
      };
    }
    case 'bfsiGnpaPct': {
      const gnpa = s.forensicProfile?.bfsiMetrics?.gnpaPct ?? null;
      return {
        passed: compareNum(gnpa, rule.op, Number(val), vMax),
        actualText: gnpa !== null ? `${gnpa.toFixed(2)}%` : 'N/A',
      };
    }
    case 'bfsiCasaPct': {
      const casa = s.forensicProfile?.bfsiMetrics?.casaRatioPct ?? null;
      return {
        passed: compareNum(casa, rule.op, Number(val), vMax),
        actualText: casa !== null ? `${casa.toFixed(1)}%` : 'N/A',
      };
    }

    // TECHNICAL & CANDLES (MULTI-TIMEFRAME AWARE)
    case 'stage': {
      const curStage = stage?.stage ?? '';
      return {
        passed: targetArr.includes(curStage),
        actualText: stage?.stageShortBadge ?? '—',
      };
    }
    case 'rsRating': {
      const rs = stage?.rsRating ?? null;
      return {
        passed: compareNum(rs, rule.op, Number(val), vMax),
        actualText: rs !== null ? `RS ${rs}` : '—',
      };
    }
    case 'breakoutStatus': {
      const br = stage?.breakoutStatus ?? 'NONE';
      return {
        passed: targetArr.includes(br),
        actualText: br,
      };
    }
    case 'above200Dma':
      return {
        passed: s.above200Dma === Boolean(val),
        actualText: s.above200Dma ? 'Above 200D' : 'Below 200D',
      };
    case 'above50Dma':
      return {
        passed: s.above50Dma === Boolean(val),
        actualText: s.above50Dma ? 'Above 50D' : 'Below 50D',
      };
    case 'pctFrom52wHigh': {
      const dist =
        ruleTech?.pctFrom52wHigh ??
        (tf === '1D' && s.high52w > 0 ? ((s.high52w - s.cmp) / s.high52w) * 100 : null);
      return {
        passed: compareNum(dist, rule.op, Number(val), vMax),
        actualText: dist !== null ? `${dist.toFixed(1)}% off High` : scanReqLabel,
      };
    }
    case 'rvol20d': {
      const rv = ruleTech?.volRatio20d ?? (tf === '1D' ? getStockSwingRvol(s) : null);
      return {
        passed: compareNum(rv, rule.op, Number(val), vMax),
        actualText: rv !== null ? `${rv.toFixed(2)}x` : scanReqLabel,
      };
    }
    case 'change1dPct':
      return {
        passed: compareNum(s.change1dPct, rule.op, Number(val), vMax),
        actualText: `${s.change1dPct.toFixed(2)}%`,
      };
    case 'change5dPct':
      return {
        passed: compareNum(s.change5dPct ?? null, rule.op, Number(val), vMax),
        actualText: s.change5dPct != null ? `${s.change5dPct.toFixed(1)}%` : '—',
      };
    case 'change1mPct':
      return {
        passed: compareNum(s.change1mPct, rule.op, Number(val), vMax),
        actualText: `${s.change1mPct.toFixed(1)}%`,
      };
    case 'change3mPct':
      return {
        passed: compareNum(s.change3mPct, rule.op, Number(val), vMax),
        actualText: `${s.change3mPct.toFixed(1)}%`,
      };
    case 'rsi14': {
      const rsi =
        ruleTech?.rsi14 ?? (tf === '1D' ? gfs?.rsiD ?? s.swingRsi14 : null) ?? null;
      const prevRsi = ruleTech?.prevRsi14 ?? null;
      return {
        passed: compareNum(rsi, rule.op, Number(val), vMax, prevRsi),
        actualText: rsi !== null ? `${rsi.toFixed(1)}` : scanReqLabel,
      };
    }
    case 'stochK': {
      const sk = ruleTech?.stochK ?? null;
      const prevSk = ruleTech?.prevStochK ?? null;
      return {
        passed: compareNum(sk, rule.op, Number(val), vMax, prevSk),
        actualText: sk !== null ? `${sk.toFixed(1)}` : scanReqLabel,
      };
    }
    case 'cci20': {
      const cci = ruleTech?.cci20 ?? null;
      return {
        passed: compareNum(cci, rule.op, Number(val), vMax),
        actualText: cci !== null ? `${cci.toFixed(0)}` : scanReqLabel,
      };
    }
    case 'williamsR': {
      const wr = ruleTech?.williamsR ?? null;
      return {
        passed: compareNum(wr, rule.op, Number(val), vMax),
        actualText: wr !== null ? `${wr.toFixed(1)}` : scanReqLabel,
      };
    }
    case 'mfi14': {
      const mfi = ruleTech?.mfi14 ?? null;
      return {
        passed: compareNum(mfi, rule.op, Number(val), vMax),
        actualText: mfi !== null ? `${mfi.toFixed(1)}` : scanReqLabel,
      };
    }
    case 'cmf20': {
      const cmf = ruleTech?.cmf20 ?? null;
      return {
        passed: compareNum(cmf, rule.op, Number(val), vMax),
        actualText: cmf !== null ? `${cmf.toFixed(2)}` : scanReqLabel,
      };
    }
    case 'roc12': {
      const roc = ruleTech?.roc12 ?? null;
      return {
        passed: compareNum(roc, rule.op, Number(val), vMax),
        actualText: roc !== null ? `${roc.toFixed(1)}%` : scanReqLabel,
      };
    }
    case 'atrPct': {
      const ap = ruleTech?.atrPct ?? null;
      return {
        passed: compareNum(ap, rule.op, Number(val), vMax),
        actualText: ap !== null ? `${ap.toFixed(2)}%` : scanReqLabel,
      };
    }
    case 'adx14': {
      const adx = ruleTech?.adx14 ?? (tf === '1D' ? s.swingAdx14 : null) ?? null;
      return {
        passed: compareNum(adx, rule.op, Number(val), vMax),
        actualText: adx !== null ? `${adx.toFixed(1)}` : scanReqLabel,
      };
    }
    case 'techRating':
      return {
        passed: Boolean(ruleTech && targetArr.includes(ruleTech.techRating)),
        actualText: ruleTech?.techRating ?? scanReqLabel,
      };
    case 'maScore': {
      const ms = ruleTech?.maScore ?? null;
      return {
        passed: compareNum(ms, rule.op, Number(val), vMax),
        actualText: ms !== null ? `${ms}` : scanReqLabel,
      };
    }
    case 'oscScore': {
      const os = ruleTech?.oscScore ?? null;
      return {
        passed: compareNum(os, rule.op, Number(val), vMax),
        actualText: os !== null ? `${os}` : scanReqLabel,
      };
    }
    case 'emaStack':
      return {
        passed: Boolean(ruleTech && targetArr.includes(ruleTech.emaStack)),
        actualText: ruleTech?.emaStack ?? scanReqLabel,
      };
    case 'supertrendDir':
      return {
        passed: Boolean(ruleTech && targetArr.includes(ruleTech.supertrendDir)),
        actualText: ruleTech?.supertrendDir ?? scanReqLabel,
      };
    case 'macdState':
      return {
        passed: Boolean(ruleTech && targetArr.includes(ruleTech.macdState)),
        actualText: ruleTech?.macdState ?? scanReqLabel,
      };
    case 'ichimokuCloud':
      return {
        passed: Boolean(ruleTech && targetArr.includes(ruleTech.ichimokuCloud)),
        actualText: ruleTech?.ichimokuCloud ?? scanReqLabel,
      };
    case 'aboveVwap20':
      return {
        passed: Boolean(ruleTech && ruleTech.aboveVwap20 === Boolean(val)),
        actualText: ruleTech
          ? ruleTech.aboveVwap20
            ? '>VWAP'
            : '<VWAP'
          : scanReqLabel,
      };
    case 'rsiDivergence':
      return {
        passed: Boolean(ruleTech && targetArr.includes(ruleTech.rsiDivergence)),
        actualText: ruleTech?.rsiDivergence ?? scanReqLabel,
      };
    case 'donchian20Breakout':
      return {
        passed: Boolean(ruleTech && targetArr.includes(ruleTech.donchian20Breakout)),
        actualText: ruleTech?.donchian20Breakout ?? scanReqLabel,
      };
    case 'donchianPosPct': {
      const dp = ruleTech?.donchianPosPct ?? null;
      return {
        passed: compareNum(dp, rule.op, Number(val), vMax),
        actualText: dp !== null ? `${dp.toFixed(0)}%` : scanReqLabel,
      };
    }
    case 'diBias':
      return {
        passed: Boolean(ruleTech?.diBias && targetArr.includes(ruleTech.diBias)),
        actualText: ruleTech?.diBias ?? scanReqLabel,
      };
    case 'supertrendDistPct': {
      const std = ruleTech?.supertrendDistPct ?? null;
      return {
        passed: compareNum(std, rule.op, Number(val), vMax),
        actualText: std !== null ? `${std >= 0 ? '+' : ''}${std.toFixed(1)}%` : scanReqLabel,
      };
    }
    case 'vwapDistPct': {
      const vd = ruleTech?.vwapDistPct ?? null;
      return {
        passed: compareNum(vd, rule.op, Number(val), vMax),
        actualText: vd !== null ? `${vd >= 0 ? '+' : ''}${vd.toFixed(2)}%` : scanReqLabel,
      };
    }
    case 'cprPosition':
      return {
        passed: Boolean(ruleTech?.cprPosition && targetArr.includes(ruleTech.cprPosition)),
        actualText: ruleTech?.cprPosition ?? scanReqLabel,
      };
    case 'cprWidthPct': {
      const cw = ruleTech?.cprWidthPct ?? null;
      return {
        passed: compareNum(cw, rule.op, Number(val), vMax),
        actualText: cw !== null ? `${cw.toFixed(2)}%` : scanReqLabel,
      };
    }
    case 'fibZone':
      return {
        passed: Boolean(ruleTech?.fibZone && targetArr.includes(ruleTech.fibZone)),
        actualText: ruleTech?.fibZone ?? scanReqLabel,
      };
    case 'fibRetracementPct': {
      const fr = ruleTech?.fibRetracementPct ?? null;
      return {
        passed: compareNum(fr, rule.op, Number(val), vMax),
        actualText: fr !== null ? `${fr.toFixed(1)}%` : scanReqLabel,
      };
    }
    case 'bbPercentB': {
      const pb = ruleTech?.bbPercentB ?? null;
      return {
        passed: compareNum(pb, rule.op, Number(val), vMax),
        actualText: pb !== null ? pb.toFixed(2) : scanReqLabel,
      };
    }
    case 'ttmSqueezeOn':
      return {
        passed: Boolean(ruleTech && Boolean(ruleTech.ttmSqueezeOn) === Boolean(val)),
        actualText: ruleTech ? (ruleTech.ttmSqueezeOn ? 'Squeeze On' : 'Off') : scanReqLabel,
      };
    case 'obvTrend':
      return {
        passed: Boolean(ruleTech?.obvTrend && targetArr.includes(ruleTech.obvTrend)),
        actualText: ruleTech?.obvTrend ?? scanReqLabel,
      };
    case 'isNr7':
      return {
        passed: Boolean(ruleTech && Boolean(ruleTech.isNr7) === Boolean(val)),
        actualText: ruleTech ? (ruleTech.isNr7 ? 'NR7' : 'No') : scanReqLabel,
      };
    case 'crossoverEvent': {
      const list = ruleTech?.crossovers ?? [];
      return {
        passed: Boolean(ruleTech && list.some((c) => targetArr.includes(c))),
        actualText: list[0] ?? (ruleTech ? 'None' : scanReqLabel),
      };
    }
    case 'bbSqueezePct': {
      const sq = ruleTech?.bbSqueezePct ?? (tf === '1D' ? s.swingBbSqueezePct : null) ?? null;
      return {
        passed: compareNum(sq, rule.op, Number(val), vMax),
        actualText: sq !== null ? `${sq}p` : scanReqLabel,
      };
    }
    case 'candlestickPattern': {
      const hits = ruleTech?.candlestickPatterns ?? [];
      return {
        passed: matchCandlestickFilter(hits, targetArr),
        actualText: hits[0]?.label ?? (ruleTech ? 'None' : scanReqLabel),
      };
    }
    case 'chartPattern': {
      const sp = ruleTech?.structuralPatterns ?? [];
      return {
        passed: matchChartPatternFilter(ruleTech, targetArr),
        actualText: sp[0]?.label ?? (ruleTech ? 'None' : scanReqLabel),
      };
    }
    case 'gfsStage':
      return {
        passed: matchGfsStageFilter(gfs, targetArr),
        actualText: gfs?.setupStage ?? 'GFS req',
      };
    case 'gfsRsiM': {
      const rm = gfs?.rsiM ?? s.monthlyRsi14 ?? null;
      return {
        passed: compareNum(rm, rule.op, Number(val), vMax),
        actualText: rm !== null ? `${rm.toFixed(1)}` : 'GFS req',
      };
    }
    case 'gfsRsiW': {
      const rw = gfs?.rsiW ?? s.weeklyRsi14 ?? null;
      return {
        passed: compareNum(rw, rule.op, Number(val), vMax),
        actualText: rw !== null ? `${rw.toFixed(1)}` : 'GFS req',
      };
    }
    case 'gfsRsiD': {
      const rd = gfs?.rsiD ?? tech?.rsi14 ?? s.swingRsi14 ?? null;
      return {
        passed: compareNum(rd, rule.op, Number(val), vMax),
        actualText: rd !== null ? `${rd.toFixed(1)}` : 'GFS req',
      };
    }

    // PROPRIETARY INTELLIGENCE
    case 'vgmGrade': {
      const g = extractStockVgmFactors(s).vgmGrade ?? s.vgmGrade;
      return {
        passed: targetArr.includes(g),
        actualText: `Grade ${g}`,
      };
    }
    case 'vScore':
      return {
        passed: compareNum(vScore, rule.op, Number(val), vMax),
        actualText: vScore !== null ? `${vScore.toFixed(0)}` : '—',
      };
    case 'gScore':
      return {
        passed: compareNum(gScore, rule.op, Number(val), vMax),
        actualText: gScore !== null ? `${gScore.toFixed(0)}` : '—',
      };
    case 'mScore':
      return {
        passed: compareNum(mScore, rule.op, Number(val), vMax),
        actualText: mScore !== null ? `${mScore.toFixed(0)}` : '—',
      };
    case 'vMinusM': {
      const spread = vScore !== null && mScore !== null ? vScore - mScore : null;
      return {
        passed: compareNum(spread, rule.op, Number(val), vMax),
        actualText: spread !== null ? `${spread >= 0 ? '+' : ''}${spread.toFixed(0)}` : '—',
      };
    }
    case 'piotroskiScore':
      return {
        passed: compareNum(piotroski, rule.op, Number(val), vMax),
        actualText: piotroski !== null ? `${piotroski}/9` : '—',
      };
    case 'beneishZone': {
      const z = (
        s.forensicProfile?.beneish?.zone ??
        s.beneishRiskFlag ??
        'CLEAN'
      )
        .toString()
        .toUpperCase()
        .replace('GREY ZONE', 'GREY')
        .replace('WATCH', 'GREY')
        .replace('HIGH RISK', 'HIGH_RISK');
      return {
        passed: targetArr.includes(z),
        actualText: z,
      };
    }
    case 'altmanZone': {
      const z = (s.forensicProfile?.altman?.zone ?? 'Safe').toString().toUpperCase();
      return {
        passed: targetArr.includes(z),
        actualText: z,
      };
    }
    case 'cfoToEbitdaPct': {
      const cfo = s.forensicProfile?.cashGovernance?.cfoToEbitda3yPct ?? null;
      return {
        passed: compareNum(cfo, rule.op, Number(val), vMax),
        actualText: cfo !== null ? `${cfo.toFixed(0)}%` : '—',
      };
    }
    case 'promoterPledgePct':
      return {
        passed: compareNum(s.promoterPledgePct, rule.op, Number(val), vMax),
        actualText: `${s.promoterPledgePct.toFixed(1)}%`,
      };
    case 'hasForensicFlags': {
      const count = s.forensicProfile?.activeRedFlags?.length ?? s.forensicFlags?.length ?? 0;
      const flagged = count > 0;
      return {
        passed: flagged === Boolean(val),
        actualText: count > 0 ? `${count} Flag(s)` : 'Clean',
      };
    }
    case 'dcfUpsidePct':
      return {
        passed: compareNum(dcf?.upsidePct ?? null, rule.op, Number(val), vMax),
        actualText: dcf ? `${dcf.upsidePct >= 0 ? '+' : ''}${dcf.upsidePct.toFixed(1)}%` : '—',
      };
    case 'valuationBandRegime': {
      const reg = s.forensicProfile?.peBandStats?.regime ?? 'Fair Zone';
      return {
        passed: targetArr.includes(reg),
        actualText: reg,
      };
    }
    case 'sectorRrgQuadrant':
      return {
        passed: Boolean(sectorQuadrant && targetArr.includes(sectorQuadrant)),
        actualText: sectorQuadrant ?? '—',
      };
    case 'convictionScore':
      return {
        passed: compareNum(conviction?.convictionScore ?? null, rule.op, Number(val), vMax),
        actualText: conviction ? `${conviction.convictionScore}` : '—',
      };
    case 'convictionTier':
      return {
        passed: Boolean(conviction && targetArr.includes(conviction.convictionTier)),
        actualText: conviction?.convictionTier ?? '—',
      };
    case 'mfNetBuy': {
      const mf = ctx.mfOwnership?.[s.ticker];
      const buying = Boolean(mf && mf.net1mShareDelta > 0);
      return {
        passed: buying === Boolean(val),
        actualText: mf
          ? mf.net1mShareDelta > 0
            ? `Net Buy (+${mf.momChangeBps.toFixed(0)} bps)`
            : `Net Trim (${mf.momChangeBps.toFixed(0)} bps)`
          : '—',
      };
    }
    case 'hasBulkDeal': {
      const hasDeal = ctx.dealTickers.has(s.ticker.toUpperCase());
      return {
        passed: hasDeal === Boolean(val),
        actualText: hasDeal ? 'Deal Active' : 'No',
      };
    }
    case 'hasReg30Beat': {
      const hasBeat = ctx.reg30BeatTickers.has(s.ticker.toUpperCase());
      return {
        passed: hasBeat === Boolean(val),
        actualText: hasBeat ? 'Reg.30 Beat' : 'No',
      };
    }
    default:
      return { passed: true, actualText: '—' };
  }
}

export function evaluateStockForScreener(
  stock: StockRecord,
  rules: CrossPillarRule[],
  ctx: ScreenerEvaluationContext
): EvaluatedScreenerRow {
  const sym = stock.ticker.toUpperCase();
  const stage = ctx.stageByTicker.get(stock.ticker) ?? ctx.stageByTicker.get(sym) ?? null;
  const tech =
    ctx.techByTimeframe?.['1D']?.[sym] ?? ctx.techByTicker[sym] ?? null;
  const gfs = ctx.gfsByTicker[sym] ?? null;
  const conviction = ctx.convictionByTicker.get(stock.ticker) ?? null;
  const dcf = ctx.dcfByTicker.get(stock.ticker) ?? getQuickDcfSummary(stock);
  const sectorQuadrant = ctx.sectorRrgBySector.get(getDisplaySector(stock)) ?? null;
  const piotroski = getStockPiotroskiScore(stock);

  const horizon = ctx.vgmState.momentumHorizon ?? 'canonical';
  const factors = extractStockVgmFactors(stock, horizon);
  const weightedVgm = computeWeightedVgmScore(factors, ctx.vgmState.weights);

  const candles = tech?.candlestickPatterns ?? [];
  const topCandle = candles[0] ?? null;
  const sPatterns = tech?.structuralPatterns ?? [];
  const topPattern = sPatterns[0] ?? null;

  // Compute transparent 3-Pillar Health Scores (0–100)
  let fScore = 45;
  if (stock.rocePct >= 20) fScore += 16;
  else if (stock.rocePct >= 14) fScore += 9;
  if (stock.roePct >= 18) fScore += 12;
  else if (stock.roePct >= 12) fScore += 6;
  if (stock.fwdPe > 0 && stock.fwdPe <= 22) fScore += 12;
  else if (stock.fwdPe > 0 && stock.fwdPe <= 32) fScore += 6;
  else if (stock.fwdPe > 60) fScore -= 8;
  if ((stock.patCagr3yPct || stock.epsGrowthPct) >= 18) fScore += 15;
  else if ((stock.patCagr3yPct || stock.epsGrowthPct) >= 10) fScore += 8;
  else if ((stock.patCagr3yPct || stock.epsGrowthPct) < 0) fScore -= 12;
  fScore = Math.max(5, Math.min(99, Math.round(fScore)));

  let tScore = 40;
  if (stage?.stage === 'STAGE_2') tScore += 22;
  else if (stage?.stage === 'STAGE_1B') tScore += 15;
  else if (stage?.stage === 'STAGE_4') tScore -= 25;
  if ((stage?.rsRating ?? 50) >= 80) tScore += 16;
  else if ((stage?.rsRating ?? 50) >= 65) tScore += 8;
  if (stock.above200Dma) tScore += 10;
  if (stock.above50Dma) tScore += 6;
  if (tech?.techRating === 'STRONG BUY') tScore += 8;
  else if (tech?.techRating === 'STRONG SELL') tScore -= 12;
  if (topCandle?.bias === 'BULLISH') tScore += 5;
  tScore = Math.max(5, Math.min(99, Math.round(tScore)));

  let iScore = Math.round((weightedVgm ?? stock.vgmScore ?? 50) * 0.55);
  if (piotroski !== null) iScore += piotroski >= 7 ? 15 : piotroski >= 5 ? 8 : -5;
  else iScore += 8;
  if (dcf && dcf.upsidePct >= 20) iScore += 12;
  else if (dcf && dcf.upsidePct >= 5) iScore += 6;
  if (sectorQuadrant === 'LEADING') iScore += 10;
  else if (sectorQuadrant === 'IMPROVING') iScore += 7;
  else if (sectorQuadrant === 'LAGGING') iScore -= 6;
  if ((stock.forensicProfile?.activeRedFlags.length ?? 0) > 0) iScore -= 18;
  iScore = Math.max(5, Math.min(99, Math.round(iScore)));

  const threePillarScore = Math.round((fScore + tScore + iScore) / 3);

  const ruleAudit: EvaluatedScreenerRow['ruleAudit'] = [];
  const failedRuleLabels: string[] = [];
  let matchedRulesCount = 0;

  for (const rule of rules) {
    const res = evaluateSingleRule(rule, stock, ctx, {
      stage,
      tech,
      gfs,
      conviction,
      dcf,
      sectorQuadrant,
      piotroski,
      vScore: factors.vScore,
      gScore: factors.gScore,
      mScore: factors.mScore,
    });
    ruleAudit.push({ rule, passed: res.passed, actualText: res.actualText });
    if (res.passed) matchedRulesCount++;
    else failedRuleLabels.push(rule.label);
  }

  return {
    stock,
    stage,
    tech,
    gfs,
    conviction,
    dcf,
    sectorQuadrant,
    piotroski,
    vScore: factors.vScore,
    gScore: factors.gScore,
    mScore: factors.mScore,
    weightedVgm,
    topCandle,
    candleCount: candles.length,
    topPattern,
    patternCount: sPatterns.length,
    fundamentalScore: fScore,
    technicalScore: tScore,
    intelligenceScore: iScore,
    threePillarScore,
    matchedRulesCount,
    totalRulesCount: rules.length,
    failedRuleLabels,
    ruleAudit,
  };
}

export function deriveVelaIntentFromScreener(
  preset: UnifiedScreenPreset,
  activeRules: CrossPillarRule[],
  preferredTimeframe?: ScreenerTimeframe
): VelaChartIntent {
  const intent: VelaChartIntent = { ...preset.velaIntent };
  const candleIds: CandlestickPatternId[] = [];
  let dominantTf: ScreenerTimeframe | undefined = preferredTimeframe;

  for (const r of activeRules) {
    if (!dominantTf && r.timeframe && r.timeframe !== '1D') {
      dominantTf = r.timeframe;
    }
    if (r.field === 'gfsStage' || r.field === 'gfsRsiM' || r.field === 'gfsRsiW' || r.field === 'gfsRsiD') {
      intent.showGfs = true;
      intent.showRsi = true;
    }
    if (r.field === 'chartPattern' || r.field === 'stage' || r.field === 'breakoutStatus') {
      intent.showPatterns = true;
      intent.showMAs = true;
    }
    if (r.field === 'candlestickPattern') {
      intent.showCandlesticks = true;
      const arr = Array.isArray(r.value) ? r.value.map(String) : [String(r.value)];
      for (const v of arr) {
        if (v !== 'ANY' && v !== 'ANY_BULL' && v !== 'ANY_BEAR') {
          candleIds.push(v as CandlestickPatternId);
        }
      }
    }
    if (r.field === 'supertrendDir' || r.field === 'supertrendDistPct') intent.showSupertrend = true;
    if (r.field === 'macdState') intent.showMacd = true;
    if (r.field === 'bbSqueezePct' || r.field === 'bbPercentB' || r.field === 'ttmSqueezeOn') {
      intent.showBoll = true;
    }
    if (r.field === 'rsi14' || r.field === 'rsiDivergence') intent.showRsi = true;
    if (r.field === 'adx14' || r.field === 'diBias') intent.showAdx = true;
    if (r.field === 'atrPct' || r.field === 'isNr7' || r.field === 'ttmSqueezeOn') {
      intent.showAtr = true;
    }
    if (r.field === 'ichimokuCloud') intent.showIchimoku = true;
    if (r.field === 'aboveVwap20' || r.field === 'vwapDistPct') intent.showVwap = true;
    if (r.field === 'cprPosition' || r.field === 'cprWidthPct') intent.showCpr = true;
    if (r.field === 'fibZone' || r.field === 'fibRetracementPct') intent.showFib = true;
    if (r.field === 'donchian20Breakout' || r.field === 'donchianPosPct') {
      intent.showDonchian = true;
    }
    if (r.field === 'obvTrend' || r.field === 'mfi14' || r.field === 'cmf20') intent.showObv = true;
    if (r.field === 'stochK') intent.showStochRsi = true;
    if (r.field === 'crossoverEvent') {
      const evs = Array.isArray(r.value) ? r.value.map(String) : [String(r.value)];
      for (const ev of evs) {
        if (ev.includes('VWAP')) intent.showVwap = true;
        if (ev.includes('MACD')) intent.showMacd = true;
        if (ev.includes('STOCH')) intent.showStochRsi = true;
        if (ev.includes('EMA') || ev.includes('SMA')) intent.showMAs = true;
        if (ev.includes('SUPERTREND')) intent.showSupertrend = true;
        if (ev.includes('CPR')) intent.showCpr = true;
        if (ev.includes('OBV')) intent.showObv = true;
      }
    }
    if (r.field === 'above200Dma' || r.field === 'above50Dma' || r.field === 'emaStack') {
      intent.showMAs = true;
    }
    if (r.field === 'dcfUpsidePct' || r.field === 'fwdPe' || r.field === 'valuationBandRegime') {
      intent.showDcfLine = true;
    }
  }

  if (dominantTf) {
    intent.timeframe = dominantTf;
  } else {
    const anyRuleTf = activeRules.find((r) => r.timeframe)?.timeframe;
    if (anyRuleTf) intent.timeframe = anyRuleTf;
  }

  if (candleIds.length > 0) {
    intent.focusedCandleIds = candleIds;
  }
  return intent;
}

export function getCandleLabel(id: CandlestickPatternId): string {
  const m = (CANDLESTICK_META_BY_ID as Record<string, { label: string } | undefined>)[id];
  return m?.label ?? id;
}

export function sortEvaluatedRows(
  rows: EvaluatedScreenerRow[],
  sortBy: UnifiedSortKey,
  sortDir: 'asc' | 'desc'
): EvaluatedScreenerRow[] {
  const dir = sortDir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sortBy === 'ticker') {
      return dir * a.stock.ticker.localeCompare(b.stock.ticker);
    }
    const getVal = (r: EvaluatedScreenerRow): number => {
      switch (sortBy) {
        case 'cmp':
          return r.stock.cmp;
        case 'change1dPct':
          return r.stock.change1dPct;
        case 'change1mPct':
          return r.stock.change1mPct;
        case 'change3mPct':
          return r.stock.change3mPct;
        case 'marketCapCr':
          return r.stock.marketCapCr;
        case 'fwdPe':
          return r.stock.fwdPe > 0 ? r.stock.fwdPe : 9999;
        case 'evEbitda':
          return r.stock.evEbitda > 0 ? r.stock.evEbitda : 9999;
        case 'roePct':
          return r.stock.roePct;
        case 'rocePct':
          return r.stock.rocePct;
        case 'patCagr3yPct':
          return r.stock.patCagr3yPct !== 0 ? r.stock.patCagr3yPct : r.stock.epsGrowthPct;
        case 'deliveryPct':
          return r.stock.deliveryPct;
        case 'vScore':
          return r.vScore ?? -1;
        case 'gScore':
          return r.gScore ?? -1;
        case 'mScore':
          return r.mScore ?? -1;
        case 'weightedVgm':
          return r.weightedVgm ?? r.stock.vgmScore ?? -1;
        case 'rsRating':
          return r.stage?.rsRating ?? -1;
        case 'rvol20d':
          return r.tech?.volRatio20d ?? getStockSwingRvol(r.stock) ?? -1;
        case 'rsi14':
          return r.tech?.rsi14 ?? r.gfs?.rsiD ?? r.stock.swingRsi14 ?? -1;
        case 'stochK':
          return r.tech?.stochK ?? -1;
        case 'cci20':
          return r.tech?.cci20 ?? -999;
        case 'williamsR':
          return r.tech?.williamsR ?? -999;
        case 'mfi14':
          return r.tech?.mfi14 ?? -1;
        case 'cmf20':
          return r.tech?.cmf20 ?? -9;
        case 'roc12':
          return r.tech?.roc12 ?? -999;
        case 'atrPct':
          return r.tech?.atrPct ?? -1;
        case 'adx14':
          return r.tech?.adx14 ?? r.stock.swingAdx14 ?? -1;
        case 'maScore':
          return r.tech?.maScore ?? -999;
        case 'oscScore':
          return r.tech?.oscScore ?? -999;
        case 'techScore':
          return r.tech?.techScore ?? -999;
        case 'cprWidthPct':
          return r.tech?.cprWidthPct ?? 999;
        case 'fibRetracementPct':
          return r.tech?.fibRetracementPct ?? 999;
        case 'bbPercentB':
          return r.tech?.bbPercentB ?? -9;
        case 'donchianPosPct':
          return r.tech?.donchianPosPct ?? -1;
        case 'vwapDistPct':
          return r.tech?.vwapDistPct ?? -999;
        case 'supertrendDistPct':
          return r.tech?.supertrendDistPct ?? -999;
        case 'candlestickStrength':
          return r.topCandle ? r.topCandle.strength - r.topCandle.daysAgo * 4 : -1;
        case 'patternConfidence':
          return r.topPattern?.confidence ?? -1;
        case 'gfsPriority':
          return gfsStagePriorityScore(r.gfs);
        case 'dcfUpsidePct':
          return r.dcf?.upsidePct ?? -999;
        case 'piotroskiScore':
          return r.piotroski ?? -1;
        case 'convictionScore':
          return r.conviction?.convictionScore ?? -1;
        case 'threePillarScore':
        default:
          return r.threePillarScore;
      }
    };
    const av = getVal(a);
    const bv = getVal(b);
    if (av === bv) return b.threePillarScore - a.threePillarScore;
    return dir * (av - bv);
  });
}

export function mapInitialModeToPresetId(
  initialMode?: 'SCREENER' | 'STAGE2' | 'PATTERNS' | 'CONVICTION' | 'PULSE' | 'GFS'
): string {
  switch (initialMode) {
    case 'STAGE2':
      return 'STAGE2_BREAKOUTS';
    case 'PATTERNS':
      return 'CHART_PATTERNS';
    case 'CONVICTION':
      return 'CONVICTION_LEADERS';
    case 'GFS':
      return 'GFS_RSI_MWD';
    default:
      return 'ALL_STOCKS';
  }
}
