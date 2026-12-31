import type { NavSectionId } from '../src/types/market.ts';

export type PlanTier = 'FREE' | 'STARTER' | 'PRO' | 'ELITE';
export type BillingCycle = 'MONTHLY' | 'ANNUAL';
export type SubscriptionStatus =
  | 'ACTIVE'
  | 'TRIALING'
  | 'PAST_DUE'
  | 'CANCELED'
  | 'EXPIRED';

export type SubscriptionProvider = 'MANUAL' | 'PROMO' | 'RAZORPAY' | 'OWNER';

export const GST_RATE = 0.18;
export const PLAN_ORDER: readonly PlanTier[] = ['FREE', 'STARTER', 'PRO', 'ELITE'];

export interface PlanQuotas {
  /** -1 means unlimited (subject to fair-use rate limit). */
  aiQueriesPerDay: number;
  maxSavedScans: number;
  maxWatchlists: number;
  /** -1 means unlimited. */
  maxBacktestsPerDay: number;
}

export interface PlanFeatures {
  csvExport: boolean;
  noCodeAllPresets: boolean;
  noCodeSaveScans: boolean;
  noCodePushWatchlist: boolean;
  noCodeBacktest: boolean;
  noCodeAutoRefresh: boolean;
  noCodeTelegramPush: boolean;
  edgeDeskAccess: boolean;
  thetaDeskAccess: boolean;
  commoditiesAccess: boolean;
  autoPilotAccess: boolean;
  telegramTier: 'NONE' | 'STANDARD' | 'PRO';
}

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  tagline: string;
  badge?: string;
  highlighted?: boolean;
  /** Base INR prices, EXCLUSIVE of 18% GST. */
  monthlyInr: number;
  annualInr: number;
  quotas: PlanQuotas;
  features: PlanFeatures;
  highlights: string[];
  ctaLabel: string;
}

export const PLAN_DEFINITIONS: Record<PlanTier, PlanDefinition> = {
  FREE: {
    id: 'FREE',
    name: 'Free',
    tagline: 'Explore market pulse, earnings & basic screening',
    monthlyInr: 0,
    annualInr: 0,
    quotas: {
      aiQueriesPerDay: 0,
      maxSavedScans: 0,
      maxWatchlists: 1,
      maxBacktestsPerDay: 0,
    },
    features: {
      csvExport: false,
      noCodeAllPresets: false,
      noCodeSaveScans: false,
      noCodePushWatchlist: false,
      noCodeBacktest: false,
      noCodeAutoRefresh: false,
      noCodeTelegramPush: false,
      edgeDeskAccess: false,
      thetaDeskAccess: false,
      commoditiesAccess: false,
      autoPilotAccess: false,
      telegramTier: 'NONE',
    },
    highlights: [
      'Market Overview, News Wire & Earnings Calendar',
      'Basic Stock Screener preview',
      '2 No-Code Lab starter presets',
      '1 Supercharts watchlist',
      '0-quota local Desk Copilot commands',
    ],
    ctaLabel: 'Start Free',
  },
  STARTER: {
    id: 'STARTER',
    name: 'Starter',
    tagline: 'For active cash & swing traders',
    badge: 'Swing & Cash',
    monthlyInr: 1500,
    annualInr: 12000,
    quotas: {
      aiQueriesPerDay: 20,
      maxSavedScans: 15,
      maxWatchlists: 5,
      maxBacktestsPerDay: 0,
    },
    features: {
      csvExport: true,
      noCodeAllPresets: true,
      noCodeSaveScans: true,
      noCodePushWatchlist: true,
      noCodeBacktest: false,
      noCodeAutoRefresh: false,
      noCodeTelegramPush: false,
      edgeDeskAccess: false,
      thetaDeskAccess: false,
      commoditiesAccess: false,
      autoPilotAccess: false,
      telegramTier: 'NONE',
    },
    highlights: [
      'Everything in Free',
      'Full Stock Screener + CSV export',
      'No-Code Lab: all 21 presets, Range/NOT filters & Save',
      'Push any screen directly to Charts Watchlist',
      'Intraday Technicals, RRG Sectors & Smart Money',
      'Peer Compare, Research Notes & Doc Vault',
      '20 AI Desk Copilot queries / day',
    ],
    ctaLabel: 'Upgrade to Starter',
  },
  PRO: {
    id: 'PRO',
    name: 'Pro',
    tagline: 'Built for serious F&O traders & option sellers',
    badge: 'Most Popular',
    highlighted: true,
    monthlyInr: 4000,
    annualInr: 30000,
    quotas: {
      aiQueriesPerDay: 75,
      maxSavedScans: 100,
      maxWatchlists: 25,
      maxBacktestsPerDay: 100,
    },
    features: {
      csvExport: true,
      noCodeAllPresets: true,
      noCodeSaveScans: true,
      noCodePushWatchlist: true,
      noCodeBacktest: true,
      noCodeAutoRefresh: true,
      noCodeTelegramPush: false,
      edgeDeskAccess: true,
      thetaDeskAccess: true,
      commoditiesAccess: true,
      autoPilotAccess: false,
      telegramTier: 'STANDARD',
    },
    highlights: [
      'Everything in Starter',
      'F&O Studio (Payoffs, Option Chain & Strategy Builder)',
      'Edge Desk: Dual Options + Near-Month Futures & Quant Journal',
      'Theta Desk: Broker-First IV, VRP & Calm Zone scores',
      'Commodities & MCX F&O parity desk',
      'No-Code Backtester + Auto-Refresh polling (1m/5m/15m)',
      'Portfolio & Quant Lab + Telegram STANDARD signals',
      '75 AI Desk Copilot queries / day',
    ],
    ctaLabel: 'Upgrade to Pro',
  },
  ELITE: {
    id: 'ELITE',
    name: 'Elite',
    tagline: 'Full desk power with Auto-Pilot & priority alerts',
    badge: 'Desk & Algo',
    monthlyInr: 7500,
    annualInr: 60000,
    quotas: {
      aiQueriesPerDay: -1,
      maxSavedScans: -1,
      maxWatchlists: -1,
      maxBacktestsPerDay: -1,
    },
    features: {
      csvExport: true,
      noCodeAllPresets: true,
      noCodeSaveScans: true,
      noCodePushWatchlist: true,
      noCodeBacktest: true,
      noCodeAutoRefresh: true,
      noCodeTelegramPush: true,
      edgeDeskAccess: true,
      thetaDeskAccess: true,
      commoditiesAccess: true,
      autoPilotAccess: true,
      telegramTier: 'PRO',
    },
    highlights: [
      'Everything in Pro',
      'Auto-Pilot & Alerts Control Room (paper & live guards)',
      'Telegram PRO signals & real-time entry/T1/T2/T3/SL alerts',
      '1-click No-Code scan pushes to Telegram',
      'Unlimited saved scans, watchlists & backtests',
      'Unlimited AI Desk Copilot (fair-use rate limited)',
    ],
    ctaLabel: 'Upgrade to Elite',
  },
};

/**
 * Minimum plan tier required to access each workspace section.
 * Owner-only studio sections are still gated strictly by `isOwner` in addition to ELITE.
 */
export const SECTION_REQUIRED_TIER: Record<NavSectionId, PlanTier> = {
  briefing: 'FREE',
  'gift-nifty': 'FREE',
  'premarket-shocks': 'FREE',
  'news-ai': 'FREE',
  calendars: 'FREE',
  screener: 'FREE',
  'no-code-lab': 'FREE',
  charts: 'FREE',
  tutorials: 'FREE',
  technicals: 'STARTER',
  sectors: 'STARTER',
  compare: 'STARTER',
  studio: 'STARTER',
  'doc-vault': 'STARTER',
  flows: 'STARTER',
  'mutual-funds': 'STARTER',
  'reg30-disclosures': 'STARTER',
  'options-opstra': 'PRO',
  'edge-desk': 'PRO',
  'theta-desk': 'PRO',
  commodities: 'PRO',
  portfolio: 'PRO',
  'data-explorer': 'FREE',
  autopilot: 'ELITE',
  'social-studio': 'ELITE',
  'archive-vault': 'ELITE',
  subscriptions: 'ELITE',
};

export function hasTierAtLeast(current: PlanTier, required: PlanTier): boolean {
  return PLAN_ORDER.indexOf(current) >= PLAN_ORDER.indexOf(required);
}

export function getRequiredTierForSection(section: NavSectionId): PlanTier {
  return SECTION_REQUIRED_TIER[section] ?? 'FREE';
}

export function canAccessSection(
  current: PlanTier,
  section: NavSectionId,
  isOwner: boolean
): boolean {
  if (isOwner) return true;
  if (section === 'social-studio' || section === 'archive-vault' || section === 'subscriptions') return false;
  return hasTierAtLeast(current, getRequiredTierForSection(section));
}

export function getPlanPriceBreakdown(tier: PlanTier, cycle: BillingCycle): {
  baseInr: number;
  gstInr: number;
  totalInr: number;
  effectiveMonthlyBaseInr: number;
  annualSavingsPct: number;
} {
  const def = PLAN_DEFINITIONS[tier];
  const baseInr = cycle === 'ANNUAL' ? def.annualInr : def.monthlyInr;
  const gstInr = Math.round(baseInr * GST_RATE);
  const totalInr = baseInr + gstInr;
  const effectiveMonthlyBaseInr =
    cycle === 'ANNUAL' ? Math.round(def.annualInr / 12) : def.monthlyInr;
  const fullYearMonthly = def.monthlyInr * 12;
  const annualSavingsPct =
    fullYearMonthly > 0 ? Math.round(((fullYearMonthly - def.annualInr) / fullYearMonthly) * 100) : 0;
  return { baseInr, gstInr, totalInr, effectiveMonthlyBaseInr, annualSavingsPct };
}

export function formatInrPrice(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}
