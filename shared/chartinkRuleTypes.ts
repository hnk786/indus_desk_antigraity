/**
 * Shared Chartink-style No-Code Strategy Lab & Screener types,
 * starter templates, English sentence formatter, and 0-API deterministic parser.
 */

export type RuleTimeframe = '5m' | '15m' | '1h' | '1d' | '1w' | '1M';
export type ChartinkUniverse = 'ALL' | 'NIFTY_50' | 'NIFTY_500' | 'FNO';

export type OperandKind =
  | 'close'
  | 'open'
  | 'high'
  | 'low'
  | 'volume'
  | 'sma'
  | 'ema'
  | 'wma'
  | 'hma'
  | 'rsi'
  | 'adx'
  | 'plus_di'
  | 'minus_di'
  | 'cci'
  | 'mfi'
  | 'stoch_k'
  | 'stoch_d'
  | 'atr'
  | 'roc'
  | 'pct_change'
  | 'body_pct'
  | 'range_pct'
  | 'dist_from_high_pct'
  | 'macd_line'
  | 'macd_signal'
  | 'macd_hist'
  | 'bb_upper'
  | 'bb_lower'
  | 'bb_width'
  | 'supertrend'
  | 'vwap'
  | 'sma_vol'
  | 'ema_vol'
  | 'obv'
  | 'max_high'
  | 'min_low'
  | 'number';

export type RuleOp =
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'eq'
  | 'neq'
  | 'cross_above'
  | 'cross_below'
  | 'cross_above_within'
  | 'cross_below_within'
  | 'between'
  | 'not_between';

export interface OperandSpec {
  kind: OperandKind;
  timeframe: RuleTimeframe;
  offset: number; // 0 = latest bar, 1 = 1 bar ago, etc.
  period?: number;
  mult?: number; // arithmetic multiplier on operand value, default 1
  addOffset?: number; // optional + / - constant offset after mult
  value?: number; // used when kind === 'number'
}

export interface ChartinkClause {
  type: 'clause';
  id: string;
  left: OperandSpec;
  op: RuleOp;
  right: OperandSpec;
  disabled?: boolean; // Eye mute toggle
  rangeMin?: number; // Used for between / not_between
  rangeMax?: number;
  withinBars?: number; // Used for cross_above_within / cross_below_within
}

export interface ChartinkGroup {
  type: 'group';
  id: string;
  mode: 'ALL' | 'ANY' | 'NONE';
  disabled?: boolean;
  children: Array<ChartinkClause | ChartinkGroup>;
}

export interface ChartinkTemplate {
  id: string;
  name: string;
  badge: string;
  description: string;
  defaultUniverse: ChartinkUniverse;
  group: ChartinkGroup;
}

export interface ChartinkSavedScan {
  id: string;
  name: string;
  universe: ChartinkUniverse;
  group: ChartinkGroup;
  createdAtIso: string;
  updatedAtIso: string;
  lastMatchCount?: number;
  lastRunAtIso?: string;
}

export interface ChartinkScanMatch {
  symbol: string;
  close: number;
  changePct: number;
  volume: number;
  volRatio20: number | null;
  rsi14: number | null;
  matchedSummary: string;
  barTimeIso: string;
  isFno: boolean;
}

export interface ChartinkBacktestParams {
  timeframe: RuleTimeframe;
  direction: 'LONG' | 'SHORT';
  targetPct: number;
  slPct: number;
  maxHoldBars: number;
  lookbackBars: number;
  costPct: number;
}

export interface ChartinkBacktestTrade {
  symbol: string;
  entryTimeIso: string;
  exitTimeIso: string;
  entryPrice: number;
  exitPrice: number;
  returnPct: number;
  netPct: number;
  exitReason: 'TARGET' | 'SL' | 'MAX_HOLD';
  barsHeld: number;
}

export interface ChartinkBacktestResult {
  ok: boolean;
  elapsedMs: number;
  symbolsTested: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  avgReturnPct: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  equityCurve: Array<{ idx: number; label: string; equityPct: number }>;
  trades: ChartinkBacktestTrade[];
  error?: string;
}

export const RULE_TIMEFRAMES: Array<{ id: RuleTimeframe; label: string; shortLabel: string }> = [
  { id: '5m', label: '5 min', shortLabel: '5m' },
  { id: '15m', label: '15 min', shortLabel: '15m' },
  { id: '1h', label: '1 Hour', shortLabel: '1h' },
  { id: '1d', label: 'Daily', shortLabel: '1d' },
  { id: '1w', label: 'Weekly', shortLabel: '1w' },
  { id: '1M', label: 'Monthly', shortLabel: '1M' },
];

export const OPERAND_META: Record<
  OperandKind,
  { label: string; hasPeriod: boolean; defaultPeriod?: number; group: string }
> = {
  close: { label: 'Close', hasPeriod: false, group: 'Price & Volume' },
  open: { label: 'Open', hasPeriod: false, group: 'Price & Volume' },
  high: { label: 'High', hasPeriod: false, group: 'Price & Volume' },
  low: { label: 'Low', hasPeriod: false, group: 'Price & Volume' },
  volume: { label: 'Volume', hasPeriod: false, group: 'Price & Volume' },
  sma_vol: { label: 'SMA(Vol)', hasPeriod: true, defaultPeriod: 20, group: 'Price & Volume' },
  ema_vol: { label: 'EMA(Vol)', hasPeriod: true, defaultPeriod: 20, group: 'Price & Volume' },
  obv: { label: 'OBV', hasPeriod: false, group: 'Price & Volume' },
  pct_change: { label: '% Change', hasPeriod: true, defaultPeriod: 1, group: 'Price & Volume' },
  body_pct: { label: 'Candle Body %', hasPeriod: false, group: 'Price & Volume' },
  range_pct: { label: 'Candle Range %', hasPeriod: false, group: 'Price & Volume' },
  dist_from_high_pct: { label: 'Dist from High %', hasPeriod: true, defaultPeriod: 20, group: 'Range' },
  sma: { label: 'SMA', hasPeriod: true, defaultPeriod: 20, group: 'Moving Averages' },
  ema: { label: 'EMA', hasPeriod: true, defaultPeriod: 20, group: 'Moving Averages' },
  wma: { label: 'WMA', hasPeriod: true, defaultPeriod: 20, group: 'Moving Averages' },
  hma: { label: 'HMA', hasPeriod: true, defaultPeriod: 21, group: 'Moving Averages' },
  rsi: { label: 'RSI', hasPeriod: true, defaultPeriod: 14, group: 'Momentum' },
  cci: { label: 'CCI', hasPeriod: true, defaultPeriod: 20, group: 'Momentum' },
  mfi: { label: 'MFI', hasPeriod: true, defaultPeriod: 14, group: 'Momentum' },
  stoch_k: { label: 'Stoch %K', hasPeriod: true, defaultPeriod: 14, group: 'Momentum' },
  stoch_d: { label: 'Stoch %D', hasPeriod: true, defaultPeriod: 14, group: 'Momentum' },
  macd_line: { label: 'MACD Line', hasPeriod: false, group: 'Momentum' },
  macd_signal: { label: 'MACD Signal', hasPeriod: false, group: 'Momentum' },
  macd_hist: { label: 'MACD Hist', hasPeriod: false, group: 'Momentum' },
  adx: { label: 'ADX', hasPeriod: true, defaultPeriod: 14, group: 'Momentum' },
  plus_di: { label: '+DI', hasPeriod: true, defaultPeriod: 14, group: 'Momentum' },
  minus_di: { label: '-DI', hasPeriod: true, defaultPeriod: 14, group: 'Momentum' },
  roc: { label: 'ROC %', hasPeriod: true, defaultPeriod: 10, group: 'Momentum' },
  atr: { label: 'ATR', hasPeriod: true, defaultPeriod: 14, group: 'Volatility' },
  bb_upper: { label: 'BB Upper', hasPeriod: true, defaultPeriod: 20, group: 'Volatility' },
  bb_lower: { label: 'BB Lower', hasPeriod: true, defaultPeriod: 20, group: 'Volatility' },
  bb_width: { label: 'BB Width %', hasPeriod: true, defaultPeriod: 20, group: 'Volatility' },
  supertrend: { label: 'SuperTrend', hasPeriod: true, defaultPeriod: 10, group: 'Trend' },
  vwap: { label: 'VWAP', hasPeriod: false, group: 'Trend' },
  max_high: { label: 'Max High', hasPeriod: true, defaultPeriod: 20, group: 'Range' },
  min_low: { label: 'Min Low', hasPeriod: true, defaultPeriod: 20, group: 'Range' },
  number: { label: 'Number', hasPeriod: false, group: 'Value' },
};

export const RULE_OP_LABELS: Record<RuleOp, string> = {
  gt: 'Greater than (>)',
  gte: 'Greater or equal (≥)',
  lt: 'Less than (<)',
  lte: 'Less or equal (≤)',
  eq: 'Equals (=)',
  neq: 'Not equal (≠)',
  cross_above: 'Crossed above ↗',
  cross_below: 'Crossed below ↘',
  cross_above_within: 'Crossed above within N bars',
  cross_below_within: 'Crossed below within N bars',
  between: 'Between (Range)',
  not_between: 'Outside range (Not between)',
};

export function isRangeOp(op: RuleOp): boolean {
  return op === 'between' || op === 'not_between';
}

export function isWithinOp(op: RuleOp): boolean {
  return op === 'cross_above_within' || op === 'cross_below_within';
}

export function formatOperand(op: OperandSpec): string {
  if (op.kind === 'number') {
    return String(Number.isFinite(op.value) ? op.value : 0);
  }
  const meta = OPERAND_META[op.kind];
  const offsetStr = op.offset <= 0 ? 'Latest' : `${op.offset} bar${op.offset === 1 ? '' : 's'} ago`;
  const base = meta.hasPeriod ? `${meta.label}(${op.period ?? meta.defaultPeriod ?? 14})` : meta.label;
  const multStr = op.mult && Math.abs(op.mult - 1) > 0.0001 ? `${op.mult} × ` : '';
  const addStr =
    op.addOffset && Math.abs(op.addOffset) > 0.0001
      ? op.addOffset > 0
        ? ` + ${op.addOffset}`
        : ` - ${Math.abs(op.addOffset)}`
      : '';
  return `${multStr}${op.timeframe} ${offsetStr} ${base}${addStr}`;
}

export function formatChartinkClause(clause: ChartinkClause): string {
  if (clause.op === 'between') {
    return `${formatOperand(clause.left)} between ${clause.rangeMin ?? 0} and ${clause.rangeMax ?? 100}`;
  }
  if (clause.op === 'not_between') {
    return `${formatOperand(clause.left)} not between ${clause.rangeMin ?? 0} and ${clause.rangeMax ?? 100}`;
  }
  if (clause.op === 'cross_above_within') {
    return `${formatOperand(clause.left)} crossed above ${formatOperand(clause.right)} within ${clause.withinBars ?? 3} bars`;
  }
  if (clause.op === 'cross_below_within') {
    return `${formatOperand(clause.left)} crossed below ${formatOperand(clause.right)} within ${clause.withinBars ?? 3} bars`;
  }
  const opText: Record<RuleOp, string> = {
    gt: '>',
    gte: '≥',
    lt: '<',
    lte: '≤',
    eq: '=',
    neq: '≠',
    cross_above: 'crossed above',
    cross_below: 'crossed below',
    cross_above_within: 'crossed above within',
    cross_below_within: 'crossed below within',
    between: 'between',
    not_between: 'not between',
  };
  return `${formatOperand(clause.left)} ${opText[clause.op]} ${formatOperand(clause.right)}`;
}

export function formatChartinkGroup(group: ChartinkGroup): string {
  const active = group.children.filter((c) => !c.disabled);
  if (!active.length) return 'No active filters';
  const joiner = group.mode === 'ANY' ? ' OR ' : ' AND ';
  const body = active
    .map((ch) => (ch.type === 'clause' ? formatChartinkClause(ch) : `(${formatChartinkGroup(ch)})`))
    .join(joiner);
  return group.mode === 'NONE' ? `NOT (${body})` : body;
}

export function cloneChartinkNode<T extends ChartinkClause | ChartinkGroup>(node: T): T {
  if (node.type === 'clause') {
    return {
      ...node,
      id: nextRuleId('c'),
      left: { ...node.left },
      right: { ...node.right },
    } as T;
  }
  return {
    ...node,
    id: nextRuleId('g'),
    children: node.children.map((ch) => cloneChartinkNode(ch)),
  } as T;
}

export function moveChildInGroup(
  group: ChartinkGroup,
  childId: string,
  direction: 'up' | 'down'
): ChartinkGroup {
  const idx = group.children.findIndex((c) => c.id === childId);
  if (idx >= 0) {
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= group.children.length) return group;
    const next = [...group.children];
    const tmp = next[idx];
    next[idx] = next[swapIdx];
    next[swapIdx] = tmp;
    return { ...group, children: next };
  }
  return {
    ...group,
    children: group.children.map((ch) =>
      ch.type === 'group' ? moveChildInGroup(ch, childId, direction) : ch
    ),
  };
}

let uidSeq = 1;
export function nextRuleId(prefix = 'r'): string {
  uidSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${uidSeq}`;
}

export function createDefaultClause(tf: RuleTimeframe = '1d'): ChartinkClause {
  return {
    type: 'clause',
    id: nextRuleId('c'),
    left: { kind: 'close', timeframe: tf, offset: 0 },
    op: 'gt',
    right: { kind: 'ema', timeframe: tf, offset: 0, period: 20, mult: 1 },
  };
}

export const CHARTINK_TEMPLATES: ChartinkTemplate[] = [
  {
    id: 'golden_cross_20_50',
    name: 'Golden Cross (EMA 20 × 50)',
    badge: 'Trend',
    description: 'Daily EMA(20) just crossed above EMA(50) with RSI > 52.',
    defaultUniverse: 'NIFTY_500',
    group: {
      type: 'group',
      id: 'tpl_gc',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'gc_1',
          left: { kind: 'ema', timeframe: '1d', offset: 0, period: 20 },
          op: 'cross_above',
          right: { kind: 'ema', timeframe: '1d', offset: 0, period: 50 },
        },
        {
          type: 'clause',
          id: 'gc_2',
          left: { kind: 'rsi', timeframe: '1d', offset: 0, period: 14 },
          op: 'gt',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 52 },
        },
      ],
    },
  },
  {
    id: 'rsi_momentum_breakout',
    name: 'RSI(14) Bullish Breakout',
    badge: 'Momentum',
    description: 'Daily RSI crossed above 60 with strong volume > 1.5× 20D avg.',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_rsi',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'rsi_1',
          left: { kind: 'rsi', timeframe: '1d', offset: 0, period: 14 },
          op: 'cross_above',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 60 },
        },
        {
          type: 'clause',
          id: 'rsi_2',
          left: { kind: 'volume', timeframe: '1d', offset: 0 },
          op: 'gt',
          right: { kind: 'sma_vol', timeframe: '1d', offset: 0, period: 20, mult: 1.5 },
        },
      ],
    },
  },
  {
    id: 'volume_shock_2x',
    name: 'Volume Shock (2× Avg)',
    badge: 'Volume',
    description: 'Green candle with volume > 2× 20-day average and price above EMA(20).',
    defaultUniverse: 'NIFTY_500',
    group: {
      type: 'group',
      id: 'tpl_vol',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'vol_1',
          left: { kind: 'volume', timeframe: '1d', offset: 0 },
          op: 'gt',
          right: { kind: 'sma_vol', timeframe: '1d', offset: 0, period: 20, mult: 2 },
        },
        {
          type: 'clause',
          id: 'vol_2',
          left: { kind: 'close', timeframe: '1d', offset: 0 },
          op: 'gt',
          right: { kind: 'open', timeframe: '1d', offset: 0 },
        },
        {
          type: 'clause',
          id: 'vol_3',
          left: { kind: 'close', timeframe: '1d', offset: 0 },
          op: 'gt',
          right: { kind: 'ema', timeframe: '1d', offset: 0, period: 20 },
        },
      ],
    },
  },
  {
    id: 'high_20d_breakout',
    name: '20-Day High Breakout',
    badge: 'Breakout',
    description: 'Latest close broke above previous 20-day highest high.',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_20h',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'h20_1',
          left: { kind: 'close', timeframe: '1d', offset: 0 },
          op: 'gt',
          right: { kind: 'max_high', timeframe: '1d', offset: 1, period: 20 },
        },
        {
          type: 'clause',
          id: 'h20_2',
          left: { kind: 'volume', timeframe: '1d', offset: 0 },
          op: 'gt',
          right: { kind: 'sma_vol', timeframe: '1d', offset: 0, period: 20, mult: 1.2 },
        },
      ],
    },
  },
  {
    id: 'bb_squeeze_breakout',
    name: 'Bollinger Squeeze Breakout',
    badge: 'Volatility',
    description: 'Tight BB width (< 10%) breaking above upper Bollinger Band.',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_bb',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'bb_1',
          left: { kind: 'bb_width', timeframe: '1d', offset: 1, period: 20 },
          op: 'lt',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 10 },
        },
        {
          type: 'clause',
          id: 'bb_2',
          left: { kind: 'close', timeframe: '1d', offset: 0 },
          op: 'cross_above',
          right: { kind: 'bb_upper', timeframe: '1d', offset: 0, period: 20 },
        },
      ],
    },
  },
  {
    id: 'mtf_pullback_1d_15m',
    name: 'Multi-TF Pullback (1D + 15m)',
    badge: 'MTF',
    description: 'Daily uptrend (Close > SMA 50) + 15m RSI crossing back above 45.',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_mtf',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'mtf_1',
          left: { kind: 'close', timeframe: '1d', offset: 0 },
          op: 'gt',
          right: { kind: 'sma', timeframe: '1d', offset: 0, period: 50 },
        },
        {
          type: 'clause',
          id: 'mtf_2',
          left: { kind: 'rsi', timeframe: '15m', offset: 0, period: 14 },
          op: 'cross_above',
          right: { kind: 'number', timeframe: '15m', offset: 0, value: 45 },
        },
      ],
    },
  },
  {
    id: 'supertrend_flip',
    name: 'SuperTrend Flip Bullish',
    badge: 'Intraday',
    description: '15m close just crossed above SuperTrend(10,3).',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_st',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'st_1',
          left: { kind: 'close', timeframe: '15m', offset: 0 },
          op: 'cross_above',
          right: { kind: 'supertrend', timeframe: '15m', offset: 0, period: 10 },
        },
        {
          type: 'clause',
          id: 'st_2',
          left: { kind: 'volume', timeframe: '15m', offset: 0 },
          op: 'gt',
          right: { kind: 'sma_vol', timeframe: '15m', offset: 0, period: 20, mult: 1.3 },
        },
      ],
    },
  },
  {
    id: 'bearish_breakdown',
    name: 'Bearish Breakdown (EMA 50)',
    badge: 'Short',
    description: 'Close broke below EMA(50) with weak RSI < 42.',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_bear',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'br_1',
          left: { kind: 'close', timeframe: '1d', offset: 0 },
          op: 'cross_below',
          right: { kind: 'ema', timeframe: '1d', offset: 0, period: 50 },
        },
        {
          type: 'clause',
          id: 'br_2',
          left: { kind: 'rsi', timeframe: '1d', offset: 0, period: 14 },
          op: 'lt',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 42 },
        },
      ],
    },
  },
  // --- Vishal Malkan GFS (Grandfather 1M · Father 1w · Son 1d) ---
  {
    id: 'gfs_bullish_pullback',
    name: 'GFS Bullish Pullback (Malkan)',
    badge: 'GFS Bull',
    description: 'Monthly RSI > 60, Weekly RSI > 60, and Daily RSI crossed above 40 (classic Grandfather-Father-Son buy).',
    defaultUniverse: 'ALL',
    group: {
      type: 'group',
      id: 'tpl_gfs_bull_pb',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'gfsb_1',
          left: { kind: 'rsi', timeframe: '1M', offset: 0, period: 14 },
          op: 'gt',
          right: { kind: 'number', timeframe: '1M', offset: 0, value: 60 },
        },
        {
          type: 'clause',
          id: 'gfsb_2',
          left: { kind: 'rsi', timeframe: '1w', offset: 0, period: 14 },
          op: 'gt',
          right: { kind: 'number', timeframe: '1w', offset: 0, value: 60 },
        },
        {
          type: 'clause',
          id: 'gfsb_3',
          left: { kind: 'rsi', timeframe: '1d', offset: 0, period: 14 },
          op: 'cross_above',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 40 },
        },
      ],
    },
  },
  {
    id: 'gfs_bullish_momentum',
    name: 'GFS Bullish Power (M/W/D > 60)',
    badge: 'GFS Bull',
    description: 'Monthly, Weekly & Daily RSI(14) all strongly above 60.',
    defaultUniverse: 'ALL',
    group: {
      type: 'group',
      id: 'tpl_gfs_bull_mom',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'gfsm_1',
          left: { kind: 'rsi', timeframe: '1M', offset: 0, period: 14 },
          op: 'gt',
          right: { kind: 'number', timeframe: '1M', offset: 0, value: 60 },
        },
        {
          type: 'clause',
          id: 'gfsm_2',
          left: { kind: 'rsi', timeframe: '1w', offset: 0, period: 14 },
          op: 'gt',
          right: { kind: 'number', timeframe: '1w', offset: 0, value: 60 },
        },
        {
          type: 'clause',
          id: 'gfsm_3',
          left: { kind: 'rsi', timeframe: '1d', offset: 0, period: 14 },
          op: 'gt',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 60 },
        },
      ],
    },
  },
  {
    id: 'gfs_bearish_pullback',
    name: 'GFS Bearish Pullback (Malkan)',
    badge: 'GFS Bear',
    description: 'Monthly RSI < 40, Weekly RSI < 40, and Daily RSI crossed below 60 (classic sell-on-rally short).',
    defaultUniverse: 'ALL',
    group: {
      type: 'group',
      id: 'tpl_gfs_bear_pb',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'gfsr_1',
          left: { kind: 'rsi', timeframe: '1M', offset: 0, period: 14 },
          op: 'lt',
          right: { kind: 'number', timeframe: '1M', offset: 0, value: 40 },
        },
        {
          type: 'clause',
          id: 'gfsr_2',
          left: { kind: 'rsi', timeframe: '1w', offset: 0, period: 14 },
          op: 'lt',
          right: { kind: 'number', timeframe: '1w', offset: 0, value: 40 },
        },
        {
          type: 'clause',
          id: 'gfsr_3',
          left: { kind: 'rsi', timeframe: '1d', offset: 0, period: 14 },
          op: 'cross_below',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 60 },
        },
      ],
    },
  },
  {
    id: 'gfs_bearish_momentum',
    name: 'GFS Bearish Power (M/W/D < 40)',
    badge: 'GFS Bear',
    description: 'Monthly, Weekly & Daily RSI(14) all deeply below 40.',
    defaultUniverse: 'ALL',
    group: {
      type: 'group',
      id: 'tpl_gfs_bear_mom',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'gfsbm_1',
          left: { kind: 'rsi', timeframe: '1M', offset: 0, period: 14 },
          op: 'lt',
          right: { kind: 'number', timeframe: '1M', offset: 0, value: 40 },
        },
        {
          type: 'clause',
          id: 'gfsbm_2',
          left: { kind: 'rsi', timeframe: '1w', offset: 0, period: 14 },
          op: 'lt',
          right: { kind: 'number', timeframe: '1w', offset: 0, value: 40 },
        },
        {
          type: 'clause',
          id: 'gfsbm_3',
          left: { kind: 'rsi', timeframe: '1d', offset: 0, period: 14 },
          op: 'lt',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 40 },
        },
      ],
    },
  },
  // --- Additional Bearish / Short Setups ---
  {
    id: 'death_cross_20_50',
    name: 'Death Cross (EMA 20 × 50)',
    badge: 'Short',
    description: 'Daily EMA(20) just crossed below EMA(50) with RSI < 48.',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_dc',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'dc_1',
          left: { kind: 'ema', timeframe: '1d', offset: 0, period: 20 },
          op: 'cross_below',
          right: { kind: 'ema', timeframe: '1d', offset: 0, period: 50 },
        },
        {
          type: 'clause',
          id: 'dc_2',
          left: { kind: 'rsi', timeframe: '1d', offset: 0, period: 14 },
          op: 'lt',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 48 },
        },
      ],
    },
  },
  {
    id: 'low_20d_breakdown',
    name: '20-Day Low Breakdown',
    badge: 'Short',
    description: 'Latest close broke below previous 20-day lowest low on rising volume.',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_20l',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'l20_1',
          left: { kind: 'close', timeframe: '1d', offset: 0 },
          op: 'lt',
          right: { kind: 'min_low', timeframe: '1d', offset: 1, period: 20 },
        },
        {
          type: 'clause',
          id: 'l20_2',
          left: { kind: 'volume', timeframe: '1d', offset: 0 },
          op: 'gt',
          right: { kind: 'sma_vol', timeframe: '1d', offset: 0, period: 20, mult: 1.2 },
        },
      ],
    },
  },
  {
    id: 'supertrend_flip_bearish',
    name: 'SuperTrend Flip Bearish (15m)',
    badge: 'Short',
    description: '15m close just crossed below SuperTrend(10,3) with volume surge.',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_stb',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'stb_1',
          left: { kind: 'close', timeframe: '15m', offset: 0 },
          op: 'cross_below',
          right: { kind: 'supertrend', timeframe: '15m', offset: 0, period: 10 },
        },
        {
          type: 'clause',
          id: 'stb_2',
          left: { kind: 'volume', timeframe: '15m', offset: 0 },
          op: 'gt',
          right: { kind: 'sma_vol', timeframe: '15m', offset: 0, period: 20, mult: 1.3 },
        },
      ],
    },
  },
  {
    id: 'rsi_overbought_reversal',
    name: 'RSI Overbought Reversal (Short)',
    badge: 'Short',
    description: 'Daily RSI(14) crossed below 70 on a red candle.',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_rsi_rev',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'rsir_1',
          left: { kind: 'rsi', timeframe: '1d', offset: 0, period: 14 },
          op: 'cross_below',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 70 },
        },
        {
          type: 'clause',
          id: 'rsir_2',
          left: { kind: 'close', timeframe: '1d', offset: 0 },
          op: 'lt',
          right: { kind: 'open', timeframe: '1d', offset: 0 },
        },
      ],
    },
  },
  {
    id: 'macd_bearish_cross',
    name: 'MACD Bearish Cross',
    badge: 'Short',
    description: 'MACD line crossed below Signal line while price trades below EMA(20).',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_macd_b',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'mb_1',
          left: { kind: 'macd_line', timeframe: '1d', offset: 0 },
          op: 'cross_below',
          right: { kind: 'macd_signal', timeframe: '1d', offset: 0 },
        },
        {
          type: 'clause',
          id: 'mb_2',
          left: { kind: 'close', timeframe: '1d', offset: 0 },
          op: 'lt',
          right: { kind: 'ema', timeframe: '1d', offset: 0, period: 20 },
        },
      ],
    },
  },
  {
    id: 'bb_squeeze_breakdown',
    name: 'Bollinger Squeeze Breakdown',
    badge: 'Short',
    description: 'Tight BB width (< 10%) breaking below lower Bollinger Band.',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_bbb',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'bbb_1',
          left: { kind: 'bb_width', timeframe: '1d', offset: 1, period: 20 },
          op: 'lt',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 10 },
        },
        {
          type: 'clause',
          id: 'bbb_2',
          left: { kind: 'close', timeframe: '1d', offset: 0 },
          op: 'cross_below',
          right: { kind: 'bb_lower', timeframe: '1d', offset: 0, period: 20 },
        },
      ],
    },
  },
  // --- Range Presets (Chartink between operator) ---
  {
    id: 'rsi_sideways_40_60',
    name: 'RSI Sideways (40–60)',
    badge: 'Range',
    description: 'Daily RSI(14) consolidating cleanly between 40 and 60 (ideal range/theta zone).',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_rsi_rng',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'rrng_1',
          left: { kind: 'rsi', timeframe: '1d', offset: 0, period: 14 },
          op: 'between',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 0 },
          rangeMin: 40,
          rangeMax: 60,
        },
        {
          type: 'clause',
          id: 'rrng_2',
          left: { kind: 'adx', timeframe: '1d', offset: 0, period: 14 },
          op: 'lt',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 25 },
        },
      ],
    },
  },
  {
    id: 'macd_flat_neg20_20',
    name: 'MACD Flat (-20 to +20)',
    badge: 'Range',
    description: 'MACD Line oscillating quietly between -20 and +20 (coiling near zero line).',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_macd_rng',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'mrng_1',
          left: { kind: 'macd_line', timeframe: '1d', offset: 0 },
          op: 'between',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 0 },
          rangeMin: -20,
          rangeMax: 20,
        },
      ],
    },
  },
  {
    id: 'healthy_uptrend_chg_2_5',
    name: 'Healthy Gain (+2% to +5%)',
    badge: 'Range',
    description: 'Daily % change between +2% and +5% above EMA(20) — strong without chasing spikes.',
    defaultUniverse: 'FNO',
    group: {
      type: 'group',
      id: 'tpl_chg_rng',
      mode: 'ALL',
      children: [
        {
          type: 'clause',
          id: 'crng_1',
          left: { kind: 'pct_change', timeframe: '1d', offset: 0, period: 1 },
          op: 'between',
          right: { kind: 'number', timeframe: '1d', offset: 0, value: 0 },
          rangeMin: 2,
          rangeMax: 5,
        },
        {
          type: 'clause',
          id: 'crng_2',
          left: { kind: 'close', timeframe: '1d', offset: 0 },
          op: 'gt',
          right: { kind: 'ema', timeframe: '1d', offset: 0, period: 20 },
        },
      ],
    },
  },
];

/**
 * Zero-API deterministic "Type in English" parser that converts plain English
 * scanner prompts (e.g. "RSI crossed above 60 with volume 2x avg") into
 * structured Chartink pill clauses.
 */
export function parseEnglishToChartinkGroup(
  rawText: string,
  defaultTf: RuleTimeframe = '1d'
): ChartinkGroup {
  const txt = String(rawText || '').trim().toLowerCase();
  const mode: 'ALL' | 'ANY' | 'NONE' =
    /\bnone of|not match|exclude\b/.test(txt)
      ? 'NONE'
      : /\bor\b/.test(txt) && !/\band\b|\bwith\b/.test(txt)
      ? 'ANY'
      : 'ALL';
  const tf: RuleTimeframe = /\b15m|15 min\b/.test(txt)
    ? '15m'
    : /\b5m|5 min\b/.test(txt)
    ? '5m'
    : /\b1h|hourly|hour\b/.test(txt)
    ? '1h'
    : /\b1w|weekly|week\b/.test(txt)
    ? '1w'
    : /\bmonthly|month\b/.test(txt) || /\b1M\b/.test(String(rawText || ''))
    ? '1M'
    : defaultTf;

  const clauses: ChartinkClause[] = [];

  // 1a. RSI between X and Y
  const rsiRng = txt.match(/rsi(?:\s*\(?\s*(\d+)\s*\)?)?\s*(not\s+between|between)\s*(-?\d+(?:\.\d+)?)\s*(?:and|to|&|-)\s*(-?\d+(?:\.\d+)?)/);
  if (rsiRng) {
    clauses.push({
      type: 'clause',
      id: nextRuleId('en'),
      left: { kind: 'rsi', timeframe: tf, offset: 0, period: rsiRng[1] ? Number(rsiRng[1]) : 14 },
      op: rsiRng[2].includes('not') ? 'not_between' : 'between',
      right: { kind: 'number', timeframe: tf, offset: 0, value: 0 },
      rangeMin: Number(rsiRng[3]),
      rangeMax: Number(rsiRng[4]),
    });
  } else {
  // 1b. RSI rules
  const rsiMatch = txt.match(/rsi(?:\s*\(?\s*(\d+)\s*\)?)?\s*(crossed above|cross(?:es)? above|crossed below|cross(?:es)? below|above|over|>|>=|below|under|<|<=)\s*(\d+(?:\.\d+)?)/);
  if (rsiMatch) {
    const period = rsiMatch[1] ? Math.max(2, Math.min(50, Number(rsiMatch[1]))) : 14;
    const opWord = rsiMatch[2];
    const val = Number(rsiMatch[3]);
    const op: RuleOp = opWord.includes('cross') && opWord.includes('above')
      ? 'cross_above'
      : opWord.includes('cross') && opWord.includes('below')
      ? 'cross_below'
      : opWord.includes('below') || opWord.includes('under') || opWord === '<'
      ? 'lt'
      : opWord === '<='
      ? 'lte'
      : opWord === '>='
      ? 'gte'
      : 'gt';
    clauses.push({
      type: 'clause',
      id: nextRuleId('en'),
      left: { kind: 'rsi', timeframe: tf, offset: 0, period },
      op,
      right: { kind: 'number', timeframe: tf, offset: 0, value: val },
    });
  }
  }

  // 1c. MACD between X and Y (supports negative numbers like -20 and 20)
  const macdRng = txt.match(/macd(?:\s+line)?\s*(not\s+between|between)\s*(-?\d+(?:\.\d+)?)\s*(?:and|to|&)\s*(-?\d+(?:\.\d+)?)/);
  if (macdRng) {
    clauses.push({
      type: 'clause',
      id: nextRuleId('en'),
      left: { kind: 'macd_line', timeframe: tf, offset: 0 },
      op: macdRng[1].includes('not') ? 'not_between' : 'between',
      right: { kind: 'number', timeframe: tf, offset: 0, value: 0 },
      rangeMin: Number(macdRng[2]),
      rangeMax: Number(macdRng[3]),
    });
  }

  // 1d. % change between X and Y
  const chgRng = txt.match(/(?:%?\s*change|gain|move)\s*(not\s+between|between)\s*(-?\d+(?:\.\d+)?)\s*%?\s*(?:and|to|&)\s*(-?\d+(?:\.\d+)?)/);
  if (chgRng) {
    clauses.push({
      type: 'clause',
      id: nextRuleId('en'),
      left: { kind: 'pct_change', timeframe: tf, offset: 0, period: 1 },
      op: chgRng[1].includes('not') ? 'not_between' : 'between',
      right: { kind: 'number', timeframe: tf, offset: 0, value: 0 },
      rangeMin: Number(chgRng[2]),
      rangeMax: Number(chgRng[3]),
    });
  }

  // 2. Volume multiplier (e.g. "volume 2x avg" / "vol > 1.5x")
  const volMatch = txt.match(/vol(?:ume)?\s*(?:>|above|over|greater than|is)?\s*(\d+(?:\.\d+)?)\s*(?:x|times)\s*(?:avg|average|sma)?/);
  if (volMatch) {
    clauses.push({
      type: 'clause',
      id: nextRuleId('en'),
      left: { kind: 'volume', timeframe: tf, offset: 0 },
      op: 'gt',
      right: { kind: 'sma_vol', timeframe: tf, offset: 0, period: 20, mult: Number(volMatch[1]) },
    });
  }

  // 3. Moving average cross or close vs MA (e.g. "ema 20 crossed above ema 50" or "close above ema 20")
  const maCross = txt.match(/(ema|sma|wma|hma)\s*\(?\s*(\d+)\s*\)?\s*(crossed above|cross(?:es)? above|crossed below|cross(?:es)? below|above|>|below|<)\s*(ema|sma|wma|hma)\s*\(?\s*(\d+)\s*\)?/);
  if (maCross) {
    const opWord = maCross[3];
    const op: RuleOp = opWord.includes('cross') && opWord.includes('above')
      ? 'cross_above'
      : opWord.includes('cross') && opWord.includes('below')
      ? 'cross_below'
      : opWord.includes('below') || opWord === '<'
      ? 'lt'
      : 'gt';
    clauses.push({
      type: 'clause',
      id: nextRuleId('en'),
      left: { kind: maCross[1] as OperandKind, timeframe: tf, offset: 0, period: Number(maCross[2]) },
      op,
      right: { kind: maCross[4] as OperandKind, timeframe: tf, offset: 0, period: Number(maCross[5]) },
    });
  } else {
    const pxMa = txt.match(/(?:close|price)?\s*(crossed above|cross(?:es)? above|crossed below|cross(?:es)? below|above|over|>|below|under|<)\s*(ema|sma|wma|hma|vwap|supertrend)\s*\(?\s*(\d+)?\s*\)?/);
    if (pxMa) {
      const opWord = pxMa[1];
      const op: RuleOp = opWord.includes('cross') && opWord.includes('above')
        ? 'cross_above'
        : opWord.includes('cross') && opWord.includes('below')
        ? 'cross_below'
        : opWord.includes('below') || opWord.includes('under') || opWord === '<'
        ? 'lt'
        : 'gt';
      const kind = pxMa[2] as OperandKind;
      clauses.push({
        type: 'clause',
        id: nextRuleId('en'),
        left: { kind: 'close', timeframe: tf, offset: 0 },
        op,
        right: {
          kind,
          timeframe: tf,
          offset: 0,
          ...(OPERAND_META[kind].hasPeriod ? { period: pxMa[3] ? Number(pxMa[3]) : OPERAND_META[kind].defaultPeriod } : {}),
        },
      });
    }
  }

  // 4. 20-day / N-day high breakout
  const highMatch = txt.match(/(\d+)\s*(?:d|day|bar)?\s*high/);
  if (highMatch) {
    clauses.push({
      type: 'clause',
      id: nextRuleId('en'),
      left: { kind: 'close', timeframe: tf, offset: 0 },
      op: 'gt',
      right: { kind: 'max_high', timeframe: tf, offset: 1, period: Math.max(2, Math.min(250, Number(highMatch[1]))) },
    });
  }

  // 5. MACD bullish / bearish
  if (txt.includes('macd')) {
    clauses.push({
      type: 'clause',
      id: nextRuleId('en'),
      left: { kind: 'macd_line', timeframe: tf, offset: 0 },
      op: txt.includes('below') || txt.includes('bear') ? 'cross_below' : 'cross_above',
      right: { kind: 'macd_signal', timeframe: tf, offset: 0 },
    });
  }

  // 6. Green candle
  if (txt.includes('green') || txt.includes('bullish candle')) {
    clauses.push({
      type: 'clause',
      id: nextRuleId('en'),
      left: { kind: 'close', timeframe: tf, offset: 0 },
      op: 'gt',
      right: { kind: 'open', timeframe: tf, offset: 0 },
    });
  }

  if (clauses.length === 0) {
    clauses.push(createDefaultClause(tf));
  }

  return {
    type: 'group',
    id: nextRuleId('g'),
    mode,
    children: clauses,
  };
}
