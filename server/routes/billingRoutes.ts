import crypto from 'node:crypto';
import express from 'express';
import {
  GST_RATE,
  PLAN_DEFINITIONS,
  PLAN_ORDER,
  getPlanPriceBreakdown,
  type BillingCycle,
  type PlanTier,
  type SubscriptionStatus,
} from '../../shared/subscriptionPlans.ts';
import {
  deleteSubscriberData,
  extendSubscriptionEnd,
  getActiveDevice,
  getPromoCode,
  getSubscriptionByUid,
  getSubscriptionDb,
  insertAuditLog,
  insertPaymentLedgerRow,
  listPaymentLedger,
  listPromoCodes,
  listPromoRedemptions,
  listRecentAuditLogs,
  touchSubscriptionLastSeen,
  updatePaymentStatus,
  updateSubscriptionProfile,
  upsertPromoCode,
  type PaymentLedgerRow,
} from '../db/subscriptionDb.ts';
import { requireAuthenticatedUser } from '../middleware/requireAuth.ts';
import { requireOwner, type OwnerAuthenticatedRequest } from '../middleware/requireOwner.ts';
import { emitAlert } from '../services/alertHubService.ts';
import {
  getClientTelemetryDetail,
  getGrowthAndHealthInsights,
  getUsageAudienceAnalytics,
} from '../services/clientTelemetryService.ts';
import {
  getDeviceLockPolicy,
  getSharingRiskSummary,
  resetDeviceLock,
  updateDeviceLockPolicy,
} from '../services/deviceLockService.ts';
import {
  buildFounderDailyDigestText,
  buildRenewalReminderText,
  enrichSubscribersWithCrm,
  getSaaSDashboardAnalytics,
  syncClientToTelegramBot,
} from '../services/subscriptionAnalyticsService.ts';
import {
  getSubscriberAdminSummary,
  grantTierManually,
  redeemPromoCode,
  resolveUserEntitlement,
  savePromoCode,
} from '../services/subscriptionService.ts';
import { telegramBotService } from '../services/telegramBotService.ts';

function isValidTier(val: unknown): val is PlanTier {
  return typeof val === 'string' && PLAN_ORDER.includes(val as PlanTier);
}

function isValidCycle(val: unknown): val is BillingCycle {
  return val === 'MONTHLY' || val === 'ANNUAL';
}

export function createBillingRouter(): express.Router {
  const router = express.Router();

  // 1. Public plan catalog (exclusive of 18% GST)
  router.get('/plans', (_req, res) => {
    const razorpayConfigured = Boolean(
      (process.env.RAZORPAY_KEY_ID || '').trim() && (process.env.RAZORPAY_KEY_SECRET || '').trim()
    );
    res.status(200).json({
      ok: true,
      gstRate: GST_RATE,
      pricesExclusiveOfGst: true,
      razorpayConfigured,
      plans: PLAN_ORDER.map((id) => ({
        ...PLAN_DEFINITIONS[id],
        pricing: {
          monthly: getPlanPriceBreakdown(id, 'MONTHLY'),
          annual: getPlanPriceBreakdown(id, 'ANNUAL'),
        },
      })),
    });
  });

  // 2. Signed-in user's entitlement snapshot (+ gentle last_seen update)
  router.get('/me', requireAuthenticatedUser, (req: OwnerAuthenticatedRequest, res) => {
    const identity = req.ownerIdentity!;
    const entitlement = resolveUserEntitlement({
      uid: identity.uid,
      email: identity.email,
    });
    if (!entitlement.isOwner && identity.uid) {
      try {
        touchSubscriptionLastSeen(getSubscriptionDb(), identity.uid, identity.email);
      } catch {
        // non-fatal
      }
    }
    res.status(200).json({ ok: true, entitlement });
  });

  // 3. Redeem promo / trial code
  router.post('/redeem-promo', requireAuthenticatedUser, (req: OwnerAuthenticatedRequest, res) => {
    const identity = req.ownerIdentity!;
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const result = redeemPromoCode({
      uid: identity.uid || identity.email,
      email: identity.email,
      code,
    });
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    const entitlement = resolveUserEntitlement({
      uid: identity.uid,
      email: identity.email,
    });
    res.status(200).json({ ok: true, message: result.message, entitlement });
  });

  // 4. Checkout (Razorpay Payment Link when configured, safe Manual/UPI fallback otherwise)
  router.post('/checkout', requireAuthenticatedUser, async (req: OwnerAuthenticatedRequest, res) => {
    const identity = req.ownerIdentity!;
    const rawTier = req.body?.tier;
    const rawCycle = req.body?.cycle;
    if (!isValidTier(rawTier) || rawTier === 'FREE') {
      res.status(400).json({ ok: false, error: 'Select a valid paid tier (STARTER, PRO, or ELITE).' });
      return;
    }
    const cycle: BillingCycle = isValidCycle(rawCycle) ? rawCycle : 'ANNUAL';
    const breakdown = getPlanPriceBreakdown(rawTier, cycle);

    const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
    const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();

    if (!keyId || !keySecret) {
      res.status(200).json({
        ok: true,
        mode: 'MANUAL',
        tier: rawTier,
        cycle,
        pricing: breakdown,
        message: `Online gateway is not yet connected. Complete payment of ₹${breakdown.totalInr.toLocaleString('en-IN')} (₹${breakdown.baseInr.toLocaleString('en-IN')} + 18% GST) via UPI/bank transfer and share your registered email (${identity.email}) with the desk owner for instant activation.`,
      });
      return;
    }

    try {
      const authToken = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/payment_links', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${authToken}`,
        },
        body: JSON.stringify({
          amount: breakdown.totalInr * 100,
          currency: 'INR',
          description: `VectorEdge ${rawTier} (${cycle}) — excl. GST ₹${breakdown.baseInr} + 18% GST ₹${breakdown.gstInr}`,
          customer: { email: identity.email },
          notes: { uid: identity.uid || identity.email, email: identity.email, tier: rawTier, cycle },
        }),
      });
      const rzpJson = (await rzpRes.json()) as {
        id?: string;
        short_url?: string;
        error?: { description?: string };
      };
      if (!rzpRes.ok || !rzpJson.short_url) {
        res.status(502).json({
          ok: false,
          error: rzpJson.error?.description || `Razorpay error (${rzpRes.status})`,
        });
        return;
      }
      res.status(200).json({
        ok: true,
        mode: 'RAZORPAY',
        paymentLinkId: rzpJson.id,
        url: rzpJson.short_url,
        pricing: breakdown,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to create checkout link.',
      });
    }
  });

  // 5. Razorpay HMAC-SHA256 webhook
  router.post('/webhooks/razorpay', (req, res) => {
    const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
    if (!webhookSecret) {
      res.status(503).json({ ok: false, error: 'Razorpay webhook secret not configured.' });
      return;
    }
    const sig = String(req.header('x-razorpay-signature') || '').trim();
    const rawBody = JSON.stringify(req.body ?? {});
    const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');

    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      res.status(401).json({ ok: false, error: 'Invalid webhook signature.' });
      return;
    }

    const event = String(req.body?.event || '');
    const notes = (req.body?.payload?.payment_link?.entity?.notes ??
      req.body?.payload?.payment?.entity?.notes ??
      {}) as { uid?: string; email?: string; tier?: string; cycle?: string };

    if (
      (event === 'payment_link.paid' || event === 'payment.captured') &&
      notes.email &&
      isValidTier(notes.tier)
    ) {
      const cycle: BillingCycle = isValidCycle(notes.cycle) ? notes.cycle : 'MONTHLY';
      grantTierManually({
        uid: notes.uid,
        email: notes.email,
        tier: notes.tier,
        billingCycle: cycle,
        durationDays: cycle === 'ANNUAL' ? 365 : 30,
        status: 'ACTIVE',
        provider: 'RAZORPAY',
        providerSubId: String(req.body?.payload?.payment?.entity?.id || ''),
        actorEmail: 'razorpay-webhook',
        reason: `Razorpay ${event} (${cycle})`,
      });
    }
    res.status(200).json({ ok: true });
  });

  // 6. Owner Admin Studio — Overview, CRM, Revenue/GST, Promos, Usage, Growth & Anti-Sharing
  router.get('/admin/overview', requireOwner, (_req: OwnerAuthenticatedRequest, res) => {
    res.status(200).json({ ok: true, ...getSubscriberAdminSummary() });
  });

  router.get('/admin/analytics', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const months = Number(req.query.months) === 12 ? 12 : 6;
    res.status(200).json({ ok: true, ...getSaaSDashboardAnalytics({ months }) });
  });

  router.get('/admin/clients', requireOwner, (_req: OwnerAuthenticatedRequest, res) => {
    res.status(200).json({ ok: true, clients: enrichSubscribersWithCrm() });
  });

  router.get('/admin/clients/:uid', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const db = getSubscriptionDb();
    const uid = decodeURIComponent(String(req.params.uid || ''));
    const sub = getSubscriptionByUid(db, uid);
    if (!sub) {
      res.status(404).json({ ok: false, error: 'Subscriber not found.' });
      return;
    }
    res.status(200).json({
      ok: true,
      client: sub,
      boundDevice: getActiveDevice(db, uid),
      payments: listPaymentLedger(db, { uid, limit: 50 }),
      auditLogs: listRecentAuditLogs(db, 50, uid),
      telemetry: getClientTelemetryDetail(uid, db),
      renewalReminderText: buildRenewalReminderText(sub),
    });
  });

  router.patch('/admin/clients/:uid', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const db = getSubscriptionDb();
    const uid = decodeURIComponent(String(req.params.uid || ''));
    const existing = getSubscriptionByUid(db, uid);
    if (!existing) {
      res.status(404).json({ ok: false, error: 'Subscriber not found.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updated = updateSubscriptionProfile(db, uid, {
      displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
      phone: typeof body.phone === 'string' ? body.phone : undefined,
      companyName: typeof body.companyName === 'string' ? body.companyName : undefined,
      gstin: typeof body.gstin === 'string' ? body.gstin : undefined,
      telegramChatId: typeof body.telegramChatId === 'string' ? body.telegramChatId : undefined,
      autoSyncTelegram: typeof body.autoSyncTelegram === 'boolean' ? body.autoSyncTelegram : undefined,
      notes: typeof body.notes === 'string' ? body.notes : undefined,
      status:
        body.status === 'ACTIVE' ||
        body.status === 'TRIALING' ||
        body.status === 'PAST_DUE' ||
        body.status === 'CANCELED' ||
        body.status === 'EXPIRED'
          ? (body.status as SubscriptionStatus)
          : undefined,
    });
    insertAuditLog(db, {
      uid,
      actorEmail: req.ownerIdentity!.email,
      action: 'UPDATE_PROFILE',
      oldTier: existing.tier,
      newTier: updated?.tier ?? existing.tier,
      reason: body.status ? `Status set to ${String(body.status)}` : 'Updated client profile',
    });
    if (updated?.autoSyncTelegram && updated.telegramChatId) {
      syncClientToTelegramBot(updated);
    }
    res.status(200).json({ ok: true, client: updated });
  });

  router.post('/admin/clients/:uid/extend', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const db = getSubscriptionDb();
    const uid = decodeURIComponent(String(req.params.uid || ''));
    const days = Math.max(1, Math.min(3650, Math.round(Number(req.body?.days) || 30)));
    const updated = extendSubscriptionEnd(db, uid, days);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Subscriber not found.' });
      return;
    }
    insertAuditLog(db, {
      uid,
      actorEmail: req.ownerIdentity!.email,
      action: 'EXTEND_PERIOD',
      oldTier: updated.tier,
      newTier: updated.tier,
      reason: `Extended by +${days} days`,
    });
    res.status(200).json({ ok: true, client: updated });
  });

  router.post('/admin/clients/:uid/reset-device', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const uid = decodeURIComponent(String(req.params.uid || ''));
    const cleared = resetDeviceLock(uid, req.ownerIdentity!.email);
    res.status(200).json({ ok: true, cleared, message: cleared ? 'Device lock cleared.' : 'No active device was bound.' });
  });

  router.post('/admin/clients/:uid/sync-telegram', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const sub = getSubscriptionByUid(getSubscriptionDb(), decodeURIComponent(String(req.params.uid || '')));
    if (!sub) {
      res.status(404).json({ ok: false, error: 'Subscriber not found.' });
      return;
    }
    const result = syncClientToTelegramBot(sub);
    res.status(result.ok ? 200 : 400).json(result);
  });

  router.delete('/admin/clients/:uid', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const db = getSubscriptionDb();
    const uid = decodeURIComponent(String(req.params.uid || ''));
    const ok = deleteSubscriberData(db, uid);
    if (!ok) {
      res.status(404).json({ ok: false, error: 'Subscriber not found.' });
      return;
    }
    insertAuditLog(db, {
      uid,
      actorEmail: req.ownerIdentity!.email,
      action: 'DPDP_DELETE',
      oldTier: null,
      newTier: null,
      reason: 'Subscriber PII erased per DPDP Act 2023 request',
    });
    res.status(200).json({ ok: true });
  });

  router.post('/admin/grant', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const actor = req.ownerIdentity!.email;
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const tier = req.body?.tier;
    if (!email || !email.includes('@')) {
      res.status(400).json({ ok: false, error: 'Valid email is required.' });
      return;
    }
    if (!isValidTier(tier)) {
      res.status(400).json({ ok: false, error: 'Valid tier (FREE, STARTER, PRO, ELITE) is required.' });
      return;
    }
    const billingCycle: BillingCycle = isValidCycle(req.body?.billingCycle) ? req.body.billingCycle : 'MONTHLY';
    const durationDays = Number(req.body?.durationDays) || (billingCycle === 'ANNUAL' ? 365 : 30);
    const statusRaw = String(req.body?.status || 'ACTIVE').toUpperCase();
    const status: SubscriptionStatus =
      statusRaw === 'TRIALING' || statusRaw === 'CANCELED' || statusRaw === 'EXPIRED' ? statusRaw : 'ACTIVE';

    const sub = grantTierManually({
      uid: typeof req.body?.uid === 'string' && req.body.uid.trim() ? req.body.uid.trim() : undefined,
      email,
      displayName: typeof req.body?.displayName === 'string' ? req.body.displayName : undefined,
      tier,
      billingCycle,
      durationDays,
      status,
      provider: 'MANUAL',
      telegramChatId:
        typeof req.body?.telegramChatId === 'string' && req.body.telegramChatId.trim()
          ? req.body.telegramChatId.trim()
          : null,
      notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
      actorEmail: actor,
      reason: typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : undefined,
    });
    res.status(200).json({ ok: true, subscription: sub, summary: getSubscriberAdminSummary() });
  });

  // Payments & GST Ledger
  router.get('/admin/payments', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const db = getSubscriptionDb();
    const monthPrefix = typeof req.query.month === 'string' && req.query.month.trim() ? req.query.month.trim() : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : undefined;
    const payments = listPaymentLedger(db, { monthPrefix, status, limit: 500 });
    const totals = payments.reduce(
      (acc, p) => {
        if (p.status === 'PAID') {
          acc.baseInr += p.baseInr;
          acc.gstInr += p.gstInr;
          acc.totalInr += p.totalInr;
        } else if (p.status === 'REFUNDED') {
          acc.refundsInr += Math.abs(p.totalInr);
        }
        return acc;
      },
      { baseInr: 0, gstInr: 0, totalInr: 0, refundsInr: 0 }
    );
    res.status(200).json({ ok: true, payments, totals: { ...totals, netInr: totals.totalInr - totals.refundsInr } });
  });

  router.post('/admin/payments', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const db = getSubscriptionDb();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = String(body.email ?? '').trim().toLowerCase();
    const tier: PlanTier = isValidTier(body.tier) ? body.tier : 'PRO';
    const billingCycle: BillingCycle = isValidCycle(body.billingCycle) ? body.billingCycle : 'MONTHLY';
    if (!email || !email.includes('@')) {
      res.status(400).json({ ok: false, error: 'Valid client email is required.' });
      return;
    }
    const defaultPrice = getPlanPriceBreakdown(tier, billingCycle);
    const baseInr = Number.isFinite(Number(body.baseInr)) && Number(body.baseInr) >= 0 ? Number(body.baseInr) : defaultPrice.baseInr;
    const gstInr = Math.round(baseInr * GST_RATE);
    const totalInr = baseInr + gstInr;
    const status: PaymentLedgerRow['status'] = body.status === 'REFUNDED' || body.status === 'VOID' ? body.status : 'PAID';
    const provider: PaymentLedgerRow['provider'] = body.provider === 'RAZORPAY' ? 'RAZORPAY' : status === 'REFUNDED' ? 'REFUND' : 'MANUAL';

    const uidInput = typeof body.uid === 'string' && body.uid.trim() ? body.uid.trim() : `email:${email}`;
    const existing = getSubscriptionByUid(db, uidInput);
    const autoExtend = body.autoExtend !== false && status === 'PAID' && tier !== 'FREE';
    let targetUid = existing?.uid ?? uidInput;

    if (autoExtend) {
      const days = Number(body.durationDays) || (billingCycle === 'ANNUAL' ? 365 : 30);
      if (existing) {
        updateSubscriptionProfile(db, existing.uid, {
          gstin: typeof body.gstin === 'string' ? body.gstin : undefined,
          companyName: typeof body.companyName === 'string' ? body.companyName : undefined,
        });
        extendSubscriptionEnd(db, existing.uid, days);
      } else {
        const created = grantTierManually({
          uid: targetUid,
          email,
          tier,
          billingCycle,
          durationDays: days,
          status: 'ACTIVE',
          provider: 'MANUAL',
          actorEmail: req.ownerIdentity!.email,
          reason: `Manual payment (${String(body.referenceId || 'UPI')})`,
        });
        targetUid = created.uid;
      }
    }

    const row = insertPaymentLedgerRow(db, {
      uid: targetUid,
      email,
      tier,
      billingCycle,
      baseInr,
      gstInr,
      totalInr,
      provider,
      referenceId: typeof body.referenceId === 'string' && body.referenceId.trim() ? body.referenceId.trim() : null,
      status,
      gstin: typeof body.gstin === 'string' && body.gstin.trim() ? body.gstin.trim().toUpperCase() : null,
      companyName: typeof body.companyName === 'string' && body.companyName.trim() ? body.companyName.trim() : null,
      notes: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null,
      recordedBy: req.ownerIdentity!.email,
      paidAt: typeof body.paidAt === 'string' && body.paidAt.trim() ? body.paidAt.trim() : new Date().toISOString(),
    });
    res.status(201).json({ ok: true, payment: row });
  });

  router.patch('/admin/payments/:id', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const status = String(req.body?.status || '').toUpperCase();
    if (!Number.isFinite(id) || (status !== 'PAID' && status !== 'REFUNDED' && status !== 'VOID')) {
      res.status(400).json({ ok: false, error: 'Valid payment id and status (PAID/REFUNDED/VOID) required.' });
      return;
    }
    const updated = updatePaymentStatus(getSubscriptionDb(), id, status as PaymentLedgerRow['status']);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Payment not found.' });
      return;
    }
    res.status(200).json({ ok: true, payment: updated });
  });

  // Promos
  router.post('/admin/promos', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
    const grantTier = req.body?.grantTier;
    if (!code || code.length < 3 || code.length > 32) {
      res.status(400).json({ ok: false, error: 'Promo code must be 3–32 characters.' });
      return;
    }
    if (!isValidTier(grantTier) || grantTier === 'FREE') {
      res.status(400).json({ ok: false, error: 'Grant tier must be STARTER, PRO, or ELITE.' });
      return;
    }
    const durationDays = Math.max(1, Math.min(365, Number(req.body?.durationDays) || 7));
    const maxRedemptions = Math.max(1, Math.min(100000, Number(req.body?.maxRedemptions) || 100));
    const promos = savePromoCode({
      code,
      grantTier,
      durationDays,
      maxRedemptions,
      active: req.body?.active !== false,
      expiresAt: typeof req.body?.expiresAt === 'string' && req.body.expiresAt.trim() ? req.body.expiresAt.trim() : null,
    });
    res.status(200).json({ ok: true, promos });
  });

  router.patch('/admin/promos/:code', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const db = getSubscriptionDb();
    const code = decodeURIComponent(String(req.params.code || '')).toUpperCase();
    const existing = getPromoCode(db, code);
    if (!existing) {
      res.status(404).json({ ok: false, error: 'Promo code not found.' });
      return;
    }
    upsertPromoCode(db, {
      code,
      grantTier: isValidTier(req.body?.grantTier) ? req.body.grantTier : existing.grantTier,
      durationDays: Number(req.body?.durationDays) || existing.durationDays,
      maxRedemptions: Number(req.body?.maxRedemptions) || existing.maxRedemptions,
      active: typeof req.body?.active === 'boolean' ? req.body.active : existing.active,
      expiresAt: req.body?.expiresAt !== undefined ? (req.body.expiresAt ? String(req.body.expiresAt) : null) : existing.expiresAt,
    });
    res.status(200).json({ ok: true, promos: listPromoCodes(db) });
  });

  router.get('/admin/promos/:code/redemptions', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const code = decodeURIComponent(String(req.params.code || '')).toUpperCase();
    res.status(200).json({ ok: true, redemptions: listPromoRedemptions(getSubscriptionDb(), code) });
  });

  // Telemetry, Growth/Health, Sharing Alerts & Founder Digest
  router.get('/admin/telemetry', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const days = Number(req.query.days) === 7 ? 7 : Number(req.query.days) === 90 ? 90 : 30;
    const excludeOwner = req.query.excludeOwner !== 'false';
    res.status(200).json({ ok: true, ...getUsageAudienceAnalytics({ days, excludeOwner }) });
  });

  router.get('/admin/insights', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const excludeOwner = req.query.excludeOwner !== 'false';
    res.status(200).json({ ok: true, ...getGrowthAndHealthInsights({ excludeOwner }) });
  });

  router.get('/admin/sharing-alerts', requireOwner, (_req: OwnerAuthenticatedRequest, res) => {
    res.status(200).json({ ok: true, ...getSharingRiskSummary() });
  });

  router.put('/admin/device-policy', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const policy = updateDeviceLockPolicy(req.body ?? {});
    res.status(200).json({ ok: true, policy });
  });

  router.get('/admin/device-policy', requireOwner, (_req: OwnerAuthenticatedRequest, res) => {
    res.status(200).json({ ok: true, policy: getDeviceLockPolicy() });
  });

  router.post('/admin/send-digest', requireOwner, async (_req: OwnerAuthenticatedRequest, res) => {
    try {
      const digest = buildFounderDailyDigestText();
      const sent = await telegramBotService.sendOwnerHtmlAlert(digest);
      emitAlert({
        section: 'ADMIN_BILLING',
        severity: 'INFO',
        title: '👑 Founder Daily Billing & Growth Digest',
        body: digest,
        skipTelegram: true,
        cooldownMs: 60_000,
      });
      res.status(200).json({ ok: true, sent, preview: digest });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Unable to send digest.' });
    }
  });

  return router;
}
