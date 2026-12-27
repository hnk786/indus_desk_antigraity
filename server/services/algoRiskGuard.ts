import fs from 'node:fs';
import path from 'node:path';
import type {
  AttributionThrottleRule,
  EventPeadAssessment,
  MarketRegimeGovernorSnapshot,
  OiWallAssessment,
} from '../engines/algoIntelligenceEngine.ts';
import { assertAllowedIndexOiSymbol } from '../engines/indexOiEngine.ts';
import {
  getIstClockNow,
  getTradeWindowBlockReason,
  isTradeInitiationAllowedIst,
} from './nseMarketClock.ts';

export type AlgoProductType = 'INTRADAY' | 'CNC' | 'NRML';
export type AlgoOrderSide = 'BUY' | 'SELL';
export type NonFnoPolicy = 'SKIP_NON_FNO' | 'EQUITY_LONG_ONLY';

export interface AlgoRiskConfig {
  killSwitchActive: boolean;
  maxDailyLossPct: number;
  maxCapitalPerTradeInr: number;
  maxRiskPerTradeInr: number;
  maxOpenPositions: number;
  maxOrdersPerMinute: number;
  autoSlOnExchange: boolean;
  autoSquareOffTimeIst: string;
  requireTechnoFundaGate: boolean;
  autoPromoteBtst: boolean;
  handsFreePaperAlgo: boolean;
  handsFreeMinStars: number;
  handsFreePreset: 'BALANCED_QUALITY' | 'STRICT_INSTITUTIONAL' | 'OFF';
  enableAltronOrbPaper: boolean;
  enableAltronBtstPaper: boolean;
  btstMinStars: number;
  nonFnoPolicy: NonFnoPolicy;
  enforceRegimeGovernor: boolean;
  enforceEventGuard: boolean;
  enforceOiWallFilter: boolean;
  enforceAttributionThrottle: boolean;
  enableNiftyIndexAutoPaper: boolean;
  niftyMaxLotsPerTrade: number;
  enableHilegaPaper: boolean;
  hilegaStyle: 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'INVESTMENT';
  hilegaMode: 'CLASSIC_50' | 'BALANCED_EARLY' | 'AGGRESSIVE_EARLY' | 'STATE_MACHINE';
  hilegaMinStars: number;
  hilegaUniverse: 'NIFTY50' | 'FNO_ALL' | 'NIFTY_500';
}

export interface RuntimeBrokerSession {
  brokerId: 'UPSTOX' | 'FYERS' | 'FIVEPAISA';
  apiKey?: string;
  accessToken: string;
  clientId?: string;
}

export interface AlgoTechnoFundaContext {
  preset: string;
  fundamentalPassed: boolean;
  fundamentalScore: number;
  techStars?: number;
  rrgQuadrant?: string | null;
}

export interface AlgoOrderRequest {
  symbol: string;
  side: AlgoOrderSide;
  qty: number;
  orderType: 'MARKET' | 'LIMIT' | 'SL' | 'SL-M';
  productType: AlgoProductType;
  price?: number;
  triggerPrice?: number;
  stopLossPrice?: number;
  strategyId?: string;
  idempotencyKey?: string;
  bypassMarketHours?: boolean;
  technoFundaContext?: AlgoTechnoFundaContext;
}

export interface AlgoAuditEntry {
  id: string;
  timestampIso: string;
  symbol: string;
  side: AlgoOrderSide;
  qty: number;
  productType: AlgoProductType;
  strategyId: string;
  gateStatus: 'APPROVED' | 'BLOCKED' | 'FILLED' | 'FAILED';
  reason: string;
  broker?: string;
  brokerOrderId?: string;
  slOrderId?: string;
}

export interface RiskCheckResult {
  allowed: boolean;
  reason: string;
  idempotencyKey: string;
}

const riskConfig: AlgoRiskConfig = {
  killSwitchActive: false,
  maxDailyLossPct: 2.0,
  maxCapitalPerTradeInr: 200000,
  maxRiskPerTradeInr: 3000,
  maxOpenPositions: 10,
  maxOrdersPerMinute: 15,
  autoSlOnExchange: true,
  autoSquareOffTimeIst: '15:15',
  requireTechnoFundaGate: true,
  autoPromoteBtst: true,
  handsFreePaperAlgo: false,
  handsFreeMinStars: 6,
  handsFreePreset: 'BALANCED_QUALITY',
  enableAltronOrbPaper: true,
  enableAltronBtstPaper: true,
  btstMinStars: 6,
  nonFnoPolicy: 'SKIP_NON_FNO',
  enforceRegimeGovernor: true,
  enforceEventGuard: true,
  enforceOiWallFilter: true,
  enforceAttributionThrottle: true,
  enableNiftyIndexAutoPaper: false,
  niftyMaxLotsPerTrade: 1,
  enableHilegaPaper: false,
  hilegaStyle: 'SWING',
  hilegaMode: 'STATE_MACHINE',
  hilegaMinStars: 5,
  hilegaUniverse: 'FNO_ALL',
};

let runtimeBrokerSession: RuntimeBrokerSession | null = null;

export function setRuntimeBrokerSession(session: RuntimeBrokerSession | null): void {
  if (
    session &&
    (session.brokerId === 'UPSTOX' ||
      session.brokerId === 'FYERS' ||
      session.brokerId === 'FIVEPAISA') &&
    session.accessToken.trim().length > 0
  ) {
    runtimeBrokerSession = {
      brokerId: session.brokerId,
      apiKey: session.apiKey?.trim(),
      accessToken: session.accessToken.trim(),
      clientId: session.clientId?.trim(),
    };
  } else if (session === null) {
    runtimeBrokerSession = null;
  }
}

export function getRuntimeBrokerSession(): RuntimeBrokerSession | null {
  return runtimeBrokerSession ? { ...runtimeBrokerSession } : null;
}

const AUDIT_LOG_PATH = path.resolve(process.cwd(), 'server', '.cache', 'algo_audit_log.json');
const auditLog: AlgoAuditEntry[] = (() => {
  try {
    if (fs.existsSync(AUDIT_LOG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(AUDIT_LOG_PATH, 'utf-8'));
      if (Array.isArray(parsed)) return parsed.slice(0, 200);
    }
  } catch {
    // ignore corrupt audit file
  }
  return [];
})();
const IDEMPOTENCY_PATH = path.resolve(process.cwd(), 'server', '.cache', 'algo_idempotency.json');
let idempotencyDateKey = getIstClockNow().dateKey;
const idempotencySet = new Set<string>(
  (() => {
    try {
      if (fs.existsSync(IDEMPOTENCY_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(IDEMPOTENCY_PATH, 'utf-8')) as {
          dateKey?: string;
          keys?: string[];
        };
        if (parsed?.dateKey === idempotencyDateKey && Array.isArray(parsed.keys)) {
          return parsed.keys.filter((k): k is string => typeof k === 'string');
        }
      }
    } catch {
      // ignore corrupt idempotency state
    }
    return [];
  })()
);

function persistIdempotencySet(): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    fs.mkdirSync(path.dirname(IDEMPOTENCY_PATH), { recursive: true });
    fs.writeFileSync(
      IDEMPOTENCY_PATH,
      JSON.stringify({
        dateKey: idempotencyDateKey,
        keys: Array.from(idempotencySet).slice(-500),
      }),
      'utf-8'
    );
  } catch {
    // non-fatal
  }
}

function rotateIdempotencyIfNeeded(currentDateKey: string): void {
  if (currentDateKey !== idempotencyDateKey) {
    idempotencyDateKey = currentDateKey;
    idempotencySet.clear();
    persistIdempotencySet();
  }
}
const recentOrderTimestamps: number[] = [];

function persistAuditLog(): void {
  try {
    fs.mkdirSync(path.dirname(AUDIT_LOG_PATH), { recursive: true });
    fs.writeFileSync(AUDIT_LOG_PATH, JSON.stringify(auditLog.slice(0, 200)), 'utf-8');
  } catch {
    // non-fatal
  }
}

export function getAlgoRiskConfig(): AlgoRiskConfig {
  return { ...riskConfig };
}

export function updateAlgoRiskConfig(patch: Partial<AlgoRiskConfig>): AlgoRiskConfig {
  if (typeof patch.killSwitchActive === 'boolean') riskConfig.killSwitchActive = patch.killSwitchActive;
  if (typeof patch.maxDailyLossPct === 'number' && Number.isFinite(patch.maxDailyLossPct)) {
    riskConfig.maxDailyLossPct = Math.max(0.2, Math.min(20, patch.maxDailyLossPct));
  }
  if (typeof patch.maxCapitalPerTradeInr === 'number' && Number.isFinite(patch.maxCapitalPerTradeInr)) {
    riskConfig.maxCapitalPerTradeInr = Math.max(1000, patch.maxCapitalPerTradeInr);
  }
  if (typeof patch.maxRiskPerTradeInr === 'number' && Number.isFinite(patch.maxRiskPerTradeInr)) {
    riskConfig.maxRiskPerTradeInr = Math.max(250, patch.maxRiskPerTradeInr);
  }
  if (typeof patch.maxOpenPositions === 'number' && Number.isFinite(patch.maxOpenPositions)) {
    riskConfig.maxOpenPositions = Math.max(1, Math.min(25, Math.round(patch.maxOpenPositions)));
  }
  if (typeof patch.maxOrdersPerMinute === 'number' && Number.isFinite(patch.maxOrdersPerMinute)) {
    riskConfig.maxOrdersPerMinute = Math.max(1, Math.min(30, Math.round(patch.maxOrdersPerMinute)));
  }
  if (typeof patch.autoSlOnExchange === 'boolean') {
    riskConfig.autoSlOnExchange = patch.autoSlOnExchange;
  }
  if (typeof patch.autoSquareOffTimeIst === 'string' && /^\d{2}:\d{2}$/.test(patch.autoSquareOffTimeIst)) {
    riskConfig.autoSquareOffTimeIst = patch.autoSquareOffTimeIst;
  }
  if (typeof patch.requireTechnoFundaGate === 'boolean') {
    riskConfig.requireTechnoFundaGate = patch.requireTechnoFundaGate;
  }
  if (typeof patch.autoPromoteBtst === 'boolean') {
    riskConfig.autoPromoteBtst = patch.autoPromoteBtst;
  }
  if (typeof patch.handsFreePaperAlgo === 'boolean') {
    riskConfig.handsFreePaperAlgo = patch.handsFreePaperAlgo;
  }
  if (typeof patch.handsFreeMinStars === 'number' && Number.isFinite(patch.handsFreeMinStars)) {
    riskConfig.handsFreeMinStars = Math.max(5, Math.min(7, Math.round(patch.handsFreeMinStars)));
  }
  if (
    patch.handsFreePreset === 'BALANCED_QUALITY' ||
    patch.handsFreePreset === 'STRICT_INSTITUTIONAL' ||
    patch.handsFreePreset === 'OFF'
  ) {
    riskConfig.handsFreePreset = patch.handsFreePreset;
  }
  if (typeof patch.enableAltronOrbPaper === 'boolean') {
    riskConfig.enableAltronOrbPaper = patch.enableAltronOrbPaper;
  }
  if (typeof patch.enableAltronBtstPaper === 'boolean') {
    riskConfig.enableAltronBtstPaper = patch.enableAltronBtstPaper;
  }
  if (typeof patch.btstMinStars === 'number' && Number.isFinite(patch.btstMinStars)) {
    riskConfig.btstMinStars = Math.max(5, Math.min(9, Math.round(patch.btstMinStars)));
  }
  if (patch.nonFnoPolicy === 'SKIP_NON_FNO' || patch.nonFnoPolicy === 'EQUITY_LONG_ONLY') {
    riskConfig.nonFnoPolicy = patch.nonFnoPolicy;
  }
  if (typeof patch.enforceRegimeGovernor === 'boolean') {
    riskConfig.enforceRegimeGovernor = patch.enforceRegimeGovernor;
  }
  if (typeof patch.enforceEventGuard === 'boolean') {
    riskConfig.enforceEventGuard = patch.enforceEventGuard;
  }
  if (typeof patch.enforceOiWallFilter === 'boolean') {
    riskConfig.enforceOiWallFilter = patch.enforceOiWallFilter;
  }
  if (typeof patch.enforceAttributionThrottle === 'boolean') {
    riskConfig.enforceAttributionThrottle = patch.enforceAttributionThrottle;
  }
  if (typeof patch.enableNiftyIndexAutoPaper === 'boolean') {
    riskConfig.enableNiftyIndexAutoPaper = patch.enableNiftyIndexAutoPaper;
  }
  if (typeof patch.niftyMaxLotsPerTrade === 'number' && Number.isFinite(patch.niftyMaxLotsPerTrade)) {
    riskConfig.niftyMaxLotsPerTrade = Math.max(1, Math.min(10, Math.round(patch.niftyMaxLotsPerTrade)));
  }
  if (typeof patch.enableHilegaPaper === 'boolean') {
    riskConfig.enableHilegaPaper = patch.enableHilegaPaper;
  }
  if (
    patch.hilegaStyle === 'INTRADAY' ||
    patch.hilegaStyle === 'SWING' ||
    patch.hilegaStyle === 'POSITIONAL' ||
    patch.hilegaStyle === 'INVESTMENT'
  ) {
    riskConfig.hilegaStyle = patch.hilegaStyle;
  }
  if (
    patch.hilegaMode === 'CLASSIC_50' ||
    patch.hilegaMode === 'BALANCED_EARLY' ||
    patch.hilegaMode === 'AGGRESSIVE_EARLY' ||
    patch.hilegaMode === 'STATE_MACHINE'
  ) {
    riskConfig.hilegaMode = patch.hilegaMode;
  }
  if (typeof patch.hilegaMinStars === 'number' && Number.isFinite(patch.hilegaMinStars)) {
    riskConfig.hilegaMinStars = Math.max(4, Math.min(7, Math.round(patch.hilegaMinStars)));
  }
  if (
    patch.hilegaUniverse === 'NIFTY50' ||
    patch.hilegaUniverse === 'FNO_ALL' ||
    patch.hilegaUniverse === 'NIFTY_500'
  ) {
    riskConfig.hilegaUniverse = patch.hilegaUniverse;
  }
  return getAlgoRiskConfig();
}

export function setKillSwitch(active: boolean): AlgoRiskConfig {
  riskConfig.killSwitchActive = active;
  appendAlgoAudit({
    symbol: 'SYSTEM',
    side: 'SELL',
    qty: 0,
    productType: 'INTRADAY',
    strategyId: 'KILL_SWITCH',
    gateStatus: active ? 'BLOCKED' : 'APPROVED',
    reason: active ? 'Emergency Kill Switch ENGAGED — all live entries halted.' : 'Kill Switch DISENGAGED — live routing armed.',
  });
  return getAlgoRiskConfig();
}

export function getAlgoAuditLog(): AlgoAuditEntry[] {
  return auditLog.slice(0, 120);
}

export function appendAlgoAudit(
  entry: Omit<AlgoAuditEntry, 'id' | 'timestampIso'>
): AlgoAuditEntry {
  const full: AlgoAuditEntry = {
    id: `alg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestampIso: new Date().toISOString(),
    ...entry,
  };
  auditLog.unshift(full);
  if (auditLog.length > 200) auditLog.length = 200;
  persistAuditLog();
  return full;
}

function getIstMinutesNow(): { hhmm: number; dayOfWeek: number; dateKey: string } {
  const now = new Date();
  const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  const hhmm = ist.getHours() * 100 + ist.getMinutes();
  const dateKey = `${ist.getFullYear()}-${String(ist.getMonth() + 1).padStart(2, '0')}-${String(
    ist.getDate()
  ).padStart(2, '0')}`;
  return { hhmm, dayOfWeek: ist.getDay(), dateKey };
}

export function evaluatePreTradeRiskGate(
  req: AlgoOrderRequest,
  context: {
    estimatedPrice: number;
    dailyAccountPnlPct?: number;
    openPositionsCount?: number;
    isFnoBanned?: boolean;
    isClosingOrder?: boolean;
    regime?: MarketRegimeGovernorSnapshot | null;
    eventPead?: EventPeadAssessment | null;
    oiWall?: OiWallAssessment | null;
    attributionThrottle?: {
      blocked: boolean;
      riskScale: number;
      matchedRule: AttributionThrottleRule | null;
    } | null;
  }
): RiskCheckResult {
  const symbol = req.symbol.trim().toUpperCase();
  const clock = getIstClockNow();
  const { dateKey } = clock;
  rotateIdempotencyIfNeeded(dateKey);
  const idemKey =
    req.idempotencyKey ||
    `${req.strategyId ?? 'MANUAL'}::${symbol}::${req.side}::${req.productType}::${dateKey}`;

  if (riskConfig.killSwitchActive) {
    return { allowed: false, reason: 'Blocked by Emergency Kill Switch.', idempotencyKey: idemKey };
  }

  if (
    riskConfig.requireTechnoFundaGate &&
    req.technoFundaContext &&
    req.technoFundaContext.preset !== 'OFF' &&
    !req.technoFundaContext.fundamentalPassed
  ) {
    return {
      allowed: false,
      reason: `Blocked by Techno-Funda Quality Gate (${req.technoFundaContext.preset}, FundaScore=${req.technoFundaContext.fundamentalScore}).`,
      idempotencyKey: idemKey,
    };
  }

  if (!context.isClosingOrder) {
    if (riskConfig.enforceRegimeGovernor && context.regime) {
      if (req.side === 'BUY' && !context.regime.allowNewLongs) {
        return {
          allowed: false,
          reason: `Blocked by Market Regime Governor (${context.regime.regime}: new LONG entries halted).`,
          idempotencyKey: idemKey,
        };
      }
      if (req.side === 'SELL' && req.productType !== 'CNC' && !context.regime.allowNewShorts) {
        return {
          allowed: false,
          reason: `Blocked by Market Regime Governor (${context.regime.regime}: new SHORT entries halted).`,
          idempotencyKey: idemKey,
        };
      }
    }

    if (riskConfig.enforceEventGuard && context.eventPead?.eventBlocked) {
      return {
        allowed: false,
        reason: `Blocked by Event Guard: ${context.eventPead.eventBlockReason ?? 'Earnings imminent'}.`,
        idempotencyKey: idemKey,
      };
    }

    if (
      riskConfig.enforceOiWallFilter &&
      assertAllowedIndexOiSymbol(req.symbol) !== null &&
      context.oiWall?.oiWallBlocked
    ) {
      return {
        allowed: false,
        reason: `Blocked by Option-Chain OI Wall: ${context.oiWall.summary}.`,
        idempotencyKey: idemKey,
      };
    }

    if (riskConfig.enforceAttributionThrottle && context.attributionThrottle?.blocked) {
      return {
        allowed: false,
        reason: `Blocked by Attribution Auto-Throttle: ${context.attributionThrottle.matchedRule?.reason ?? 'Negative expectancy bucket'}.`,
        idempotencyKey: idemKey,
      };
    }
  }

  const allowTestBypass = Boolean(process.env.NODE_TEST_CONTEXT && req.bypassMarketHours);
  if (!context.isClosingOrder && !allowTestBypass) {
    if (!isTradeInitiationAllowedIst()) {
      return {
        allowed: false,
        reason: getTradeWindowBlockReason(),
        idempotencyKey: idemKey,
      };
    }
  }

  if (context.isFnoBanned && req.productType === 'NRML') {
    return {
      allowed: false,
      reason: `Blocked: ${symbol} is in NSE F&O Ban.`,
      idempotencyKey: idemKey,
    };
  }

  if (
    typeof context.dailyAccountPnlPct === 'number' &&
    context.dailyAccountPnlPct <= -Math.abs(riskConfig.maxDailyLossPct)
  ) {
    return {
      allowed: false,
      reason: `Blocked: Daily loss circuit breaker (${context.dailyAccountPnlPct.toFixed(2)}% ≤ -${riskConfig.maxDailyLossPct}%).`,
      idempotencyKey: idemKey,
    };
  }

  if (
    typeof context.openPositionsCount === 'number' &&
    context.openPositionsCount >= riskConfig.maxOpenPositions
  ) {
    return {
      allowed: false,
      reason: `Blocked: Max open positions (${riskConfig.maxOpenPositions}) reached.`,
      idempotencyKey: idemKey,
    };
  }

  const notional = Math.max(0, req.qty) * Math.max(0, context.estimatedPrice);
  if (notional > riskConfig.maxCapitalPerTradeInr) {
    return {
      allowed: false,
      reason: `Blocked: Order notional ₹${Math.round(notional)} exceeds cap ₹${riskConfig.maxCapitalPerTradeInr}.`,
      idempotencyKey: idemKey,
    };
  }

  const nowMs = Date.now();
  while (recentOrderTimestamps.length > 0 && nowMs - recentOrderTimestamps[0] > 60_000) {
    recentOrderTimestamps.shift();
  }
  if (recentOrderTimestamps.length >= riskConfig.maxOrdersPerMinute) {
    return {
      allowed: false,
      reason: `Blocked: Rate limit (${riskConfig.maxOrdersPerMinute} orders/min) reached.`,
      idempotencyKey: idemKey,
    };
  }

  if (req.idempotencyKey && idempotencySet.has(req.idempotencyKey)) {
    return {
      allowed: false,
      reason: `Blocked: Duplicate idempotency key (${req.idempotencyKey}).`,
      idempotencyKey: idemKey,
    };
  }

  recentOrderTimestamps.push(nowMs);
  if (req.idempotencyKey) {
    idempotencySet.add(req.idempotencyKey);
    persistIdempotencySet();
  }

  return { allowed: true, reason: 'Pre-trade risk checks passed.', idempotencyKey: idemKey };
}
