import { getNativeIndicator } from '@luxalgo/vela';
import type {
  ChartIndicatorTemplate,
  ChartInterval,
  ChartLayoutMode,
  IndicatorInstanceConfig,
  IndicatorLevelsConfig,
} from '../../types/market';

export type IndicatorParamFieldType = 'number' | 'select' | 'boolean' | 'color' | 'text';

export interface IndicatorParamFieldSchema {
  key: string;
  label: string;
  type: IndicatorParamFieldType;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: string; label: string }>;
  hint?: string;
}

export interface IndicatorLevelsSchema {
  enabledByDefault: boolean;
  overboughtLabel?: string;
  midlineLabel?: string;
  oversoldLabel?: string;
  min: number;
  max: number;
  step: number;
  defaults: IndicatorLevelsConfig;
}

export interface IndicatorCatalogItem {
  name: string;
  label: string;
  shortLabel: string;
  category: 'OVERLAY' | 'OSCILLATOR' | 'DESK_INTEL';
  description: string;
  defaultParams: Record<string, number | string | boolean>;
  paramSchema: IndicatorParamFieldSchema[];
  levelsSchema?: IndicatorLevelsSchema;
  defaultColors: string[];
  colorLabels?: string[];
  defaultLineWidth?: number;
  allowMultiple?: boolean;
  velaType?: string;
  isVelaBuiltin?: boolean;
}

const SOURCE_OPTIONS = [
  { value: 'close', label: 'Close' },
  { value: 'hl2', label: 'HL/2 (Median)' },
  { value: 'hlc3', label: 'HLC/3 (Typical)' },
  { value: 'ohlc4', label: 'OHLC/4' },
  { value: 'open', label: 'Open' },
  { value: 'high', label: 'High' },
  { value: 'low', label: 'Low' },
];

export const INDICATOR_CATALOG: IndicatorCatalogItem[] = [
  // ===========================================================================
  // MAIN-PANE OVERLAYS
  // ===========================================================================
  {
    name: 'EMA',
    label: 'EMA Ribbon (20, 50, 200)',
    shortLabel: 'EMA',
    category: 'OVERLAY',
    description: 'Exponential Moving Averages (set period to 0 to hide a line)',
    defaultParams: { p1: 20, p2: 50, p3: 200, p4: 0, source: 'close' },
    paramSchema: [
      { key: 'p1', label: 'EMA 1 Period', type: 'number', min: 0, max: 500, step: 1 },
      { key: 'p2', label: 'EMA 2 Period', type: 'number', min: 0, max: 500, step: 1 },
      { key: 'p3', label: 'EMA 3 Period', type: 'number', min: 0, max: 500, step: 1 },
      { key: 'p4', label: 'EMA 4 Period (0=Off)', type: 'number', min: 0, max: 500, step: 1 },
      { key: 'source', label: 'Price Source', type: 'select', options: SOURCE_OPTIONS },
    ],
    defaultColors: ['#38BDF8', '#F59E0B', '#A78BFA', '#10B981'],
    colorLabels: ['EMA 1', 'EMA 2', 'EMA 3', 'EMA 4'],
    defaultLineWidth: 1.5,
    allowMultiple: true,
  },
  {
    name: 'MA',
    label: 'SMA Ribbon (20, 50, 200)',
    shortLabel: 'SMA',
    category: 'OVERLAY',
    description: 'Simple Moving Averages (set period to 0 to hide a line)',
    defaultParams: { p1: 20, p2: 50, p3: 200, p4: 0, source: 'close' },
    paramSchema: [
      { key: 'p1', label: 'SMA 1 Period', type: 'number', min: 0, max: 500, step: 1 },
      { key: 'p2', label: 'SMA 2 Period', type: 'number', min: 0, max: 500, step: 1 },
      { key: 'p3', label: 'SMA 3 Period', type: 'number', min: 0, max: 500, step: 1 },
      { key: 'p4', label: 'SMA 4 Period (0=Off)', type: 'number', min: 0, max: 500, step: 1 },
      { key: 'source', label: 'Price Source', type: 'select', options: SOURCE_OPTIONS },
    ],
    defaultColors: ['#22D3EE', '#FB923C', '#C084FC', '#34D399'],
    colorLabels: ['SMA 1', 'SMA 2', 'SMA 3', 'SMA 4'],
    defaultLineWidth: 1.5,
    allowMultiple: true,
  },
  {
    name: 'HULL_MA',
    label: 'Hull Moving Average (21, 55)',
    shortLabel: 'HMA',
    category: 'OVERLAY',
    description: 'Low-lag weighted moving average for crisp trend turns',
    defaultParams: { p1: 21, p2: 55, source: 'close' },
    paramSchema: [
      { key: 'p1', label: 'Fast HMA Period', type: 'number', min: 2, max: 300, step: 1 },
      { key: 'p2', label: 'Slow HMA Period (0=Off)', type: 'number', min: 0, max: 300, step: 1 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS },
    ],
    defaultColors: ['#2DD4BF', '#F472B6'],
    colorLabels: ['Fast HMA', 'Slow HMA'],
    defaultLineWidth: 1.8,
    allowMultiple: true,
  },
  {
    name: 'TEMA',
    label: 'Triple EMA (TEMA)',
    shortLabel: 'TEMA',
    category: 'OVERLAY',
    description: 'Triple-smoothed exponential average with minimal lag',
    defaultParams: { period: 21, source: 'close' },
    paramSchema: [
      { key: 'period', label: 'Period', type: 'number', min: 2, max: 300, step: 1 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS },
    ],
    defaultColors: ['#60A5FA'],
    colorLabels: ['TEMA Line'],
    defaultLineWidth: 1.8,
    allowMultiple: true,
  },
  {
    name: 'BOLL',
    label: 'Bollinger Bands (20, 2)',
    shortLabel: 'BB',
    category: 'OVERLAY',
    description: 'Standard deviation volatility envelope with optional shaded cloud',
    defaultParams: { period: 20, stdDev: 2, source: 'close', showFill: true },
    paramSchema: [
      { key: 'period', label: 'Length', type: 'number', min: 2, max: 200, step: 1 },
      { key: 'stdDev', label: 'StdDev Multiplier', type: 'number', min: 0.5, max: 5, step: 0.1 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS },
      { key: 'showFill', label: 'Shade Band Interior', type: 'boolean' },
    ],
    defaultColors: ['#38BDF8', '#94A3B8', '#38BDF8'],
    colorLabels: ['Upper Band', 'Basis (SMA)', 'Lower Band'],
    defaultLineWidth: 1.3,
  },
  {
    name: 'KELTNER',
    label: 'Keltner Channels (20, 10, 2)',
    shortLabel: 'KC',
    category: 'OVERLAY',
    description: 'ATR-based volatility channel (pairs with Bollinger for Squeeze)',
    defaultParams: { emaPeriod: 20, atrPeriod: 10, mult: 2, source: 'close', showFill: true },
    paramSchema: [
      { key: 'emaPeriod', label: 'EMA Length', type: 'number', min: 2, max: 200, step: 1 },
      { key: 'atrPeriod', label: 'ATR Length', type: 'number', min: 2, max: 100, step: 1 },
      { key: 'mult', label: 'ATR Multiplier', type: 'number', min: 0.5, max: 5, step: 0.1 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS },
      { key: 'showFill', label: 'Shade Channel', type: 'boolean' },
    ],
    defaultColors: ['#A78BFA', '#CBD5E1', '#A78BFA'],
    colorLabels: ['Upper KC', 'Basis EMA', 'Lower KC'],
    defaultLineWidth: 1.3,
  },
  {
    name: 'DONCHIAN',
    label: 'Donchian Channels (20)',
    shortLabel: 'DC',
    category: 'OVERLAY',
    description: 'N-bar breakout highs & lows (classic Turtle breakout bands)',
    defaultParams: { period: 20, showMidline: true, showFill: true },
    paramSchema: [
      { key: 'period', label: 'Lookback Bars', type: 'number', min: 2, max: 250, step: 1 },
      { key: 'showMidline', label: 'Show Basis Midline', type: 'boolean' },
      { key: 'showFill', label: 'Shade Channel', type: 'boolean' },
    ],
    defaultColors: ['#10B981', '#94A3B8', '#EF4444'],
    colorLabels: ['Upper High', 'Midline', 'Lower Low'],
    defaultLineWidth: 1.3,
  },
  {
    name: 'LINEAR_REG',
    label: 'Linear Regression Channel',
    shortLabel: 'LRC',
    category: 'OVERLAY',
    description: 'Rolling linear regression fit with upper/lower std-dev rails',
    defaultParams: { period: 50, stdDev: 2, source: 'close' },
    paramSchema: [
      { key: 'period', label: 'Regression Window', type: 'number', min: 5, max: 300, step: 1 },
      { key: 'stdDev', label: 'Channel Deviation', type: 'number', min: 0.5, max: 4, step: 0.25 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS },
    ],
    defaultColors: ['#F472B6', '#FBBF24', '#F472B6'],
    colorLabels: ['Upper Rail', 'Midline Fit', 'Lower Rail'],
    defaultLineWidth: 1.2,
  },
  {
    name: 'SUPERTREND',
    label: 'SuperTrend (10, 3)',
    shortLabel: 'ST',
    category: 'OVERLAY',
    description: 'ATR trailing stop-and-flip trend overlay with fill highlight',
    defaultParams: { period: 10, mult: 3, source: 'hl2', showFill: true },
    paramSchema: [
      { key: 'period', label: 'ATR Period', type: 'number', min: 2, max: 100, step: 1 },
      { key: 'mult', label: 'ATR Multiplier', type: 'number', min: 0.5, max: 10, step: 0.1 },
      {
        key: 'source',
        label: 'Basis Price',
        type: 'select',
        options: [
          { value: 'hl2', label: 'HL/2 (Classic)' },
          { value: 'hlc3', label: 'HLC/3' },
          { value: 'close', label: 'Close' },
        ],
      },
      { key: 'showFill', label: 'Shade Trend Ribbon', type: 'boolean' },
    ],
    defaultColors: ['#10B981', '#EF4444'],
    colorLabels: ['Bullish Stop', 'Bearish Stop'],
    defaultLineWidth: 1.8,
    allowMultiple: true,
  },
  {
    name: 'ALTRON',
    label: 'Altron 7-Star Overlay (ORB · MTF · Confluence)',
    shortLabel: 'Altron 7★',
    category: 'OVERLAY',
    description:
      '7-Star 15m IST ORB (2nd close), MTF 15m/1H/4H/1D trend, EMA(9/21), Same-Slot Vol + 15m MACD, Gap/Risk ATR, 27-Level Confluence Targets (Full Exit T1/T2/T3), Nifty & Auto Sector Context',
    defaultParams: {
      orPreset: 'EQUITY_0915_0930',
      entryFilter: 'STAR_SCORE',
      minStars: 6,
      require1dTrend: false,
      mtfMode: '1D_PLUS_3_OF_4',
      slMode: 'SNIPER_LINE',
      tgtMode: 'CONFLUENCE_ZONES',
      ratchetMode: 'TIGHTER_OF_BOTH',
      noRunner: true,
      bk1: 40,
      bk2: 30,
      bk3: 30,
      useIchi: false,
      autoSector: true,
      useIdx15: true,
      useIdxD: true,
      useRS: true,
      allowLong: true,
      allowShort: true,
      volMode: 'SLOT',
      volDays: 10,
      advTf: '15m',
      stFactor: 3.0,
      stLen: 10,
      emaFast: 9,
      emaSlow: 21,
      rsiLen: 14,
      rsiBull: 55,
      rsiBear: 45,
      volLen: 20,
      m1: 1.0,
      m2: 2.0,
      m3: 3.0,
      beAfterT1: true,
      onePerSide: true,
      noRepaint: true,
      showHud: true,
      showTrnd: true,
      showZones: true,
      showHeat: false,
      showFund: false,
    },
    paramSchema: [
      {
        key: 'orPreset',
        label: 'Opening Range (IST)',
        type: 'select',
        options: [
          { value: 'EQUITY_0915_0930', label: 'Equity 09:15–09:30' },
          { value: 'COMMODITY_0900_0915', label: 'Commodity 09:00–09:15' },
        ],
      },
      {
        key: 'entryFilter',
        label: 'Entry Mode',
        type: 'select',
        options: [
          { value: 'STAR_SCORE', label: 'Star Score (Min ★ threshold)' },
          { value: 'ALL_7_STAR', label: 'All 7 Stars Strict (7/7)' },
          { value: 'ALL_5_STAR', label: 'All 5 Core Stars' },
          { value: '1D_ONLY', label: '1D trend only' },
          { value: 'NONE', label: 'None (ORB 2nd close only)' },
        ],
      },
      {
        key: 'minStars',
        label: 'Minimum Stars (when Star Score)',
        type: 'select',
        options: [
          { value: '7', label: '7 Stars (7/7 Strict)' },
          { value: '6', label: '6+ Stars (Any 6/7)' },
          { value: '5', label: '5+ Stars (Any 5/7)' },
        ],
      },
      { key: 'require1dTrend', label: 'Require 1D Trend Match (Hard Gate)', type: 'boolean' },
      { key: 'noRunner', label: 'Full Exit T1/T2/T3 (No Runner)', type: 'boolean' },
      { key: 'useIchi', label: 'Optional Ichimoku BUY Gate', type: 'boolean' },
      { key: 'autoSector', label: 'Auto-Resolve NSE Sector Index (★7)', type: 'boolean' },
      {
        key: 'tgtMode',
        label: 'Target Mode',
        type: 'select',
        options: [
          { value: 'CONFLUENCE_ZONES', label: '27-Level Confluence Zones' },
          { value: 'RISK_MULTIPLE', label: 'Risk Multiple (R)' },
          { value: 'ATR_MULTIPLE', label: 'ATR(14) Multiple' },
        ],
      },
      {
        key: 'ratchetMode',
        label: 'Stop Trail Mode',
        type: 'select',
        options: [
          { value: 'TIGHTER_OF_BOTH', label: 'Tighter (Prev Target / Sniper)' },
          { value: 'RATCHET_PREV_TARGET', label: 'Ratchet to Previous Target' },
          { value: 'SNIPER_TRAIL', label: 'Sniper Trail After T1' },
          { value: 'OFF', label: 'Breakeven After T1 Only' },
        ],
      },
      {
        key: 'volMode',
        label: '★3 Volume Baseline',
        type: 'select',
        options: [
          { value: 'SLOT', label: 'Same-Slot 10d Baseline' },
          { value: 'SMA', label: 'Rolling Volume SMA' },
        ],
      },
      {
        key: 'advTf',
        label: '★3 MACD Timeframe',
        type: 'select',
        options: [
          { value: '15m', label: '15m (Intraday)' },
          { value: '1H', label: '1H (Swing)' },
        ],
      },
      {
        key: 'mtfMode',
        label: '★1 MTF Rule (15m/1H/4H/1D)',
        type: 'select',
        options: [
          { value: '1D_PLUS_3_OF_4', label: '3 of 4 Aligned' },
          { value: 'ALL_4', label: 'All 4 Aligned' },
        ],
      },
      {
        key: 'slMode',
        label: 'Stop-Loss Mode',
        type: 'select',
        options: [
          { value: 'SNIPER_LINE', label: 'Sniper line (Supertrend)' },
          { value: 'BREAKOUT_CANDLES', label: 'Breakout candles (2-bar H/L)' },
        ],
      },
      { key: 'stFactor', label: 'Sniper ATR Multiplier', type: 'number', min: 0.5, max: 10, step: 0.1 },
      { key: 'stLen', label: 'Sniper ATR Length', type: 'number', min: 1, max: 100, step: 1 },
      { key: 'emaFast', label: 'Primary EMA Fast', type: 'number', min: 2, max: 200, step: 1 },
      { key: 'emaSlow', label: 'Primary EMA Slow', type: 'number', min: 5, max: 400, step: 1 },
      { key: 'allowLong', label: 'Enable Long Signals', type: 'boolean' },
      { key: 'allowShort', label: 'Enable Short Signals', type: 'boolean' },
      { key: 'onePerSide', label: 'Max One Trade Per Side / Day', type: 'boolean' },
      { key: 'noRepaint', label: 'Confirmed Higher-TF Bars (No Repaint)', type: 'boolean' },
      { key: 'showHud', label: 'Show 7-Star HUD Panel', type: 'boolean' },
      { key: 'showTrnd', label: 'Show MTF Trend Strip (3m–1W)', type: 'boolean' },
      { key: 'showZones', label: 'Show Confluence S/R Zones', type: 'boolean' },
      { key: 'showHeat', label: 'Show Market / Sector Context', type: 'boolean' },
    ],
    defaultColors: ['#38BDF8', '#F472B6', '#22C55E', '#EF4444'],
    colorLabels: ['ORB High', 'ORB Low', 'Sniper Up', 'Sniper Down'],
    defaultLineWidth: 2,
    allowMultiple: false,
  },
  {
    name: 'GFS',
    label: 'Grandfather-Father-Son RSI (Long + Short)',
    shortLabel: 'GFS RSI L/S',
    category: 'OVERLAY',
    description:
      'Monthly (Grandfather) > 60 / < 40, Weekly (Father) > 60 / < 40, Daily (Son) RSI pullback/rally signal candles with Breakout Entry, Swing SL, T1 & R-multiple stats',
    defaultParams: {
      enableLong: true,
      enableShort: true,
      rsiLen: 14,
      useConfirmed: true,
      bodyAtrPct: 50,
      maxWait: 5,
      swingLen: 10,
      tgtLen: 30,
      showTable: true,
      showStats: true,
      showBg: true,
      gfMin: 60,
      faMin: 60,
      zoneLowL: 38,
      zoneHighL: 45,
      peakLookback: 30,
      peakRSI: 55,
      rsiTargetL: 60,
      gfMax: 40,
      faMax: 40,
      zoneLowS: 55,
      zoneHighS: 62,
      troughLookback: 30,
      troughRSI: 45,
      rsiTargetS: 40,
    },
    paramSchema: [
      { key: 'enableLong', label: 'Enable LONG Setup', type: 'boolean' },
      { key: 'enableShort', label: 'Enable SHORT Setup', type: 'boolean' },
      { key: 'useConfirmed', label: 'Use CLOSED Monthly/Weekly RSI (No Repaint)', type: 'boolean' },
      { key: 'rsiLen', label: 'RSI Length', type: 'number', min: 2, max: 50, step: 1 },
      { key: 'bodyAtrPct', label: 'Small Body <= % of ATR(14)', type: 'number', min: 1, max: 300, step: 5 },
      { key: 'maxWait', label: 'Max Bars to Wait for Entry', type: 'number', min: 1, max: 20, step: 1 },
      { key: 'swingLen', label: 'Stop Swing Lookback (Bars)', type: 'number', min: 2, max: 40, step: 1 },
      { key: 'tgtLen', label: 'Target Swing Lookback (Bars)', type: 'number', min: 5, max: 120, step: 1 },
      { key: 'gfMin', label: 'Long: Grandfather (M) RSI Above', type: 'number', min: 10, max: 90, step: 1 },
      { key: 'faMin', label: 'Long: Father (W) RSI Above', type: 'number', min: 10, max: 90, step: 1 },
      { key: 'zoneLowL', label: 'Long: Daily RSI Zone Lower', type: 'number', min: 5, max: 85, step: 1 },
      { key: 'zoneHighL', label: 'Long: Daily RSI Zone Upper', type: 'number', min: 5, max: 90, step: 1 },
      { key: 'peakRSI', label: 'Long: Prior Peak RSI >=', type: 'number', min: 10, max: 95, step: 1 },
      { key: 'rsiTargetL', label: 'Long: Daily RSI Target Level', type: 'number', min: 20, max: 95, step: 1 },
      { key: 'gfMax', label: 'Short: Grandfather (M) RSI Below', type: 'number', min: 10, max: 90, step: 1 },
      { key: 'faMax', label: 'Short: Father (W) RSI Below', type: 'number', min: 10, max: 90, step: 1 },
      { key: 'zoneLowS', label: 'Short: Daily RSI Zone Lower', type: 'number', min: 5, max: 85, step: 1 },
      { key: 'zoneHighS', label: 'Short: Daily RSI Zone Upper', type: 'number', min: 5, max: 95, step: 1 },
      { key: 'troughRSI', label: 'Short: Prior Trough RSI <=', type: 'number', min: 5, max: 90, step: 1 },
      { key: 'rsiTargetS', label: 'Short: Daily RSI Target Level', type: 'number', min: 5, max: 80, step: 1 },
      { key: 'showTable', label: 'Show GFS Info Table', type: 'boolean' },
      { key: 'showStats', label: 'Show R-Multiple Stats Table', type: 'boolean' },
      { key: 'showBg', label: 'Tint M+W Aligned Background', type: 'boolean' },
    ],
    defaultColors: ['#22C55E', '#EF4444', '#00E676', '#FF5252'],
    colorLabels: ['Long Entry', 'Short Entry', 'Long T1', 'Short T1'],
    defaultLineWidth: 2,
    allowMultiple: false,
  },
  {
    name: 'VWAP',
    label: 'Anchored VWAP + StdDev Bands',
    shortLabel: 'AVWAP',
    category: 'OVERLAY',
    description: 'Volume-weighted average price anchored to 52W swing, YTD, or session',
    defaultParams: { anchorMode: 'ALL', showBands: true, bandMult1: 1, bandMult2: 2 },
    paramSchema: [
      {
        key: 'anchorMode',
        label: 'Anchor Point',
        type: 'select',
        options: [
          { value: 'ALL', label: 'Visible Range Start' },
          { value: 'YTD', label: 'Year-to-Date (YTD)' },
          { value: 'HIGH_52W', label: 'From Swing High (52W/Range)' },
          { value: 'LOW_52W', label: 'From Swing Low (52W/Range)' },
          { value: 'LAST_60', label: 'Recent 60 Bars' },
        ],
      },
      { key: 'showBands', label: 'Show ±StdDev Bands', type: 'boolean' },
      { key: 'bandMult1', label: 'Inner Band (σ)', type: 'number', min: 0, max: 4, step: 0.5 },
      { key: 'bandMult2', label: 'Outer Band (σ)', type: 'number', min: 0, max: 5, step: 0.5 },
    ],
    defaultColors: ['#F59E0B', 'rgba(245,158,11,0.55)', 'rgba(245,158,11,0.32)'],
    colorLabels: ['VWAP Line', 'Inner Band', 'Outer Band'],
    defaultLineWidth: 1.8,
    allowMultiple: true,
  },
  {
    name: 'ICHIMOKU',
    label: 'Ichimoku Cloud (9, 26, 52)',
    shortLabel: 'ICHI',
    category: 'OVERLAY',
    description: 'Tenkan, Kijun, shaded Kumo cloud (Span A/B) & Chikou Span',
    defaultParams: {
      tenkan: 9,
      kijun: 26,
      senkouB: 52,
      displacement: 26,
      showCloud: true,
      showChikou: true,
    },
    paramSchema: [
      { key: 'tenkan', label: 'Tenkan-sen', type: 'number', min: 2, max: 100, step: 1 },
      { key: 'kijun', label: 'Kijun-sen', type: 'number', min: 5, max: 200, step: 1 },
      { key: 'senkouB', label: 'Senkou Span B', type: 'number', min: 10, max: 300, step: 1 },
      { key: 'displacement', label: 'Cloud Offset', type: 'number', min: 1, max: 100, step: 1 },
      { key: 'showCloud', label: 'Shade Kumo Cloud', type: 'boolean' },
      { key: 'showChikou', label: 'Show Chikou Span', type: 'boolean' },
    ],
    defaultColors: ['#38BDF8', '#F43F5E', '#10B981', '#EF4444', '#A78BFA'],
    colorLabels: ['Tenkan', 'Kijun', 'Span A', 'Span B', 'Chikou'],
    defaultLineWidth: 1.3,
  },
  {
    name: 'CPR_PIVOTS',
    label: 'CPR & Pivot Points (S1–S3 / R1–R3)',
    shortLabel: 'CPR',
    category: 'OVERLAY',
    description: 'Central Pivot Range (TC/P/BC) & Floor/Camarilla/Fib Pivot Levels',
    defaultParams: { formula: 'STANDARD', timeframe: 'AUTO', showCpr: true, showMidPivots: false },
    paramSchema: [
      {
        key: 'formula',
        label: 'Pivot Formula',
        type: 'select',
        options: [
          { value: 'STANDARD', label: 'Standard (Floor + CPR)' },
          { value: 'CAMARILLA', label: 'Camarilla' },
          { value: 'FIBONACCI', label: 'Fibonacci Pivots' },
        ],
      },
      {
        key: 'timeframe',
        label: 'Anchor Period',
        type: 'select',
        options: [
          { value: 'AUTO', label: 'Auto (Day on Intraday / Week on Daily)' },
          { value: 'DAILY', label: 'Daily Session' },
          { value: 'WEEKLY', label: 'Weekly' },
          { value: 'MONTHLY', label: 'Monthly' },
        ],
      },
      { key: 'showCpr', label: 'Show Shaded CPR (TC/P/BC)', type: 'boolean' },
      { key: 'showMidPivots', label: 'Show R3 / S3 Extended Levels', type: 'boolean' },
    ],
    defaultColors: ['#F59E0B', '#EF4444', '#10B981'],
    colorLabels: ['CPR / Pivot', 'Resistance (R1-R3)', 'Support (S1-S3)'],
    defaultLineWidth: 1.2,
  },
  {
    name: 'SAR',
    label: 'Parabolic SAR (0.02, 0.2)',
    shortLabel: 'PSAR',
    category: 'OVERLAY',
    description: 'Trailing stop-and-reverse acceleration dots',
    defaultParams: { step: 0.02, maxStep: 0.2 },
    paramSchema: [
      { key: 'step', label: 'AF Step', type: 'number', min: 0.005, max: 0.2, step: 0.005 },
      { key: 'maxStep', label: 'AF Max', type: 'number', min: 0.05, max: 1, step: 0.05 },
    ],
    defaultColors: ['#38BDF8', '#F43F5E'],
    colorLabels: ['Bull Dots', 'Bear Dots'],
  },
  {
    name: 'BBI',
    label: 'Bull & Bear Index (3, 6, 12, 24)',
    shortLabel: 'BBI',
    category: 'OVERLAY',
    description: 'Multi-period average trend composite line',
    defaultParams: { p1: 3, p2: 6, p3: 12, p4: 24 },
    paramSchema: [
      { key: 'p1', label: 'Period 1', type: 'number', min: 2, max: 100, step: 1 },
      { key: 'p2', label: 'Period 2', type: 'number', min: 2, max: 150, step: 1 },
      { key: 'p3', label: 'Period 3', type: 'number', min: 2, max: 200, step: 1 },
      { key: 'p4', label: 'Period 4', type: 'number', min: 2, max: 300, step: 1 },
    ],
    defaultColors: ['#FBBF24'],
    colorLabels: ['BBI Line'],
    defaultLineWidth: 1.6,
  },

  {
    name: 'HILEGA_MILEGA_OVERLAY',
    label: 'Hilega-Milega Early Signals (EMA 8 · EMA 20)',
    shortLabel: 'HM Signals',
    category: 'OVERLAY',
    description:
      'Price-pane EMA(8) fast trigger & EMA(20) structural stop with Early Entry / Early Trim / Exit markers',
    defaultParams: {
      rsiLen: 9,
      emaLen: 3,
      wmaLen: 21,
      fastEmaLen: 8,
      signalMode: 'BALANCED_EARLY',
      showSignals: true,
      showTopBottomTags: true,
      minTbScore: 70,
      markerCooldownBars: 4,
      source: 'close',
    },
    paramSchema: [
      {
        key: 'signalMode',
        label: 'Signal Mode',
        type: 'select',
        options: [
          { value: 'BALANCED_EARLY', label: 'Balanced Early (EMA3×WMA21 + EMA8)' },
          { value: 'AGGRESSIVE_EARLY', label: 'Aggressive Early (Pure Oscillator)' },
          { value: 'STATE_MACHINE', label: 'State Machine (Pine Rules)' },
          { value: 'CLASSIC_50', label: 'Classic (WMA 21 > 50)' },
        ],
      },
      { key: 'fastEmaLen', label: 'Fast Trigger EMA', type: 'number', min: 3, max: 20, step: 1 },
      { key: 'rsiLen', label: 'RSI Length', type: 'number', min: 2, max: 50, step: 1 },
      { key: 'emaLen', label: 'Price EMA Length', type: 'number', min: 1, max: 20, step: 1 },
      { key: 'wmaLen', label: 'Strength WMA Length', type: 'number', min: 2, max: 60, step: 1 },
      { key: 'showSignals', label: 'Show Entry/Exit Markers', type: 'boolean' },
      { key: 'showTopBottomTags', label: 'Show TOP! / BTM! Confluence', type: 'boolean' },
      { key: 'minTbScore', label: 'Min T/B Score', type: 'number', min: 50, max: 90, step: 5 },
      { key: 'markerCooldownBars', label: 'Marker Cooldown Bars', type: 'number', min: 0, max: 10, step: 1 },
    ],
    defaultColors: ['#22D3EE', '#F59E0B'],
    colorLabels: ['Fast EMA(8)', 'Trail EMA(20)'],
    defaultLineWidth: 1.5,
    allowMultiple: false,
  },

  // ===========================================================================
  // DESK INTELLIGENCE STUDIES
  // ===========================================================================
  {
    name: 'RS_NIFTY',
    label: 'Mansfield RS vs. Nifty 50',
    shortLabel: 'RS',
    category: 'DESK_INTEL',
    description: 'Relative Strength ratio vs. Nifty 50 with zero baseline & signal MA',
    defaultParams: { lookback: 52, signalMa: 10, showZero: true },
    paramSchema: [
      { key: 'lookback', label: 'Baseline Lookback (Bars)', type: 'number', min: 10, max: 260, step: 1 },
      { key: 'signalMa', label: 'Signal MA (0=Off)', type: 'number', min: 0, max: 60, step: 1 },
      { key: 'showZero', label: 'Show 0 Baseline', type: 'boolean' },
    ],
    defaultColors: ['#10B981', '#EF4444', '#38BDF8'],
    colorLabels: ['Outperform', 'Underperform', 'Signal MA'],
  },
  {
    name: 'COMPARE_SYM',
    label: 'Compare Symbol Overlay (%)',
    shortLabel: 'CMP%',
    category: 'DESK_INTEL',
    description: 'Rebased % performance curve vs Nifty 50 or peer stock',
    defaultParams: { showZero: true },
    paramSchema: [{ key: 'showZero', label: 'Show 0% Line', type: 'boolean' }],
    defaultColors: ['#10B981', '#F59E0B'],
    colorLabels: ['Active Stock %', 'Benchmark %'],
  },

  // ===========================================================================
  // SUB-PANE OSCILLATORS & VOLUME
  // ===========================================================================
  {
    name: 'RSI',
    label: 'RSI (14) + OB/OS Zones & MA',
    shortLabel: 'RSI',
    category: 'OSCILLATOR',
    description: 'Relative Strength Index with customizable OB/OS levels, shaded zones & signal MA',
    defaultParams: { period: 14, source: 'close', maType: 'EMA', maPeriod: 9 },
    paramSchema: [
      { key: 'period', label: 'RSI Length', type: 'number', min: 2, max: 100, step: 1 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS },
      {
        key: 'maType',
        label: 'Smoothing MA Type',
        type: 'select',
        options: [
          { value: 'NONE', label: 'None' },
          { value: 'SMA', label: 'SMA' },
          { value: 'EMA', label: 'EMA' },
        ],
      },
      { key: 'maPeriod', label: 'MA Length', type: 'number', min: 2, max: 50, step: 1 },
    ],
    levelsSchema: {
      enabledByDefault: true,
      overboughtLabel: 'Overbought Level',
      midlineLabel: 'Midline',
      oversoldLabel: 'Oversold Level',
      min: 0,
      max: 100,
      step: 1,
      defaults: {
        showLevels: true,
        overbought: 70,
        midline: 50,
        oversold: 30,
        shadeZones: true,
        highlightBreach: true,
      },
    },
    defaultColors: ['#A78BFA', '#F59E0B'],
    colorLabels: ['RSI Line', 'Signal MA'],
    defaultLineWidth: 1.7,
    allowMultiple: true,
  },
  {
    name: 'HILEGA_MILEGA',
    label: 'Hilega-Milega (RSI 9 · EMA 3 · WMA 21)',
    shortLabel: 'Hilega-Milega',
    category: 'OSCILLATOR',
    description:
      'Tops, bottoms & trend reversals: Pine Script v4 visual (50-line, red/aqua fills, RSI 9, EMA 3, WMA 21) with State-Machine & Early Lead signal modes',
    defaultParams: {
      rsiLen: 9,
      emaLen: 3,
      wmaLen: 21,
      fastEmaLen: 8,
      signalMode: 'STATE_MACHINE',
      showSpreadHist: false,
      showSignals: true,
      showTopBottomTags: true,
      minTbScore: 70,
      markerCooldownBars: 4,
      source: 'close',
    },
    paramSchema: [
      {
        key: 'signalMode',
        label: 'Signal Mode',
        type: 'select',
        options: [
          { value: 'STATE_MACHINE', label: 'State Machine (Pine Rules)' },
          { value: 'BALANCED_EARLY', label: 'Balanced Early (EMA3×WMA21 + EMA8)' },
          { value: 'AGGRESSIVE_EARLY', label: 'Aggressive Early (Fastest)' },
          { value: 'CLASSIC_50', label: 'Classic (WMA 21 > 50)' },
        ],
      },
      { key: 'rsiLen', label: 'RSI Length', type: 'number', min: 1, max: 50, step: 1 },
      { key: 'emaLen', label: 'Price EMA Length', type: 'number', min: 1, max: 20, step: 1 },
      { key: 'wmaLen', label: 'Strength WMA Length', type: 'number', min: 1, max: 60, step: 1 },
      { key: 'fastEmaLen', label: 'Fast Price EMA', type: 'number', min: 3, max: 20, step: 1 },
      { key: 'showSpreadHist', label: 'Show EMA3–WMA21 Spread', type: 'boolean' },
      { key: 'showSignals', label: 'Show Signal Markers', type: 'boolean' },
      { key: 'showTopBottomTags', label: 'Show TOP! / BTM! Confluence', type: 'boolean' },
      { key: 'minTbScore', label: 'Min T/B Score', type: 'number', min: 50, max: 90, step: 5 },
      { key: 'markerCooldownBars', label: 'Marker Cooldown Bars', type: 'number', min: 0, max: 10, step: 1 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS },
    ],
    levelsSchema: {
      enabledByDefault: false,
      overboughtLabel: 'Top Zone (80–95)',
      midlineLabel: '50 Equilibrium',
      oversoldLabel: 'Bottom Zone (10–20)',
      min: 0,
      max: 100,
      step: 1,
      defaults: {
        showLevels: false,
        overbought: 80,
        midline: 50,
        oversold: 20,
        shadeZones: false,
        highlightBreach: false,
      },
    },
    defaultColors: ['#000000', '#22C55E', '#EF4444', '#16A34A'],
    colorLabels: ['RSI - Plot', 'Price (EMA 3)', 'Strength (WMA 21)', 'Line -50'],
    defaultLineWidth: 2,
    allowMultiple: false,
  },
  {
    name: 'STOCH_RSI',
    label: 'Stochastic RSI (14, 14, 3, 3)',
    shortLabel: 'StochRSI',
    category: 'OSCILLATOR',
    description: 'Stochastic applied to RSI for rapid pullback timing with 80/20 bands',
    defaultParams: { rsiPeriod: 14, stochPeriod: 14, kSmooth: 3, dSmooth: 3, source: 'close' },
    paramSchema: [
      { key: 'rsiPeriod', label: 'RSI Length', type: 'number', min: 2, max: 60, step: 1 },
      { key: 'stochPeriod', label: 'Stoch Length', type: 'number', min: 2, max: 60, step: 1 },
      { key: 'kSmooth', label: 'K Smoothing', type: 'number', min: 1, max: 20, step: 1 },
      { key: 'dSmooth', label: 'D Smoothing', type: 'number', min: 1, max: 20, step: 1 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS },
    ],
    levelsSchema: {
      enabledByDefault: true,
      overboughtLabel: 'Overbought',
      midlineLabel: 'Midline',
      oversoldLabel: 'Oversold',
      min: 0,
      max: 100,
      step: 1,
      defaults: {
        showLevels: true,
        overbought: 80,
        midline: 50,
        oversold: 20,
        shadeZones: true,
        highlightBreach: false,
      },
    },
    defaultColors: ['#38BDF8', '#F59E0B'],
    colorLabels: ['%K Line', '%D Line'],
    defaultLineWidth: 1.5,
  },
  {
    name: 'MACD',
    label: 'MACD (12, 26, 9)',
    shortLabel: 'MACD',
    category: 'OSCILLATOR',
    description: 'Trend momentum MACD + Signal + 4-color histogram',
    defaultParams: { fast: 12, slow: 26, signal: 9, maType: 'EMA', source: 'close', fourColor: true },
    paramSchema: [
      { key: 'fast', label: 'Fast Length', type: 'number', min: 2, max: 100, step: 1 },
      { key: 'slow', label: 'Slow Length', type: 'number', min: 3, max: 200, step: 1 },
      { key: 'signal', label: 'Signal Smoothing', type: 'number', min: 2, max: 50, step: 1 },
      {
        key: 'maType',
        label: 'Oscillator MA',
        type: 'select',
        options: [
          { value: 'EMA', label: 'EMA' },
          { value: 'SMA', label: 'SMA' },
        ],
      },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS },
      { key: 'fourColor', label: '4-Color Momentum Histogram', type: 'boolean' },
    ],
    defaultColors: ['#38BDF8', '#F59E0B'],
    colorLabels: ['MACD Line', 'Signal Line'],
    defaultLineWidth: 1.5,
    allowMultiple: true,
  },
  {
    name: 'TTM_SQUEEZE',
    label: 'TTM Squeeze & Momentum',
    shortLabel: 'SQZ',
    category: 'OSCILLATOR',
    description: 'Bollinger inside Keltner squeeze dots + linear-regression momentum histogram',
    defaultParams: { bbPeriod: 20, bbMult: 2, kcPeriod: 20, kcMult: 1.5, momPeriod: 20 },
    paramSchema: [
      { key: 'bbPeriod', label: 'BB Length', type: 'number', min: 5, max: 100, step: 1 },
      { key: 'bbMult', label: 'BB Multiplier', type: 'number', min: 0.5, max: 4, step: 0.1 },
      { key: 'kcPeriod', label: 'KC Length', type: 'number', min: 5, max: 100, step: 1 },
      { key: 'kcMult', label: 'KC Multiplier', type: 'number', min: 0.5, max: 4, step: 0.1 },
      { key: 'momPeriod', label: 'Momentum Length', type: 'number', min: 5, max: 100, step: 1 },
    ],
    defaultColors: ['#22D3EE', '#EF4444', '#10B981'],
    colorLabels: ['Momentum Up', 'Squeeze ON Dot', 'Squeeze OFF Dot'],
  },
  {
    name: 'OI',
    label: 'Open Interest & Buildup Quadrant (F&O)',
    shortLabel: 'OI',
    category: 'OSCILLATOR',
    description: 'Futures & Options contract Open Interest bars colored by buildup quadrant (LB/SC/SB/LU) with OI SMA',
    defaultParams: { maPeriod: 10, quadrantColors: true },
    paramSchema: [
      { key: 'maPeriod', label: 'OI SMA Period', type: 'number', min: 2, max: 100, step: 1 },
      { key: 'quadrantColors', label: 'Buildup Quadrant Colors (LB/SC/SB/LU)', type: 'boolean' },
    ],
    defaultColors: ['#F59E0B', '#38BDF8'],
    colorLabels: ['Open Interest', 'OI SMA'],
  },
  {
    name: 'OI_PCR',
    label: 'Option Chain OI Flow & PCR (%)',
    shortLabel: 'OI Flow',
    category: 'OSCILLATOR',
    description: 'Intraday Put-Call OI Dominance (%) & Change-in-OI Flow (%) oscillator across option chain snapshots',
    defaultParams: {},
    paramSchema: [],
    defaultColors: ['#38BDF8', '#10B981'],
    colorLabels: ['Put−Call Total OI %', 'Intraday ΔOI Flow %'],
  },
  {
    name: 'MFI',
    label: 'Money Flow Index (14)',
    shortLabel: 'MFI',
    category: 'OSCILLATOR',
    description: 'Volume-weighted RSI measuring buying & selling pressure with OB/OS zones',
    defaultParams: { period: 14 },
    paramSchema: [{ key: 'period', label: 'MFI Length', type: 'number', min: 2, max: 100, step: 1 }],
    levelsSchema: {
      enabledByDefault: true,
      overboughtLabel: 'Overbought',
      midlineLabel: 'Midline',
      oversoldLabel: 'Oversold',
      min: 0,
      max: 100,
      step: 1,
      defaults: {
        showLevels: true,
        overbought: 80,
        midline: 50,
        oversold: 20,
        shadeZones: true,
        highlightBreach: true,
      },
    },
    defaultColors: ['#34D399'],
    colorLabels: ['MFI Line'],
    defaultLineWidth: 1.6,
  },
  {
    name: 'CMF',
    label: 'Chaikin Money Flow (20)',
    shortLabel: 'CMF',
    category: 'OSCILLATOR',
    description: 'Institutional accumulation/distribution oscillator around 0 baseline',
    defaultParams: { period: 20 },
    paramSchema: [{ key: 'period', label: 'CMF Period', type: 'number', min: 3, max: 100, step: 1 }],
    levelsSchema: {
      enabledByDefault: true,
      overboughtLabel: 'Strong Accumulation (+)',
      midlineLabel: 'Zero Baseline',
      oversoldLabel: 'Distribution (-)',
      min: -1,
      max: 1,
      step: 0.05,
      defaults: {
        showLevels: true,
        overbought: 0.15,
        midline: 0,
        oversold: -0.15,
        shadeZones: true,
        highlightBreach: false,
      },
    },
    defaultColors: ['#10B981', '#EF4444'],
    colorLabels: ['Accumulation (+)', 'Distribution (-)'],
    defaultLineWidth: 1.5,
  },
  {
    name: 'DMI',
    label: 'ADX / DMI (14)',
    shortLabel: 'ADX',
    category: 'OSCILLATOR',
    description: 'Average Directional Index with DI+ / DI- and trend-strength threshold',
    defaultParams: { diPeriod: 14, adxSmooth: 14 },
    paramSchema: [
      { key: 'diPeriod', label: 'DI Length', type: 'number', min: 2, max: 100, step: 1 },
      { key: 'adxSmooth', label: 'ADX Smoothing', type: 'number', min: 2, max: 100, step: 1 },
    ],
    levelsSchema: {
      enabledByDefault: true,
      overboughtLabel: 'Strong Trend Threshold',
      midlineLabel: 'Base Line',
      oversoldLabel: 'Range / Chop Ceiling',
      min: 0,
      max: 100,
      step: 1,
      defaults: {
        showLevels: true,
        overbought: 25,
        midline: 20,
        oversold: 15,
        shadeZones: false,
        highlightBreach: false,
      },
    },
    defaultColors: ['#FBBF24', '#10B981', '#EF4444'],
    colorLabels: ['ADX', '+DI', '-DI'],
    defaultLineWidth: 1.5,
  },
  {
    name: 'KDJ',
    label: 'Stochastic KDJ (9, 3, 3)',
    shortLabel: 'KDJ',
    category: 'OSCILLATOR',
    description: 'Fast/Slow Stochastic %K, %D, %J oscillator with customizable OB/OS zones',
    defaultParams: { kPeriod: 9, dPeriod: 3, jSmooth: 3 },
    paramSchema: [
      { key: 'kPeriod', label: '%K Lookback', type: 'number', min: 2, max: 100, step: 1 },
      { key: 'dPeriod', label: '%D Smoothing', type: 'number', min: 1, max: 30, step: 1 },
      { key: 'jSmooth', label: 'Signal Smoothing', type: 'number', min: 1, max: 30, step: 1 },
    ],
    levelsSchema: {
      enabledByDefault: true,
      overboughtLabel: 'Overbought',
      midlineLabel: 'Midline',
      oversoldLabel: 'Oversold',
      min: -20,
      max: 120,
      step: 1,
      defaults: {
        showLevels: true,
        overbought: 80,
        midline: 50,
        oversold: 20,
        shadeZones: true,
        highlightBreach: false,
      },
    },
    defaultColors: ['#38BDF8', '#F59E0B', '#C084FC'],
    colorLabels: ['K Line', 'D Line', 'J Line'],
    defaultLineWidth: 1.4,
  },
  {
    name: 'CCI',
    label: 'Commodity Channel Index (20)',
    shortLabel: 'CCI',
    category: 'OSCILLATOR',
    description: 'Mean-reversion & breakout oscillator with customizable ±100 thresholds',
    defaultParams: { period: 20, constant: 0.015 },
    paramSchema: [
      { key: 'period', label: 'CCI Length', type: 'number', min: 2, max: 150, step: 1 },
      { key: 'constant', label: 'Lambert Constant', type: 'number', min: 0.005, max: 0.05, step: 0.001 },
    ],
    levelsSchema: {
      enabledByDefault: true,
      overboughtLabel: 'Upper Threshold',
      midlineLabel: 'Zero Baseline',
      oversoldLabel: 'Lower Threshold',
      min: -300,
      max: 300,
      step: 10,
      defaults: {
        showLevels: true,
        overbought: 100,
        midline: 0,
        oversold: -100,
        shadeZones: true,
        highlightBreach: true,
      },
    },
    defaultColors: ['#38BDF8'],
    colorLabels: ['CCI Line'],
    defaultLineWidth: 1.5,
  },
  {
    name: 'WR',
    label: 'Williams %R (14)',
    shortLabel: '%R',
    category: 'OSCILLATOR',
    description: 'Overbought/oversold momentum range (-100 to 0) with -20 / -80 zones',
    defaultParams: { period: 14 },
    paramSchema: [{ key: 'period', label: 'Lookback Period', type: 'number', min: 2, max: 100, step: 1 }],
    levelsSchema: {
      enabledByDefault: true,
      overboughtLabel: 'Overbought (-20)',
      midlineLabel: 'Midline (-50)',
      oversoldLabel: 'Oversold (-80)',
      min: -100,
      max: 0,
      step: 1,
      defaults: {
        showLevels: true,
        overbought: -20,
        midline: -50,
        oversold: -80,
        shadeZones: true,
        highlightBreach: false,
      },
    },
    defaultColors: ['#F472B6'],
    colorLabels: ['%R Line'],
    defaultLineWidth: 1.5,
  },
  {
    name: 'VOL',
    label: 'Volume + Vol MA (5, 20)',
    shortLabel: 'VOL',
    category: 'OSCILLATOR',
    description: 'Volume bars with moving averages and institutional spike highlight',
    defaultParams: { ma1: 5, ma2: 20, spikeMult: 1.8 },
    paramSchema: [
      { key: 'ma1', label: 'Vol MA 1 (0=Off)', type: 'number', min: 0, max: 100, step: 1 },
      { key: 'ma2', label: 'Vol MA 2 (0=Off)', type: 'number', min: 0, max: 200, step: 1 },
      { key: 'spikeMult', label: 'High-Vol Spike Threshold (xAvg)', type: 'number', min: 1.1, max: 5, step: 0.1 },
    ],
    defaultColors: ['#10B981', '#EF4444', '#F59E0B', '#38BDF8'],
    colorLabels: ['Up Volume', 'Down Volume', 'MA 1', 'MA 2'],
  },
  {
    name: 'ATR',
    label: 'Average True Range (14)',
    shortLabel: 'ATR',
    category: 'OSCILLATOR',
    description: 'Volatility range in ₹ or % of Close price',
    defaultParams: { period: 14, asPct: false },
    paramSchema: [
      { key: 'period', label: 'ATR Length', type: 'number', min: 2, max: 100, step: 1 },
      { key: 'asPct', label: 'Display as ATR % of Close', type: 'boolean' },
    ],
    defaultColors: ['#A78BFA'],
    colorLabels: ['ATR Line'],
    defaultLineWidth: 1.6,
  },
  {
    name: 'OBV',
    label: 'On-Balance Volume (OBV)',
    shortLabel: 'OBV',
    category: 'OSCILLATOR',
    description: 'Cumulative volume flow with optional Signal MA',
    defaultParams: { maPeriod: 20 },
    paramSchema: [
      { key: 'maPeriod', label: 'Signal MA Length (0=Off)', type: 'number', min: 0, max: 100, step: 1 },
    ],
    defaultColors: ['#38BDF8', '#F59E0B'],
    colorLabels: ['OBV', 'Signal MA'],
    defaultLineWidth: 1.5,
  },
  {
    name: 'ROC',
    label: 'Rate of Change (12)',
    shortLabel: 'ROC',
    category: 'OSCILLATOR',
    description: 'Percentage price velocity oscillator',
    defaultParams: { period: 12, source: 'close' },
    paramSchema: [
      { key: 'period', label: 'ROC Period', type: 'number', min: 1, max: 200, step: 1 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS },
    ],
    levelsSchema: {
      enabledByDefault: true,
      overboughtLabel: 'Upper Ref (%)',
      midlineLabel: 'Zero Baseline',
      oversoldLabel: 'Lower Ref (%)',
      min: -50,
      max: 50,
      step: 1,
      defaults: {
        showLevels: true,
        overbought: 10,
        midline: 0,
        oversold: -10,
        shadeZones: false,
        highlightBreach: false,
      },
    },
    defaultColors: ['#22D3EE'],
    colorLabels: ['ROC %'],
    defaultLineWidth: 1.5,
  },
  {
    name: 'AO',
    label: 'Awesome Oscillator (5, 34)',
    shortLabel: 'AO',
    category: 'OSCILLATOR',
    description: 'Median price momentum histogram (Bill Williams)',
    defaultParams: { fast: 5, slow: 34 },
    paramSchema: [
      { key: 'fast', label: 'Fast Period', type: 'number', min: 2, max: 50, step: 1 },
      { key: 'slow', label: 'Slow Period', type: 'number', min: 5, max: 150, step: 1 },
    ],
    defaultColors: ['#10B981', '#EF4444'],
    colorLabels: ['Rising Bar', 'Falling Bar'],
  },
  {
    name: 'HV',
    label: 'Historical Volatility % (20)',
    shortLabel: 'HV%',
    category: 'OSCILLATOR',
    description: 'Annualized realized log-return volatility % with signal MA',
    defaultParams: { period: 20, maPeriod: 50 },
    paramSchema: [
      { key: 'period', label: 'HV Window', type: 'number', min: 5, max: 120, step: 1 },
      { key: 'maPeriod', label: 'Mean HV MA (0=Off)', type: 'number', min: 0, max: 200, step: 1 },
    ],
    levelsSchema: {
      enabledByDefault: true,
      overboughtLabel: 'High Vol Regime (%)',
      midlineLabel: 'Normal Vol (%)',
      oversoldLabel: 'Low Vol Compression (%)',
      min: 0,
      max: 120,
      step: 1,
      defaults: {
        showLevels: true,
        overbought: 45,
        midline: 25,
        oversold: 15,
        shadeZones: false,
        highlightBreach: false,
      },
    },
    defaultColors: ['#FB923C', '#94A3B8'],
    colorLabels: ['HV %', 'Mean HV'],
    defaultLineWidth: 1.5,
  },
];

export const INDICATOR_BY_NAME = new Map<string, IndicatorCatalogItem>(
  INDICATOR_CATALOG.map((item) => [item.name, item])
);

export function createIndicatorInstance(
  name: string,
  overrides?: Partial<IndicatorInstanceConfig>
): IndicatorInstanceConfig {
  const meta = INDICATOR_BY_NAME.get(name);
  const rand = Math.random().toString(36).slice(2, 6);
  return {
    id: overrides?.id ?? `${name.toLowerCase()}_${Date.now().toString(36)}_${rand}`,
    name,
    category: overrides?.category ?? meta?.category ?? 'OSCILLATOR',
    visible: overrides?.visible ?? true,
    params: { ...(meta?.defaultParams ?? {}), ...(overrides?.params ?? {}) },
    levels: meta?.levelsSchema
      ? { ...meta.levelsSchema.defaults, ...(overrides?.levels ?? {}) }
      : overrides?.levels,
    colors: overrides?.colors ? [...overrides.colors] : [...(meta?.defaultColors ?? ['#38BDF8'])],
    lineWidth: overrides?.lineWidth ?? meta?.defaultLineWidth ?? 1.5,
  };
}

export function formatIndicatorParamSummary(inst: IndicatorInstanceConfig): string {
  const p = inst.params;
  switch (inst.name) {
    case 'EMA':
    case 'MA':
    case 'BBI': {
      const nums = [p.p1, p.p2, p.p3, p.p4].filter((v) => typeof v === 'number' && v > 0);
      return nums.join(',');
    }
    case 'HULL_MA':
      return Number(p.p2) > 0 ? `${p.p1},${p.p2}` : `${p.p1}`;
    case 'TEMA':
    case 'MFI':
    case 'CMF':
    case 'ATR':
    case 'WR':
    case 'ROC':
    case 'RS_NIFTY':
    case 'DONCHIAN':
      return `${p.period ?? p.lookback ?? ''}`;
    case 'RSI': {
      const base = `${p.period ?? 14}`;
      const ob = inst.levels?.overbought ?? 70;
      const os = inst.levels?.oversold ?? 30;
      return `${base} · ${ob}/${os}`;
    }
    case 'STOCH_RSI':
      return `${p.rsiPeriod},${p.stochPeriod},${p.kSmooth},${p.dSmooth}`;
    case 'MACD':
      return `${p.fast},${p.slow},${p.signal}`;
    case 'TTM_SQUEEZE':
      return `${p.bbPeriod},${p.kcMult}`;
    case 'OI':
      return `SMA ${p.maPeriod ?? 10}`;
    case 'OI_PCR':
      return 'P−C %';
    case 'BOLL':
    case 'LINEAR_REG':
      return `${p.period},${p.stdDev}`;
    case 'KELTNER':
      return `${p.emaPeriod},${p.atrPeriod},${p.mult}`;
    case 'SUPERTREND':
      return `${p.period},${p.mult}`;
    case 'VWAP':
      return String(p.anchorMode ?? 'ALL');
    case 'ICHIMOKU':
      return `${p.tenkan},${p.kijun},${p.senkouB}`;
    case 'CPR_PIVOTS':
      return `${String(p.formula ?? 'STD').slice(0, 3)}·${String(p.timeframe ?? 'AUTO').slice(0, 1)}`;
    case 'DMI':
      return `${p.diPeriod},${p.adxSmooth}`;
    case 'KDJ':
      return `${p.kPeriod},${p.dPeriod},${p.jSmooth}`;
    case 'CCI':
      return `${p.period}`;
    case 'VOL':
      return [p.ma1, p.ma2].filter((v) => Number(v) > 0).join(',');
    case 'HV':
      return Number(p.maPeriod) > 0 ? `${p.period},${p.maPeriod}` : `${p.period}`;
    case 'AO':
      return `${p.fast},${p.slow}`;
    case 'OBV':
      return Number(p.maPeriod) > 0 ? `MA${p.maPeriod}` : '';
    case 'SAR':
      return `${p.step},${p.maxStep}`;
    default:
      return '';
  }
}

export function buildVelaBuiltinCatalog(
  infos: ReadonlyArray<{
    type: string;
    title: string;
    multiInstance?: boolean;
    supported?: boolean;
  }>
): IndicatorCatalogItem[] {
  const out: IndicatorCatalogItem[] = [];
  for (const info of infos) {
    if (info.type.startsWith('indus.')) continue;
    const desc = getNativeIndicator(info.type);
    const title = desc?.title || info.title || info.type;
    const shortLabel = desc?.shortTitle || title.slice(0, 12);
    const isOverlay = desc ? Boolean(desc.overlay || desc.paneHint === 'price') : false;
    const rawInputs = desc?.inputsSchema ? desc.inputsSchema() : [];
    const defaultParams: Record<string, number | string | boolean> = {};
    const paramSchema: IndicatorParamFieldSchema[] = [];

    for (const inp of rawInputs) {
      const defVal =
        typeof inp.defval === 'number' ||
        typeof inp.defval === 'string' ||
        typeof inp.defval === 'boolean'
          ? inp.defval
          : '';
      defaultParams[inp.key] = defVal;

      if (inp.type === 'bool') {
        paramSchema.push({ key: inp.key, label: inp.title, type: 'boolean', hint: inp.tooltip });
      } else if (inp.type === 'color') {
        paramSchema.push({ key: inp.key, label: inp.title, type: 'color', hint: inp.tooltip });
      } else if (inp.type === 'int' || inp.type === 'float') {
        paramSchema.push({
          key: inp.key,
          label: inp.title,
          type: 'number',
          min: inp.min,
          max: inp.max,
          step: inp.step ?? (inp.type === 'int' ? 1 : 0.1),
          hint: inp.tooltip,
        });
      } else if (Array.isArray(inp.options) && inp.options.length > 0) {
        paramSchema.push({
          key: inp.key,
          label: inp.title,
          type: 'select',
          options: inp.options.map((o) =>
            typeof o === 'string'
              ? { value: o, label: o }
              : { value: String(o.value), label: o.label }
          ),
          hint: inp.tooltip,
        });
      } else {
        paramSchema.push({ key: inp.key, label: inp.title, type: 'text', hint: inp.tooltip });
      }
    }

    out.push({
      name: `VELA_${info.type}`,
      velaType: info.type,
      isVelaBuiltin: true,
      label: title,
      shortLabel,
      category: isOverlay ? 'OVERLAY' : 'OSCILLATOR',
      description: `Vela Built-in · ${isOverlay ? 'Price Overlay' : 'Study Pane'}`,
      defaultParams,
      paramSchema,
      defaultColors: ['#38BDF8'],
      allowMultiple: info.multiInstance !== false,
    });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

export function createVelaIndicatorInstance(
  item: IndicatorCatalogItem,
  overrides?: Partial<IndicatorInstanceConfig>
): IndicatorInstanceConfig {
  return {
    id:
      overrides?.id ??
      `${item.name}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: item.name,
    velaType: item.velaType,
    category: overrides?.category ?? item.category,
    visible: overrides?.visible ?? true,
    params: {
      ...item.defaultParams,
      ...(overrides?.params ?? {}),
    },
    colors: overrides?.colors ? [...overrides.colors] : [...item.defaultColors],
  };
}

export function hydrateIndicatorConfigsFromTemplate(
  tpl: ChartIndicatorTemplate
): { mainConfigs: IndicatorInstanceConfig[]; subConfigs: IndicatorInstanceConfig[] } {
  const mainConfigs =
    Array.isArray(tpl.mainConfigs) && tpl.mainConfigs.length > 0
      ? tpl.mainConfigs.map((c) => createIndicatorInstance(c.name, { ...c, id: undefined }))
      : (tpl.mainIndicators ?? []).map((n) => createIndicatorInstance(n));

  const subConfigs =
    Array.isArray(tpl.subConfigs) && tpl.subConfigs.length > 0
      ? tpl.subConfigs.map((c) => createIndicatorInstance(c.name, { ...c, id: undefined }))
      : (tpl.subIndicators ?? []).map((n) => createIndicatorInstance(n));

  return { mainConfigs, subConfigs };
}

export const STARTER_INDICATOR_TEMPLATES: ChartIndicatorTemplate[] = [
  {
    id: 'tpl_altron_overlay',
    name: 'Altron 7-Star Overlay — 15m ORB · MTF · Confluence',
    description:
      '7-Star 15m IST ORB (2nd close), 27-Level Confluence Targets (40/30/30 Full Exit), Nifty & Auto Sector Context',
    defaultInterval: '15m',
    defaultRange: '1mo',
    mainIndicators: ['ALTRON'],
    subIndicators: ['VOL'],
    mainConfigs: [createIndicatorInstance('ALTRON', { id: 'tpl_altron_1' })],
    subConfigs: [createIndicatorInstance('VOL', { id: 'tpl_altron_vol_1' })],
    createdAtIso: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_gfs_rsi_overlay',
    name: 'GFS RSI (Long + Short) — M/W/D Pullback & Rally',
    description:
      'Grandfather (Monthly) · Father (Weekly) · Son (Daily) RSI Long + Short setup with Entry/SL/T1 & R stats',
    defaultInterval: '1d',
    defaultRange: '1y',
    mainIndicators: ['GFS'],
    subIndicators: ['RSI', 'VOL'],
    mainConfigs: [createIndicatorInstance('GFS', { id: 'tpl_gfs_1' })],
    subConfigs: [
      createIndicatorInstance('RSI', {
        id: 'tpl_gfs_rsi_1',
        levels: { showLevels: true, overbought: 60, midline: 50, oversold: 40 },
      }),
      createIndicatorInstance('VOL', { id: 'tpl_gfs_vol_1' }),
    ],
    createdAtIso: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_swing_vgm',
    name: 'Swing VGM Setup (EMA 20/50/200 + VOL + RSI + RS)',
    description: 'Institutional trend ribbon with Mansfield RS vs Nifty & 70/30 RSI',
    mainIndicators: ['EMA'],
    subIndicators: ['VOL', 'RSI', 'RS_NIFTY'],
    mainConfigs: [createIndicatorInstance('EMA', { id: 'tpl_ema_1' })],
    subConfigs: [
      createIndicatorInstance('VOL', { id: 'tpl_vol_1' }),
      createIndicatorInstance('RSI', { id: 'tpl_rsi_1' }),
      createIndicatorInstance('RS_NIFTY', { id: 'tpl_rs_1' }),
    ],
    createdAtIso: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_mean_reversion',
    name: 'Mean-Reversion Extremes (BB + RSI 80/20 + MFI + CCI)',
    description: 'Tight 80/20 RSI & MFI extremes paired with Bollinger & CCI ±100',
    mainIndicators: ['BOLL', 'EMA'],
    subIndicators: ['RSI', 'MFI', 'CCI'],
    mainConfigs: [
      createIndicatorInstance('BOLL', { id: 'tpl_mr_bb' }),
      createIndicatorInstance('EMA', {
        id: 'tpl_mr_ema',
        params: { p1: 20, p2: 200, p3: 0, p4: 0, source: 'close' },
      }),
    ],
    subConfigs: [
      createIndicatorInstance('RSI', {
        id: 'tpl_mr_rsi',
        params: { period: 14, source: 'close', maType: 'EMA', maPeriod: 9 },
        levels: { showLevels: true, overbought: 80, midline: 50, oversold: 20, shadeZones: true, highlightBreach: true },
      }),
      createIndicatorInstance('MFI', { id: 'tpl_mr_mfi' }),
      createIndicatorInstance('CCI', { id: 'tpl_mr_cci' }),
    ],
    createdAtIso: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_coiled_squeeze',
    name: 'Coiled Spring Squeeze (EMA + KC + TTM Squeeze + VOL)',
    description: 'Volatility compression & squeeze firing detector for base breakouts',
    mainIndicators: ['EMA', 'KELTNER'],
    subIndicators: ['TTM_SQUEEZE', 'VOL'],
    mainConfigs: [
      createIndicatorInstance('EMA', {
        id: 'tpl_sq_ema',
        params: { p1: 20, p2: 50, p3: 0, p4: 0, source: 'close' },
      }),
      createIndicatorInstance('KELTNER', {
        id: 'tpl_sq_kc',
        params: { emaPeriod: 20, atrPeriod: 10, mult: 1.5, source: 'close', showFill: true },
      }),
    ],
    subConfigs: [
      createIndicatorInstance('TTM_SQUEEZE', { id: 'tpl_sq_ttm' }),
      createIndicatorInstance('VOL', { id: 'tpl_sq_vol' }),
    ],
    createdAtIso: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_trend_rider',
    name: 'Trend Rider Pro (SuperTrend + AVWAP + ADX + MACD)',
    description: 'Trend stop-and-flip, 52W-Low anchored VWAP, ADX>25 filter & 4-color MACD',
    mainIndicators: ['SUPERTREND', 'VWAP'],
    subIndicators: ['DMI', 'MACD'],
    mainConfigs: [
      createIndicatorInstance('SUPERTREND', { id: 'tpl_tr_st' }),
      createIndicatorInstance('VWAP', {
        id: 'tpl_tr_vwap',
        params: { anchorMode: 'LOW_52W', showBands: true, bandMult1: 1, bandMult2: 2 },
      }),
    ],
    subConfigs: [
      createIndicatorInstance('DMI', { id: 'tpl_tr_dmi' }),
      createIndicatorInstance('MACD', { id: 'tpl_tr_macd' }),
    ],
    createdAtIso: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_intraday_cpr',
    name: 'Intraday CPR & VWAP Desk (CPR + AVWAP + ST + RSI 9)',
    description: 'Floor Pivot CPR zone, VWAP bands, fast SuperTrend (10,2) & RSI-9 (75/25)',
    mainIndicators: ['CPR_PIVOTS', 'VWAP', 'SUPERTREND'],
    subIndicators: ['VOL', 'RSI'],
    mainConfigs: [
      createIndicatorInstance('CPR_PIVOTS', { id: 'tpl_cpr_piv' }),
      createIndicatorInstance('VWAP', { id: 'tpl_cpr_vwap' }),
      createIndicatorInstance('SUPERTREND', {
        id: 'tpl_cpr_st',
        params: { period: 10, mult: 2, source: 'hl2', showFill: false },
      }),
    ],
    subConfigs: [
      createIndicatorInstance('VOL', { id: 'tpl_cpr_vol' }),
      createIndicatorInstance('RSI', {
        id: 'tpl_cpr_rsi',
        params: { period: 9, source: 'close', maType: 'EMA', maPeriod: 5 },
        levels: { showLevels: true, overbought: 75, midline: 50, oversold: 25, shadeZones: true, highlightBreach: true },
      }),
    ],
    createdAtIso: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_inst_flow',
    name: 'Institutional Flow & Cloud (Ichimoku + CMF + OBV + RS)',
    description: 'Full Kumo Cloud trend paired with Chaikin Money Flow & OBV confirmation',
    mainIndicators: ['ICHIMOKU'],
    subIndicators: ['CMF', 'OBV', 'RS_NIFTY'],
    mainConfigs: [createIndicatorInstance('ICHIMOKU', { id: 'tpl_if_ichi' })],
    subConfigs: [
      createIndicatorInstance('CMF', { id: 'tpl_if_cmf' }),
      createIndicatorInstance('OBV', { id: 'tpl_if_obv' }),
      createIndicatorInstance('RS_NIFTY', { id: 'tpl_if_rs' }),
    ],
    createdAtIso: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_turtle_vol',
    name: 'Turtle Breakout & Volatility (Donchian + ATR% + HV% + VOL)',
    description: '20-day channel breakouts with realized volatility & ATR% sizing',
    mainIndicators: ['DONCHIAN', 'HULL_MA'],
    subIndicators: ['ATR', 'HV', 'VOL'],
    mainConfigs: [
      createIndicatorInstance('DONCHIAN', { id: 'tpl_tv_dc' }),
      createIndicatorInstance('HULL_MA', { id: 'tpl_tv_hma' }),
    ],
    subConfigs: [
      createIndicatorInstance('ATR', { id: 'tpl_tv_atr', params: { period: 14, asPct: true } }),
      createIndicatorInstance('HV', { id: 'tpl_tv_hv' }),
      createIndicatorInstance('VOL', { id: 'tpl_tv_vol' }),
    ],
    createdAtIso: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_hilega_milega_early',
    name: 'Hilega-Milega Early Lead (EMA 8/20 + HM Oscillator)',
    description: 'Early entries & exits before WMA>50 with EMA(8/20) overlay, momentum spread & divergence signals',
    mainIndicators: ['HILEGA_MILEGA_OVERLAY', 'BOLL'],
    subIndicators: ['HILEGA_MILEGA', 'VOL'],
    mainConfigs: [
      createIndicatorInstance('HILEGA_MILEGA_OVERLAY', { id: 'tpl_hm_overlay' }),
      createIndicatorInstance('BOLL', { id: 'tpl_hm_bb', params: { period: 20, stdDev: 2, source: 'close', showFill: false } }),
    ],
    subConfigs: [
      createIndicatorInstance('HILEGA_MILEGA', { id: 'tpl_hm_osc' }),
      createIndicatorInstance('VOL', { id: 'tpl_hm_vol' }),
    ],
    createdAtIso: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'tpl_inst_clean',
    name: 'Clean Price Action (EMA 20/200 + VOL)',
    description: 'Minimal price-first layout with key moving averages and volume',
    mainIndicators: ['EMA'],
    subIndicators: ['VOL'],
    mainConfigs: [
      createIndicatorInstance('EMA', {
        id: 'tpl_cl_ema',
        params: { p1: 20, p2: 200, p3: 0, p4: 0, source: 'close' },
      }),
    ],
    subConfigs: [createIndicatorInstance('VOL', { id: 'tpl_cl_vol' })],
    createdAtIso: '2026-01-01T00:00:00.000Z',
  },
];

export interface MultichartWorkspacePreset {
  id: string;
  name: string;
  description: string;
  layoutMode: ChartLayoutMode;
  syncSymbol: boolean;
  syncInterval: boolean;
  syncCrosshair: boolean;
  syncScroll: boolean;
  syncIndicators: boolean;
  mode: 'MTF_ACTIVE' | 'INDEX_PULSE' | 'SECTOR_PEERS' | 'WATCHLIST_GRID' | 'FNO_ATM_TRIAD';
  paneSpecs: Array<{
    symbol?: string;
    interval: ChartInterval;
    range: string;
    mainNames: string[];
    subNames: string[];
  }>;
}

export const MULTICHART_PRESETS: MultichartWorkspacePreset[] = [
  {
    id: 'mc_mtf_1plus2',
    name: 'MTF Top-Down (1+2)',
    description: 'Primary Daily chart left · Weekly Macro & 1H Execution stacked right',
    layoutMode: '1+2',
    syncSymbol: true,
    syncInterval: false,
    syncCrosshair: true,
    syncScroll: false,
    syncIndicators: false,
    mode: 'MTF_ACTIVE',
    paneSpecs: [
      { interval: '1d', range: '1y', mainNames: ['EMA', 'SUPERTREND'], subNames: ['VOL', 'RSI', 'RS_NIFTY'] },
      { interval: '1w', range: '5y', mainNames: ['EMA'], subNames: ['MACD', 'RS_NIFTY'] },
      { interval: '1h', range: '3mo', mainNames: ['VWAP', 'CPR_PIVOTS'], subNames: ['RSI', 'STOCH_RSI'] },
    ],
  },
  {
    id: 'mc_mtf_triple',
    name: 'Triple Screen (1W | 1D | 1H)',
    description: 'Elder Triple-Screen multi-timeframe view synced to active ticker',
    layoutMode: '1x3',
    syncSymbol: true,
    syncInterval: false,
    syncCrosshair: true,
    syncScroll: false,
    syncIndicators: false,
    mode: 'MTF_ACTIVE',
    paneSpecs: [
      { interval: '1w', range: '5y', mainNames: ['EMA'], subNames: ['MACD', 'RS_NIFTY'] },
      { interval: '1d', range: '1y', mainNames: ['EMA', 'BOLL'], subNames: ['VOL', 'RSI'] },
      { interval: '1h', range: '3mo', mainNames: ['VWAP', 'SUPERTREND'], subNames: ['STOCH_RSI'] },
    ],
  },
  {
    id: 'mc_mtf_quad',
    name: 'MTF 4-Screen (1W · 1D · 1H · 15m)',
    description: 'Full 4-timeframe cascade for the active stock with tailored studies',
    layoutMode: '2x2',
    syncSymbol: true,
    syncInterval: false,
    syncCrosshair: true,
    syncScroll: false,
    syncIndicators: false,
    mode: 'MTF_ACTIVE',
    paneSpecs: [
      { interval: '1w', range: '5y', mainNames: ['EMA'], subNames: ['MACD'] },
      { interval: '1d', range: '1y', mainNames: ['EMA', 'BOLL'], subNames: ['VOL', 'RSI'] },
      { interval: '1h', range: '3mo', mainNames: ['SUPERTREND', 'VWAP'], subNames: ['RSI'] },
      { interval: '15m', range: '1mo', mainNames: ['CPR_PIVOTS', 'VWAP'], subNames: ['VOL'] },
    ],
  },
  {
    id: 'mc_index_pulse',
    name: 'NSE Index Pulse Quad (2x2)',
    description: 'Nifty 50, Bank Nifty, Nifty IT & Nifty Midcap 100 time-synced on Daily',
    layoutMode: '2x2',
    syncSymbol: false,
    syncInterval: true,
    syncCrosshair: true,
    syncScroll: true,
    syncIndicators: true,
    mode: 'INDEX_PULSE',
    paneSpecs: [
      { symbol: 'NIFTY 50', interval: '1d', range: '1y', mainNames: ['EMA', 'SUPERTREND'], subNames: ['VOL', 'RSI'] },
      { symbol: 'BANK NIFTY', interval: '1d', range: '1y', mainNames: ['EMA', 'SUPERTREND'], subNames: ['VOL', 'RSI'] },
      { symbol: 'NIFTY IT', interval: '1d', range: '1y', mainNames: ['EMA', 'SUPERTREND'], subNames: ['VOL', 'RSI'] },
      { symbol: 'NIFTY MIDCAP 100', interval: '1d', range: '1y', mainNames: ['EMA', 'SUPERTREND'], subNames: ['VOL', 'RSI'] },
    ],
  },
  {
    id: 'mc_sector_peers',
    name: 'Sector Peer Radar (2x2)',
    description: 'Active stock + top 3 VGM peers in the same sector with RS & Volume',
    layoutMode: '2x2',
    syncSymbol: false,
    syncInterval: true,
    syncCrosshair: true,
    syncScroll: true,
    syncIndicators: false,
    mode: 'SECTOR_PEERS',
    paneSpecs: [
      { interval: '1d', range: '1y', mainNames: ['EMA'], subNames: ['RS_NIFTY', 'RSI'] },
      { interval: '1d', range: '1y', mainNames: ['EMA'], subNames: ['RS_NIFTY', 'RSI'] },
      { interval: '1d', range: '1y', mainNames: ['EMA'], subNames: ['RS_NIFTY', 'RSI'] },
      { interval: '1d', range: '1y', mainNames: ['EMA'], subNames: ['RS_NIFTY', 'RSI'] },
    ],
  },
  {
    id: 'mc_scanner_6',
    name: '6-Chart Market Matrix (2x3)',
    description: 'Scan 6 stocks simultaneously from your active Watchlist or Screener',
    layoutMode: '2x3',
    syncSymbol: false,
    syncInterval: true,
    syncCrosshair: true,
    syncScroll: true,
    syncIndicators: true,
    mode: 'WATCHLIST_GRID',
    paneSpecs: Array.from({ length: 6 }, () => ({
      interval: '1d' as ChartInterval,
      range: '1y',
      mainNames: ['EMA'],
      subNames: ['VOL', 'RSI'],
    })),
  },
  {
    id: 'mc_mtf_anchor_3',
    name: 'MTF Anchor + 3 Stack (1+3)',
    description: 'Primary Daily chart left · Weekly, 1H & 15m stacked right',
    layoutMode: '1+3',
    syncSymbol: true,
    syncInterval: false,
    syncCrosshair: true,
    syncScroll: false,
    syncIndicators: false,
    mode: 'MTF_ACTIVE',
    paneSpecs: [
      { interval: '1d', range: '1y', mainNames: ['EMA', 'SUPERTREND'], subNames: ['VOL', 'RSI', 'RS_NIFTY'] },
      { interval: '1w', range: '5y', mainNames: ['EMA'], subNames: ['MACD'] },
      { interval: '1h', range: '3mo', mainNames: ['VWAP'], subNames: ['RSI'] },
      { interval: '15m', range: '1mo', mainNames: ['CPR_PIVOTS', 'VWAP'], subNames: ['VOL'] },
    ],
  },
  {
    id: 'mc_scanner_8',
    name: '8-Chart Market Matrix (2x4)',
    description: 'Scan 8 stocks simultaneously from your active Watchlist or Screener',
    layoutMode: '2x4',
    syncSymbol: false,
    syncInterval: true,
    syncCrosshair: true,
    syncScroll: true,
    syncIndicators: true,
    mode: 'WATCHLIST_GRID',
    paneSpecs: Array.from({ length: 8 }, () => ({
      interval: '1d' as ChartInterval,
      range: '1y',
      mainNames: ['EMA'],
      subNames: ['VOL', 'RSI'],
    })),
  },
  {
    id: 'mc_fno_atm_triad',
    name: 'F&O Spot/Fut + ATM CE/PE (1+2)',
    description: 'Spot or Near Future hero left · ATM Call (top) & ATM Put (bottom) stacked right',
    layoutMode: '1+2',
    syncSymbol: false,
    syncInterval: true,
    syncCrosshair: true,
    syncScroll: true,
    syncIndicators: false,
    mode: 'FNO_ATM_TRIAD',
    paneSpecs: [
      { interval: '5m', range: '5d', mainNames: ['VWAP', 'EMA'], subNames: ['VOL', 'RSI'] },
      { interval: '5m', range: '5d', mainNames: ['VWAP'], subNames: ['VOL', 'RSI'] },
      { interval: '5m', range: '5d', mainNames: ['VWAP'], subNames: ['VOL', 'RSI'] },
    ],
  },
];
