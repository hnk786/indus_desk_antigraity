import test from 'node:test';
import assert from 'node:assert/strict';
import type { StrategyTradeRecord } from '../types/strategy.ts';
import {
  ALLOWED_TRADE_EXIT_REASONS,
  buildStrategyTradeCreatePayload,
  buildStrategyTradeUpdatePatch,
  dedupeStrategyTradesByDocId,
  sanitizeExitReason,
} from './strategyLedgerSanitizer.ts';

const ALLOWED_UPDATE_KEYS = new Set([
  'stopLossPrice',
  'targetPrice',
  'exitTimeIso',
  'exitTimestampMs',
  'exitPrice',
  'exitReason',
  'exitDetail',
  'status',
  'currentPrice',
  'highWaterMarkPnlPct',
  'mfePct',
  'maePct',
  'holdingBars',
  'holdingDays',
  'grossPnlInr',
  'estimatedChargesInr',
  'netPnlInr',
  'netPnlPct',
  'realizedRMultiple',
  'resolvedLegs',
  'updatedAtIso',
  'updatedAt',
]);

const REQUIRED_CREATE_KEYS = [
  'tradeId', 'ownerId', 'mode', 'strategyId', 'strategyName', 'segment',
  'regime', 'instrumentType', 'symbol', 'direction', 'lots', 'lotSize',
  'quantity', 'allocatedCapitalInr', 'isCreditStrategy', 'entryTimeIso',
  'entryTimestampMs', 'entryPrice', 'stopLossPrice', 'targetPrice',
  'initialRiskInr', 'plannedRiskReward', 'exitReason', 'status',
  'currentPrice', 'highWaterMarkPnlPct', 'mfePct', 'maePct',
  'holdingBars', 'holdingDays', 'grossPnlInr', 'estimatedChargesInr',
  'netPnlInr', 'netPnlPct', 'realizedRMultiple', 'resolvedLegs',
  'matchedReasons', 'createdAt', 'updatedAt',
];

function makeSampleTrade(overrides: Partial<StrategyTradeRecord> = {}): StrategyTradeRecord {
  return {
    tradeId: 'fwd_dep_fno_neutral_hedged_strangle_mxa8xsdx_CUB_1796812970290',
    ownerId: '2DE1Kp6AFZQG3Uqw0JMhgcyP1so1',
    deploymentId: 'dep_fno_neutral_hedged_strangle_mxa8xsdx',
    mode: 'FORWARD',
    strategyId: 'FNO_NEUTRAL_HEDGED_STRANGLE',
    strategyName: 'Wide-CPR Volatility Crush Hedged Strangle',
    segment: 'FNO',
    regime: 'NON_DIRECTIONAL',
    instrumentType: 'OPT',
    symbol: 'CUB',
    direction: 'NEUTRAL',
    lots: 1,
    lotSize: 5000,
    quantity: 20000,
    allocatedCapitalInr: 185000,
    isCreditStrategy: true,
    entryTimeIso: '2026-12-09T10:15:00.000Z',
    entryTimestampMs: 1796812970290,
    entryPrice: 174.5,
    stopLossPrice: 165.2,
    targetPrice: 183.8,
    initialRiskInr: 4625,
    plannedRiskReward: 1.11,
    exitReason: 'OPEN',
    exitDetail: 'Live F&O fill (4 legs, 1-lot default)',
    status: 'OPEN',
    currentPrice: 174.5,
    highWaterMarkPnlPct: 0,
    mfePct: 0,
    maePct: 0,
    holdingBars: 0,
    holdingDays: 0,
    grossPnlInr: 0,
    estimatedChargesInr: 0,
    netPnlInr: 0,
    netPnlPct: 0,
    realizedRMultiple: 0,
    resolvedLegs: [
      {
        legId: 'str_sell_ce',
        symbol: 'CUB',
        side: 'SELL',
        instrument: 'CE',
        quantity: 5000,
        lots: 1,
        lotSize: 5000,
        entryPrice: 4.5,
        currentPrice: 4.5,
        strike: 180,
        ivPct: undefined,
      },
    ],
    matchedReasons: ['cprWidthPct >= 0.45', 'adx14 < 20'],
    updatedAtIso: '2026-12-09T10:15:00.000Z',
    ...overrides,
  };
}

test('buildStrategyTradeCreatePayload satisfies all Firestore security rule invariants and strips non-finite values', () => {
  const trade = makeSampleTrade({
    plannedRiskReward: Number.POSITIVE_INFINITY,
    highWaterMarkPnlPct: Number.NaN,
    netPnlInr: Number.NEGATIVE_INFINITY,
    exitReason: 'MANUAL_SQUARE_OFF' as StrategyTradeRecord['exitReason'],
    resolvedLegs: [
      {
        legId: 'l1',
        symbol: 'CUB',
        side: 'SELL',
        instrument: 'CE',
        quantity: 5000,
        lots: 1,
        lotSize: 5000,
        entryPrice: 4.5,
        currentPrice: Number.NaN,
        ivPct: undefined,
      },
    ],
  });

  const built = buildStrategyTradeCreatePayload({
    trade,
    ownerUid: '2DE1Kp6AFZQG3Uqw0JMhgcyP1so1',
    nowIso: '2026-12-09T10:16:00.000Z',
    createdAtToken: 'SERVER_TS',
    updatedAtToken: 'SERVER_TS',
  });

  assert.ok(built);
  assert.equal(built.cleanTradeId, 'fwd_dep_fno_neutral_hedged_strangle_mxa8xsdx_CUB_1796812970290');
  for (const key of REQUIRED_CREATE_KEYS) {
    assert.ok(key in built.payload, `Missing required field ${key}`);
  }
  assert.equal(built.payload.plannedRiskReward, 0);
  assert.equal(built.payload.highWaterMarkPnlPct, 0);
  assert.equal(built.payload.netPnlInr, 0);
  assert.ok(ALLOWED_TRADE_EXIT_REASONS.has(built.payload.exitReason as StrategyTradeRecord['exitReason']));

  const legs = built.payload.resolvedLegs as Array<Record<string, unknown>>;
  assert.equal(legs.length, 1);
  assert.equal(legs[0].currentPrice, 0);
  assert.equal('ivPct' in legs[0], false);
});

test('buildStrategyTradeUpdatePatch strictly limits keys to affectedKeys allowlist and clamps exitTimestampMs >= existing entryTimestampMs', () => {
  const trade = makeSampleTrade({
    status: 'CLOSED',
    exitReason: 'UNKNOWN_REASON' as StrategyTradeRecord['exitReason'],
    exitTimestampMs: 1796812900000, // earlier than existing entryTimestampMs!
    exitTimeIso: '2026-12-09T10:20:00.000Z',
    exitPrice: 176.2,
    holdingDays: Number.POSITIVE_INFINITY,
  });

  const patch = buildStrategyTradeUpdatePatch({
    trade,
    existingEntryTimestampMs: 1796812970290,
    nowIso: '2026-12-09T10:20:00.000Z',
    updatedAtToken: 'SERVER_TS',
  });

  for (const key of Object.keys(patch)) {
    assert.ok(ALLOWED_UPDATE_KEYS.has(key), `Disallowed update key: ${key}`);
  }
  assert.equal('ownerId' in patch, false, 'ownerId must never appear in updatePatch');
  assert.equal('createdAt' in patch, false, 'createdAt must never appear in updatePatch');
  assert.equal(patch.exitTimestampMs, 1796812970290);
  assert.equal(patch.exitReason, 'INTRADAY_SQUAREOFF');
  assert.equal(patch.holdingDays, 0);
});

test('dedupeStrategyTradesByDocId keeps latest trade per clean docId', () => {
  const t1 = makeSampleTrade({ currentPrice: 174.5 });
  const t2 = makeSampleTrade({ currentPrice: 178.9, status: 'CLOSED' });
  const deduped = dedupeStrategyTradesByDocId([t1, t2]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].trade.currentPrice, 178.9);
  assert.equal(deduped[0].trade.status, 'CLOSED');
});

test('sanitizeExitReason maps aliases and falls back safely', () => {
  assert.equal(sanitizeExitReason('STOP_LOSS', 'CLOSED'), 'STOP_LOSS_HIT');
  assert.equal(sanitizeExitReason('MANUAL_SQUARE_OFF', 'CLOSED'), 'INTRADAY_SQUAREOFF');
  assert.equal(sanitizeExitReason('WEIRD_CODE', 'OPEN'), 'OPEN');
  assert.equal(sanitizeExitReason('WEIRD_CODE', 'CLOSED'), 'INTRADAY_SQUAREOFF');
});
