import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDefaultTelegramBotConfig,
  formatClientEntryCard,
  formatOwnerEntryCard,
  isStrategyAllowedForAudience,
  parseBotCommand,
  resolveActorRole,
  splitTelegramHtmlMessage,
} from './telegramBotService.ts';
import { computeFixedRiskPositionSize } from '../engines/risk/positionSizingEngine.ts';
import type { StrategyTradeRecord } from '../../src/types/strategy.ts';

test('parses Telegram slash commands with optional bot username suffix', () => {
  assert.deepEqual(parseBotCommand('/size RELIANCE 2850 2800 2950'), {
    command: '/size',
    args: ['RELIANCE', '2850', '2800', '2950'],
    rawArgs: 'RELIANCE 2850 2800 2950',
  });
  assert.deepEqual(parseBotCommand('/stock@IndusDeskBot TCS'), {
    command: '/stock',
    args: ['TCS'],
    rawArgs: 'TCS',
  });
  assert.equal(parseBotCommand('hello there'), null);
});

test('resolves actor roles strictly between OWNER, CLIENT_USER, CLIENT_CHANNEL, and UNREGISTERED', () => {
  const cfg = createDefaultTelegramBotConfig();
  cfg.ownerChatIds = ['10001'];
  cfg.clientChannelIds = ['-100999'];
  cfg.clients = [
    {
      chatId: '20002',
      label: 'Client A',
      tier: 'PRO',
      active: true,
      joinedAtIso: '2026-01-01T00:00:00Z',
      subscribedBriefs: true,
      subscribedSignals: true,
      aiCallsToday: 0,
      aiCallsDateIst: '2026-01-01',
      lastSeenAtIso: '2026-01-01T00:00:00Z',
    },
    {
      chatId: '30003',
      label: 'Paused Client',
      tier: 'STANDARD',
      active: false,
      joinedAtIso: '2026-01-01T00:00:00Z',
      subscribedBriefs: true,
      subscribedSignals: true,
      aiCallsToday: 0,
      aiCallsDateIst: '2026-01-01',
      lastSeenAtIso: '2026-01-01T00:00:00Z',
    },
  ];

  assert.equal(resolveActorRole('10001', cfg), 'OWNER');
  assert.equal(resolveActorRole('-100999', cfg), 'CLIENT_CHANNEL');
  assert.equal(resolveActorRole('20002', cfg), 'CLIENT_USER');
  assert.equal(resolveActorRole('30003', cfg), 'UNREGISTERED');
  assert.equal(resolveActorRole('99999', cfg), 'UNREGISTERED');
});

test('enforces strategy selection modes & overrides independently for OWNER and CLIENT', () => {
  const cfg = createDefaultTelegramBotConfig();
  cfg.ownerStrategyMode = 'ALL_ACTIVE';
  cfg.clientFeatures.clientStrategyMode = 'SELECTED';
  cfg.clientFeatures.clientEnabledStrategyIds = ['FNO_ALTRON_7STAR_ORB'];
  cfg.strategyOverrides['EQ_BULL_VGM_IGNITION'] = { enabledOwner: false, enabledClient: true };

  assert.equal(isStrategyAllowedForAudience('FNO_ALTRON_7STAR_ORB', cfg, 'OWNER'), true);
  assert.equal(isStrategyAllowedForAudience('FNO_ALTRON_7STAR_ORB', cfg, 'CLIENT'), true);
  assert.equal(isStrategyAllowedForAudience('EQ_BULL_VGM_IGNITION', cfg, 'OWNER'), false);
  assert.equal(isStrategyAllowedForAudience('EQ_BULL_VGM_IGNITION', cfg, 'CLIENT'), true);
  assert.equal(isStrategyAllowedForAudience('EQ_BULL_CONNORS_RSI2', cfg, 'CLIENT'), false);
});

test('splits oversized HTML messages cleanly below Telegram 4096-char limit', () => {
  const longText = Array.from({ length: 120 }, (_, i) => `Line ${i}: ${'x'.repeat(50)}`).join('\n');
  const chunks = splitTelegramHtmlMessage(longText, 1000);
  assert.ok(chunks.length >= 6);
  for (const c of chunks) {
    assert.ok(c.length <= 1000);
  }
  assert.equal(chunks.join('\n'), longText);
});

test('isolates owner private portfolio metrics from client entry signal cards', () => {
  const cfg = createDefaultTelegramBotConfig();
  cfg.riskProfile.accountEquityInr = 7_500_000;

  const mockTrade: StrategyTradeRecord = {
    tradeId: 't_1',
    deploymentId: 'd_1',
    mode: 'FORWARD',
    strategyId: 'FNO_ALTRON_7STAR_ORB',
    strategyName: 'Altron 7-Star ORB',
    segment: 'EQUITY',
    regime: 'BULLISH',
    instrumentType: 'CASH',
    direction: 'LONG',
    symbol: 'TCS',
    lots: 0,
    lotSize: 1,
    quantity: 100,
    allocatedCapitalInr: 400_000,
    isCreditStrategy: false,
    entryTimeIso: '2026-12-12T04:00:00Z',
    entryTimestampMs: Date.now(),
    entryPrice: 4000,
    stopLossPrice: 3920,
    targetPrice: 4160,
    initialRiskInr: 8000,
    plannedRiskReward: 2.0,
    exitReason: 'OPEN',
    status: 'OPEN',
    currentPrice: 4000,
    highWaterMarkPnlPct: 0,
    mfePct: 0,
    maePct: 0,
    holdingBars: 1,
    holdingDays: 0,
    grossPnlInr: 0,
    estimatedChargesInr: 0,
    netPnlInr: 0,
    netPnlPct: 0,
    realizedRMultiple: 0,
    resolvedLegs: [],
    matchedReasons: ['ORB High Break'],
  };

  const ownerSizing = computeFixedRiskPositionSize({
    entryPrice: 4000,
    stopLossPrice: 3920,
    targetPrice: 4160,
    segment: 'EQUITY',
    riskProfile: cfg.riskProfile,
  });
  const modelSizing = computeFixedRiskPositionSize({
    entryPrice: 4000,
    stopLossPrice: 3920,
    targetPrice: 4160,
    segment: 'EQUITY',
    riskProfile: {
      ...cfg.riskProfile,
      accountEquityInr: cfg.clientFeatures.modelBenchmarkEquityInr,
      riskPerTradePct: cfg.clientFeatures.modelRiskPct,
    },
  });

  const ownerCard = formatOwnerEntryCard(mockTrade, ownerSizing, null, 1.85);
  const clientCard = formatClientEntryCard({
    trade: mockTrade,
    modelSizing,
    intel: null,
    disclaimerText: cfg.clientFeatures.disclaimerText,
  });

  assert.match(ownerCard, /Portfolio Heat/);
  assert.match(ownerCard, /1\.85%/);
  assert.doesNotMatch(clientCard, /Portfolio Heat/);
  assert.doesNotMatch(clientCard, /1\.85%/);
  assert.match(clientCard, /Educational &amp; research purpose only/);
});
