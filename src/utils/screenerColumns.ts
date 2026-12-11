import { getStockSwingRvol } from '../../server/engines/vgmEngine';
import type { ScreenerTimeframe, TechnicalScanRecord } from '../types/market';
import { formatInr, formatInrCr, formatSignedPct } from './analytics';
import { getConglomerateProfile } from '../data/conglomerateRegistry';
import {
  formatPiotroskiScore,
  getDisplaySector,
  getStockGroup,
  getStockIndustry,
} from './stockDisplay';
import {
  SCREENER_TIMEFRAMES,
  type CrossPillarFieldKey,
  type CrossPillarRule,
  type EvaluatedScreenerRow,
  type UnifiedColumnSetId,
  type UnifiedSortKey,
} from './unifiedScreenerEngine';

export type ScreenerColumnCategory =
  | 'CORE'
  | 'FUNDAMENTAL'
  | 'TECHNICAL'
  | 'PATTERNS'
  | 'GFS'
  | 'INTELLIGENCE';

export type ScreenerColumnId =
  // Core
  | 'change1dPct'
  | 'change5dPct'
  | 'change1mPct'
  | 'change3mPct'
  | 'sector'
  | 'threePillarScore'
  // Fundamental
  | 'marketCapCr'
  | 'fwdPe'
  | 'trailingPe'
  | 'pbRatio'
  | 'evEbitda'
  | 'roePct'
  | 'rocePct'
  | 'opmPct'
  | 'patCagr3yPct'
  | 'epsGrowthPct'
  | 'revGrowthPct'
  | 'dividendYieldPct'
  | 'deliveryPct'
  | 'promoterHoldingPct'
  | 'bfsiNimPct'
  | 'bfsiGnpaPct'
  | 'bfsiCasaPct'
  // Technical & Candlesticks
  | 'stageRs'
  | 'techRating'
  | 'maScore'
  | 'oscScore'
  | 'rsi14'
  | 'stochK'
  | 'cci20'
  | 'williamsR'
  | 'mfi14'
  | 'cmf20'
  | 'roc12'
  | 'atrPct'
  | 'adx14'
  | 'emaStack'
  | 'supertrendDir'
  | 'supertrendDistPct'
  | 'macdState'
  | 'ichimokuCloud'
  | 'aboveVwap20'
  | 'vwapDistPct'
  | 'diBias'
  | 'obvTrend'
  | 'cprPosition'
  | 'cprWidthPct'
  | 'fibRetracementPct'
  | 'bbSqueezePct'
  | 'bbPercentB'
  | 'ttmSqueezeOn'
  | 'isNr7'
  | 'rsiDivergence'
  | 'donchian20Breakout'
  | 'donchianPosPct'
  | 'crossoverEvent'
  | 'rvol20d'
  | 'pctFrom52wHigh'
  | 'above200Dma'
  | 'topCandle'
  | 'candleBias'
  | 'candleStrength'
  | 'candleTriggerStop'
  // Chart Patterns
  | 'patternName'
  | 'patternStatus'
  | 'patternConfidence'
  | 'patternPivotTarget'
  | 'patternStopRr'
  | 'patternFormed'
  // GFS M/W/D
  | 'gfsStage'
  | 'gfsRsiM'
  | 'gfsRsiW'
  | 'gfsRsiD'
  | 'gfsLevels'
  | 'gfsStats'
  // Proprietary Intelligence
  | 'vgmScoreGrade'
  | 'vScore'
  | 'gScore'
  | 'mScore'
  | 'vMinusM'
  | 'dcfFairUpside'
  | 'valuationBandRegime'
  | 'piotroskiScore'
  | 'beneishZone'
  | 'altmanZone'
  | 'forensicFlags'
  | 'promoterPledgePct'
  | 'convictionScore'
  | 'sectorRrg';

/** Either plain ScreenerColumnId (1D/static) or `${ScreenerColumnId}@${ScreenerTimeframe}` e.g. `rsi14@1W` */
export type ScreenerColKey = string;

export interface ScreenerColumnDef {
  id: ScreenerColumnId;
  label: string;
  shortLabel: string;
  category: ScreenerColumnCategory;
  align: 'left' | 'right';
  sortKey?: UnifiedSortKey;
  requiresTechScan?: boolean;
  requiresGfsScan?: boolean;
  supportsTimeframe?: boolean;
  ruleFields?: CrossPillarFieldKey[];
  description?: string;
}

export const SCREENER_COLUMN_CATALOG: ScreenerColumnDef[] = [
  // CORE
  {
    id: 'change1dPct',
    label: '1-Day Change %',
    shortLabel: '1D %',
    category: 'CORE',
    align: 'right',
    sortKey: 'change1dPct',
    ruleFields: ['change1dPct'],
  },
  {
    id: 'change5dPct',
    label: '5-Day Change %',
    shortLabel: '5D %',
    category: 'CORE',
    align: 'right',
    ruleFields: ['change5dPct'],
  },
  {
    id: 'change1mPct',
    label: '1-Month Change %',
    shortLabel: '1M %',
    category: 'CORE',
    align: 'right',
    sortKey: 'change1mPct',
    ruleFields: ['change1mPct'],
  },
  {
    id: 'change3mPct',
    label: '3-Month Change %',
    shortLabel: '3M %',
    category: 'CORE',
    align: 'right',
    sortKey: 'change3mPct',
  },
  {
    id: 'sector',
    label: 'Sector & Industry',
    shortLabel: 'Sector',
    category: 'CORE',
    align: 'left',
  },
  {
    id: 'threePillarScore',
    label: '3-Pillar Confluence Score',
    shortLabel: '3P Score',
    category: 'CORE',
    align: 'right',
    sortKey: 'threePillarScore',
  },

  // FUNDAMENTAL
  {
    id: 'marketCapCr',
    label: 'Market Cap (Cr)',
    shortLabel: 'MCap',
    category: 'FUNDAMENTAL',
    align: 'right',
    sortKey: 'marketCapCr',
    ruleFields: ['marketCapCr'],
  },
  {
    id: 'fwdPe',
    label: 'Forward P/E',
    shortLabel: 'Fwd P/E',
    category: 'FUNDAMENTAL',
    align: 'right',
    sortKey: 'fwdPe',
    ruleFields: ['fwdPe'],
  },
  {
    id: 'trailingPe',
    label: 'Trailing TTM P/E',
    shortLabel: 'TTM P/E',
    category: 'FUNDAMENTAL',
    align: 'right',
    ruleFields: ['trailingPe'],
  },
  {
    id: 'pbRatio',
    label: 'Price / Book (or P/ABV)',
    shortLabel: 'P/B',
    category: 'FUNDAMENTAL',
    align: 'right',
    ruleFields: ['pbRatio'],
  },
  {
    id: 'evEbitda',
    label: 'EV / EBITDA (or P/ABV)',
    shortLabel: 'EV/EBITDA',
    category: 'FUNDAMENTAL',
    align: 'right',
    sortKey: 'evEbitda',
    ruleFields: ['evEbitda'],
  },
  {
    id: 'roePct',
    label: 'Return on Equity (ROE %)',
    shortLabel: 'ROE%',
    category: 'FUNDAMENTAL',
    align: 'right',
    sortKey: 'roePct',
    ruleFields: ['roePct'],
  },
  {
    id: 'rocePct',
    label: 'Return on Capital (ROCE %)',
    shortLabel: 'ROCE%',
    category: 'FUNDAMENTAL',
    align: 'right',
    sortKey: 'rocePct',
    ruleFields: ['rocePct'],
  },
  {
    id: 'opmPct',
    label: 'Operating Margin (OPM %)',
    shortLabel: 'OPM%',
    category: 'FUNDAMENTAL',
    align: 'right',
    ruleFields: ['opmPct'],
  },
  {
    id: 'patCagr3yPct',
    label: '3-Year PAT CAGR %',
    shortLabel: 'PAT 3Y%',
    category: 'FUNDAMENTAL',
    align: 'right',
    sortKey: 'patCagr3yPct',
    ruleFields: ['patCagr3yPct'],
  },
  {
    id: 'epsGrowthPct',
    label: 'EPS YoY Growth %',
    shortLabel: 'EPS Gr%',
    category: 'FUNDAMENTAL',
    align: 'right',
    ruleFields: ['epsGrowthPct'],
  },
  {
    id: 'revGrowthPct',
    label: 'Revenue YoY Growth %',
    shortLabel: 'Rev Gr%',
    category: 'FUNDAMENTAL',
    align: 'right',
    ruleFields: ['revGrowthPct', 'revenueCagr3yPct'],
  },
  {
    id: 'dividendYieldPct',
    label: 'Dividend Yield %',
    shortLabel: 'Div Yld%',
    category: 'FUNDAMENTAL',
    align: 'right',
    ruleFields: ['dividendYieldPct'],
  },
  {
    id: 'deliveryPct',
    label: 'NSE Delivery %',
    shortLabel: 'Deliv%',
    category: 'FUNDAMENTAL',
    align: 'right',
    sortKey: 'deliveryPct',
    ruleFields: ['deliveryPct'],
  },
  {
    id: 'promoterHoldingPct',
    label: 'Promoter Holding %',
    shortLabel: 'Promoter%',
    category: 'FUNDAMENTAL',
    align: 'right',
    ruleFields: ['promoterHoldingPct'],
  },
  {
    id: 'bfsiNimPct',
    label: 'Bank/NBFC NIM %',
    shortLabel: 'NIM%',
    category: 'FUNDAMENTAL',
    align: 'right',
    ruleFields: ['bfsiNimPct'],
  },
  {
    id: 'bfsiGnpaPct',
    label: 'Bank/NBFC Gross NPA %',
    shortLabel: 'GNPA%',
    category: 'FUNDAMENTAL',
    align: 'right',
    ruleFields: ['bfsiGnpaPct'],
  },
  {
    id: 'bfsiCasaPct',
    label: 'Bank CASA Ratio %',
    shortLabel: 'CASA%',
    category: 'FUNDAMENTAL',
    align: 'right',
    ruleFields: ['bfsiCasaPct'],
  },

  // TECHNICAL & CANDLESTICKS
  {
    id: 'stageRs',
    label: 'Weinstein Stage & RS Rating',
    shortLabel: 'Stage · RS',
    category: 'TECHNICAL',
    align: 'left',
    sortKey: 'rsRating',
    ruleFields: ['stage', 'rsRating', 'breakoutStatus'],
  },
  {
    id: 'techRating',
    label: 'Technical Composite Rating',
    shortLabel: 'TV Rating',
    category: 'TECHNICAL',
    align: 'left',
    sortKey: 'techScore',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['techRating'],
  },
  {
    id: 'maScore',
    label: 'Moving Averages Score (-100..+100)',
    shortLabel: 'MA Score',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'maScore',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['maScore'],
  },
  {
    id: 'oscScore',
    label: 'Oscillators Composite Score (-100..+100)',
    shortLabel: 'Osc Score',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'oscScore',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['oscScore'],
  },
  {
    id: 'rsi14',
    label: 'RSI (14) Wilder',
    shortLabel: 'RSI 14',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'rsi14',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['rsi14'],
  },
  {
    id: 'stochK',
    label: 'Stochastic %K / %D (14,3,3)',
    shortLabel: 'Stoch %K',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'stochK',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['stochK'],
  },
  {
    id: 'cci20',
    label: 'Commodity Channel Index CCI (20)',
    shortLabel: 'CCI 20',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'cci20',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['cci20'],
  },
  {
    id: 'williamsR',
    label: 'Williams %R (14)',
    shortLabel: 'Will %R',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'williamsR',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['williamsR'],
  },
  {
    id: 'mfi14',
    label: 'Money Flow Index MFI (14)',
    shortLabel: 'MFI 14',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'mfi14',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['mfi14'],
  },
  {
    id: 'cmf20',
    label: 'Chaikin Money Flow CMF (20)',
    shortLabel: 'CMF 20',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'cmf20',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['cmf20'],
  },
  {
    id: 'roc12',
    label: 'Rate of Change ROC (12)',
    shortLabel: 'ROC 12',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'roc12',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['roc12'],
  },
  {
    id: 'atrPct',
    label: 'ATR (14) Volatility %',
    shortLabel: 'ATR %',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'atrPct',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['atrPct'],
  },
  {
    id: 'adx14',
    label: 'Trend Strength ADX (14)',
    shortLabel: 'ADX 14',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'adx14',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['adx14'],
  },
  {
    id: 'emaStack',
    label: 'EMA Stack (20/50/200)',
    shortLabel: 'EMA Stack',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['emaStack'],
  },
  {
    id: 'supertrendDir',
    label: 'Supertrend (10,3)',
    shortLabel: 'Supertrend',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['supertrendDir'],
  },
  {
    id: 'supertrendDistPct',
    label: 'Supertrend Cushion Distance %',
    shortLabel: 'ST Dist%',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'supertrendDistPct',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['supertrendDistPct'],
  },
  {
    id: 'macdState',
    label: 'MACD State (12,26,9)',
    shortLabel: 'MACD',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['macdState'],
  },
  {
    id: 'ichimokuCloud',
    label: 'Ichimoku Cloud (9,26,52)',
    shortLabel: 'Ichimoku',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['ichimokuCloud'],
  },
  {
    id: 'aboveVwap20',
    label: 'VWAP (20-Bar) Position',
    shortLabel: 'VWAP',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['aboveVwap20'],
  },
  {
    id: 'vwapDistPct',
    label: 'VWAP Distance %',
    shortLabel: 'VWAP Dist%',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'vwapDistPct',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['vwapDistPct'],
  },
  {
    id: 'diBias',
    label: 'Directional Index (+DI vs -DI)',
    shortLabel: '+DI/-DI',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['diBias'],
  },
  {
    id: 'obvTrend',
    label: 'On-Balance Volume (OBV) Trend',
    shortLabel: 'OBV',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['obvTrend'],
  },
  {
    id: 'cprPosition',
    label: 'CPR Pivot Position (TC / CPR / BC)',
    shortLabel: 'CPR Zone',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['cprPosition'],
  },
  {
    id: 'cprWidthPct',
    label: 'CPR Width % (Narrow Coil)',
    shortLabel: 'CPR W%',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'cprWidthPct',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['cprWidthPct'],
  },
  {
    id: 'fibRetracementPct',
    label: 'Fibonacci Retracement (60-Bar)',
    shortLabel: 'Fib Retr%',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'fibRetracementPct',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['fibRetracementPct', 'fibZone'],
  },
  {
    id: 'bbSqueezePct',
    label: 'Bollinger Squeeze Percentile',
    shortLabel: 'BB Sqz',
    category: 'TECHNICAL',
    align: 'right',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['bbSqueezePct'],
  },
  {
    id: 'bbPercentB',
    label: 'Bollinger %B (20,2)',
    shortLabel: 'BB %B',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'bbPercentB',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['bbPercentB'],
  },
  {
    id: 'ttmSqueezeOn',
    label: 'TTM Squeeze (BB inside Keltner)',
    shortLabel: 'Squeeze',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['ttmSqueezeOn'],
  },
  {
    id: 'isNr7',
    label: 'NR7 Narrow Range Coil',
    shortLabel: 'NR7',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['isNr7'],
  },
  {
    id: 'rsiDivergence',
    label: 'RSI (14) Divergence',
    shortLabel: 'RSI Div',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['rsiDivergence'],
  },
  {
    id: 'donchian20Breakout',
    label: 'Donchian 20-Bar Breakout',
    shortLabel: 'Donchian',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['donchian20Breakout'],
  },
  {
    id: 'donchianPosPct',
    label: 'Donchian Channel Position %',
    shortLabel: 'Donch%',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'donchianPosPct',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['donchianPosPct'],
  },
  {
    id: 'crossoverEvent',
    label: 'Fresh MA / MACD / CPR / OBV Cross',
    shortLabel: 'Crossovers',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['crossoverEvent'],
  },
  {
    id: 'rvol20d',
    label: '20-Bar Relative Volume (RVol)',
    shortLabel: 'RVol',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'rvol20d',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['rvol20d'],
  },
  {
    id: 'pctFrom52wHigh',
    label: 'Distance Below Period High',
    shortLabel: 'From High',
    category: 'TECHNICAL',
    align: 'right',
    supportsTimeframe: true,
    ruleFields: ['pctFrom52wHigh'],
  },
  {
    id: 'above200Dma',
    label: 'Above 200-DMA Status',
    shortLabel: '>200D',
    category: 'TECHNICAL',
    align: 'left',
    ruleFields: ['above200Dma', 'above50Dma'],
  },
  {
    id: 'topCandle',
    label: 'Latest Candlestick Pattern',
    shortLabel: 'Candlestick',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['candlestickPattern'],
  },
  {
    id: 'candleBias',
    label: 'Candlestick Bias & Age',
    shortLabel: 'Candle Bias',
    category: 'TECHNICAL',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    id: 'candleStrength',
    label: 'Candlestick Strength %',
    shortLabel: 'Candle Str',
    category: 'TECHNICAL',
    align: 'right',
    sortKey: 'candlestickStrength',
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    id: 'candleTriggerStop',
    label: 'Candle Trigger / Stop Price',
    shortLabel: 'Trig / SL',
    category: 'TECHNICAL',
    align: 'right',
    requiresTechScan: true,
    supportsTimeframe: true,
  },

  // CHART PATTERNS
  {
    id: 'patternName',
    label: 'Structural Chart Pattern',
    shortLabel: 'Chart Pattern',
    category: 'PATTERNS',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
    ruleFields: ['chartPattern'],
  },
  {
    id: 'patternStatus',
    label: 'Pattern Status (Live / Forming)',
    shortLabel: 'Pat Status',
    category: 'PATTERNS',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    id: 'patternConfidence',
    label: 'Pattern Confidence %',
    shortLabel: 'Pat Conf',
    category: 'PATTERNS',
    align: 'right',
    sortKey: 'patternConfidence',
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    id: 'patternPivotTarget',
    label: 'Pattern Pivot · Target',
    shortLabel: 'Pivot · Tgt',
    category: 'PATTERNS',
    align: 'right',
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    id: 'patternStopRr',
    label: 'Pattern Stop · R:R',
    shortLabel: 'SL · R:R',
    category: 'PATTERNS',
    align: 'right',
    requiresTechScan: true,
    supportsTimeframe: true,
  },
  {
    id: 'patternFormed',
    label: 'Pattern Age',
    shortLabel: 'Formed',
    category: 'PATTERNS',
    align: 'left',
    requiresTechScan: true,
    supportsTimeframe: true,
  },

  // GFS M/W/D
  {
    id: 'gfsStage',
    label: 'GFS Multi-Timeframe Setup Stage',
    shortLabel: 'GFS Setup',
    category: 'GFS',
    align: 'left',
    sortKey: 'gfsPriority',
    requiresGfsScan: true,
    ruleFields: ['gfsStage'],
  },
  {
    id: 'gfsRsiM',
    label: 'GFS Monthly RSI',
    shortLabel: 'M-RSI',
    category: 'GFS',
    align: 'right',
    requiresGfsScan: true,
    ruleFields: ['gfsRsiM'],
  },
  {
    id: 'gfsRsiW',
    label: 'GFS Weekly RSI',
    shortLabel: 'W-RSI',
    category: 'GFS',
    align: 'right',
    requiresGfsScan: true,
    ruleFields: ['gfsRsiW'],
  },
  {
    id: 'gfsRsiD',
    label: 'GFS Daily RSI',
    shortLabel: 'D-RSI',
    category: 'GFS',
    align: 'right',
    requiresGfsScan: true,
    ruleFields: ['gfsRsiD'],
  },
  {
    id: 'gfsLevels',
    label: 'GFS Entry / SL / Target 1',
    shortLabel: 'E / SL / T1',
    category: 'GFS',
    align: 'right',
    requiresGfsScan: true,
  },
  {
    id: 'gfsStats',
    label: 'GFS Win% & Historical R',
    shortLabel: 'Win% · R',
    category: 'GFS',
    align: 'right',
    requiresGfsScan: true,
  },

  // PROPRIETARY INTELLIGENCE
  {
    id: 'vgmScoreGrade',
    label: 'V/G/M Breakdown & Grade',
    shortLabel: 'VGM',
    category: 'INTELLIGENCE',
    align: 'right',
    sortKey: 'weightedVgm',
    ruleFields: ['vgmGrade'],
  },
  {
    id: 'vScore',
    label: 'Value Percentile (V)',
    shortLabel: 'V-Score',
    category: 'INTELLIGENCE',
    align: 'right',
    sortKey: 'vScore',
    ruleFields: ['vScore'],
  },
  {
    id: 'gScore',
    label: 'Growth Percentile (G)',
    shortLabel: 'G-Score',
    category: 'INTELLIGENCE',
    align: 'right',
    sortKey: 'gScore',
    ruleFields: ['gScore'],
  },
  {
    id: 'mScore',
    label: 'Momentum Percentile (M)',
    shortLabel: 'M-Score',
    category: 'INTELLIGENCE',
    align: 'right',
    sortKey: 'mScore',
    ruleFields: ['mScore'],
  },
  {
    id: 'vMinusM',
    label: 'Value minus Momentum (V−M)',
    shortLabel: 'V−M',
    category: 'INTELLIGENCE',
    align: 'right',
    ruleFields: ['vMinusM'],
  },
  {
    id: 'dcfFairUpside',
    label: 'Blended DCF Fair Value & Upside',
    shortLabel: 'DCF Fair',
    category: 'INTELLIGENCE',
    align: 'right',
    sortKey: 'dcfUpsidePct',
    ruleFields: ['dcfUpsidePct'],
  },
  {
    id: 'valuationBandRegime',
    label: '5-Year Valuation Band Regime',
    shortLabel: '5Y Band',
    category: 'INTELLIGENCE',
    align: 'left',
    ruleFields: ['valuationBandRegime'],
  },
  {
    id: 'piotroskiScore',
    label: 'Piotroski F-Score (0–9)',
    shortLabel: 'F-Score',
    category: 'INTELLIGENCE',
    align: 'right',
    sortKey: 'piotroskiScore',
    ruleFields: ['piotroskiScore'],
  },
  {
    id: 'beneishZone',
    label: 'Beneish M-Score Accounting Zone',
    shortLabel: 'Beneish',
    category: 'INTELLIGENCE',
    align: 'left',
    ruleFields: ['beneishZone'],
  },
  {
    id: 'altmanZone',
    label: 'Altman Z-Score Solvency Zone',
    shortLabel: 'Altman Z',
    category: 'INTELLIGENCE',
    align: 'left',
    ruleFields: ['altmanZone'],
  },
  {
    id: 'forensicFlags',
    label: 'Forensic Red Flags / Clean',
    shortLabel: 'Forensics',
    category: 'INTELLIGENCE',
    align: 'right',
    ruleFields: ['hasForensicFlags'],
  },
  {
    id: 'promoterPledgePct',
    label: 'Promoter Pledge %',
    shortLabel: 'Pledge%',
    category: 'INTELLIGENCE',
    align: 'right',
    ruleFields: ['promoterPledgePct'],
  },
  {
    id: 'convictionScore',
    label: 'Conviction Leaderboard Score',
    shortLabel: 'Conviction',
    category: 'INTELLIGENCE',
    align: 'right',
    sortKey: 'convictionScore',
    ruleFields: ['convictionScore', 'convictionTier'],
  },
  {
    id: 'sectorRrg',
    label: 'Sector Rotation RRG Quadrant',
    shortLabel: 'Sector RRG',
    category: 'INTELLIGENCE',
    align: 'left',
    ruleFields: ['sectorRrgQuadrant'],
  },
];

export const COLUMN_DEF_BY_ID: Record<ScreenerColumnId, ScreenerColumnDef> =
  Object.fromEntries(SCREENER_COLUMN_CATALOG.map((c) => [c.id, c])) as Record<
    ScreenerColumnId,
    ScreenerColumnDef
  >;

export const COLUMN_SET_DEFAULTS: Record<UnifiedColumnSetId, ScreenerColumnId[]> = {
  OVERVIEW: [
    'change1dPct',
    'sector',
    'threePillarScore',
    'vgmScoreGrade',
    'stageRs',
    'fwdPe',
    'roePct',
    'topCandle',
  ],
  THREE_PILLAR: [
    'change1dPct',
    'threePillarScore',
    'fwdPe',
    'rocePct',
    'stageRs',
    'rsi14',
    'vgmScoreGrade',
    'dcfFairUpside',
    'piotroskiScore',
    'sectorRrg',
  ],
  FUNDAMENTAL: [
    'change1dPct',
    'marketCapCr',
    'fwdPe',
    'evEbitda',
    'roePct',
    'rocePct',
    'patCagr3yPct',
    'deliveryPct',
  ],
  TECHNICAL: [
    'change1dPct',
    'stageRs',
    'rsi14',
    'macdState',
    'supertrendDir',
    'cprPosition',
    'fibRetracementPct',
    'obvTrend',
    'adx14',
    'rvol20d',
  ],
  CANDLESTICKS: [
    'change1dPct',
    'topCandle',
    'candleBias',
    'candleStrength',
    'candleTriggerStop',
    'rvol20d',
    'stageRs',
  ],
  PATTERNS: [
    'change1dPct',
    'patternName',
    'patternStatus',
    'patternConfidence',
    'patternPivotTarget',
    'patternStopRr',
    'patternFormed',
  ],
  GFS: [
    'change1dPct',
    'gfsStage',
    'gfsRsiM',
    'gfsRsiW',
    'gfsRsiD',
    'gfsLevels',
    'gfsStats',
  ],
  INTELLIGENCE: [
    'change1dPct',
    'vgmScoreGrade',
    'dcfFairUpside',
    'forensicFlags',
    'convictionScore',
    'sectorRrg',
  ],
};

export const SIGNATURE_COLUMN_BY_SET: Record<UnifiedColumnSetId, ScreenerColumnId[]> = {
  OVERVIEW: ['change1dPct', 'threePillarScore'],
  THREE_PILLAR: ['threePillarScore'],
  FUNDAMENTAL: ['fwdPe'],
  TECHNICAL: ['rsi14'],
  CANDLESTICKS: ['topCandle'],
  PATTERNS: ['patternName'],
  GFS: ['gfsStage', 'gfsRsiD'],
  INTELLIGENCE: ['dcfFairUpside'],
};

export function makeScreenerColKey(
  colId: ScreenerColumnId,
  tf: ScreenerTimeframe = '1D'
): ScreenerColKey {
  const def = COLUMN_DEF_BY_ID[colId];
  if (!def?.supportsTimeframe || tf === '1D') return colId;
  return `${colId}@${tf}`;
}

export function parseScreenerColKey(key: ScreenerColKey): {
  colId: ScreenerColumnId;
  tf: ScreenerTimeframe;
} {
  const at = key.indexOf('@');
  if (at === -1) return { colId: key as ScreenerColumnId, tf: '1D' };
  const colId = key.slice(0, at) as ScreenerColumnId;
  const rawTf = key.slice(at + 1) as ScreenerTimeframe;
  const tf = SCREENER_TIMEFRAMES.includes(rawTf) ? rawTf : '1D';
  return { colId, tf };
}

export function formatScreenerColHeader(key: ScreenerColKey): {
  title: string;
  tfBadge: ScreenerTimeframe | null;
} {
  const { colId, tf } = parseScreenerColKey(key);
  const def = COLUMN_DEF_BY_ID[colId];
  return {
    title: def?.shortLabel ?? colId,
    tfBadge: def?.supportsTimeframe && tf !== '1D' ? tf : null,
  };
}

export function mapRulesToColumnIds(
  rules: CrossPillarRule[],
  fallbackSet: UnifiedColumnSetId
): ScreenerColKey[] {
  const cols: ScreenerColKey[] = [];
  for (const r of rules) {
    const match = SCREENER_COLUMN_CATALOG.find((c) => c.ruleFields?.includes(r.field));
    if (match) {
      const colKey = makeScreenerColKey(match.id, r.timeframe ?? '1D');
      if (!cols.includes(colKey)) {
        cols.push(colKey);
      }
    }
  }
  if (cols.length === 0) {
    return [...SIGNATURE_COLUMN_BY_SET[fallbackSet]];
  }
  return cols;
}

export interface ScreenerCellDisplay {
  primary: string;
  secondary?: string;
  toneClass?: string;
}

function toneScore(val: number | null): string {
  if (val === null) return 'text-nv-ink-subtle';
  if (val >= 75) return 'text-nv-positive';
  if (val >= 55) return 'text-nv-ink';
  if (val >= 40) return 'text-nv-ink-muted';
  return 'text-nv-negative';
}

export function getScreenerCellDisplay(
  colKey: ScreenerColKey,
  row: EvaluatedScreenerRow,
  techByTimeframe?: Partial<Record<ScreenerTimeframe, Record<string, TechnicalScanRecord>>>
): ScreenerCellDisplay {
  const { colId, tf } = parseScreenerColKey(colKey);
  const s = row.stock;
  const sym = s.ticker.toUpperCase();
  const bfsi = s.forensicProfile?.bfsiMetrics;
  const flags = s.forensicProfile?.activeRedFlags ?? [];

  const tech = techByTimeframe?.[tf]?.[sym] ?? (tf === '1D' ? row.tech : null);
  const colCandles = tech?.candlestickPatterns ?? [];
  const colTopCandle = colCandles[0] ?? (tf === '1D' ? row.topCandle : null);
  const colCandleCount = colCandles.length || (tf === '1D' ? row.candleCount : 0);
  const colPatterns = tech?.structuralPatterns ?? [];
  const colTopPattern = colPatterns[0] ?? (tf === '1D' ? row.topPattern : null);
  const pendingTf = tf === '1D' ? '—' : `Scan ${tf}`;

  switch (colId) {
    case 'change1dPct':
      return {
        primary: formatSignedPct(s.change1dPct),
        toneClass: `font-semibold ${s.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`,
      };
    case 'change5dPct':
      return {
        primary: s.change5dPct != null ? formatSignedPct(s.change5dPct) : '—',
        toneClass:
          s.change5dPct != null
            ? s.change5dPct >= 0
              ? 'text-nv-positive'
              : 'text-nv-negative'
            : 'text-nv-ink-subtle',
      };
    case 'change1mPct':
      return {
        primary: formatSignedPct(s.change1mPct),
        toneClass: s.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative',
      };
    case 'change3mPct':
      return {
        primary: formatSignedPct(s.change3mPct),
        toneClass: s.change3mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative',
      };
    case 'sector': {
      const grp = getStockGroup(s);
      const ind = getStockIndustry(s);
      const sec = [grp, ind].filter(Boolean).join(' › ');
      return {
        primary: getDisplaySector(s),
        secondary: sec || undefined,
        toneClass: 'text-nv-ink-2',
      };
    }
    case 'threePillarScore':
      return {
        primary: `${row.threePillarScore}`,
        secondary: `F${row.fundamentalScore} T${row.technicalScore} I${row.intelligenceScore}`,
        toneClass: 'font-bold text-nv-accent',
      };
    case 'marketCapCr':
      return { primary: formatInrCr(s.marketCapCr), toneClass: 'text-nv-ink-2' };
    case 'fwdPe':
      return {
        primary: s.fwdPe > 0 ? `${s.fwdPe.toFixed(1)}x` : '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'trailingPe':
      return {
        primary: s.trailingPe > 0 ? `${s.trailingPe.toFixed(1)}x` : '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'pbRatio':
      return {
        primary: bfsi?.pAbv
          ? `${bfsi.pAbv.toFixed(2)}x ABV`
          : s.pbRatio > 0
          ? `${s.pbRatio.toFixed(2)}x`
          : '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'evEbitda':
      return {
        primary:
          s.evEbitda > 0
            ? `${s.evEbitda.toFixed(1)}x`
            : bfsi?.pAbv
            ? `${bfsi.pAbv.toFixed(2)}x ABV`
            : s.pbRatio > 0
            ? `${s.pbRatio.toFixed(2)}x P/B`
            : '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'roePct':
      return {
        primary: s.roePct !== 0 ? `${s.roePct.toFixed(1)}%` : '—',
        toneClass: s.roePct >= 16 ? 'text-nv-positive' : 'text-nv-ink-2',
      };
    case 'rocePct':
      return {
        primary: s.rocePct !== 0 ? `${s.rocePct.toFixed(1)}%` : '—',
        toneClass: s.rocePct >= 18 ? 'text-nv-positive' : 'text-nv-ink-2',
      };
    case 'opmPct':
      return {
        primary: s.opmPct !== 0 ? `${s.opmPct.toFixed(1)}%` : '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'patCagr3yPct': {
      const v = s.patCagr3yPct !== 0 ? s.patCagr3yPct : s.epsGrowthPct;
      return {
        primary: formatSignedPct(v, 1),
        toneClass: v >= 15 ? 'text-nv-positive' : v < 0 ? 'text-nv-negative' : 'text-nv-ink-2',
      };
    }
    case 'epsGrowthPct':
      return {
        primary: formatSignedPct(s.epsGrowthPct, 1),
        toneClass: s.epsGrowthPct >= 15 ? 'text-nv-positive' : 'text-nv-ink-2',
      };
    case 'revGrowthPct':
      return {
        primary: formatSignedPct(s.revGrowthPct, 1),
        toneClass: 'text-nv-ink-2',
      };
    case 'dividendYieldPct':
      return {
        primary: `${s.dividendYieldPct.toFixed(2)}%`,
        toneClass: 'text-nv-ink-2',
      };
    case 'deliveryPct':
      return {
        primary: `${s.deliveryPct.toFixed(1)}%`,
        toneClass: 'text-nv-accent',
      };
    case 'promoterHoldingPct':
      return {
        primary: `${s.promoterHoldingPct.toFixed(1)}%`,
        toneClass: 'text-nv-ink-2',
      };
    case 'bfsiNimPct':
      return {
        primary: bfsi ? `${bfsi.nimPct.toFixed(2)}%` : '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'bfsiGnpaPct':
      return {
        primary: bfsi ? `${bfsi.gnpaPct.toFixed(2)}%` : '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'bfsiCasaPct':
      return {
        primary: bfsi?.casaRatioPct != null ? `${bfsi.casaRatioPct.toFixed(1)}%` : '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'stageRs':
      return {
        primary: row.stage ? `${row.stage.stageShortBadge} · RS ${row.stage.rsRating}` : '—',
        toneClass:
          row.stage?.stage === 'STAGE_2'
            ? 'text-nv-positive font-semibold'
            : row.stage?.stage === 'STAGE_4'
            ? 'text-nv-negative'
            : 'text-nv-info',
      };
    case 'techRating':
      return {
        primary: tech?.techRating ?? (tf === '1D' ? 'Pending scan' : pendingTf),
        toneClass: tech?.techRating.includes('BUY')
          ? 'text-nv-positive font-semibold'
          : tech?.techRating.includes('SELL')
          ? 'text-nv-negative font-semibold'
          : 'text-nv-ink-muted',
      };
    case 'maScore':
      return {
        primary: tech ? `${tech.maScore > 0 ? '+' : ''}${tech.maScore}` : pendingTf,
        toneClass:
          tech && tech.maScore >= 40
            ? 'text-nv-positive font-semibold'
            : tech && tech.maScore <= -40
            ? 'text-nv-negative'
            : 'text-nv-ink-2',
      };
    case 'oscScore':
      return {
        primary: tech ? `${tech.oscScore > 0 ? '+' : ''}${tech.oscScore}` : pendingTf,
        toneClass:
          tech && tech.oscScore >= 30
            ? 'text-nv-positive font-semibold'
            : tech && tech.oscScore <= -30
            ? 'text-nv-negative'
            : 'text-nv-ink-2',
      };
    case 'rsi14': {
      const val =
        tech?.rsi14 ?? (tf === '1D' ? row.gfs?.rsiD ?? s.swingRsi14 : null) ?? null;
      return {
        primary: val != null ? val.toFixed(1) : pendingTf,
        toneClass:
          val != null
            ? val >= 65
              ? 'text-nv-positive font-semibold'
              : val <= 38
              ? 'text-nv-accent font-semibold'
              : 'text-nv-ink-2'
            : 'text-nv-ink-subtle',
      };
    }
    case 'stochK': {
      const k = tech?.stochK ?? null;
      const d = tech?.stochD ?? null;
      return {
        primary: k != null ? k.toFixed(1) : pendingTf,
        secondary: d != null ? `%D ${d.toFixed(1)}` : undefined,
        toneClass:
          k != null
            ? k <= 25
              ? 'text-nv-accent font-semibold'
              : k >= 80
              ? 'text-nv-positive'
              : 'text-nv-ink-2'
            : 'text-nv-ink-subtle',
      };
    }
    case 'cci20': {
      const cci = tech?.cci20 ?? null;
      return {
        primary: cci != null ? cci.toFixed(0) : pendingTf,
        toneClass:
          cci != null
            ? cci >= 100
              ? 'text-nv-positive font-semibold'
              : cci <= -100
              ? 'text-nv-negative font-semibold'
              : 'text-nv-ink-2'
            : 'text-nv-ink-subtle',
      };
    }
    case 'williamsR': {
      const wr = tech?.williamsR ?? null;
      return {
        primary: wr != null ? wr.toFixed(1) : pendingTf,
        toneClass:
          wr != null
            ? wr <= -80
              ? 'text-nv-accent font-semibold'
              : wr >= -20
              ? 'text-nv-positive'
              : 'text-nv-ink-2'
            : 'text-nv-ink-subtle',
      };
    }
    case 'mfi14': {
      const mfi = tech?.mfi14 ?? null;
      return {
        primary: mfi != null ? mfi.toFixed(1) : pendingTf,
        toneClass:
          mfi != null
            ? mfi >= 65
              ? 'text-nv-positive'
              : mfi <= 25
              ? 'text-nv-accent'
              : 'text-nv-ink-2'
            : 'text-nv-ink-subtle',
      };
    }
    case 'cmf20': {
      const cmf = tech?.cmf20 ?? null;
      return {
        primary: cmf != null ? `${cmf >= 0 ? '+' : ''}${cmf.toFixed(2)}` : pendingTf,
        toneClass:
          cmf != null
            ? cmf >= 0.1
              ? 'text-nv-positive font-semibold'
              : cmf <= -0.1
              ? 'text-nv-negative'
              : 'text-nv-ink-2'
            : 'text-nv-ink-subtle',
      };
    }
    case 'roc12': {
      const roc = tech?.roc12 ?? null;
      return {
        primary: roc != null ? formatSignedPct(roc, 1) : pendingTf,
        toneClass:
          roc != null
            ? roc >= 0
              ? 'text-nv-positive'
              : 'text-nv-negative'
            : 'text-nv-ink-subtle',
      };
    }
    case 'atrPct':
      return {
        primary: tech?.atrPct != null ? `${tech.atrPct.toFixed(2)}%` : pendingTf,
        toneClass: 'text-nv-ink-2',
      };
    case 'adx14': {
      const adx = tech?.adx14 ?? (tf === '1D' ? s.swingAdx14 : null) ?? null;
      return {
        primary: adx != null ? adx.toFixed(1) : pendingTf,
        toneClass:
          adx != null && adx >= 25 ? 'text-nv-positive font-semibold' : 'text-nv-ink-2',
      };
    }
    case 'emaStack':
      return {
        primary:
          tech?.emaStack ??
          (tf === '1D' ? (s.above200Dma ? 'ABOVE_200' : 'BELOW_200') : pendingTf),
        toneClass: 'text-nv-ink-muted',
      };
    case 'supertrendDir':
      return {
        primary: tech?.supertrendDir ?? pendingTf,
        secondary:
          tech?.supertrendDistPct != null
            ? `${tech.supertrendDistPct >= 0 ? '+' : ''}${tech.supertrendDistPct.toFixed(1)}%`
            : undefined,
        toneClass:
          tech?.supertrendDir === 'BULLISH'
            ? 'text-nv-positive'
            : tech?.supertrendDir === 'BEARISH'
            ? 'text-nv-negative'
            : 'text-nv-ink-subtle',
      };
    case 'supertrendDistPct': {
      const sd = tech?.supertrendDistPct ?? null;
      return {
        primary: sd != null ? formatSignedPct(sd, 1) : pendingTf,
        toneClass:
          sd != null
            ? sd >= 0
              ? 'text-nv-positive'
              : 'text-nv-negative'
            : 'text-nv-ink-subtle',
      };
    }
    case 'macdState':
      return {
        primary: tech?.macdState ?? pendingTf,
        toneClass:
          tech?.macdState === 'BULL_CROSS' || tech?.macdState === 'ABOVE_ZERO'
            ? 'text-nv-positive'
            : tech?.macdState === 'BEAR_CROSS' || tech?.macdState === 'BELOW_ZERO'
            ? 'text-nv-negative'
            : 'text-nv-ink-muted',
      };
    case 'ichimokuCloud':
      return {
        primary: tech?.ichimokuCloud ?? pendingTf,
        toneClass:
          tech?.ichimokuCloud === 'ABOVE_CLOUD'
            ? 'text-nv-positive'
            : tech?.ichimokuCloud === 'BELOW_CLOUD'
            ? 'text-nv-negative'
            : 'text-nv-ink-muted',
      };
    case 'aboveVwap20':
      return {
        primary: tech ? (tech.aboveVwap20 ? '> VWAP' : '< VWAP') : pendingTf,
        secondary: tech?.vwap20 != null ? formatInr(tech.vwap20) : undefined,
        toneClass: tech
          ? tech.aboveVwap20
            ? 'text-nv-positive'
            : 'text-nv-negative'
          : 'text-nv-ink-subtle',
      };
    case 'vwapDistPct': {
      const vd = tech?.vwapDistPct ?? null;
      return {
        primary: vd != null ? formatSignedPct(vd, 2) : pendingTf,
        toneClass:
          vd != null
            ? vd >= 0
              ? 'text-nv-positive'
              : 'text-nv-negative'
            : 'text-nv-ink-subtle',
      };
    }
    case 'diBias':
      return {
        primary:
          tech?.diBias === 'BULL_DI'
            ? '+DI > -DI'
            : tech?.diBias === 'BEAR_DI'
            ? '-DI > +DI'
            : pendingTf,
        secondary:
          tech?.plusDi14 != null && tech?.minusDi14 != null
            ? `${tech.plusDi14.toFixed(0)}/${tech.minusDi14.toFixed(0)}`
            : undefined,
        toneClass:
          tech?.diBias === 'BULL_DI'
            ? 'text-nv-positive'
            : tech?.diBias === 'BEAR_DI'
            ? 'text-nv-negative'
            : 'text-nv-ink-subtle',
      };
    case 'obvTrend':
      return {
        primary:
          tech?.obvTrend === 'BREAKOUT_HIGH'
            ? 'OBV Break'
            : tech?.obvTrend === 'RISING'
            ? 'OBV Rising'
            : tech?.obvTrend === 'FALLING'
            ? 'OBV Falling'
            : pendingTf,
        toneClass:
          tech?.obvTrend === 'BREAKOUT_HIGH'
            ? 'text-nv-positive font-semibold'
            : tech?.obvTrend === 'RISING'
            ? 'text-nv-positive'
            : tech?.obvTrend === 'FALLING'
            ? 'text-nv-negative'
            : 'text-nv-ink-subtle',
      };
    case 'cprPosition':
      return {
        primary:
          tech?.cprPosition === 'ABOVE_TC'
            ? 'Above TC'
            : tech?.cprPosition === 'INSIDE_CPR'
            ? 'Inside CPR'
            : tech?.cprPosition === 'BELOW_BC'
            ? 'Below BC'
            : pendingTf,
        secondary: tech?.cprWidthPct != null ? `W ${tech.cprWidthPct.toFixed(2)}%` : undefined,
        toneClass:
          tech?.cprPosition === 'ABOVE_TC'
            ? 'text-nv-positive font-semibold'
            : tech?.cprPosition === 'BELOW_BC'
            ? 'text-nv-negative'
            : 'text-nv-accent',
      };
    case 'cprWidthPct': {
      const cw = tech?.cprWidthPct ?? null;
      return {
        primary: cw != null ? `${cw.toFixed(2)}%` : pendingTf,
        secondary: cw != null && cw <= 0.5 ? 'Narrow Coil' : undefined,
        toneClass:
          cw != null && cw <= 0.5 ? 'text-nv-accent font-semibold' : 'text-nv-ink-2',
      };
    }
    case 'fibRetracementPct': {
      const fr = tech?.fibRetracementPct ?? null;
      return {
        primary: fr != null ? `${fr.toFixed(1)}%` : pendingTf,
        secondary:
          tech?.fibZone === 'GOLDEN_POCKET'
            ? 'Golden Pocket'
            : tech?.fibZone === 'SHALLOW_382'
            ? 'Shallow <38.2'
            : tech?.fibZone === 'ABOVE_HIGH'
            ? 'Breakout'
            : undefined,
        toneClass:
          tech?.fibZone === 'GOLDEN_POCKET'
            ? 'text-nv-accent font-semibold'
            : tech?.fibZone === 'ABOVE_HIGH'
            ? 'text-nv-positive font-semibold'
            : 'text-nv-ink-2',
      };
    }
    case 'bbSqueezePct': {
      const sq = tech?.bbSqueezePct ?? (tf === '1D' ? s.swingBbSqueezePct : null) ?? null;
      return {
        primary: sq != null ? `${sq.toFixed(0)}p` : pendingTf,
        toneClass: 'text-nv-ink-2',
      };
    }
    case 'bbPercentB': {
      const pb = tech?.bbPercentB ?? null;
      return {
        primary: pb != null ? pb.toFixed(2) : pendingTf,
        toneClass:
          pb != null && pb >= 0.85
            ? 'text-nv-positive font-semibold'
            : pb != null && pb <= 0.15
            ? 'text-nv-negative'
            : 'text-nv-ink-2',
      };
    }
    case 'ttmSqueezeOn':
      return {
        primary: tech ? (tech.ttmSqueezeOn ? 'Squeeze ON' : 'Released') : pendingTf,
        toneClass: tech?.ttmSqueezeOn ? 'text-nv-accent font-semibold' : 'text-nv-ink-muted',
      };
    case 'isNr7':
      return {
        primary: tech ? (tech.isNr7 ? 'NR7 Coil' : 'Normal') : pendingTf,
        toneClass: tech?.isNr7 ? 'text-nv-accent font-semibold' : 'text-nv-ink-muted',
      };
    case 'rsiDivergence':
      return {
        primary: tech?.rsiDivergence ?? pendingTf,
        toneClass:
          tech?.rsiDivergence === 'BULLISH'
            ? 'text-nv-positive font-semibold'
            : tech?.rsiDivergence === 'BEARISH'
            ? 'text-nv-negative font-semibold'
            : 'text-nv-ink-subtle',
      };
    case 'donchian20Breakout':
      return {
        primary: tech?.donchian20Breakout ?? pendingTf,
        toneClass:
          tech?.donchian20Breakout === 'HIGH_BREAK'
            ? 'text-nv-positive font-semibold'
            : tech?.donchian20Breakout === 'LOW_BREAK'
            ? 'text-nv-negative font-semibold'
            : 'text-nv-ink-subtle',
      };
    case 'donchianPosPct': {
      const dp = tech?.donchianPosPct ?? null;
      return {
        primary: dp != null ? `${dp.toFixed(0)}%` : pendingTf,
        toneClass:
          dp != null && dp >= 85
            ? 'text-nv-positive font-semibold'
            : dp != null && dp <= 15
            ? 'text-nv-negative'
            : 'text-nv-ink-2',
      };
    }
    case 'crossoverEvent': {
      const list = tech?.crossovers ?? [];
      return {
        primary: tech ? list[0] ?? 'None' : pendingTf,
        secondary: list.length > 1 ? `+${list.length - 1} more` : undefined,
        toneClass:
          list[0]?.includes('ABOVE')
            ? 'text-nv-positive font-semibold'
            : list[0]?.includes('BELOW')
            ? 'text-nv-negative font-semibold'
            : 'text-nv-ink-subtle',
      };
    }
    case 'rvol20d': {
      const rv = tech?.volRatio20d ?? (tf === '1D' ? getStockSwingRvol(s) : null) ?? null;
      return {
        primary: rv != null ? `${rv.toFixed(2)}x` : pendingTf,
        toneClass: rv != null && rv >= 1.5 ? 'text-nv-accent font-semibold' : 'text-nv-ink-2',
      };
    }
    case 'pctFrom52wHigh': {
      const dist =
        tech?.pctFrom52wHigh ??
        (tf === '1D' && s.high52w > 0 ? ((s.high52w - s.cmp) / s.high52w) * 100 : null);
      return {
        primary: dist != null ? `-${Math.max(0, dist).toFixed(1)}%` : pendingTf,
        toneClass: 'text-nv-ink-2',
      };
    }
    case 'above200Dma':
      return {
        primary: s.above200Dma ? '> 200D' : '< 200D',
        secondary: s.above50Dma ? '> 50D' : '< 50D',
        toneClass: s.above200Dma ? 'text-nv-positive' : 'text-nv-negative',
      };
    case 'topCandle':
      return {
        primary: colTopCandle
          ? `${colTopCandle.label}${colCandleCount > 1 ? ` (+${colCandleCount - 1})` : ''}`
          : tech
          ? 'No signal'
          : pendingTf,
        toneClass: colTopCandle
          ? colTopCandle.bias === 'BULLISH'
            ? 'text-nv-positive font-semibold'
            : colTopCandle.bias === 'BEARISH'
            ? 'text-nv-negative font-semibold'
            : 'text-nv-accent'
          : 'text-nv-ink-subtle',
      };
    case 'candleBias':
      return {
        primary: colTopCandle
          ? `${colTopCandle.bias} · ${
              colTopCandle.daysAgo === 0 ? 'Latest' : `${colTopCandle.daysAgo}b`
            }`
          : pendingTf,
        toneClass: colTopCandle
          ? colTopCandle.bias === 'BULLISH'
            ? 'text-nv-positive'
            : colTopCandle.bias === 'BEARISH'
            ? 'text-nv-negative'
            : 'text-nv-accent'
          : 'text-nv-ink-subtle',
      };
    case 'candleStrength':
      return {
        primary: colTopCandle ? `${colTopCandle.strength}%` : pendingTf,
        toneClass: 'font-semibold text-nv-ink',
      };
    case 'candleTriggerStop':
      return {
        primary: colTopCandle
          ? `${formatInr(colTopCandle.triggerPrice)} / ${formatInr(colTopCandle.stopPrice)}`
          : pendingTf,
        toneClass: 'text-nv-ink-2',
      };
    case 'patternName':
      return {
        primary: colTopPattern?.label ?? pendingTf,
        toneClass: colTopPattern ? 'font-semibold text-nv-info' : 'text-nv-ink-subtle',
      };
    case 'patternStatus':
      return {
        primary: colTopPattern?.status ?? pendingTf,
        toneClass:
          colTopPattern?.polarity === 'BULLISH'
            ? 'text-nv-positive'
            : colTopPattern
            ? 'text-nv-negative'
            : 'text-nv-ink-subtle',
      };
    case 'patternConfidence':
      return {
        primary: colTopPattern ? `${colTopPattern.confidence}%` : pendingTf,
        toneClass: 'text-nv-ink',
      };
    case 'patternPivotTarget':
      return {
        primary: colTopPattern
          ? `${formatInr(colTopPattern.breakoutPrice)} · ${formatInr(colTopPattern.targetPrice)}`
          : pendingTf,
        toneClass: 'text-nv-ink-2',
      };
    case 'patternStopRr':
      return {
        primary: colTopPattern
          ? `${formatInr(colTopPattern.stopLoss)} · ${colTopPattern.rrRatio.toFixed(1)}x`
          : pendingTf,
        toneClass: 'text-nv-ink-muted',
      };
    case 'patternFormed':
      return {
        primary: colTopPattern ? `${colTopPattern.formedDaysAgo}b ago` : pendingTf,
        toneClass: 'text-nv-ink-subtle',
      };
    case 'gfsStage':
      return {
        primary: row.gfs?.setupStage ?? 'Scan GFS',
        toneClass:
          row.gfs?.trendBias === 'LONG'
            ? 'text-nv-positive font-semibold'
            : row.gfs?.trendBias === 'SHORT'
            ? 'text-nv-negative font-semibold'
            : 'text-nv-ink-muted',
      };
    case 'gfsRsiM':
      return {
        primary: row.gfs?.rsiM != null ? row.gfs.rsiM.toFixed(1) : '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'gfsRsiW':
      return {
        primary: row.gfs?.rsiW != null ? row.gfs.rsiW.toFixed(1) : '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'gfsRsiD':
      return {
        primary: row.gfs?.rsiD != null ? row.gfs.rsiD.toFixed(1) : '—',
        toneClass: 'text-nv-ink font-semibold',
      };
    case 'gfsLevels':
      return {
        primary: row.gfs?.entryLevel
          ? `${formatInr(row.gfs.entryLevel)} / ${
              row.gfs.stopLevel ? formatInr(row.gfs.stopLevel) : '—'
            } / ${row.gfs.t1Level ? formatInr(row.gfs.t1Level) : '—'}`
          : '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'gfsStats':
      return {
        primary: row.gfs?.stats?.all
          ? `${
              row.gfs.stats.all.winRatePct != null
                ? `${row.gfs.stats.all.winRatePct.toFixed(0)}%`
                : '—'
            } · ${row.gfs.stats.all.totalR.toFixed(1)}R`
          : '—',
        toneClass: 'text-nv-ink-muted',
      };
    case 'vgmScoreGrade':
      return {
        primary: `${row.vScore?.toFixed(0) ?? '—'}/${row.gScore?.toFixed(0) ?? '—'}/${
          row.mScore?.toFixed(0) ?? '—'
        }`,
        toneClass: 'text-nv-ink',
      };
    case 'vScore':
      return {
        primary: row.vScore != null ? row.vScore.toFixed(0) : '—',
        toneClass: toneScore(row.vScore),
      };
    case 'gScore':
      return {
        primary: row.gScore != null ? row.gScore.toFixed(0) : '—',
        toneClass: toneScore(row.gScore),
      };
    case 'mScore':
      return {
        primary: row.mScore != null ? row.mScore.toFixed(0) : '—',
        toneClass: toneScore(row.mScore),
      };
    case 'vMinusM': {
      const d =
        row.vScore != null && row.mScore != null ? Math.round(row.vScore - row.mScore) : null;
      return {
        primary: d != null ? `${d >= 0 ? '+' : ''}${d}` : '—',
        toneClass: d != null && d >= 15 ? 'text-nv-positive' : 'text-nv-ink-2',
      };
    }
    case 'dcfFairUpside':
      return {
        primary: row.dcf
          ? `${formatInr(row.dcf.fairValuePerShare)} (${formatSignedPct(row.dcf.upsidePct, 0)})`
          : '—',
        toneClass:
          row.dcf && row.dcf.upsidePct >= 15
            ? 'text-nv-positive font-semibold'
            : row.dcf && row.dcf.upsidePct < -10
            ? 'text-nv-negative'
            : 'text-nv-ink-2',
      };
    case 'valuationBandRegime':
      return {
        primary: s.forensicProfile?.peBandStats.regime ?? '—',
        toneClass: 'text-nv-ink-2',
      };
    case 'piotroskiScore':
      return {
        primary: formatPiotroskiScore(row.piotroski),
        toneClass: 'text-nv-ink',
      };
    case 'beneishZone':
      return {
        primary: s.forensicProfile?.beneish?.zone ?? s.beneishRiskFlag ?? '—',
        toneClass:
          s.forensicProfile?.beneish?.zone === 'CLEAN'
            ? 'text-nv-positive'
            : s.forensicProfile?.beneish?.zone === 'HIGH RISK'
            ? 'text-nv-negative'
            : 'text-nv-ink-muted',
      };
    case 'altmanZone':
      return {
        primary: s.forensicProfile?.altman?.zone ?? '—',
        toneClass:
          s.forensicProfile?.altman?.zone === 'Safe'
            ? 'text-nv-positive'
            : s.forensicProfile?.altman?.zone === 'Distress'
            ? 'text-nv-negative'
            : 'text-nv-ink-muted',
      };
    case 'forensicFlags':
      return {
        primary: flags.length > 0 ? `${flags.length} flag` : formatPiotroskiScore(row.piotroski),
        toneClass: flags.length > 0 ? 'text-nv-negative' : 'text-nv-positive',
      };
    case 'promoterPledgePct':
      return {
        primary: `${s.promoterPledgePct.toFixed(1)}%`,
        toneClass: s.promoterPledgePct > 5 ? 'text-nv-negative' : 'text-nv-ink-2',
      };
    case 'convictionScore':
      return {
        primary: row.conviction ? `${row.conviction.convictionScore}/100` : '—',
        toneClass: 'text-nv-ink',
      };
    case 'sectorRrg':
      return {
        primary: row.sectorQuadrant ?? '—',
        toneClass:
          row.sectorQuadrant === 'LEADING'
            ? 'text-nv-positive'
            : row.sectorQuadrant === 'IMPROVING'
            ? 'text-nv-info'
            : row.sectorQuadrant === 'WEAKENING'
            ? 'text-nv-accent'
            : 'text-nv-negative',
      };
  }
}

export const SCREENER_COLS_STORAGE_KEY = 'nv_screener_custom_cols_v1';

export function loadSavedScreenerCols(): Partial<Record<UnifiedColumnSetId, ScreenerColKey[]>> {
  try {
    const raw = localStorage.getItem(SCREENER_COLS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<Record<UnifiedColumnSetId, ScreenerColKey[]>> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v)) {
        const valid = v.filter((id): id is ScreenerColKey => {
          if (typeof id !== 'string') return false;
          const { colId } = parseScreenerColKey(id);
          return Boolean(COLUMN_DEF_BY_ID[colId]);
        });
        if (valid.length > 0) {
          out[k as UnifiedColumnSetId] = valid;
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveScreenerCols(
  map: Partial<Record<UnifiedColumnSetId, ScreenerColKey[]>>
): void {
  try {
    localStorage.setItem(SCREENER_COLS_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

export function getConglomerateShortTag(ticker: string): string | null {
  return getConglomerateProfile(ticker)?.shortTag ?? null;
}
