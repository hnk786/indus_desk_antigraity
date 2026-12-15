import fs from 'node:fs';
import path from 'node:path';
import type {
  AttributionThrottleRule,
  EventPeadAssessment,
  MarketRegimeGovernorSnapshot,
  OiWallAssessment,
} from '../engines/algoIntelligenceEngine.ts';

export type AlgoProductType = 'INTRADAY' | 'CNC' | 'NRML';
export type AlgoOrderSide = 'BUY' | 'SELL';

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
  enforceRegimeGovernor: boolean;
  enforceEventGuard: boolean;
  enforceOiWallFilter: boolean;
  enforceAttributionThrottle: boolean;
}

export interface RuntimeBrokerSession {
  brokerId: 'UPSTOX' | 'FYERS';
  apiKey?: string;
  accessToken: string;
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
  handsFreePaperAlgo: true,
  handsFreeMinStars: 6,
  handsFreePreset: 'BALANCED_QUALITY',
  enforceRegimeGovernor: true,
  enforceEventGuard: true,
  enforceOiWallFilter: true,
  enforceAttributionThrottle: true,
};

let runtimeBrokerSession: RuntimeBrokerSession | null = null;

export function setRuntimeBrokerSession(session: RuntimeBrokerSession | null): void {
  if (
    session &&
    (session.brokerId === 'UPSTOX' || session.brokerId === 'FYERS') &&
    session.accessToken.trim().length > 0
  ) {
    runtimeBrokerSession = {
      brokerId: session.brokerId,
      apiKey: session.apiKey?.trim(),
      accessToken: session.accessToken.trim(),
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
const idempotencySet = new Set<string>();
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
  const { hhmm, dayOfWeek, dateKey } = getIstMinutesNow();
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

    if (riskConfig.enforceOiWallFilter && context.oiWall?.oiWallBlocked) {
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

  if (!req.bypassMarketHours) {
    if (dayOfWeek === 0 || dayOfWeek === 6) {
      return { allowed: false, reason: 'Blocked: NSE/BSE closed on weekend.', idempotencyKey: idemKey };
    }
    const closeCutoff = req.productType === 'INTRADAY' ? 1510 : 1525;
    if (hhmm < 916 || hhmm > closeCutoff) {
      return {
        allowed: false,
        reason: `Blocked: Outside live window (09:16–${closeCutoff} IST).`,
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
  }

  return { allowed: true, reason: 'Pre-trade risk checks passed.', idempotencyKey: idemKey };
}
