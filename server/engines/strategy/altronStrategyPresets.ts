import type { StrategyConfig } from '../../../src/types/strategy.ts';

/**
 * First-class Altron 7-Star ORB strategy presets registered in the desk Strategy Catalog.
 * Used across Chart Overlays, Strategy Leaderboard, and 15m Multi-Star Backtesting.
 */
export const ALTRON_STRATEGIES: StrategyConfig[] = [
  {
    id: 'FNO_ALTRON_7STAR_ORB',
    name: 'Altron 7-Star ORB Full Confluence (15m)',
    shortName: 'Altron 7★ ORB',
    segment: 'FNO',
    regime: 'BULLISH',
    instrumentType: 'FUT',
    universe: 'FNO_ELIGIBLE',
    timeframe: '15m',
    product: 'MIS',
    description:
      '7/7 Star intraday ORB breakout: 15m/1H/4H/1D MTF Supertrend, Fast EMA(9/21), RSI+MACD+Same-Slot Volume(10d), 2nd OR close, Gap/SL ATR check, 27-level Confluence room-to-run, and Nifty+Auto Sector context. Full exit across T1/T2/T3 (40/30/30).',
    onlineEdgeSource: 'Altron 7-Star ORB v6 Pine Confluence System',
    tags: ['Altron', '7-Star', 'ORB', 'MTF', 'Sector RS', 'Full Exit'],
    requiredIndicators: [
      'supertrendDir',
      'ema9',
      'ema21',
      'ema50',
      'rsi14',
      'macdHist',
      'volRatio20d',
      'orbBreakout',
      'close',
    ],
    marketFilters: {
      all: [
        { field: 'supertrendDir', op: 'eq', value: 'BULLISH' },
        { field: 'close', op: 'gt', refField: 'ema50' },
        { field: 'volRatio20d', op: 'gte', value: 1.2 },
      ],
    },
    entryTriggers: {
      all: [
        { field: 'orbBreakout', op: 'eq', value: 'HIGH_BREAK' },
        { field: 'ema9', op: 'gt', refField: 'ema21' },
        { field: 'rsi14', op: 'gte', value: 55 },
        { field: 'macdHist', op: 'gt', value: 0 },
      ],
    },
    legs: [{ legId: 'altron_7s_fut', side: 'BUY', instrument: 'FUT', lots: 1, expiryRule: 'CURRENT_MONTH' }],
    exitRules: {
      targetType: 'PCT_RETURN',
      stopType: 'SUPERTREND_FLIP',
      maxHoldingDays: 1,
      intradaySquareOffIst: '15:15',
    },
    riskRules: {
      capitalRiskPct: 1.5,
      stopLossPct: 1.8,
      targetPct: 3.6,
      trailingStopPct: 0.9,
      trailActivationPct: 1.4,
      maxLossPct: 2.0,
      maxDailyLossPct: 3.0,
      atrStopMultiple: 1.8,
    },
  },
  {
    id: 'FNO_ALTRON_6STAR_ORB',
    name: 'Altron 6-Star High-Conviction ORB (15m)',
    shortName: 'Altron 6★ ORB',
    segment: 'FNO',
    regime: 'BULLISH',
    instrumentType: 'FUT',
    universe: 'FNO_ELIGIBLE',
    timeframe: '15m',
    product: 'MIS',
    description:
      'Any 6/7 Altron star combination reaching threshold (tolerating 1 missed star such as 1D lagging or slight sector lag). Intraday ORB 2nd-close entry with 27-level confluence T1/T2/T3 full exit (40/30/30, no runner).',
    onlineEdgeSource: 'Altron 7-Star ORB v6 (6★ Flexible Combination Tier)',
    tags: ['Altron', '6-Star', 'ORB', 'MTF', 'Full Exit'],
    requiredIndicators: [
      'supertrendDir',
      'ema9',
      'ema21',
      'rsi14',
      'macdHist',
      'volRatio20d',
      'orbBreakout',
      'close',
    ],
    marketFilters: {
      all: [
        { field: 'supertrendDir', op: 'eq', value: 'BULLISH' },
        { field: 'volRatio20d', op: 'gte', value: 1.15 },
      ],
    },
    entryTriggers: {
      all: [
        { field: 'orbBreakout', op: 'eq', value: 'HIGH_BREAK' },
        { field: 'ema9', op: 'gt', refField: 'ema21' },
        { field: 'rsi14', op: 'gte', value: 53 },
      ],
    },
    legs: [{ legId: 'altron_6s_fut', side: 'BUY', instrument: 'FUT', lots: 1, expiryRule: 'CURRENT_MONTH' }],
    exitRules: {
      targetType: 'PCT_RETURN',
      stopType: 'SUPERTREND_FLIP',
      maxHoldingDays: 1,
      intradaySquareOffIst: '15:15',
    },
    riskRules: {
      capitalRiskPct: 1.5,
      stopLossPct: 2.0,
      targetPct: 3.4,
      trailingStopPct: 1.0,
      trailActivationPct: 1.2,
      maxLossPct: 2.2,
      maxDailyLossPct: 3.0,
      atrStopMultiple: 2.0,
    },
  },
  {
    id: 'FNO_ALTRON_5STAR_ORB',
    name: 'Altron 5-Star Core + Room ORB (15m)',
    shortName: 'Altron 5★ ORB',
    segment: 'FNO',
    regime: 'BULLISH',
    instrumentType: 'FUT',
    universe: 'FNO_ELIGIBLE',
    timeframe: '15m',
    product: 'MIS',
    description:
      'Any 5/7 Altron star combination reaching threshold for higher trade frequency while still filtering weak momentum & congested pivot zones. Full exit T1/T2/T3 (40/30/30) with Ratchet SL & Failed-BO protection.',
    onlineEdgeSource: 'Altron 7-Star ORB v6 (5★ Active Combination Tier)',
    tags: ['Altron', '5-Star', 'ORB', 'High Frequency', 'Full Exit'],
    requiredIndicators: [
      'supertrendDir',
      'ema9',
      'ema21',
      'rsi14',
      'volRatio20d',
      'orbBreakout',
      'close',
    ],
    marketFilters: {
      all: [
        { field: 'supertrendDir', op: 'eq', value: 'BULLISH' },
        { field: 'volRatio20d', op: 'gte', value: 1.05 },
      ],
    },
    entryTriggers: {
      all: [
        { field: 'orbBreakout', op: 'eq', value: 'HIGH_BREAK' },
        { field: 'rsi14', op: 'gte', value: 50 },
      ],
    },
    legs: [{ legId: 'altron_5s_fut', side: 'BUY', instrument: 'FUT', lots: 1, expiryRule: 'CURRENT_MONTH' }],
    exitRules: {
      targetType: 'PCT_RETURN',
      stopType: 'SUPERTREND_FLIP',
      maxHoldingDays: 1,
      intradaySquareOffIst: '15:15',
    },
    riskRules: {
      capitalRiskPct: 1.5,
      stopLossPct: 2.2,
      targetPct: 3.2,
      trailingStopPct: 1.0,
      trailActivationPct: 1.1,
      maxLossPct: 2.4,
      maxDailyLossPct: 3.0,
      atrStopMultiple: 2.0,
    },
  },
];
