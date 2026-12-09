import type {
  IndicatorSnapshot,
  MarketTick,
  RuleConditionNode,
  RuleLeafCondition,
  Signal,
  StrategyConfig,
} from '../../../src/types/strategy.ts';
import { isIndexTicker, isNiftyFnoTicker } from '../../../src/data/nseUniverses.ts';
import { resolveStrategyLegs } from './strikeExpiryResolver.ts';
import { validateStrategyConfig } from './strategyValidator.ts';

function readField(snapshot: IndicatorSnapshot, field: string): unknown {
  return (snapshot as unknown as Record<string, unknown>)[field];
}

export function evaluateLeafCondition(
  leaf: RuleLeafCondition,
  snapshot: IndicatorSnapshot
): { passed: boolean; reason: string; missing: boolean } {
  const actual = readField(snapshot, leaf.field);
  if (actual === null || actual === undefined) {
    return {
      passed: false,
      reason: `${leaf.field} missing`,
      missing: true,
    };
  }

  const target = leaf.refField ? readField(snapshot, leaf.refField) : leaf.value;
  if (leaf.refField && (target === null || target === undefined)) {
    return {
      passed: false,
      reason: `${leaf.refField} missing`,
      missing: true,
    };
  }

  let passed = false;
  switch (leaf.op) {
    case 'gt':
      passed = typeof actual === 'number' && typeof target === 'number' && actual > target;
      break;
    case 'gte':
      passed = typeof actual === 'number' && typeof target === 'number' && actual >= target;
      break;
    case 'lt':
      passed = typeof actual === 'number' && typeof target === 'number' && actual < target;
      break;
    case 'lte':
      passed = typeof actual === 'number' && typeof target === 'number' && actual <= target;
      break;
    case 'eq':
      passed = actual === target;
      break;
    case 'neq':
      passed = actual !== target;
      break;
    case 'in':
      passed = Array.isArray(target) && target.includes(actual as string | number);
      break;
    case 'notIn':
      passed = Array.isArray(target) && !target.includes(actual as string | number);
      break;
    case 'between':
      passed =
        typeof actual === 'number' &&
        Array.isArray(target) &&
        target.length === 2 &&
        typeof target[0] === 'number' &&
        typeof target[1] === 'number' &&
        actual >= target[0] &&
        actual <= target[1];
      break;
  }

  const rhsLabel = leaf.refField ?? JSON.stringify(leaf.value);
  const label = leaf.description ?? `${leaf.field} (${String(actual)}) ${leaf.op} ${rhsLabel}`;
  return { passed, reason: label, missing: false };
}

export function evaluateConditionNode(
  node: RuleConditionNode,
  snapshot: IndicatorSnapshot
): { passed: boolean; reasons: string[]; missingFields: string[] } {
  if ('all' in node) {
    const reasons: string[] = [];
    const missingFields: string[] = [];
    for (const child of node.all) {
      const res = evaluateConditionNode(child, snapshot);
      missingFields.push(...res.missingFields);
      if (!res.passed) {
        return { passed: false, reasons: [], missingFields };
      }
      reasons.push(...res.reasons);
    }
    return { passed: true, reasons, missingFields };
  }

  if ('any' in node) {
    const missingFields: string[] = [];
    for (const child of node.any) {
      const res = evaluateConditionNode(child, snapshot);
      missingFields.push(...res.missingFields);
      if (res.passed) {
        return { passed: true, reasons: res.reasons, missingFields };
      }
    }
    return { passed: false, reasons: [], missingFields };
  }

  if ('not' in node) {
    const res = evaluateConditionNode(node.not, snapshot);
    if (res.missingFields.length > 0 && !res.passed) {
      return { passed: false, reasons: [], missingFields: res.missingFields };
    }
    return {
      passed: !res.passed,
      reasons: !res.passed ? [`NOT (${res.reasons.join(', ') || 'condition'})`] : [],
      missingFields: res.missingFields,
    };
  }

  const leafRes = evaluateLeafCondition(node, snapshot);
  return {
    passed: leafRes.passed,
    reasons: leafRes.passed ? [leafRes.reason] : [],
    missingFields: leafRes.missing ? [node.field] : [],
  };
}

export function hasRequiredIndicators(
  strategy: StrategyConfig,
  snapshot: IndicatorSnapshot
): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  for (const field of strategy.requiredIndicators) {
    const v = readField(snapshot, field);
    if (v === null || v === undefined) {
      missing.push(field);
    }
  }
  return { ok: missing.length === 0, missing };
}

function isUniverseEligible(strategy: StrategyConfig, snapshot: IndicatorSnapshot): boolean {
  const sym = snapshot.symbol.toUpperCase();
  if (strategy.universe === 'NIFTY500') {
    return true;
  }
  if (strategy.universe === 'INDEX_FNO') {
    return Boolean(snapshot.isIndex) || isIndexTicker(sym);
  }
  // FNO_ELIGIBLE: either explicitly flagged or in NIFTY_FNO_TICKERS / index
  return Boolean(snapshot.isFnoEligible) || isNiftyFnoTicker(sym) || isIndexTicker(sym);
}

function computeSuggestedLevels(
  strategy: StrategyConfig,
  tick: MarketTick,
  snapshot: IndicatorSnapshot
): { stopLoss: number; target: number } {
  const price = tick.close;
  const atr = snapshot.atr14 && snapshot.atr14 > 0 ? snapshot.atr14 : price * 0.018;
  const slMult = strategy.riskRules.atrStopMultiple ?? 2.2;
  const maxSlPct = strategy.riskRules.stopLossPct / 100;
  const minBreathPct = Math.min(maxSlPct, 0.028);

  if (strategy.regime === 'BEARISH') {
    const stopFromPct = price * (1 + maxSlPct);
    const stopFromAtr = Math.max(price * (1 + minBreathPct), price + slMult * atr);
    const stopLoss =
      strategy.exitRules.stopType === 'ATR_STOP'
        ? Number(Math.min(stopFromPct, stopFromAtr).toFixed(2))
        : Number(stopFromPct.toFixed(2));
    const target = Number((price * (1 - strategy.riskRules.targetPct / 100)).toFixed(2));
    return { stopLoss, target };
  }

  if (strategy.regime === 'NON_DIRECTIONAL') {
    const wingSpan = Math.max(atr * 2.6, price * 0.042);
    return {
      stopLoss: Number((price - wingSpan).toFixed(2)),
      target: Number((price + wingSpan).toFixed(2)),
    };
  }

  // BULLISH
  const stopFromPct = price * (1 - maxSlPct);
  const stopFromAtr = Math.min(price * (1 - minBreathPct), price - slMult * atr);
  const stopLoss =
    strategy.exitRules.stopType === 'ATR_STOP'
      ? Number(Math.max(stopFromPct, stopFromAtr).toFixed(2))
      : Number(stopFromPct.toFixed(2));
  const target = Number((price * (1 + strategy.riskRules.targetPct / 100)).toFixed(2));
  return { stopLoss, target };
}

function computeSignalConfidence(
  strategy: StrategyConfig,
  snapshot: IndicatorSnapshot
): number {
  let score = 62;
  if (typeof snapshot.confluenceScore === 'number') {
    score = Math.round(score * 0.55 + snapshot.confluenceScore * 0.45);
  }
  if (strategy.regime === 'BULLISH') {
    if (snapshot.beneishZone === 'CLEAN') score += 5;
    if ((snapshot.piotroskiFScore ?? 0) >= 6) score += 4;
    if (snapshot.sectorRrgQuadrant === 'LEADING' || snapshot.sectorRrgQuadrant === 'IMPROVING') {
      score += 4;
    }
    if (snapshot.hasBullishReg30 || snapshot.hasBuyBlockDeal || snapshot.amfiNetBuyers) {
      score += 4;
    }
  } else if (strategy.regime === 'BEARISH') {
    if (snapshot.sectorRrgQuadrant === 'LAGGING' || snapshot.sectorRrgQuadrant === 'WEAKENING') {
      score += 5;
    }
    if (snapshot.obvDivergence === 'BEARISH' || snapshot.rsiDivergence === 'BEARISH') {
      score += 5;
    }
    if (snapshot.beneishZone && snapshot.beneishZone !== 'CLEAN') {
      score += 4;
    }
  } else {
    if ((snapshot.adx14 ?? 25) <= 18) score += 6;
    if ((snapshot.ivMinusHvSpread ?? 0) >= 3) score += 5;
  }
  return Math.max(40, Math.min(99, score));
}

export interface StrategyEvalOutcome {
  matched: boolean;
  signal: Signal | null;
  skipReason?: string;
}

export function evaluateStrategy(
  strategy: StrategyConfig,
  tick: MarketTick,
  snapshot: IndicatorSnapshot,
  accountEquityInr = 1_000_000
): StrategyEvalOutcome {
  const val = validateStrategyConfig(strategy);
  if (!val.valid) {
    throw new Error(`Invalid strategy '${strategy.id}': ${val.errors[0]?.message}`);
  }

  if (!isUniverseEligible(strategy, snapshot)) {
    return { matched: false, signal: null, skipReason: `Not eligible for ${strategy.universe}` };
  }

  // Daily account loss circuit breaker blocks all new entries
  if (
    typeof tick.dailyAccountPnlPct === 'number' &&
    tick.dailyAccountPnlPct <= -strategy.riskRules.maxDailyLossPct
  ) {
    return {
      matched: false,
      signal: null,
      skipReason: `Account daily loss circuit breaker (${tick.dailyAccountPnlPct.toFixed(2)}% <= -${strategy.riskRules.maxDailyLossPct}%)`,
    };
  }

  // Fail closed when required indicator metrics are absent (never fabricate zeros)
  const reqCheck = hasRequiredIndicators(strategy, snapshot);
  if (!reqCheck.ok) {
    return {
      matched: false,
      signal: null,
      skipReason: `Missing required indicators: ${reqCheck.missing.join(', ')}`,
    };
  }

  const filterRes = evaluateConditionNode(strategy.marketFilters, snapshot);
  if (!filterRes.passed) {
    return { matched: false, signal: null, skipReason: 'Market filter not met' };
  }

  const triggerRes = evaluateConditionNode(strategy.entryTriggers, snapshot);
  if (!triggerRes.passed) {
    return { matched: false, signal: null, skipReason: 'Entry trigger not met' };
  }

  const legs = resolveStrategyLegs(strategy, tick, snapshot, accountEquityInr);
  const { stopLoss, target } = computeSuggestedLevels(strategy, tick, snapshot);
  const direction: Signal['direction'] =
    strategy.regime === 'BULLISH'
      ? 'LONG'
      : strategy.regime === 'BEARISH'
      ? 'SHORT'
      : 'NEUTRAL';

  const signal: Signal = {
    signalId: `${strategy.id}__${snapshot.symbol}__${tick.timestampIso}`,
    strategyId: strategy.id,
    strategyName: strategy.name,
    segment: strategy.segment,
    regime: strategy.regime,
    instrumentType: strategy.instrumentType,
    symbol: snapshot.symbol,
    timestampIso: tick.timestampIso,
    confidenceScore: computeSignalConfidence(strategy, snapshot),
    direction,
    entryPrice: Number(tick.close.toFixed(2)),
    suggestedStopLoss: stopLoss,
    suggestedTarget: target,
    legs,
    matchedReasons: [...filterRes.reasons, ...triggerRes.reasons],
    snapshotHighlights: {
      vgmScore: snapshot.compositeVgm ?? null,
      confluenceScore: snapshot.confluenceScore ?? null,
      beneishZone: snapshot.beneishZone,
      rsi14: snapshot.rsi14 ?? null,
      rsi2: snapshot.rsi2 ?? null,
      adx14: snapshot.adx14 ?? null,
      ivRank: snapshot.ivRank ?? null,
      sectorRrg: snapshot.sectorRrgQuadrant ?? null,
    },
  };

  return { matched: true, signal };
}

export function evaluateStrategiesForMarket(
  strategies: StrategyConfig[],
  entries: Array<{ tick: MarketTick; snapshot: IndicatorSnapshot }>,
  accountEquityInr = 1_000_000
): Signal[] {
  const signals: Signal[] = [];
  for (const strat of strategies) {
    for (const { tick, snapshot } of entries) {
      const res = evaluateStrategy(strat, tick, snapshot, accountEquityInr);
      if (res.matched && res.signal) {
        signals.push(res.signal);
      }
    }
  }
  return signals.sort((a, b) => b.confidenceScore - a.confidenceScore);
}
