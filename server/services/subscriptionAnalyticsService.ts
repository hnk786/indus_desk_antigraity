import type { DatabaseSync } from 'node:sqlite';
import {
  PLAN_DEFINITIONS,
  PLAN_ORDER,
  formatInrPrice,
  getPlanPriceBreakdown,
  type PlanTier,
} from '../../shared/subscriptionPlans.ts';
import {
  getSubscriptionDb,
  listActiveDevices,
  listAllSubscriptions,
  listDailyUsageTotals,
  listPaymentLedger,
  listPromoCodes,
  listRecentAuditLogs,
  type SubscriptionRow,
} from '../db/subscriptionDb.ts';
import { getIstDateAndHour } from '../engines/clientTelemetryParser.ts';
import { telegramBotService } from './telegramBotService.ts';
import { getGrowthAndHealthInsights, getUsageAudienceAnalytics } from './clientTelemetryService.ts';

function isFutureIso(iso: string | null | undefined, nowMs: number): boolean {
  if (!iso) return false;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms > nowMs;
}

export function mapPlanTierToTelegram(tier: PlanTier, active: boolean): { tier: 'STANDARD' | 'PRO'; active: boolean } {
  if (!active || tier === 'FREE' || tier === 'STARTER') {
    return { tier: 'STANDARD', active: false };
  }
  if (tier === 'ELITE') return { tier: 'PRO', active: true };
  return { tier: 'STANDARD', active: true };
}

export function computeTelegramSyncStatus(
  sub: SubscriptionRow,
  tgClients: Array<{ chatId: string; tier: 'STANDARD' | 'PRO'; active: boolean }>,
  nowMs = Date.now()
): 'UNLINKED' | 'NOT_FOUND' | 'SYNCED' | 'MISMATCH' {
  if (!sub.telegramChatId) return 'UNLINKED';
  const found = tgClients.find((c) => c.chatId === sub.telegramChatId);
  if (!found) return 'NOT_FOUND';
  const isEntitled =
    (sub.status === 'ACTIVE' || sub.status === 'TRIALING' || sub.status === 'CANCELED') &&
    (!sub.currentPeriodEnd || isFutureIso(sub.currentPeriodEnd, nowMs));
  const expected = mapPlanTierToTelegram(sub.tier, isEntitled);
  if (expected.active === false && found.active === false) return 'SYNCED';
  return expected.active === found.active && expected.tier === found.tier ? 'SYNCED' : 'MISMATCH';
}

export function syncClientToTelegramBot(sub: SubscriptionRow, nowMs = Date.now()): { ok: boolean; message: string } {
  if (!sub.telegramChatId) return { ok: false, message: 'No Telegram Chat ID linked to this client.' };
  const isEntitled =
    (sub.status === 'ACTIVE' || sub.status === 'TRIALING' || sub.status === 'CANCELED') &&
    (!sub.currentPeriodEnd || isFutureIso(sub.currentPeriodEnd, nowMs));
  const target = mapPlanTierToTelegram(sub.tier, isEntitled);
  const updated = telegramBotService.updateClientSubscription(sub.telegramChatId, {
    tier: target.tier,
    active: target.active,
  });
  if (!updated) {
    return { ok: false, message: `Telegram chat ${sub.telegramChatId} not found in bot client registry.` };
  }
  return {
    ok: true,
    message: `Synced Telegram chat ${sub.telegramChatId} → ${target.active ? `${target.tier} (ACTIVE)` : 'PAUSED'}.`,
  };
}

export function buildRenewalReminderText(sub: SubscriptionRow): string {
  const def = PLAN_DEFINITIONS[sub.tier];
  const price = getPlanPriceBreakdown(sub.tier, sub.billingCycle);
  const endDate = sub.currentPeriodEnd ? sub.currentPeriodEnd.slice(0, 10) : 'soon';
  const name = sub.displayName || sub.email.split('@')[0] || 'there';
  return `Hi ${name}, your VectorEdge ${def.name} (${sub.billingCycle.toLowerCase()}) plan is scheduled for renewal on ${endDate}. Renewal amount: ${formatInrPrice(price.baseInr)} + 18% GST = ${formatInrPrice(price.totalInr)}. Reply here or complete payment via UPI to continue uninterrupted access to Edge Desk, Theta Desk & No-Code Lab.`;
}

export function getSaaSDashboardAnalytics(opts: {
  months?: number;
  db?: DatabaseSync;
  nowMs?: number;
} = {}) {
  const db = opts.db ?? getSubscriptionDb();
  const nowMs = opts.nowMs ?? Date.now();
  const months = opts.months === 12 ? 12 : 6;
  const subs = listAllSubscriptions(db);
  const payments = listPaymentLedger(db, { limit: 1000 });
  const audits = listRecentAuditLogs(db, 300);
  const { istDate: todayIst } = getIstDateAndHour(nowMs);
  const currentMonthPrefix = todayIst.slice(0, 7);

  let activePaidCount = 0;
  let trialingCount = 0;
  let churned30dCount = 0;
  let expiringSoon7dCount = 0;
  let forecast30dInr = 0;
  let forecast90dInr = 0;
  let estimatedMrrInr = 0;
  let monthlyCycleCount = 0;
  let annualCycleCount = 0;
  let activeUsers7dCount = 0;

  const tierMap: Record<PlanTier, { count: number; mrrInr: number }> = {
    FREE: { count: 0, mrrInr: 0 },
    STARTER: { count: 0, mrrInr: 0 },
    PRO: { count: 0, mrrInr: 0 },
    ELITE: { count: 0, mrrInr: 0 },
  };
  const providerCounts: Record<string, number> = {};
  const renewalsDue: Array<{
    uid: string;
    email: string;
    displayName: string;
    tier: PlanTier;
    billingCycle: string;
    status: string;
    currentPeriodEnd: string | null;
    daysLeft: number;
    renewalTotalWithGstInr: number;
    reminderText: string;
  }> = [];

  for (const s of subs) {
    if (s.lastSeenAt && nowMs - Date.parse(s.lastSeenAt) <= 7 * 86_400_000) activeUsers7dCount += 1;
    providerCounts[s.provider] = (providerCounts[s.provider] ?? 0) + 1;

    const endMs = s.currentPeriodEnd ? Date.parse(s.currentPeriodEnd) : null;
    const isPaidActive =
      s.tier !== 'FREE' &&
      (s.status === 'ACTIVE' || s.status === 'CANCELED') &&
      (!endMs || endMs > nowMs);
    const isTrialActive =
      s.status === 'TRIALING' &&
      isFutureIso(s.trialEndsAt ?? s.currentPeriodEnd, nowMs);

    if (isPaidActive) {
      const def = PLAN_DEFINITIONS[s.tier];
      const mrr = s.billingCycle === 'ANNUAL' ? Math.round(def.annualInr / 12) : def.monthlyInr;
      estimatedMrrInr += mrr;
      activePaidCount += 1;
      tierMap[s.tier].count += 1;
      tierMap[s.tier].mrrInr += mrr;
      if (s.billingCycle === 'ANNUAL') annualCycleCount += 1;
      else monthlyCycleCount += 1;

      if (endMs) {
        const daysLeft = Math.ceil((endMs - nowMs) / 86_400_000);
        const renewPrice = getPlanPriceBreakdown(s.tier, s.billingCycle);
        if (daysLeft <= 30 && daysLeft >= 0) forecast30dInr += renewPrice.baseInr;
        if (daysLeft <= 90 && daysLeft >= 0) forecast90dInr += renewPrice.baseInr;
        if (daysLeft <= 7 && daysLeft >= 0) {
          expiringSoon7dCount += 1;
          renewalsDue.push({
            uid: s.uid,
            email: s.email,
            displayName: s.displayName,
            tier: s.tier,
            billingCycle: s.billingCycle,
            status: s.status,
            currentPeriodEnd: s.currentPeriodEnd,
            daysLeft,
            renewalTotalWithGstInr: renewPrice.totalInr,
            reminderText: buildRenewalReminderText(s),
          });
        }
      }
    } else if (isTrialActive) {
      trialingCount += 1;
      tierMap[s.tier].count += 1;
    } else {
      tierMap.FREE.count += 1;
      if (s.tier !== 'FREE' && endMs && nowMs - endMs <= 14 * 86_400_000) {
        const renewPrice = getPlanPriceBreakdown(s.tier, s.billingCycle);
        renewalsDue.push({
          uid: s.uid,
          email: s.email,
          displayName: s.displayName,
          tier: s.tier,
          billingCycle: s.billingCycle,
          status: 'EXPIRED',
          currentPeriodEnd: s.currentPeriodEnd,
          daysLeft: Math.ceil((endMs - nowMs) / 86_400_000),
          renewalTotalWithGstInr: renewPrice.totalInr,
          reminderText: buildRenewalReminderText(s),
        });
      }
      if (s.tier !== 'FREE' && endMs && nowMs - endMs <= 30 * 86_400_000) {
        churned30dCount += 1;
      }
    }
  }
  renewalsDue.sort((a, b) => a.daysLeft - b.daysLeft);

  // Payment Ledger aggregation & monthly series
  const monthBuckets = new Map<string, { month: string; baseInr: number; gstInr: number; totalInr: number; refundsInr: number; paymentCount: number }>();
  for (let i = months - 1; i >= 0; i -= 1) {
    const dt = new Date(nowMs);
    dt.setUTCDate(1);
    dt.setUTCMonth(dt.getUTCMonth() - i);
    const key = dt.toISOString().slice(0, 7);
    monthBuckets.set(key, { month: key, baseInr: 0, gstInr: 0, totalInr: 0, refundsInr: 0, paymentCount: 0 });
  }

  let collectedThisMonthBaseInr = 0;
  let collectedThisMonthGstInr = 0;
  let collectedThisMonthTotalInr = 0;
  let refundsThisMonthInr = 0;

  for (const p of payments) {
    const mk = p.paidAt.slice(0, 7);
    const bucket = monthBuckets.get(mk);
    if (p.status === 'PAID') {
      if (bucket) {
        bucket.baseInr += p.baseInr;
        bucket.gstInr += p.gstInr;
        bucket.totalInr += p.totalInr;
        bucket.paymentCount += 1;
      }
      if (mk === currentMonthPrefix) {
        collectedThisMonthBaseInr += p.baseInr;
        collectedThisMonthGstInr += p.gstInr;
        collectedThisMonthTotalInr += p.totalInr;
      }
    } else if (p.status === 'REFUNDED') {
      if (bucket) bucket.refundsInr += Math.abs(p.totalInr);
      if (mk === currentMonthPrefix) refundsThisMonthInr += Math.abs(p.totalInr);
    }
  }

  // MRR Waterfall from recent 30d audit logs
  const iso30 = new Date(nowMs - 30 * 86_400_000).toISOString();
  let newMrr = 0;
  let expansionMrr = 0;
  let contractionMrr = 0;
  for (const a of audits) {
    if (a.createdAt < iso30 || a.action !== 'GRANT_TIER') continue;
    const oldMrr = a.oldTier && a.oldTier in PLAN_DEFINITIONS ? PLAN_DEFINITIONS[a.oldTier as PlanTier].monthlyInr : 0;
    const newMrrVal = a.newTier && a.newTier in PLAN_DEFINITIONS ? PLAN_DEFINITIONS[a.newTier as PlanTier].monthlyInr : 0;
    const diff = newMrrVal - oldMrr;
    if (oldMrr === 0 && newMrrVal > 0 && !(a.reason || '').toLowerCase().includes('promo')) newMrr += newMrrVal;
    else if (diff > 0 && oldMrr > 0) expansionMrr += diff;
    else if (diff < 0) contractionMrr += Math.abs(diff);
  }

  // Trial -> Paid conversion
  const trialUsers = new Set(subs.filter((s) => s.provider === 'PROMO' || s.status === 'TRIALING').map((s) => s.uid));
  const convertedTrialUsers = new Set(payments.filter((p) => p.status === 'PAID' && trialUsers.has(p.uid)).map((p) => p.uid));
  const trialConversionPct =
    trialUsers.size > 0 ? Math.round((convertedTrialUsers.size / trialUsers.size) * 1000) / 10 : 0;

  // Daily AI & backtest usage (last 14d)
  const { istDate: since14 } = getIstDateAndHour(nowMs - 14 * 86_400_000);
  const dailyUsageSeries = listDailyUsageTotals(db, since14);

  return {
    kpis: {
      estimatedMrrInr,
      estimatedArrInr: estimatedMrrInr * 12,
      arpuInr: activePaidCount > 0 ? Math.round(estimatedMrrInr / activePaidCount) : 0,
      activePaidCount,
      trialingCount,
      totalSubscribers: subs.length,
      trialConversionPct,
      churned30dCount,
      expiringSoon7dCount,
      activeUsers7dCount,
      collectedThisMonthBaseInr,
      collectedThisMonthGstInr,
      collectedThisMonthTotalInr,
      refundsThisMonthInr,
      forecast30dInr,
      forecast90dInr,
    },
    mrrWaterfall: {
      newMrr,
      expansionMrr,
      contractionMrr,
      netNewMrr: newMrr + expansionMrr - contractionMrr,
    },
    monthlyRevenueSeries: Array.from(monthBuckets.values()),
    tierMix: PLAN_ORDER.map((t) => ({
      tier: t,
      count: tierMap[t].count,
      mrrInr: tierMap[t].mrrInr,
      sharePct: estimatedMrrInr > 0 ? Math.round((tierMap[t].mrrInr / estimatedMrrInr) * 1000) / 10 : 0,
    })),
    billingCycleSplit: { monthly: monthlyCycleCount, annual: annualCycleCount },
    providerSplit: Object.entries(providerCounts).map(([provider, count]) => ({ provider, count })),
    dailyUsageSeries,
    renewalsDue: renewalsDue.slice(0, 25),
    promos: listPromoCodes(db),
  };
}

export function enrichSubscribersWithCrm(db?: DatabaseSync, nowMs = Date.now()) {
  const store = db ?? getSubscriptionDb();
  const subs = listAllSubscriptions(store);
  const devices = new Map(listActiveDevices(store).map((d) => [d.uid, d]));
  const tgClients = telegramBotService.getStatusSnapshot().config.clients;
  const { istDate: todayIst } = getIstDateAndHour(nowMs);
  const usageRows = store
    .prepare(
      `SELECT uid,
              SUM(CASE WHEN metric = 'ai_query' THEN count ELSE 0 END) AS ai_q,
              SUM(CASE WHEN metric = 'backtest' THEN count ELSE 0 END) AS bt
       FROM daily_usage_counters WHERE ist_date = ? GROUP BY uid`
    )
    .all(todayIst) as Array<{ uid: string; ai_q: number; bt: number }>;
  const usageByUid = new Map(usageRows.map((u) => [u.uid, { ai: Number(u.ai_q), bt: Number(u.bt) }]));

  return subs.map((s) => {
    const dev = devices.get(s.uid) ?? null;
    const u = usageByUid.get(s.uid) ?? { ai: 0, bt: 0 };
    return {
      ...s,
      telegramSyncStatus: computeTelegramSyncStatus(s, tgClients, nowMs),
      aiQueriesToday: u.ai,
      backtestsToday: u.bt,
      boundDevice: dev
        ? {
            os: dev.os || 'Unknown',
            browser: dev.browser || 'Other',
            city: dev.city || 'Unknown',
            switches24h: dev.switches24h,
            lastSeenAt: dev.lastSeenAt,
          }
        : null,
    };
  });
}

export function buildFounderDailyDigestText(db?: DatabaseSync): string {
  const store = db ?? getSubscriptionDb();
  const rev = getSaaSDashboardAnalytics({ months: 6, db: store });
  const usage = getUsageAudienceAnalytics({ days: 1, excludeOwner: true, db: store });
  const insights = getGrowthAndHealthInsights({ excludeOwner: true, db: store });
  const lines = [
    `<b>VectorEdge Founder Digest</b>`,
    `MRR (excl. GST): <b>${formatInrPrice(rev.kpis.estimatedMrrInr)}</b> · Paid: <b>${rev.kpis.activePaidCount}</b> · Trials: <b>${rev.kpis.trialingCount}</b>`,
    `Collected (Month): <b>${formatInrPrice(rev.kpis.collectedThisMonthBaseInr)}</b> + GST ${formatInrPrice(rev.kpis.collectedThisMonthGstInr)}`,
    `DAU: <b>${insights.stickiness.dau}</b> · WAU: <b>${insights.stickiness.wau}</b> · Online Now: <b>${usage.pulse.onlineNow}</b>`,
    `Top Section: <b>${usage.pulse.topSection || '—'}</b> · Top Ticker: <b>${insights.topTickers[0]?.label || '—'}</b>`,
    `Renewals ≤7d: <b>${rev.kpis.expiringSoon7dCount}</b> · At-Risk Paid: <b>${insights.atRiskAccounts.length}</b> · Hot Leads: <b>${insights.hotUpgradeLeads.length}</b>`,
    `Client JS Errors (30d): <b>${insights.errors.reduce((s, e) => s + e.occurrences, 0)}</b>`,
  ];
  return lines.join('\n');
}
