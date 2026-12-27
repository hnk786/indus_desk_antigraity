import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canAccessSection,
  getPlanPriceBreakdown,
  hasTierAtLeast,
} from '../../shared/subscriptionPlans.ts';
import { openSubscriptionDb } from '../db/subscriptionDb.ts';
import {
  consumeDailyQuota,
  getSubscriberAdminSummary,
  grantTierManually,
  redeemPromoCode,
  resolveUserEntitlement,
  savePromoCode,
} from './subscriptionService.ts';

test('plan hierarchy and +18% GST price calculations are exact', () => {
  assert.equal(hasTierAtLeast('FREE', 'FREE'), true);
  assert.equal(hasTierAtLeast('FREE', 'STARTER'), false);
  assert.equal(hasTierAtLeast('PRO', 'STARTER'), true);
  assert.equal(hasTierAtLeast('ELITE', 'PRO'), true);

  assert.equal(canAccessSection('FREE', 'edge-desk', false), false);
  assert.equal(canAccessSection('PRO', 'edge-desk', false), true);
  assert.equal(canAccessSection('PRO', 'autopilot', false), false);
  assert.equal(canAccessSection('ELITE', 'autopilot', false), true);
  assert.equal(canAccessSection('ELITE', 'social-studio', false), false);
  assert.equal(canAccessSection('FREE', 'social-studio', true), true);

  const proMonthly = getPlanPriceBreakdown('PRO', 'MONTHLY');
  assert.equal(proMonthly.baseInr, 4000);
  assert.equal(proMonthly.gstInr, 720);
  assert.equal(proMonthly.totalInr, 4720);

  const eliteAnnual = getPlanPriceBreakdown('ELITE', 'ANNUAL');
  assert.equal(eliteAnnual.baseInr, 60000);
  assert.equal(eliteAnnual.effectiveMonthlyBaseInr, 5000);
  assert.equal(eliteAnnual.annualSavingsPct, 33);
  assert.equal(eliteAnnual.totalInr, 70800);
});

test('owner bypass, manual grant, expiry fallback, promo redemption, quota & MRR', () => {
  const db = openSubscriptionDb(':memory:');
  const nowMs = Date.parse('2026-12-27T10:00:00Z');

  // All permanent Super Admins always get ELITE (even if OWNER_EMAIL env var is overridden)
  for (const adminEmail of ['hnk786@gmail.com', 'info@muslimoney.com', 'info@ethicalgrowthhub.com']) {
    const owner = resolveUserEntitlement(
      { uid: `uid-${adminEmail}`, email: adminEmail },
      { db, nowMs, ownerEmail: 'other-admin@example.com' }
    );
    assert.equal(owner.tier, 'ELITE');
    assert.equal(owner.isOwner, true);
    assert.equal(owner.provider, 'OWNER');
  }

  // Unknown user defaults to FREE
  const anon = resolveUserEntitlement(
    { uid: 'u1', email: 'trader@example.com' },
    { db, nowMs, ownerEmail: 'hnk786@gmail.com' }
  );
  assert.equal(anon.tier, 'FREE');

  // Manual grant for PRO (30 days)
  grantTierManually(
    {
      uid: 'u1',
      email: 'trader@example.com',
      tier: 'PRO',
      billingCycle: 'MONTHLY',
      durationDays: 30,
      actorEmail: 'hnk786@gmail.com',
    },
    { db, nowMs }
  );
  const activePro = resolveUserEntitlement(
    { uid: 'u1', email: 'trader@example.com' },
    { db, nowMs, ownerEmail: 'hnk786@gmail.com' }
  );
  assert.equal(activePro.tier, 'PRO');
  assert.equal(activePro.status, 'ACTIVE');

  // After 31 days it falls back cleanly to FREE (EXPIRED)
  const expired = resolveUserEntitlement(
    { uid: 'u1', email: 'trader@example.com' },
    { db, nowMs: nowMs + 31 * 86_400_000, ownerEmail: 'hnk786@gmail.com' }
  );
  assert.equal(expired.tier, 'FREE');
  assert.equal(expired.status, 'EXPIRED');

  // Promo redemption (single use per user)
  savePromoCode(
    { code: 'LAUNCH7', grantTier: 'ELITE', durationDays: 7, maxRedemptions: 2, active: true },
    { db }
  );
  const r1 = redeemPromoCode({ uid: 'u2', email: 'u2@example.com', code: 'launch7' }, { db, nowMs });
  assert.equal(r1.ok, true);
  const rDup = redeemPromoCode({ uid: 'u2', email: 'u2@example.com', code: 'LAUNCH7' }, { db, nowMs });
  assert.equal(rDup.ok, false);

  const u2 = resolveUserEntitlement({ uid: 'u2', email: 'u2@example.com' }, { db, nowMs });
  assert.equal(u2.tier, 'ELITE');
  assert.equal(u2.status, 'TRIALING');

  // Quota enforcement
  const qFree = consumeDailyQuota({ uid: 'u3', tier: 'FREE', metric: 'ai_query' }, { db, nowMs });
  assert.equal(qFree.allowed, false);
  const qStarter = consumeDailyQuota({ uid: 'u3', tier: 'STARTER', metric: 'ai_query' }, { db, nowMs });
  assert.equal(qStarter.allowed, true);
  assert.equal(qStarter.used, 1);

  // Admin summary MRR excludes TRIALING users
  const summary = getSubscriberAdminSummary({ db, nowMs });
  assert.equal(summary.activePaidCount, 1);
  assert.equal(summary.estimatedMrrInr, 4000);
});
