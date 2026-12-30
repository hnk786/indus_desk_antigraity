import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearAlertHistory,
  createAlertRule,
  deleteAlertRule,
  emitAlert,
  evaluateServerAlertRules,
  getAlertFeed,
  isInQuietHours,
  listAlertRules,
  markAlertsRead,
  resetAlertHubForTest,
  updateAlertConfig,
  updateAlertRule,
} from './alertHubService.ts';

test('emitAlert stores alerts, enforces dedupe cooldown, and supports sinceTsMs', () => {
  resetAlertHubForTest();
  const t0 = Date.parse('2026-12-30T05:00:00Z'); // 10:30 IST
  const a1 = emitAlert({
    section: 'AUTOPILOT_PRIMARY',
    severity: 'TRADE',
    title: 'Entry RELIANCE LONG',
    body: '15m ORB 6★',
    ticker: 'RELIANCE',
    dedupeKey: 'test:rel',
    cooldownMs: 60_000,
    nowMs: t0,
  });
  assert.equal(a1.emitted, true);

  const a2 = emitAlert({
    section: 'AUTOPILOT_PRIMARY',
    severity: 'TRADE',
    title: 'Duplicate Entry RELIANCE',
    body: 'Should be suppressed',
    dedupeKey: 'test:rel',
    cooldownMs: 60_000,
    nowMs: t0 + 10_000,
  });
  assert.equal(a2.emitted, false);
  assert.equal(a2.suppressedReason, 'COOLDOWN');

  const a3 = emitAlert({
    section: 'MACD_SUITE5',
    severity: 'SIGNAL',
    title: 'TCS +24/28',
    body: 'Cascade 6/7',
    ticker: 'TCS',
    skipTelegram: true,
    nowMs: t0 + 20_000,
  });
  assert.equal(a3.emitted, true);

  const delta = getAlertFeed({ sinceTsMs: t0 });
  assert.equal(delta.items.length, 1);
  assert.equal(delta.items[0].ticker, 'TCS');

  const marked = markAlertsRead('ALL');
  assert.equal(marked.updated, 2);
  assert.equal(marked.unreadCount, 0);
});

test('quiet hours suppress non-critical SIGNAL alerts while allowing Auto-Pilots and CRITICAL', () => {
  resetAlertHubForTest();
  updateAlertConfig({}, { enabled: true, startIst: '22:00', endIst: '08:00' });
  const nightMs = Date.parse('2026-12-30T17:30:00Z'); // 23:00 IST
  const dayMs = Date.parse('2026-12-30T05:30:00Z'); // 11:00 IST
  assert.equal(isInQuietHours(nightMs), true);
  assert.equal(isInQuietHours(dayMs), false);

  const sig = emitAlert({
    section: 'MACD_SUITE5',
    severity: 'SIGNAL',
    title: 'Night MACD',
    body: 'Suppressed',
    nowMs: nightMs,
  });
  assert.equal(sig.emitted, false);
  assert.equal(sig.suppressedReason, 'QUIET_HOURS');

  const ap = emitAlert({
    section: 'AUTOPILOT_EXPIRY_ALPHA',
    severity: 'TRADE',
    title: 'Night Auto-Pilot check',
    body: 'Allowed',
    nowMs: nightMs,
  });
  assert.equal(ap.emitted, true);

  const crit = emitAlert({
    section: 'SYSTEM_HEALTH',
    severity: 'CRITICAL',
    title: 'WS Dropped',
    body: 'Allowed',
    nowMs: nightMs,
  });
  assert.equal(crit.emitted, true);
});

test('updateAlertConfig silences disabled sections and supports all 10 sections', () => {
  resetAlertHubForTest();
  const feed = getAlertFeed();
  assert.equal(Object.keys(feed.config).length, 10);

  updateAlertConfig({ MACD_SUITE5: { enabled: false, cooldownMinutes: 90 } });
  const res = emitAlert({
    section: 'MACD_SUITE5',
    severity: 'SIGNAL',
    title: 'TCS +26/28',
    body: 'Cascade 6/7',
    nowMs: Date.parse('2026-12-30T05:00:00Z'),
  });
  assert.equal(res.emitted, false);
  assert.equal(res.suppressedReason, 'SECTION_DISABLED');
  assert.equal(getAlertFeed().config.MACD_SUITE5.cooldownMinutes, 90);
});

test('server-side custom alert rules CRUD and evaluation', () => {
  resetAlertHubForTest();
  const nowMs = Date.parse('2026-12-30T05:00:00Z'); // 10:30 IST
  const r1 = createAlertRule({ ticker: 'RELIANCE', condition: 'PRICE_ABOVE', threshold: 1250 });
  const r2 = createAlertRule({ ticker: '*', condition: 'MACD_SCORE_ABS_GTE', threshold: 22 });
  const r3 = createAlertRule({ ticker: '*', condition: 'IVP_GTE', threshold: 80 });
  const r4 = createAlertRule({ ticker: '*', condition: 'ORB_STARS_GTE', threshold: 6, sendTelegram: false });
  const r5 = createAlertRule({ ticker: '*', condition: 'VRP_GTE', threshold: 15, sendTelegram: false });
  assert.equal(listAlertRules().length, 5);

  const hits = evaluateServerAlertRules({
    pricesByTicker: { RELIANCE: 1260, INFY: 1800 },
    macdRows: [{ symbol: 'TATASTEEL', score: -26, cascade: 6 }],
    thetaRows: [{ ticker: 'HDFCBANK', ivpPct: 86, vrpPct: 18.2, verdict: 'SELL_IRON_CONDOR' }],
    orbSetups: [{ ticker: 'ICICIBANK', stars: 6, side: 'LONG', altronConfluence: true }],
    nowMs,
  });
  assert.equal(hits, 5);

  const orbItem = getAlertFeed({ section: 'PORTFOLIO_RISK' }).items.find((x) => x.ticker === 'ICICIBANK');
  assert.equal(orbItem?.telegramSent, false);

  // Cooldown prevents duplicate re-trigger
  const hitsAgain = evaluateServerAlertRules({
    pricesByTicker: { RELIANCE: 1265 },
    nowMs: nowMs + 60_000,
  });
  assert.equal(hitsAgain, 0);

  updateAlertRule(r1.id, { enabled: false });
  assert.equal(listAlertRules().find((x) => x.id === r1.id)?.enabled, false);
  assert.equal(deleteAlertRule(r2.id), true);
  assert.equal(deleteAlertRule(r3.id), true);
  assert.equal(deleteAlertRule(r4.id), true);
  assert.equal(deleteAlertRule(r5.id), true);
  assert.equal(listAlertRules().length, 1);
});

test('caps history at 500 items and supports AUTOPILOTS filter', () => {
  resetAlertHubForTest();
  const dayMs = Date.parse('2026-12-30T05:00:00Z');
  emitAlert({ section: 'AUTOPILOT_ORB_SLEEVE', severity: 'TRADE', title: 'ORB Entry', body: 'test', nowMs: dayMs });
  emitAlert({ section: 'AUTOPILOT_EXPIRY_ALPHA', severity: 'CRITICAL', title: 'NIFTY B CE', body: 'test', nowMs: dayMs });
  emitAlert({ section: 'THETA_DESK', severity: 'SIGNAL', title: 'IVP High', body: 'test', nowMs: dayMs });

  const autoOnly = getAlertFeed({ section: 'AUTOPILOTS' });
  assert.equal(autoOnly.items.length, 2);

  for (let i = 0; i < 520; i += 1) {
    emitAlert({ section: 'SYSTEM_HEALTH', severity: 'INFO', title: `Ping ${i}`, body: 'ok', nowMs: dayMs + i });
  }
  assert.equal(getAlertFeed().totalCount, 500);
  clearAlertHistory();
  assert.equal(getAlertFeed().totalCount, 0);
});
