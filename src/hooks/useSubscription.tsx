import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  canAccessSection as checkSectionAccess,
  getRequiredTierForSection,
  hasTierAtLeast,
  type BillingCycle,
  type PlanTier,
  type SubscriptionStatus,
} from '../../shared/subscriptionPlans';
import type { NavSectionId } from '../types/market';
import { authFetch } from '../lib/authFetch';

export interface SubscriptionUsage {
  istDate: string;
  aiQueriesUsed: number;
  aiQueriesLimit: number;
  backtestsUsed: number;
  backtestsLimit: number;
}

interface SubscriptionContextValue {
  tier: PlanTier;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  isOwner: boolean;
  currentPeriodEnd: string | null;
  usage: SubscriptionUsage;
  loading: boolean;
  hasTier: (minTier: PlanTier) => boolean;
  canAccessSection: (section: NavSectionId) => boolean;
  getRequiredTier: (section: NavSectionId) => PlanTier;
  pricingOpen: boolean;
  pricingHighlightTier: PlanTier | null;
  openPricingModal: (highlightTier?: PlanTier) => void;
  closePricingModal: () => void;
  refreshSubscription: () => Promise<void>;
}

const DEFAULT_USAGE: SubscriptionUsage = {
  istDate: '',
  aiQueriesUsed: 0,
  aiQueriesLimit: 0,
  backtestsUsed: 0,
  backtestsLimit: 0,
};

const SubscriptionContext = createContext<SubscriptionContextValue | null>(null);

export const SubscriptionProvider: React.FC<{
  user: User | null;
  isOwner: boolean;
  children: React.ReactNode;
}> = ({ user, isOwner, children }) => {
  const [tier, setTier] = useState<PlanTier>(isOwner ? 'ELITE' : 'FREE');
  const [status, setStatus] = useState<SubscriptionStatus>('ACTIVE');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('ANNUAL');
  const [currentPeriodEnd, setCurrentPeriodEnd] = useState<string | null>(null);
  const [usage, setUsage] = useState<SubscriptionUsage>(DEFAULT_USAGE);
  const [loading, setLoading] = useState(false);

  const [pricingOpen, setPricingOpen] = useState(false);
  const [pricingHighlightTier, setPricingHighlightTier] = useState<PlanTier | null>(null);

  const refreshSubscription = useCallback(async () => {
    if (isOwner) {
      setTier('ELITE');
      setStatus('ACTIVE');
      setBillingCycle('ANNUAL');
      setCurrentPeriodEnd(null);
      setUsage({ istDate: '', aiQueriesUsed: 0, aiQueriesLimit: -1, backtestsUsed: 0, backtestsLimit: -1 });
      return;
    }
    if (!user) {
      setTier('FREE');
      setStatus('ACTIVE');
      setCurrentPeriodEnd(null);
      setUsage(DEFAULT_USAGE);
      return;
    }
    setLoading(true);
    try {
      const res = await authFetch('/api/billing/me');
      if (!res.ok) return;
      const json = (await res.json()) as {
        ok?: boolean;
        entitlement?: {
          tier: PlanTier;
          status: SubscriptionStatus;
          billingCycle: BillingCycle;
          currentPeriodEnd: string | null;
          usage: SubscriptionUsage;
        };
      };
      if (json.ok && json.entitlement) {
        setTier(json.entitlement.tier);
        setStatus(json.entitlement.status);
        setBillingCycle(json.entitlement.billingCycle);
        setCurrentPeriodEnd(json.entitlement.currentPeriodEnd);
        setUsage(json.entitlement.usage);
      }
    } catch {
      // keep existing state cleanly
    } finally {
      setLoading(false);
    }
  }, [user, isOwner]);

  useEffect(() => {
    void refreshSubscription();
  }, [refreshSubscription]);

  const openPricingModal = useCallback((highlightTier?: PlanTier) => {
    setPricingHighlightTier(highlightTier ?? null);
    setPricingOpen(true);
  }, []);

  const closePricingModal = useCallback(() => {
    setPricingOpen(false);
  }, []);

  const value = useMemo<SubscriptionContextValue>(
    () => ({
      tier: isOwner ? 'ELITE' : tier,
      status,
      billingCycle,
      isOwner,
      currentPeriodEnd,
      usage,
      loading,
      hasTier: (minTier) => (isOwner ? true : hasTierAtLeast(tier, minTier)),
      canAccessSection: (section) => checkSectionAccess(tier, section, isOwner),
      getRequiredTier: (section) => getRequiredTierForSection(section),
      pricingOpen,
      pricingHighlightTier,
      openPricingModal,
      closePricingModal,
      refreshSubscription,
    }),
    [
      tier,
      status,
      billingCycle,
      isOwner,
      currentPeriodEnd,
      usage,
      loading,
      pricingOpen,
      pricingHighlightTier,
      openPricingModal,
      closePricingModal,
      refreshSubscription,
    ]
  );

  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>;
};

export function useSubscription(): SubscriptionContextValue {
  const ctx = useContext(SubscriptionContext);
  if (!ctx) {
    throw new Error('useSubscription must be used inside <SubscriptionProvider>');
  }
  return ctx;
}
