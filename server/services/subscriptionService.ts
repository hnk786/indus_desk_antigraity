import type { DatabaseSync } from 'node:sqlite';
import {
  PLAN_DEFINITIONS,
  getPlanPriceBreakdown,
  type BillingCycle,
  type PlanTier,
  type SubscriptionProvider,
  type SubscriptionStatus,
} from '../../shared/subscriptionPlans.ts';
import {
  getDailyUsageCount,
  getPromoCode,
  getSubscriptionByEmail,
  getSubscriptionByUid,
  getSubscriptionDb,
  hasRedeemedPromo,
  incrementDailyUsageCount,
  insertAuditLog,
  insertPaymentLedgerRow,
  listAllSubscriptions,
  listPromoCodes,
  listRecentAuditLogs,
  recordPromoRedemption,
  upsertPromoCode,
  upsertSubscription,
  type AuditLogRow,
  type PromoCodeRow,
  type SubscriptionRow,
  type UsageMetric,
} from '../db/subscriptionDb.ts';
import { getConfiguredServerOwnerEmail, isSuperAdminEmail } from '../middleware/requireOwner.ts';

export interface UserEntitlement {
  uid: string;
  email: string;
  tier: PlanTier;
  rawTier: PlanTier;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  provider: SubscriptionProvider;
  isOwner: boolean;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  telegramChatId: string | null;
  usage: {
    istDate: string;
    aiQueriesUsed: number;
    aiQueriesLimit: number;
    backtestsUsed: number;
    backtestsLimit: number;
  };
}

export interface SubscriberAdminSummary {
  totalSubscribers: number;
  activePaidCount: number;
  estimatedMrrInr: number;
  tierCounts: Record<PlanTier, number>;
  expiringSoonCount: number;
  subscribers: SubscriptionRow[];
  promos: PromoCodeRow[];
  auditLogs: AuditLogRow[];
}

export function getIstDateKey(nowMs = Date.now()): string {
  const ist = new Date(nowMs + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

function isFutureIso(iso: string | null | undefined, nowMs: number): boolean {
  if (!iso) return false;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms > nowMs;
}

export function resolveUserEntitlement(
  identity: { uid?: string; email?: string },
  opts: { db?: DatabaseSync; nowMs?: number; ownerEmail?: string } = {}
): UserEntitlement {
  const db = opts.db ?? getSubscriptionDb();
  const nowMs = opts.nowMs ?? Date.now();
  const ownerEmail = getConfiguredServerOwnerEmail(opts.ownerEmail);
  const email = (identity.email ?? '').trim().toLowerCase();
  const uid = (identity.uid ?? email ?? 'anon').trim();
  const istDate = getIstDateKey(nowMs);
  const isOwner = Boolean(email && (isSuperAdminEmail(email) || email === ownerEmail));

  if (isOwner) {
    const def = PLAN_DEFINITIONS.ELITE;
    return {
      uid,
      email,
      tier: 'ELITE',
      rawTier: 'ELITE',
      billingCycle: 'ANNUAL',
      status: 'ACTIVE',
      provider: 'OWNER',
      isOwner: true,
      currentPeriodEnd: null,
      trialEndsAt: null,
      telegramChatId: null,
      usage: {
        istDate,
        aiQueriesUsed: getDailyUsageCount(db, uid, istDate, 'ai_query'),
        aiQueriesLimit: def.quotas.aiQueriesPerDay,
        backtestsUsed: getDailyUsageCount(db, uid, istDate, 'backtest'),
        backtestsLimit: def.quotas.maxBacktestsPerDay,
      },
    };
  }

  let row = getSubscriptionByUid(db, uid);
  if (!row && email) {
    // Allow owner pre-grants by email before the user's first login
    row = getSubscriptionByEmail(db, email);
  }

  let effectiveTier: PlanTier = 'FREE';
  let status: SubscriptionStatus = 'ACTIVE';
  if (row) {
    status = row.status;
    if (row.status === 'ACTIVE' && (row.tier === 'FREE' || !row.currentPeriodEnd || isFutureIso(row.currentPeriodEnd, nowMs))) {
      effectiveTier = row.tier;
    } else if (row.status === 'TRIALING' && isFutureIso(row.trialEndsAt ?? row.currentPeriodEnd, nowMs)) {
      effectiveTier = row.tier;
    } else if (row.status === 'CANCELED' && isFutureIso(row.currentPeriodEnd, nowMs)) {
      // Canceled subscriptions keep access until period end
      effectiveTier = row.tier;
    } else if (row.tier !== 'FREE') {
      effectiveTier = 'FREE';
      status = 'EXPIRED';
    }
  }

  const def = PLAN_DEFINITIONS[effectiveTier];
  return {
    uid,
    email,
    tier: effectiveTier,
    rawTier: row?.tier ?? 'FREE',
    billingCycle: row?.billingCycle ?? 'MONTHLY',
    status,
    provider: row?.provider ?? 'MANUAL',
    isOwner: false,
    currentPeriodEnd: row?.currentPeriodEnd ?? null,
    trialEndsAt: row?.trialEndsAt ?? null,
    telegramChatId: row?.telegramChatId ?? null,
    usage: {
      istDate,
      aiQueriesUsed: getDailyUsageCount(db, uid, istDate, 'ai_query'),
      aiQueriesLimit: def.quotas.aiQueriesPerDay,
      backtestsUsed: getDailyUsageCount(db, uid, istDate, 'backtest'),
      backtestsLimit: def.quotas.maxBacktestsPerDay,
    },
  };
}

export function grantTierManually(
  input: {
    uid?: string;
    email: string;
    displayName?: string;
    tier: PlanTier;
    billingCycle?: BillingCycle;
    durationDays?: number;
    status?: SubscriptionStatus;
    provider?: SubscriptionProvider;
    providerSubId?: string | null;
    telegramChatId?: string | null;
    notes?: string | null;
    actorEmail: string;
    reason?: string;
  },
  opts: { db?: DatabaseSync; nowMs?: number } = {}
): SubscriptionRow {
  const db = opts.db ?? getSubscriptionDb();
  const nowMs = opts.nowMs ?? Date.now();
  const email = input.email.trim().toLowerCase();
  const uid = (input.uid?.trim() || `email:${email}`);
  const existing = getSubscriptionByUid(db, uid) ?? getSubscriptionByEmail(db, email);

  const durationDays = input.durationDays ?? (input.billingCycle === 'ANNUAL' ? 365 : 30);
  const startIso = new Date(nowMs).toISOString();
  const endIso =
    input.tier === 'FREE' ? null : new Date(nowMs + Math.max(1, durationDays) * 86_400_000).toISOString();

  const status: SubscriptionStatus =
    input.status ?? (input.tier === 'FREE' ? 'ACTIVE' : 'ACTIVE');

  const next: SubscriptionRow = {
    uid: existing?.uid ?? uid,
    email,
    displayName: input.displayName?.trim() || existing?.displayName || '',
    phone: existing?.phone ?? null,
    companyName: existing?.companyName ?? null,
    gstin: existing?.gstin ?? null,
    tier: input.tier,
    billingCycle: input.billingCycle ?? existing?.billingCycle ?? 'MONTHLY',
    status,
    currentPeriodStart: startIso,
    currentPeriodEnd: endIso,
    trialEndsAt: status === 'TRIALING' ? endIso : null,
    provider: input.provider ?? 'MANUAL',
    providerSubId: input.providerSubId ?? existing?.providerSubId ?? null,
    telegramChatId: input.telegramChatId ?? existing?.telegramChatId ?? null,
    autoSyncTelegram: existing?.autoSyncTelegram ?? false,
    notes: input.notes ?? existing?.notes ?? null,
    lastSeenAt: existing?.lastSeenAt ?? null,
    updatedAt: startIso,
  };

  upsertSubscription(db, next);

  // Auto-record real payment ledger entry for Razorpay webhook activations
  if (input.provider === 'RAZORPAY' && input.tier !== 'FREE') {
    const price = getPlanPriceBreakdown(input.tier, next.billingCycle);
    insertPaymentLedgerRow(db, {
      uid: next.uid,
      email: next.email,
      tier: next.tier,
      billingCycle: next.billingCycle,
      baseInr: price.baseInr,
      gstInr: price.gstInr,
      totalInr: price.totalInr,
      provider: 'RAZORPAY',
      referenceId: input.providerSubId ?? null,
      status: 'PAID',
      gstin: next.gstin,
      companyName: next.companyName,
      notes: input.reason ?? 'Razorpay verified webhook',
      recordedBy: input.actorEmail,
      paidAt: startIso,
    });
  }
  insertAuditLog(db, {
    uid: next.uid,
    actorEmail: input.actorEmail,
    action: 'GRANT_TIER',
    oldTier: existing?.tier ?? 'FREE',
    newTier: next.tier,
    reason: input.reason ?? `Manual grant for ${durationDays}d (${status})`,
  });

  return next;
}

export function redeemPromoCode(
  input: { uid: string; email: string; code: string },
  opts: { db?: DatabaseSync; nowMs?: number } = {}
): { ok: true; subscription: SubscriptionRow; message: string } | { ok: false; error: string } {
  const db = opts.db ?? getSubscriptionDb();
  const nowMs = opts.nowMs ?? Date.now();
  const code = input.code.trim().toUpperCase();
  if (!code) return { ok: false, error: 'Please enter a promo code.' };

  const promo = getPromoCode(db, code);
  if (!promo || !promo.active) {
    return { ok: false, error: 'Invalid or inactive promo code.' };
  }
  if (promo.expiresAt && !isFutureIso(promo.expiresAt, nowMs)) {
    return { ok: false, error: 'This promo code has expired.' };
  }
  if (promo.redemptionsCount >= promo.maxRedemptions) {
    return { ok: false, error: 'This promo code has reached its redemption limit.' };
  }
  if (hasRedeemedPromo(db, code, input.uid)) {
    return { ok: false, error: 'You have already redeemed this promo code.' };
  }

  const sub = grantTierManually(
    {
      uid: input.uid,
      email: input.email,
      tier: promo.grantTier,
      billingCycle: 'MONTHLY',
      durationDays: promo.durationDays,
      status: 'TRIALING',
      provider: 'PROMO',
      actorEmail: input.email,
      reason: `Redeemed promo code ${code} (${promo.grantTier}, ${promo.durationDays}d)`,
    },
    { db, nowMs }
  );
  recordPromoRedemption(db, code, input.uid);

  return {
    ok: true,
    subscription: sub,
    message: `Unlocked ${promo.grantTier} for ${promo.durationDays} days via code ${code}!`,
  };
}

export function consumeDailyQuota(
  input: { uid: string; tier: PlanTier; metric: UsageMetric },
  opts: { db?: DatabaseSync; nowMs?: number } = {}
): { allowed: boolean; used: number; limit: number } {
  const db = opts.db ?? getSubscriptionDb();
  const istDate = getIstDateKey(opts.nowMs ?? Date.now());
  const quotas = PLAN_DEFINITIONS[input.tier].quotas;
  const limit = input.metric === 'ai_query' ? quotas.aiQueriesPerDay : quotas.maxBacktestsPerDay;

  if (limit === -1) {
    const used = incrementDailyUsageCount(db, input.uid, istDate, input.metric);
    return { allowed: true, used, limit };
  }
  if (limit <= 0) {
    return { allowed: false, used: 0, limit: 0 };
  }

  const current = getDailyUsageCount(db, input.uid, istDate, input.metric);
  if (current >= limit) {
    return { allowed: false, used: current, limit };
  }
  const used = incrementDailyUsageCount(db, input.uid, istDate, input.metric);
  return { allowed: true, used, limit };
}

export function savePromoCode(
  input: {
    code: string;
    grantTier: PlanTier;
    durationDays: number;
    maxRedemptions: number;
    active: boolean;
    expiresAt?: string | null;
  },
  opts: { db?: DatabaseSync } = {}
): PromoCodeRow[] {
  const db = opts.db ?? getSubscriptionDb();
  upsertPromoCode(db, {
    code: input.code,
    grantTier: input.grantTier,
    durationDays: input.durationDays,
    maxRedemptions: input.maxRedemptions,
    active: input.active,
    expiresAt: input.expiresAt ?? null,
  });
  return listPromoCodes(db);
}

export function getSubscriberAdminSummary(
  opts: { db?: DatabaseSync; nowMs?: number } = {}
): SubscriberAdminSummary {
  const db = opts.db ?? getSubscriptionDb();
  const nowMs = opts.nowMs ?? Date.now();
  const subscribers = listAllSubscriptions(db);
  const tierCounts: Record<PlanTier, number> = { FREE: 0, STARTER: 0, PRO: 0, ELITE: 0 };
  let activePaidCount = 0;
  let estimatedMrrInr = 0;
  let expiringSoonCount = 0;
  const sevenDaysMs = 7 * 86_400_000;

  for (const s of subscribers) {
    const isActive =
      (s.status === 'ACTIVE' || s.status === 'CANCELED') &&
      (!s.currentPeriodEnd || isFutureIso(s.currentPeriodEnd, nowMs));
    if (isActive && s.tier !== 'FREE') {
      tierCounts[s.tier] += 1;
      activePaidCount += 1;
      const def = PLAN_DEFINITIONS[s.tier];
      estimatedMrrInr += s.billingCycle === 'ANNUAL' ? Math.round(def.annualInr / 12) : def.monthlyInr;
      if (s.currentPeriodEnd) {
        const msLeft = Date.parse(s.currentPeriodEnd) - nowMs;
        if (msLeft > 0 && msLeft <= sevenDaysMs) expiringSoonCount += 1;
      }
    } else if (s.status === 'TRIALING' && isFutureIso(s.trialEndsAt ?? s.currentPeriodEnd, nowMs)) {
      tierCounts[s.tier] += 1;
    } else {
      tierCounts.FREE += 1;
    }
  }

  return {
    totalSubscribers: subscribers.length,
    activePaidCount,
    estimatedMrrInr,
    tierCounts,
    expiringSoonCount,
    subscribers,
    promos: listPromoCodes(db),
    auditLogs: listRecentAuditLogs(db, 40),
  };
}
