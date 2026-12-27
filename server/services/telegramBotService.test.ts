import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMenuKeyboard,
  buildPrefsKeyboard,
  buildStockInlineKeyboard,
  createDefaultTelegramBotConfig,
  splitTelegramHtmlMessage,
} from './telegramBotService.ts';
import {
  DEFAULT_CLIENT_PREFS,
  formatClientSafeAutoPilotAlert,
  mergeTelegramConfigAdditive,
  parseBotCommand,
} from './telegramRedesignHelpers.ts';

test('parseBotCommand parses all 7 new commands, /prefs, and legacy /scan aliases', () => {
  assert.deepEqual(parseBotCommand('/aplus 15m'), {
    command: '/aplus',
    args: ['15m'],
    rawArgs: '15m',
  });
  assert.deepEqual(parseBotCommand('/verdict RELIANCE'), {
    command: '/verdict',
    args: ['RELIANCE'],
    rawArgs: 'RELIANCE',
  });
  assert.equal(parseBotCommand('/calm')?.command, '/calm');
  assert.equal(parseBotCommand('/cycle')?.command, '/cycle');
  assert.equal(parseBotCommand('/contrib')?.command, '/contrib');
  assert.equal(parseBotCommand('/mcx GOLD')?.rawArgs, 'GOLD');
  assert.equal(parseBotCommand('/mf flows')?.rawArgs, 'flows');
  assert.equal(parseBotCommand('/prefs@ThesisAndTriggerBot')?.command, '/prefs');

  const legacyAltron = parseBotCommand('/scan altron RELIANCE');
  assert.equal(legacyAltron?.command, '/scan');
  assert.equal(legacyAltron?.isLegacyAlias, true);

  const legacyGfs = parseBotCommand('/scan gfs TCS');
  assert.equal(legacyGfs?.command, '/scan');
  assert.equal(legacyGfs?.isLegacyAlias, true);
});

test('splitTelegramHtmlMessage keeps every chunk <= 3950 chars', () => {
  const longText = Array.from({ length: 180 }, (_, i) => `Line ${i + 1}: ` + 'x'.repeat(55)).join('\n');
  const chunks = splitTelegramHtmlMessage(longText, 3950);
  assert.ok(chunks.length >= 2);
  for (const c of chunks) {
    assert.ok(c.length <= 3950, `Chunk exceeded 3950 chars: ${c.length}`);
  }
});

test('formatClientSafeAutoPilotAlert strips private INR account risk & appends disclaimer', () => {
  const raw = [
    'AUTO-PILOT PAPER ENTRY — RELIANCE 15m',
    'Entry: ₹2,850 | SL: ₹2,800 | T1: ₹2,950',
    'Account Risk: ₹20,000 (2.0%) | Portfolio Heat: 4.5%',
    'Qty: 400 | Capital Required: ₹11,40,000',
    'Net P&L: +₹15,000',
    'Planned R:R: 1:2.0 | Edge Score: A+++',
  ].join('\n');

  const out = formatClientSafeAutoPilotAlert(raw, 'Research only. Not SEBI advice.');
  assert.ok(out.includes('RELIANCE'));
  assert.ok(out.includes('Entry: ₹2,850'));
  assert.ok(out.includes('Planned R:R: 1:2.0'));
  assert.ok(!/Account Risk/i.test(out));
  assert.ok(!/Portfolio Heat/i.test(out));
  assert.ok(!/Capital Required/i.test(out));
  assert.ok(!/Net P&L/i.test(out));
  assert.ok(out.includes('Research only. Not SEBI advice.'));
});

test('mergeTelegramConfigAdditive preserves existing 2 PRO clients, 1 invite code, and ownerChatIds', () => {
  const def = createDefaultTelegramBotConfig();
  const existing = {
    ownerChatIds: ['-1005782697455'],
    clientChannelIds: [],
    clients: [
      {
        chatId: '1001',
        label: 'Member One',
        tier: 'PRO' as const,
        active: true,
        joinedAtIso: '2026-12-01T00:00:00Z',
        subscribedBriefs: true,
        subscribedSignals: true,
        aiCallsToday: 0,
        aiCallsDateIst: '2026-12-27',
        lastSeenAtIso: '2026-12-27T00:00:00Z',
      },
      {
        chatId: '1002',
        label: 'Member Two',
        tier: 'PRO' as const,
        active: true,
        joinedAtIso: '2026-12-02T00:00:00Z',
        subscribedBriefs: true,
        subscribedSignals: true,
        aiCallsToday: 0,
        aiCallsDateIst: '2026-12-27',
        lastSeenAtIso: '2026-12-27T00:00:00Z',
      },
    ],
    inviteCodes: [
      {
        code: 'INDUS-ACTIVE1',
        label: 'VIP',
        tier: 'PRO' as const,
        maxUses: 10,
        uses: 2,
        active: true,
        createdAtIso: '2026-12-01T00:00:00Z',
      },
    ],
    dispatchedTradeKeys: ['t1:ENTRY', 't2:ENTRY'],
  };

  const merged = mergeTelegramConfigAdditive(def, existing);
  assert.equal(merged.clients.length, 2);
  assert.equal(merged.clients.filter((c) => c.tier === 'PRO' && c.active).length, 2);
  assert.equal(merged.inviteCodes.length, 1);
  assert.ok(merged.ownerChatIds.includes('-1005782697455'));
  assert.equal(merged.dispatchedTradeKeys?.length, 2);
  assert.equal(merged.clientFeatures.broadcastAutoPilotToClients, false);
  assert.equal(merged.clientFeatures.autoPilotClientDelaySec, 0);
  assert.equal(merged.clientFeatures.allowedCommands.aplus, true);
  assert.equal(merged.clientFeatures.allowedCommands.verdict, true);
  assert.equal(merged.clientFeatures.allowedCommands.calm, true);
  assert.equal(merged.clientFeatures.allowedCommands.cycle, true);
  assert.equal(merged.clientFeatures.allowedCommands.contrib, true);
  assert.equal(merged.clientFeatures.allowedCommands.mcx, true);
  assert.equal(merged.clientFeatures.allowedCommands.mf, true);
});

test('redesigned keyboards expose new desk actions and owner controls', () => {
  const ownerKb = buildMenuKeyboard('OWNER', false);
  const flatText = ownerKb.inline_keyboard.flat().map((b) => b.text).join(' | ');
  assert.ok(flatText.includes('A+++ & Edge'));
  assert.ok(flatText.includes('Built-Up Cycle'));
  assert.ok(flatText.includes('Calm Zone'));
  assert.ok(flatText.includes('Index Contrib & A/D'));
  assert.ok(flatText.includes('MCX F&O'));
  assert.ok(flatText.includes('MF Flows'));
  assert.ok(flatText.includes('ORB Strike'));
  assert.ok(flatText.includes('Momentum Flow'));
  assert.ok(flatText.includes('My Prefs'));
  assert.ok(flatText.includes('Status'));

  const stockKb = buildStockInlineKeyboard('RELIANCE', false);
  const stockText = stockKb.inline_keyboard.flat().map((b) => b.text).join(' | ');
  assert.ok(stockText.includes('Verdict'));
  assert.ok(stockText.includes('MF Held'));
  assert.ok(stockText.includes('ORB Strike'));

  const prefsKb = buildPrefsKeyboard(DEFAULT_CLIENT_PREFS);
  assert.ok(prefsKb.inline_keyboard.flat().some((b) => b.callback_data === 'act:ptog:digestOnly'));
});
