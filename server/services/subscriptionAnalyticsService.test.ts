import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extendSubscriptionEnd,
  insertPaymentLedgerRow,
  openSubscriptionDb,
} from '../db/subscriptionDb.ts';
import {
  claimDevice,
  enforceDeviceLock,
  resetDeviceLock,
  updateDeviceLockPolicy,
} from './deviceLockService.ts';
import {
  getGrowthAndHealthInsights,
  getUsageAudienceAnalytics,
  ingestError,
  ingestEvents,
  ingestHeartbeat,
} from './clientTelemetryService.ts';
import {
  getSaaSDashboardAnalytics,
  mapPlanTierToTelegram,
} from './subscriptionAnalyticsService.ts';
import { grantTierManually } from './subscriptionService.ts';

test('single-device lock enforces 1 device, allows takeover up to limit, and never blocks Super Admins', () => {
  const db = openSubscriptionDb(':memory:');
  const nowMs = Date.parse('2026-12-28T05:00:00Z');
  updateDeviceLockPolicy({ enabled: true, mode: 'KICK_WITH_COOLDOWN', maxSwitchesPer24h: 2, leaseMinutes: 15 }, db);

  // All 3 permanent Super Admins bypass lock unconditionally
  for (const admin of ['hnk786@gmail.com', 'info@muslimoney.com', 'info@ethicalgrowthhub.com']) {
    const r = enforceDeviceLock(
      `uid-${admin}`,
      admin,
      { deviceId: 'dev-a', sessionId: 's1' },
      { db, nowMs }
    );
    assert.equal(r.ok, true);
    assert.equal(r.bypassed, true);
  }

  // Client binds device A
  const c1 = enforceDeviceLock('u1', 'buyer@test.com', { deviceId: 'dev-a', sessionId: 'sa', os: 'Windows', browser: 'Chrome', city: 'Mumbai' }, { db, nowMs });
  assert.equal(c1.ok, true);

  // Second device B is blocked immediately with takeover option
  const c2 = enforceDeviceLock('u1', 'buyer@test.com', { deviceId: 'dev-b', sessionId: 'sb', os: 'macOS', browser: 'Safari', city: 'Delhi' }, { db, nowMs: nowMs + 60_000 });
  assert.equal(c2.ok, false);
  if (!c2.ok) {
    assert.equal(c2.code, 'DEVICE_LIMIT_REACHED');
    assert.equal(c2.allowTakeover, true);
    assert.equal(c2.switchesRemaining24h, 2);
  }

  // Claim device B (switch 1 of 2) -> device A now receives SESSION_REVOKED_OTHER_DEVICE
  const claimB = claimDevice('u1', 'buyer@test.com', { deviceId: 'dev-b', sessionId: 'sb', os: 'macOS', browser: 'Safari' }, { db, nowMs: nowMs + 65_000 });
  assert.equal(claimB.ok, true);
  const oldA = enforceDeviceLock('u1', 'buyer@test.com', { deviceId: 'dev-a', sessionId: 'sa' }, { db, nowMs: nowMs + 70_000, wasKnownSession: true });
  assert.equal(oldA.ok, false);
  if (!oldA.ok) assert.equal(oldA.code, 'SESSION_REVOKED_OTHER_DEVICE');

  // Switch 2 of 2 succeeds; 3rd switch hits cooldown lock
  assert.equal(claimDevice('u1', 'buyer@test.com', { deviceId: 'dev-c', sessionId: 'sc' }, { db, nowMs: nowMs + 80_000 }).ok, true);
  const third = claimDevice('u1', 'buyer@test.com', { deviceId: 'dev-d', sessionId: 'sd' }, { db, nowMs: nowMs + 90_000 });
  assert.equal(third.ok, false);
  if (!third.ok) assert.equal(third.code, 'DEVICE_COOLDOWN_LOCKED');

  // Owner reset clears lock & switch counter immediately
  assert.equal(resetDeviceLock('u1', 'hnk786@gmail.com', db), true);
  assert.equal(enforceDeviceLock('u1', 'buyer@test.com', { deviceId: 'dev-d', sessionId: 'sd' }, { db, nowMs: nowMs + 95_000 }).ok, true);
});

test('revenue analytics, GST ledger, extend preserving days, telemetry & growth insights', async () => {
  const db = openSubscriptionDb(':memory:');
  const nowMs = Date.parse('2026-12-28T05:00:00Z');

  // Grant PRO for 30d then extend +30d -> preserves remaining days (60d total)
  grantTierManually({ uid: 'p1', email: 'pro@test.com', tier: 'PRO', billingCycle: 'MONTHLY', durationDays: 30, actorEmail: 'hnk786@gmail.com' }, { db, nowMs });
  const ext = extendSubscriptionEnd(db, 'p1', 30, nowMs);
  assert.ok(ext?.currentPeriodEnd);
  assert.equal(Math.round((Date.parse(ext!.currentPeriodEnd!) - nowMs) / 86_400_000), 60);

  insertPaymentLedgerRow(db, {
    uid: 'p1',
    email: 'pro@test.com',
    tier: 'PRO',
    billingCycle: 'MONTHLY',
    baseInr: 4000,
    gstInr: 720,
    totalInr: 4720,
    provider: 'MANUAL',
    referenceId: 'UPI-123',
    status: 'PAID',
    gstin: null,
    companyName: null,
    notes: null,
    recordedBy: 'hnk786@gmail.com',
    paidAt: new Date(nowMs).toISOString(),
  });

  // Ingest telemetry heartbeat + events + error
  await ingestHeartbeat(
    {
      sessionId: 'sess-1',
      deviceId: 'dev-1',
      section: 'edge-desk',
      fromSection: 'screener',
      activeSecDelta: 90,
      isViewIncrement: true,
      utmSource: 'instagram_reel',
      theme: 'editorial',
      uiMode: 'PRO',
      tier: 'FREE',
    },
    {
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36',
      'cf-ipcountry': 'IN',
      'cf-ipcity': 'Mumbai',
    },
    undefined,
    { uid: 'f1', email: 'lead@test.com' },
    { db, nowMs, allowRemoteGeoIp: false }
  );
  ingestEvents(
    'sess-1',
    [
      { eventName: 'UPGRADE_GATE_HIT', section: 'edge-desk', meta: { feature: 'edge-desk' } },
      { eventName: 'TICKER_INSPECT', section: 'screener', meta: { ticker: 'RELIANCE' } },
      { eventName: 'CHECKOUT_CLICK', section: 'pricing' },
    ],
    { uid: 'f1', email: 'lead@test.com' },
    { db, nowMs }
  );
  ingestError({ message: 'Test error Bearer secret123', section: 'charts' }, { 'user-agent': 'Chrome/131.0.0.0' }, { db, nowMs });

  const rev = getSaaSDashboardAnalytics({ months: 6, db, nowMs });
  assert.equal(rev.kpis.estimatedMrrInr, 4000);
  assert.equal(rev.kpis.collectedThisMonthBaseInr, 4000);
  assert.equal(rev.kpis.collectedThisMonthGstInr, 720);

  const usage = getUsageAudienceAnalytics({ days: 7, excludeOwner: true, db, nowMs });
  assert.equal(usage.pulse.sessions, 1);
  assert.equal(usage.topSections[0].section, 'edge-desk');
  assert.equal(usage.geo.cities[0].label, 'Mumbai');
  assert.equal(usage.tech.os[0].label, 'Windows');

  const insights = getGrowthAndHealthInsights({ excludeOwner: true, db, nowMs });
  assert.equal(insights.topTickers[0].label, 'RELIANCE');
  assert.equal(insights.paywallFriction[0].label, 'edge-desk');
  assert.equal(insights.abandonedCheckouts.length, 1);
  assert.equal(insights.errors[0].message.includes('secret123'), false);

  assert.deepEqual(mapPlanTierToTelegram('ELITE', true), { tier: 'PRO', active: true });
  assert.deepEqual(mapPlanTierToTelegram('PRO', true), { tier: 'STANDARD', active: true });
  assert.deepEqual(mapPlanTierToTelegram('STARTER', true), { tier: 'STANDARD', active: false });
});
