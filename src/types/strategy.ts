import type { ChartOhlcvBar, Grade, RrgQuadrant } from "./market.ts";

export type StrategySegment = 'EQUITY' | 'FNO';

export type StrategyRegime = 'BULLISH' | 'BEARISH' | 'NON_DIRECTIONAL';

export type StrategyInstrumentType = 'CASH' | 'FUT' | 'OPT' | 'PAIR';

export type StrategyUniverse = 'NIFTY500' | 'FNO_ELIGIBLE' | 'INDEX_FNO';

export type StrategyTimeframe = '5m' | '15m' | '1h' | '1d' | '1w';

export type StrategyProduct = 'CNC' | 'MIS' | 'NRML';

export type LegSide = 'BUY' | 'SELL';

export type LegInstrument = 'EQ' | 'FUT' | 'CE' | 'PE';

export type StrikeRule =
  | 'ATM'
  | 'ITM_1'
  | 'OTM_1'
  | 'OTM_2'
  | 'OTM_3'
  | 'WING_PLUS_3'
  | 'WING_MINUS_3';

export type ExpiryRule = 'CURRENT_WEEK' | 'CURRENT_MONTH' | 'NEXT_MONTH';

export interface LegConfig {
  legId: string;
  side: LegSide;
  instrument: LegInstrument;
  /** Number of lots for F&O (multiplied by lotSize), or weight ratio (1 = 1x base unit) for Equity CASH/PAIR */
  lots: number;
  /** Required for OPT (CE/PE) legs; forbidden for EQ/FUT legs */
  strikeRule?: StrikeRule;
  /** Required for F&O (FUT/CE/PE) legs; forbidden for EQ legs */
  expiryRule?: ExpiryRule;
  /** Optional peer hint for two-leg equity pairs (e.g. 'PRIMARY_LEADER' | 'WEAKEST_SECTOR_PEER') */
  peerRole?: 'PRIMARY' | 'WEAKEST_SECTOR_PEER';
}

export type PredicateOp =
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'eq'
  | 'neq'
  | 'in'
  | 'notIn'
  | 'between';

export type RuleValue = string | number | boolean | Array<string | number>;

export interface RuleLeafCondition {
  field: string;
  op: PredicateOp;
  value?: RuleValue;
  /** Compare `field` dynamically against another field on IndicatorSnapshot (e.g. `vwap20`, `hv20Pct`) */
  refField?: string;
  description?: string;
}

export type RuleConditionNode =
  | { all: RuleConditionNode[] }
  | { any: RuleConditionNode[] }
  | { not: RuleConditionNode }
  | RuleLeafCondition;

export interface RiskRules {
  /** Capital allocated per single trade as % of desk capital (e.g. 2.0) */
  capitalRiskPct: number;
  /** Hard stop-loss % on capital/premium deployed (positive number, e.g. 6.0 or 35.0 for options) */
  stopLossPct: number;
  /** Profit target % on capital/premium deployed (or % of max credit captured for credit structures) */
  targetPct: number;
  /** Optional trailing stop drawdown % from peak unrealized profit */
  trailingStopPct?: number;
  /** Profit threshold % after which trailing stop activates */
  trailActivationPct?: number;
  /** Maximum loss per strategy position as % of portfolio equity */
  maxLossPct: number;
  /** Account-level daily max loss circuit breaker % */
  maxDailyLossPct: number;
  /** Optional ATR multiplier for dynamic structural stop (e.g. 1.5 or 2.0) */
  atrStopMultiple?: number;
  /** True for net-credit F&O structures (targetPct measures % of max credit captured) */
  isCreditStrategy?: boolean;
}

export interface ExitRules {
  targetType: 'PCT_RETURN' | 'PCT_MAX_CREDIT' | 'MEAN_REVERT_POC' | 'INDICATOR_EXIT';
  stopType: 'HARD_PCT' | 'ATR_STOP' | 'SUPERTREND_FLIP' | 'SAR_FLIP' | 'PIVOT_BREAK';
  maxHoldingDays: number;
  /** Square off intraday positions at HH:MM IST (e.g. '15:15') */
  intradaySquareOffIst?: string;
  /** Square off F&O positions N minutes before expiry close (e.g. 60) */
  exitBeforeExpiryMins?: number;
  /** Optional declarative indicator exit rule */
  exitCondition?: RuleConditionNode;
}

export interface StrategyConfig {
  id: string;
  name: string;
  shortName: string;
  segment: StrategySegment;
  regime: StrategyRegime;
  instrumentType: StrategyInstrumentType;
  universe: StrategyUniverse;
  timeframe: StrategyTimeframe;
  product: StrategyProduct;
  description: string;
  onlineEdgeSource: string;
  tags: string[];
  requiredIndicators: string[];
  marketFilters: RuleConditionNode;
  entryTriggers: RuleConditionNode;
  legs: LegConfig[];
  exitRules: ExitRules;
  riskRules: RiskRules;
}

export interface IndicatorSnapshot {
  symbol: string;
  timestampIso: string;
  close: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number;

  // Moving Averages & Trend Structure
  ema5?: number | null;
  ema9?: number | null;
  ema20?: number | null;
  ema21?: number | null;
  ema50?: number | null;
  ema200?: number | null;
  hullMa21?: number | null;
  hullSlope?: 'RISING' | 'FALLING' | 'FLAT';
  emaStack?: 'BULLISH' | 'BEARISH' | 'MIXED';
  above50Dma?: boolean;
  above200Dma?: boolean;
  supertrendDir?: 'BULLISH' | 'BEARISH';
  supertrendFreshFlip?: 'BULL_FLIP' | 'BEAR_FLIP' | 'NONE';
  sarDirection?: 'BULLISH' | 'BEARISH';
  sarFlip?: 'BULL_FLIP' | 'BEAR_FLIP' | 'NONE';
  ichimokuCloud?: 'ABOVE_CLOUD' | 'IN_CLOUD' | 'BELOW_CLOUD';
  tenkanAboveKijun?: boolean;
  adx14?: number | null;
  plusDi14?: number | null;
  minusDi14?: number | null;
  trendRegime?:
    | 'STAGE 2 UPTREND'
    | 'BREAKOUT WATCH'
    | 'PULLBACK IN UPTREND'
    | 'BASE / SQUEEZE'
    | 'DISTRIBUTION / DOWNTREND';

  // Momentum & Mean-Reversion Oscillators
  rsi2?: number | null;
  rsi14?: number | null;
  rsiPrev14?: number | null;
  rsiDivergence?: 'BULLISH' | 'BEARISH' | 'NONE';
  macdLine?: number | null;
  macdSignal?: number | null;
  macdPrevLine?: number | null;
  macdPrevSignal?: number | null;
  macdHist?: number | null;
  macdPrevHist?: number | null;
  fib0618?: number | null;
  nearFib0618?: boolean;
  stochK?: number | null;
  stochD?: number | null;
  cci20?: number | null;
  prevCci20?: number | null;
  mfi14?: number | null;
  cmf20?: number | null;
  ttmSqueezeOn?: boolean;
  ttmSqueezeFired?: 'BULLISH' | 'BEARISH' | 'NONE';
  ttmMomentum?: number | null;

  // Volatility, Squeeze & Bands
  atr14?: number | null;
  atrPct?: number | null;
  hv20Pct?: number | null;
  ivRank?: number | null;
  ivPercentile?: number | null;
  ivMinusHvSpread?: number | null;
  bbUpper?: number | null;
  bbMid?: number | null;
  bbLower?: number | null;
  bbSqueezePercentile?: number | null;
  kcUpper?: number | null;
  kcMid?: number | null;
  kcLower?: number | null;
  donchian20Breakout?: 'HIGH_BREAK' | 'LOW_BREAK' | 'NONE';
  pctFrom52wHigh?: number | null;

  // Volume, VWAP, CPR & Pivots
  volRatio20d?: number | null;
  obvSlope3d?: number | null;
  obvDivergence?: 'BULLISH' | 'BEARISH' | 'NONE';
  vwap20?: number | null;
  aboveVwap20?: boolean;
  avwap52wLow?: number | null;
  avwap52wHigh?: number | null;
  cprWidthPct?: number | null;
  isNarrowCpr?: boolean;
  cprPosition?: 'ABOVE_TC' | 'INSIDE' | 'BELOW_BC';
  pivotP?: number | null;
  pivotR1?: number | null;
  pivotS1?: number | null;
  vpPoc?: number | null;
  vpVah?: number | null;
  vpVal?: number | null;
  orbBreakout?: 'HIGH_BREAK' | 'LOW_BREAK' | 'NONE';
  nearSupport?: boolean;
  nearResistance?: boolean;

  // Terminal Fundamental, Forensic, Confluence & Institutional Intelligence
  vScore?: number | null;
  gScore?: number | null;
  mScore?: number | null;
  mLongTermScore?: number | null;
  mMediumTermScore?: number | null;
  mSwingScore?: number | null;
  mIntradayScore?: number | null;
  momentumAlignment?: string | null;
  compositeVgm?: number | null;
  vgmGrade?: Grade | null;
  rocePct?: number | null;
  dividendYieldPct?: number | null;
  beta?: number | null;
  deliveryPct?: number | null;
  beneishZone?: 'CLEAN' | 'CAUTION' | 'HIGH RISK';
  piotroskiFScore?: number | null;
  promoterPledgePct?: number | null;
  dcfUpsidePct?: number | null;
  confluenceScore?: number | null;
  amfiMomBps?: number | null;
  amfiNetBuyers?: boolean;
  hasBullishReg30?: boolean;
  hasBuyBlockDeal?: boolean;
  daysToEarningsOrReg30?: number | null;
  sectorRrgQuadrant?: RrgQuadrant | null;
  pairSpreadZScore?: number | null;
  pairWeakestPeer?: string | null;
  isFnoEligible?: boolean;
  isIndex?: boolean;
}

export interface OptionQuoteSample {
  strike: number;
  expiryDate: string;
  ceLtp?: number;
  peLtp?: number;
  ceIv?: number;
  peIv?: number;
}

export interface MarketTick {
  symbol: string;
  timestampIso: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  lotSize?: number;
  strikeStep?: number;
  indiaVix?: number;
  optionChain?: OptionQuoteSample[];
  /** Current account realized + unrealized intraday P&L % */
  dailyAccountPnlPct?: number;
  /** Optional full bar history for indicator enrichment */
  bars?: ChartOhlcvBar[];
}

export interface ResolvedLegOrder {
  legId: string;
  symbol: string;
  side: LegSide;
  instrument: LegInstrument;
  lots: number;
  lotSize: number;
  quantity: number;
  strike?: number;
  expiryDate?: string;
  estimatedPrice: number;
}

export interface Signal {
  signalId: string;
  strategyId: string;
  strategyName: string;
  segment: StrategySegment;
  regime: StrategyRegime;
  instrumentType: StrategyInstrumentType;
  symbol: string;
  timestampIso: string;
  confidenceScore: number; // 0..100
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  entryPrice: number;
  suggestedStopLoss: number;
  suggestedTarget: number;
  legs: ResolvedLegOrder[];
  matchedReasons: string[];
  snapshotHighlights: {
    vgmScore?: number | null;
    confluenceScore?: number | null;
    beneishZone?: string;
    rsi14?: number | null;
    rsi2?: number | null;
    adx14?: number | null;
    ivRank?: number | null;
    sectorRrg?: string | null;
  };
}

export interface PositionLegState {
  legId: string;
  symbol: string;
  side: LegSide;
  instrument: LegInstrument;
  quantity: number;
  entryPrice: number;
  currentPrice: number;
  strike?: number;
  expiryDate?: string;
  brokerSymbol?: string;
  contractLabel?: string;
  lots?: number;
  lotSize?: number;
  exitPrice?: number;
  entryTimeIso?: string;
  exitTimeIso?: string;
  legGrossPnlInr?: number;
  legPnlPct?: number;
  ivPct?: number;
  pricingSource?: string;
  quoteStatus?: 'LIVE' | 'STALE';
  entrySpotPrice?: number;
  exitSpotPrice?: number;
}

export interface Position {
  positionId: string;
  strategyId: string;
  symbol: string;
  segment: StrategySegment;
  regime: StrategyRegime;
  openedAtIso: string;
  /** Capital committed (debit paid, equity value, or margin blocked for futures/credits) */
  allocatedCapital: number;
  /** Initial net credit received if isCreditStrategy === true */
  initialNetCredit?: number;
  legs: PositionLegState[];
  highWaterMarkPnlPct: number;
  stopLossPrice?: number;
  targetPrice?: number;
  expiryDate?: string;
  status: 'OPEN' | 'CLOSED';
}

export type ExitReasonCode =
  | 'MAX_DAILY_LOSS_CIRCUIT_BREAKER'
  | 'STOP_LOSS_HIT'
  | 'TRAILING_STOP_HIT'
  | 'PROFIT_TARGET_HIT'
  | 'INDICATOR_EXIT_TRIGGERED'
  | 'INTRADAY_SQUAREOFF'
  | 'EXPIRY_SQUAREOFF'
  | 'MAX_HOLDING_DAYS_EXCEEDED'
  | 'HOLD';

export interface ExitCheckResult {
  shouldExit: boolean;
  reason: ExitReasonCode;
  detail: string;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  updatedHighWaterMarkPnlPct: number;
}

export interface StrategyValidationError {
  strategyId: string;
  field: string;
  message: string;
}

export interface StrategyValidationResult {
  valid: boolean;
  errors: StrategyValidationError[];
}

// =============================================================================
// TRADE LEDGER, PERFORMANCE ATTRIBUTION, BACKTEST & FORWARD DEPLOYMENT MODELS
// =============================================================================

export type TradeLedgerMode = 'BACKTEST' | 'FORWARD';
export type TradeOutcomeReason = ExitReasonCode | 'OPEN';
export type UniverseScopeMode =
  | 'NIFTY_500'
  | 'FNO_ELIGIBLE'
  | 'ACTIVE_WATCHLIST'
  | 'TECHNO_FUNDA_QUALIFIED'
  | 'CUSTOM';
export type NiftyRegimeGate = 'OFF' | 'NIFTY_50DMA' | 'NIFTY_200DMA';

export interface StrategyTradeRecord {
  tradeId: string;
  ownerId?: string;
  deploymentId?: string;
  backtestRunId?: string;
  mode: TradeLedgerMode;
  strategyId: string;
  strategyName: string;
  segment: StrategySegment;
  regime: StrategyRegime;
  instrumentType: StrategyInstrumentType;
  symbol: string;
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  lots: number;
  lotSize: number;
  quantity: number;
  allocatedCapitalInr: number;
  isCreditStrategy: boolean;
  entryTimeIso: string;
  entryTimestampMs: number;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  /** Initial capital at risk in INR computed from Entry -> Stop-Loss distance */
  initialRiskInr: number;
  /** Target reward / Initial stop risk ratio (e.g., 2.5 means 1 : 2.5 R:R) */
  plannedRiskReward: number;
  exitTimeIso?: string;
  exitTimestampMs?: number;
  exitPrice?: number;
  exitReason: TradeOutcomeReason;
  exitDetail?: string;
  status: 'OPEN' | 'CLOSED';
  currentPrice: number;
  highWaterMarkPnlPct: number;
  /** Maximum Favorable Excursion (%) observed while trade was open */
  mfePct: number;
  /** Maximum Adverse Excursion (%) observed while trade was open */
  maePct: number;
  holdingBars: number;
  holdingDays: number;
  grossPnlInr: number;
  estimatedChargesInr: number;
  netPnlInr: number;
  netPnlPct: number;
  /** Realized R-Multiple = netPnlInr / initialRiskInr */
  realizedRMultiple: number;
  resolvedLegs: PositionLegState[];
  matchedReasons: string[];
  confidenceScore?: number;
  entryNiftyAbove50Dma?: boolean;
  entryNiftyAbove200Dma?: boolean;
  updatedAtIso?: string;
}

export interface StrategyEquityPoint {
  dateKey: string;
  timestampMs: number;
  equityInr: number;
  cumulativePnlInr: number;
  cumulativeReturnPct: number;
  drawdownPct: number;
  tradeCount: number;
}

export interface StrategyPerformanceSummary {
  strategyId: string;
  strategyName: string;
  shortName: string;
  segment: StrategySegment;
  regime: StrategyRegime;
  timeframe: StrategyTimeframe;
  totalTrades: number;
  openTrades: number;
  closedTrades: number;
  targetHits: number;
  stopLossHits: number;
  trailingStopHits: number;
  indicatorOrTimeExits: number;
  targetHitRatePct: number;
  stopLossHitRatePct: number;
  winRatePct: number;
  avgWinPct: number;
  avgLossPct: number;
  avgPlannedRiskReward: number;
  avgRealizedRMultiple: number;
  profitFactor: number;
  expectancyInr: number;
  expectancyPct: number;
  grossPnlInr: number;
  totalChargesInr: number;
  netPnlInr: number;
  netReturnOnCapitalPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  maxDrawdownPct: number;
  avgHoldingDays: number;
  bestTradePct: number;
  worstTradePct: number;
  pricingBasis?: 'ACTUAL_SPOT_OR_FUT' | 'THEORETICAL_BSM_PROXY';
}

export interface StrategyBacktestConfig {
  universe: UniverseScopeMode;
  lookbackDays: 90 | 180 | 365 | 730;
  capitalPerTradeInr: number;
  portfolioSlotCap?: number | null;
  niftyRegimeGate?: NiftyRegimeGate;
  customTickers?: string[];
  strategyIds?: string[];
}

export interface StrategyBatchLeaderboardEntry {
  summary: StrategyPerformanceSummary;
  trades: StrategyTradeRecord[];
  equityCurve: StrategyEquityPoint[];
  symbolsScanned: number;
  symbolsWithHits: number;
  rawSignalCount?: number;
  gatedSignalCount?: number;
}

export interface ForwardDeploymentConfig {
  deploymentId: string;
  ownerId: string;
  strategyId: string;
  strategyName: string;
  shortName: string;
  segment: StrategySegment;
  regime: StrategyRegime;
  status: 'ACTIVE' | 'PAUSED' | 'STOPPED';
  universeMode: UniverseScopeMode;
  technoFundaPreset?: 'BALANCED_QUALITY' | 'STRICT_INSTITUTIONAL' | 'OFF';
  watchlistId?: string;
  watchlistName?: string;
  customTickers?: string[];
  capitalPerTradeInr: number;
  maxConcurrentPositions: number;
  maxDailyLossPct: number;
  deployedAtIso: string;
  lastEvaluatedAtIso: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface PendingForwardSignal {
  queueId: string;
  deploymentId: string;
  strategyId: string;
  symbol: string;
  triggeredAtIso: string;
  reason: string;
  attempts: number;
}

export interface SkippedForwardSignalNotice {
  deploymentId: string;
  strategyId: string;
  strategyName: string;
  symbol: string;
  triggeredAtIso: string;
  reason: string;
}

export interface FyersRateLimitSnapshot {
  usedLastSecond: number;
  limitPerSecond: number;
  usedLastMinute: number;
  limitPerMinute: number;
  remainingMinuteBudget: number;
  usedToday: number;
  dailySoftCap: number;
  dailyHardLimit: number;
  cooldownRemainingSec: number;
  isCooldownActive: boolean;
  lastError?: string;
}

export interface ForwardTickResponse {
  updatedOpenTrades: StrategyTradeRecord[];
  newlyOpenedTrades: StrategyTradeRecord[];
  queuedPendingSignals: PendingForwardSignal[];
  skippedEntries: SkippedForwardSignalNotice[];
  fyersBudget: FyersRateLimitSnapshot;
  symbolsEvaluated: number;
  evaluatedAtIso: string;
}

export interface FnoBacktestMeta {
  mode: 'BROKER_LIVE_EXPIRY' | 'BROKER_REQUIRED' | 'EQUITY_ONLY';
  niftyScheme: string;
  bankNiftyAndStocksScheme: string;
  evaluatedFnoSignals: number;
  executedFnoTrades: number;
  skippedNoHistoryCount: number;
  deferredRateLimitCount: number;
  skippedSyntheticCount: number;
  skippedDetails?: Array<{
    symbol: string;
    strategyShortName: string;
    triggerDateIso: string;
    reason: string;
  }>;
  message: string;
}


