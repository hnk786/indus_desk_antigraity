export type TelegramActorRole = 'OWNER' | 'CLIENT_CHANNEL' | 'CLIENT_USER' | 'UNREGISTERED';

export type TelegramClientTier = 'STANDARD' | 'PRO';

export type TelegramStrategySelectionMode = 'ALL_ACTIVE' | 'SELECTED';

export type TelegramBriefKind = 'PRE_MARKET' | 'MID_DAY' | 'POST_MARKET';

export type TelegramDispatchKind =
  | 'ENTRY'
  | 'EXIT'
  | 'RISK_BREACH'
  | 'BLOCKED'
  | 'BRIEF'
  | 'EVENT'
  | 'BROADCAST'
  | 'TEST'
  | 'COMMAND';

export type TelegramDispatchStatus = 'SENT' | 'BLOCKED' | 'FAILED' | 'SKIPPED';

export interface TelegramRiskProfile {
  /** Total account equity in INR for fixed-% risk sizing */
  accountEquityInr: number;
  /** Risk per single trade as % of equity (0.1 - 5.0) */
  riskPerTradePct: number;
  /** Maximum notional capital allocated per trade as % of equity */
  maxCapitalPerTradePct: number;
  /** Maximum simultaneous open positions */
  maxOpenPositions: number;
  /** Maximum cumulative open risk across active positions (% of equity) */
  maxPortfolioHeatPct: number;
  /** Account-level daily drawdown circuit breaker (% of equity, positive number) */
  dailyLossCircuitBreakerPct: number;
  /** Minimum planned Risk:Reward ratio required to admit a signal */
  minRiskReward: number;
  /** Maximum simultaneous open trades allowed on the same underlying symbol */
  maxPerSymbolPositions: number;
  /** Notify owner when a forward signal is blocked by portfolio risk gates */
  allowBlockedSignalAlerts: boolean;
}

export interface TelegramStrategyRuleOverride {
  enabledOwner?: boolean;
  enabledClient?: boolean;
  riskPerTradePct?: number;
  minRiskReward?: number;
  cooldownMinutes?: number;
}

export interface TelegramPriceAlert {
  id: string;
  ticker: string;
  op: 'ABOVE' | 'BELOW';
  price: number;
  createdAtIso: string;
  triggered?: boolean;
  triggeredAtIso?: string;
}

export interface TelegramClientPrefs {
  briefs: boolean;
  fnoSignals: boolean;
  aplusAlerts: boolean;
  marketPulse: boolean;
  digestOnly: boolean;
}

export interface TelegramClientSubscription {
  chatId: string;
  label: string;
  username?: string;
  tier: TelegramClientTier;
  active: boolean;
  joinedAtIso: string;
  customEquityInr?: number;
  customRiskPct?: number;
  subscribedBriefs: boolean;
  subscribedSignals: boolean;
  prefs?: TelegramClientPrefs;
  aiCallsToday: number;
  aiCallsDateIst: string;
  lastSeenAtIso: string;
  watchlistTickers?: string[];
  priceAlerts?: TelegramPriceAlert[];
}

export interface TelegramInviteCode {
  code: string;
  label: string;
  tier: TelegramClientTier;
  maxUses: number;
  uses: number;
  active: boolean;
  createdAtIso: string;
  expiresAtIso?: string;
}

export interface TelegramScheduleConfig {
  preMarketEnabled: boolean;
  preMarketTimeIst: string;
  midDayEnabled: boolean;
  midDayTimeIst: string;
  postMarketEnabled: boolean;
  postMarketTimeIst: string;
  autoAltronScanEnabled?: boolean;
  autoAltronMinStars?: 5 | 6 | 7;
  autoAltronScanTimesIst?: string[];
  autoGfsScanEnabled?: boolean;
  autoGfsScanTimeIst?: string;
  fiiDiiEveningEnabled?: boolean;
  fiiDiiEveningTimeIst?: string;
  weeklyDigestEnabled?: boolean;
  weeklyDigestTimeIst?: string;
  watchlistMorningEnabled?: boolean;
  watchlistMorningTimeIst?: string;
  ownerWeeklyAnalyticsEnabled?: boolean;
  volatilityAlertEnabled?: boolean;
  vixSpikePctThreshold?: number;
  niftyMovePctThreshold?: number;
  minBlockDealCr?: number;
  eventAlerts: {
    reg30HighImpact: boolean;
    fiiDiiBlockDeals: boolean;
    rrgQuadrantFlips: boolean;
    altronHighStarScans: boolean;
  };
}

export interface TelegramClientCommandPermissions {
  stock360: boolean;
  vgm: boolean;
  rrg: boolean;
  fiidii: boolean;
  forensics: boolean;
  dcf: boolean;
  news: boolean;
  macro: boolean;
  scan: boolean;
  nlScreen: boolean;
  aiReport: boolean;
  aiAsk: boolean;
  sizeCalc: boolean;
  aplus?: boolean;
  verdict?: boolean;
  calm?: boolean;
  cycle?: boolean;
  contrib?: boolean;
  mcx?: boolean;
  mf?: boolean;
}

export interface TelegramClientFeatureConfig {
  enabled: boolean;
  broadcastSignalsToClients: boolean;
  clientSignalDelaySec: number;
  broadcastAutoPilotToClients?: boolean;
  autoPilotClientDelaySec?: number;
  modelBenchmarkEquityInr: number;
  modelRiskPct: number;
  clientStrategyMode: TelegramStrategySelectionMode;
  clientEnabledStrategyIds: string[];
  enrichSignalsWithDeskIntel: boolean;
  disclaimerText: string;
  maxAiCallsPerClientPerDay: number;
  maxAiCallsGlobalPerDay: number;
  allowedCommands: TelegramClientCommandPermissions;
}

export interface TelegramBotConfig {
  enabled: boolean;
  paused: boolean;
  ownerChatIds: string[];
  clientChannelIds: string[];
  notifyOnEntry: boolean;
  notifyOnExit: boolean;
  notifyOnRiskBreach: boolean;
  defaultCooldownMinutes: number;
  ownerStrategyMode: TelegramStrategySelectionMode;
  ownerEnabledStrategyIds: string[];
  strategyOverrides: Record<string, TelegramStrategyRuleOverride>;
  riskProfile: TelegramRiskProfile;
  clientFeatures: TelegramClientFeatureConfig;
  schedule: TelegramScheduleConfig;
  clients: TelegramClientSubscription[];
  inviteCodes: TelegramInviteCode[];
  ownerWatchlist?: string[];
  ownerPriceAlerts?: TelegramPriceAlert[];
  lastBriefSentDates?: Partial<Record<TelegramBriefKind, string>>;
  lastAutomationSlotKeys?: Record<string, string>;
  dispatchedTradeKeys?: string[];
  tradeMessageIds?: Record<string, number>;
  seenReg30Ids?: string[];
  seenDealIds?: string[];
  lastRrgQuadrants?: Record<string, string>;
  updatedAtIso: string;
}

export interface RiskGateCheck {
  rule:
    | 'DAILY_CIRCUIT_BREAKER'
    | 'MAX_OPEN_POSITIONS'
    | 'SYMBOL_CONCENTRATION'
    | 'PORTFOLIO_HEAT'
    | 'MIN_RISK_REWARD'
    | 'MIN_TRADABLE_SIZE';
  passed: boolean;
  detail: string;
}

export interface ComputedPositionSize {
  approved: boolean;
  recommendedQty: number;
  recommendedLots: number;
  lotSize: number;
  entryPrice: number;
  stopLossPrice: number;
  targetPrice: number;
  riskPerUnitInr: number;
  plannedRiskInr: number;
  plannedRiskPct: number;
  capitalRequiredInr: number;
  capitalAllocationPct: number;
  plannedRiskReward: number;
  projectedTargetProfitInr: number;
  cappedByMaxCapital: boolean;
  gateChecks: RiskGateCheck[];
  blockedReasons: string[];
}

export interface TelegramDispatchLogEntry {
  id: string;
  timestampIso: string;
  kind: TelegramDispatchKind;
  audience: 'OWNER' | 'CLIENT_CHANNEL' | 'CLIENT_USER' | 'SYSTEM';
  strategyId?: string;
  symbol?: string;
  tradeId?: string;
  chatId?: string;
  status: TelegramDispatchStatus;
  summary: string;
  error?: string;
}

export interface TelegramBotStatusSnapshot {
  tokenConfigured: boolean;
  pollingActive: boolean;
  paused: boolean;
  botUsername: string | null;
  lastPollAtIso: string | null;
  lastError: string | null;
  conflictDetected: boolean;
  activeClientsCount: number;
  globalAiCallsToday: number;
  openPositionsCount: number;
  currentOpenRiskInr: number;
  currentPortfolioHeatPct: number;
  dailyPnlPct: number;
  lastEvaluatedAtIso: string | null;
  persistenceMode: 'FIRESTORE' | 'GOOGLE_DRIVE' | 'LOCAL_ONLY';
  lastSyncAtIso: string | null;
  lastSyncError: string | null;
  config: TelegramBotConfig;
  recentLogs: TelegramDispatchLogEntry[];
}
