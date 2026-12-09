import type {
  ForwardDeploymentConfig,
  StrategyTradeRecord,
  TradeOutcomeReason,
  UniverseScopeMode,
} from '../types/strategy.ts';
import { toFirestoreDocId } from './analytics.ts';

export const ALLOWED_TRADE_EXIT_REASONS: ReadonlySet<TradeOutcomeReason> = new Set<TradeOutcomeReason>([
  'MAX_DAILY_LOSS_CIRCUIT_BREAKER',
  'STOP_LOSS_HIT',
  'TRAILING_STOP_HIT',
  'PROFIT_TARGET_HIT',
  'INDICATOR_EXIT_TRIGGERED',
  'INTRADAY_SQUAREOFF',
  'EXPIRY_SQUAREOFF',
  'MAX_HOLDING_DAYS_EXCEEDED',
  'HOLD',
  'OPEN',
]);

export const ALLOWED_UNIVERSE_MODES: ReadonlySet<UniverseScopeMode> = new Set<UniverseScopeMode>([
  'NIFTY_500',
  'FNO_ELIGIBLE',
  'ACTIVE_WATCHLIST',
  'CUSTOM',
]);

const EXIT_REASON_ALIAS_MAP: Record<string, TradeOutcomeReason> = {
  MANUAL_SQUARE_OFF: 'INTRADAY_SQUAREOFF',
  MANUAL_SQUAREOFF: 'INTRADAY_SQUAREOFF',
  SQUARE_OFF: 'INTRADAY_SQUAREOFF',
  STOP_LOSS: 'STOP_LOSS_HIT',
  TAKE_PROFIT: 'PROFIT_TARGET_HIT',
  TARGET_HIT: 'PROFIT_TARGET_HIT',
  TRAILING_STOP: 'TRAILING_STOP_HIT',
  MAX_HOLD: 'MAX_HOLDING_DAYS_EXCEEDED',
  END_OF_SERIES: 'MAX_HOLDING_DAYS_EXCEEDED',
  EXIT_RULE: 'INDICATOR_EXIT_TRIGGERED',
};

export function safeFiniteNum(
  val: unknown,
  fallback = 0,
  min?: number,
  max?: number
): number {
  const n = typeof val === 'number' ? val : Number(val);
  let out = Number.isFinite(n) ? n : fallback;
  if (typeof min === 'number' && out < min) out = min;
  if (typeof max === 'number' && out > max) out = max;
  return out;
}

export function sanitizeIsoStamp(val: unknown, fallbackIso: string): string {
  const s = typeof val === 'string' ? val.trim() : '';
  if (s.length >= 8 && s.length <= 64) return s;
  if (s.length > 64) return s.slice(0, 64);
  return fallbackIso.slice(0, 64);
}

export function sanitizeBoundedText(
  val: unknown,
  fallback: string,
  minLen: number,
  maxLen: number
): string {
  const raw = typeof val === 'string' ? val.trim() : '';
  let out = raw.length >= minLen ? raw : fallback;
  if (out.length < minLen) {
    out = out.padEnd(minLen, '_');
  }
  return out.slice(0, maxLen);
}

export function sanitizeExitReason(
  raw: unknown,
  status: 'OPEN' | 'CLOSED'
): TradeOutcomeReason {
  const normalized = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (ALLOWED_TRADE_EXIT_REASONS.has(normalized as TradeOutcomeReason)) {
    return normalized as TradeOutcomeReason;
  }
  if (normalized && EXIT_REASON_ALIAS_MAP[normalized]) {
    return EXIT_REASON_ALIAS_MAP[normalized];
  }
  return status === 'CLOSED' ? 'INTRADAY_SQUAREOFF' : 'OPEN';
}

export function sanitizeUniverseMode(raw: unknown): UniverseScopeMode {
  const normalized = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (ALLOWED_UNIVERSE_MODES.has(normalized as UniverseScopeMode)) {
    return normalized as UniverseScopeMode;
  }
  return 'NIFTY_500';
}

/**
 * Recursively removes `undefined` keys and replaces non-finite numbers (`NaN`, `Infinity`, `-Infinity`)
 * with `0` so Firestore serialization & rule type checks never fail on nested maps/arrays.
 */
export function sanitizeFirestoreValueDeep<T>(value: T): T {
  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : 0) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => sanitizeFirestoreValueDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = sanitizeFirestoreValueDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export function sanitizeResolvedLegs(legs: unknown): Record<string, unknown>[] {
  if (!Array.isArray(legs)) return [];
  const out: Record<string, unknown>[] = [];
  for (const item of legs) {
    if (out.length >= 8) break;
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      out.push(sanitizeFirestoreValueDeep(item as Record<string, unknown>));
    }
  }
  return out;
}

export function sanitizeMatchedReasons(reasons: unknown): string[] {
  if (!Array.isArray(reasons)) return [];
  const out: string[] = [];
  for (const r of reasons) {
    if (out.length >= 12) break;
    const text = String(r ?? '').trim().slice(0, 180);
    if (text.length > 0) out.push(text);
  }
  return out;
}

export function dedupeStrategyTradesByDocId(
  trades: StrategyTradeRecord[]
): Array<{ cleanTradeId: string; trade: StrategyTradeRecord }> {
  const map = new Map<string, StrategyTradeRecord>();
  for (const t of trades) {
    if (!t || typeof t.tradeId !== 'string') continue;
    const cleanTradeId = toFirestoreDocId(t.tradeId).slice(0, 128);
    if (!cleanTradeId) continue;
    map.set(cleanTradeId, t);
  }
  return Array.from(map.entries()).map(([cleanTradeId, trade]) => ({
    cleanTradeId,
    trade,
  }));
}

export function buildStrategyTradeCreatePayload(params: {
  trade: StrategyTradeRecord;
  ownerUid: string;
  nowIso: string;
  createdAtToken: unknown;
  updatedAtToken: unknown;
}): { cleanTradeId: string; payload: Record<string, unknown> } | null {
  const { trade: t, ownerUid, nowIso, createdAtToken, updatedAtToken } = params;
  const cleanTradeId = toFirestoreDocId(String(t.tradeId || '')).slice(0, 128);
  const cleanOwnerUid = toFirestoreDocId(String(ownerUid || '')).slice(0, 128);
  if (!cleanTradeId || !cleanOwnerUid) return null;

  const mode: 'BACKTEST' | 'FORWARD' = t.mode === 'BACKTEST' ? 'BACKTEST' : 'FORWARD';
  const cleanDepId = t.deploymentId ? toFirestoreDocId(String(t.deploymentId)).slice(0, 96) : undefined;
  const cleanBacktestId = t.backtestRunId ? toFirestoreDocId(String(t.backtestRunId)).slice(0, 96) : undefined;
  if (mode === 'FORWARD' && !cleanDepId) return null;

  const status: 'OPEN' | 'CLOSED' = t.status === 'CLOSED' ? 'CLOSED' : 'OPEN';
  const entryTs = Math.max(1, Math.round(safeFiniteNum(t.entryTimestampMs, Date.now(), 1)));
  const rawExitTs =
    typeof t.exitTimestampMs === 'number' && Number.isFinite(t.exitTimestampMs)
      ? Math.round(t.exitTimestampMs)
      : undefined;
  const validExitTs =
    rawExitTs !== undefined ? Math.max(entryTs, rawExitTs) : undefined;

  const cleanStrategyId = sanitizeBoundedText(t.strategyId, 'CUSTOM_STRATEGY', 2, 64);
  const cleanStrategyName = sanitizeBoundedText(
    t.strategyName || cleanStrategyId,
    cleanStrategyId,
    2,
    140
  );
  const cleanSymbol = sanitizeBoundedText(
    typeof t.symbol === 'string' ? t.symbol.toUpperCase() : '',
    'NIFTY',
    1,
    24
  );

  const safeHoldingDays = Number(safeFiniteNum(t.holdingDays, 0, 0, 50000).toFixed(2));

  const payload: Record<string, unknown> = {
    tradeId: cleanTradeId,
    ownerId: cleanOwnerUid,
    ...(cleanDepId ? { deploymentId: cleanDepId } : {}),
    ...(cleanBacktestId ? { backtestRunId: cleanBacktestId } : {}),
    mode,
    strategyId: cleanStrategyId,
    strategyName: cleanStrategyName,
    segment: t.segment === 'FNO' ? 'FNO' : 'EQUITY',
    regime:
      t.regime === 'BEARISH' || t.regime === 'NON_DIRECTIONAL' ? t.regime : 'BULLISH',
    instrumentType:
      t.instrumentType === 'FUT' ||
      t.instrumentType === 'OPT' ||
      t.instrumentType === 'PAIR'
        ? t.instrumentType
        : 'CASH',
    symbol: cleanSymbol,
    direction:
      t.direction === 'SHORT' || t.direction === 'NEUTRAL' ? t.direction : 'LONG',
    lots: safeFiniteNum(t.lots, 0, 0, 1000),
    lotSize: Math.round(safeFiniteNum(t.lotSize, 1, 1, 100000)),
    quantity: Math.round(safeFiniteNum(t.quantity, 1, 1, 10000000)),
    allocatedCapitalInr: safeFiniteNum(t.allocatedCapitalInr, 100000, 1, 10_000_000_000),
    isCreditStrategy: Boolean(t.isCreditStrategy),
    entryTimeIso: sanitizeIsoStamp(t.entryTimeIso, nowIso),
    entryTimestampMs: entryTs,
    entryPrice: safeFiniteNum(t.entryPrice, 0, 0),
    stopLossPrice: safeFiniteNum(t.stopLossPrice, 0, 0),
    targetPrice: safeFiniteNum(t.targetPrice, 0, 0),
    initialRiskInr: safeFiniteNum(t.initialRiskInr, 0, 0),
    plannedRiskReward: safeFiniteNum(t.plannedRiskReward, 0, 0, 100),
    ...(t.exitTimeIso && String(t.exitTimeIso).trim().length >= 8
      ? { exitTimeIso: sanitizeIsoStamp(t.exitTimeIso, nowIso) }
      : {}),
    ...(validExitTs !== undefined ? { exitTimestampMs: validExitTs } : {}),
    ...(typeof t.exitPrice === 'number' && Number.isFinite(t.exitPrice) && t.exitPrice >= 0
      ? { exitPrice: t.exitPrice }
      : {}),
    exitReason: sanitizeExitReason(t.exitReason, status),
    ...(typeof t.exitDetail === 'string' && t.exitDetail.trim().length > 0
      ? { exitDetail: t.exitDetail.trim().slice(0, 320) }
      : {}),
    status,
    currentPrice: safeFiniteNum(t.currentPrice, 0, 0),
    highWaterMarkPnlPct: safeFiniteNum(t.highWaterMarkPnlPct, 0),
    mfePct: safeFiniteNum(t.mfePct, 0),
    maePct: safeFiniteNum(t.maePct, 0),
    holdingBars: Math.round(safeFiniteNum(t.holdingBars, 0, 0, 50000)),
    holdingDays: safeHoldingDays,
    grossPnlInr: safeFiniteNum(t.grossPnlInr, 0),
    estimatedChargesInr: safeFiniteNum(t.estimatedChargesInr, 0, 0),
    netPnlInr: safeFiniteNum(t.netPnlInr, 0),
    netPnlPct: safeFiniteNum(t.netPnlPct, 0),
    realizedRMultiple: safeFiniteNum(t.realizedRMultiple, 0),
    resolvedLegs: sanitizeResolvedLegs(t.resolvedLegs),
    matchedReasons: sanitizeMatchedReasons(t.matchedReasons),
    updatedAtIso: sanitizeIsoStamp(nowIso, nowIso),
    createdAt: createdAtToken,
    updatedAt: updatedAtToken,
  };

  return { cleanTradeId, payload };
}

/**
 * Strictly constructs an update patch containing ONLY keys whitelisted by
 * `strategy_trade_ledger` update rules (`affectedKeys().hasOnly(...)`).
 * Never includes immutable fields like `ownerId`, `tradeId`, `createdAt`, or `entryTimestampMs`.
 */
export function buildStrategyTradeUpdatePatch(params: {
  trade: StrategyTradeRecord;
  existingEntryTimestampMs?: unknown;
  nowIso: string;
  updatedAtToken: unknown;
}): Record<string, unknown> {
  const { trade: t, existingEntryTimestampMs, nowIso, updatedAtToken } = params;
  const status: 'OPEN' | 'CLOSED' = t.status === 'CLOSED' ? 'CLOSED' : 'OPEN';
  const floorEntryTs = Math.max(
    1,
    Math.round(safeFiniteNum(existingEntryTimestampMs, safeFiniteNum(t.entryTimestampMs, 1, 1), 1))
  );
  const safeHoldingDays = Number(safeFiniteNum(t.holdingDays, 0, 0, 50000).toFixed(2));

  const patch: Record<string, unknown> = {
    stopLossPrice: safeFiniteNum(t.stopLossPrice, 0, 0),
    targetPrice: safeFiniteNum(t.targetPrice, 0, 0),
    exitReason: sanitizeExitReason(t.exitReason, status),
    status,
    currentPrice: safeFiniteNum(t.currentPrice, 0, 0),
    highWaterMarkPnlPct: safeFiniteNum(t.highWaterMarkPnlPct, 0),
    mfePct: safeFiniteNum(t.mfePct, 0),
    maePct: safeFiniteNum(t.maePct, 0),
    holdingBars: Math.round(safeFiniteNum(t.holdingBars, 0, 0, 50000)),
    holdingDays: safeHoldingDays,
    grossPnlInr: safeFiniteNum(t.grossPnlInr, 0),
    estimatedChargesInr: safeFiniteNum(t.estimatedChargesInr, 0, 0),
    netPnlInr: safeFiniteNum(t.netPnlInr, 0),
    netPnlPct: safeFiniteNum(t.netPnlPct, 0),
    realizedRMultiple: safeFiniteNum(t.realizedRMultiple, 0),
    resolvedLegs: sanitizeResolvedLegs(t.resolvedLegs),
    updatedAtIso: sanitizeIsoStamp(nowIso, nowIso),
    updatedAt: updatedAtToken,
  };

  if (t.exitTimeIso && String(t.exitTimeIso).trim().length >= 8) {
    patch.exitTimeIso = sanitizeIsoStamp(t.exitTimeIso, nowIso);
  }
  if (typeof t.exitTimestampMs === 'number' && Number.isFinite(t.exitTimestampMs)) {
    patch.exitTimestampMs = Math.max(floorEntryTs, Math.round(t.exitTimestampMs));
  }
  if (typeof t.exitPrice === 'number' && Number.isFinite(t.exitPrice) && t.exitPrice >= 0) {
    patch.exitPrice = t.exitPrice;
  }
  if (typeof t.exitDetail === 'string' && t.exitDetail.trim().length > 0) {
    patch.exitDetail = t.exitDetail.trim().slice(0, 320);
  }

  return patch;
}

export function buildStrategyDeploymentCreatePayload(params: {
  dep: ForwardDeploymentConfig;
  ownerUid: string;
  nowIso: string;
  createdAtToken: unknown;
  updatedAtToken: unknown;
}): { cleanId: string; payload: Record<string, unknown> } | null {
  const { dep, ownerUid, nowIso, createdAtToken, updatedAtToken } = params;
  const cleanId = toFirestoreDocId(String(dep.deploymentId || '')).slice(0, 96);
  const cleanOwnerUid = toFirestoreDocId(String(ownerUid || '')).slice(0, 128);
  if (!cleanId || !cleanOwnerUid) return null;

  const safeTickers = (dep.customTickers ?? [])
    .slice(0, 120)
    .map((t) => String(t).trim().toUpperCase().slice(0, 24))
    .filter(Boolean);
  const cleanStrategyId = sanitizeBoundedText(dep.strategyId, 'CUSTOM_STRATEGY', 2, 64);

  const payload: Record<string, unknown> = {
    deploymentId: cleanId,
    ownerId: cleanOwnerUid,
    strategyId: cleanStrategyId,
    strategyName: sanitizeBoundedText(dep.strategyName || cleanStrategyId, cleanStrategyId, 2, 140),
    shortName: sanitizeBoundedText(dep.shortName || cleanStrategyId, cleanStrategyId, 2, 48),
    segment: dep.segment === 'FNO' ? 'FNO' : 'EQUITY',
    regime:
      dep.regime === 'BEARISH' || dep.regime === 'NON_DIRECTIONAL' ? dep.regime : 'BULLISH',
    status: dep.status === 'PAUSED' || dep.status === 'STOPPED' ? dep.status : 'ACTIVE',
    universeMode: sanitizeUniverseMode(dep.universeMode),
    ...(dep.watchlistId ? { watchlistId: String(dep.watchlistId).slice(0, 64) } : {}),
    ...(dep.watchlistName ? { watchlistName: String(dep.watchlistName).slice(0, 80) } : {}),
    ...(safeTickers.length > 0 ? { customTickers: safeTickers } : {}),
    capitalPerTradeInr: safeFiniteNum(dep.capitalPerTradeInr, 100000, 1000, 1_000_000_000),
    maxConcurrentPositions: Math.round(safeFiniteNum(dep.maxConcurrentPositions, 8, 1, 100)),
    maxDailyLossPct: safeFiniteNum(dep.maxDailyLossPct, 2.5, 0.1, 50),
    deployedAtIso: sanitizeIsoStamp(dep.deployedAtIso, nowIso),
    lastEvaluatedAtIso: sanitizeIsoStamp(dep.lastEvaluatedAtIso, nowIso),
    createdAtIso: sanitizeIsoStamp(dep.createdAtIso, nowIso),
    updatedAtIso: sanitizeIsoStamp(nowIso, nowIso),
    createdAt: createdAtToken,
    updatedAt: updatedAtToken,
  };

  return { cleanId, payload };
}
