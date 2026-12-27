import React from 'react';
import { Check, Crown, Lock } from 'lucide-react';
import {
  PLAN_DEFINITIONS,
  formatInrPrice,
  getPlanPriceBreakdown,
  type PlanTier,
} from '../../../shared/subscriptionPlans';
import { useSubscription } from '../../hooks/useSubscription';

interface UpgradeGateProps {
  requiredTier: PlanTier;
  featureName: string;
  description?: string;
}

export const UpgradeGate: React.FC<UpgradeGateProps> = ({
  requiredTier,
  featureName,
  description,
}) => {
  const { tier: currentTier, openPricingModal } = useSubscription();
  const plan = PLAN_DEFINITIONS[requiredTier];
  const annual = getPlanPriceBreakdown(requiredTier, 'ANNUAL');

  return (
    <div className="max-w-xl mx-auto my-8 rounded-2xl border border-nv-border bg-nv-surface p-6 text-center space-y-4 shadow-sm">
      <div className="mx-auto w-11 h-11 rounded-full bg-nv-accent/12 border border-nv-accent/35 flex items-center justify-center">
        <Lock className="w-5 h-5 text-nv-accent" />
      </div>

      <div className="space-y-1">
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold uppercase bg-nv-accent/12 text-nv-accent border border-nv-accent/30">
          <Crown className="w-3 h-3" />
          Requires {plan.name} Plan
        </span>
        <h2 className="text-lg font-bold text-nv-ink mt-1">{featureName}</h2>
        <p className="text-xs text-nv-ink-muted">
          {description ??
            `You're currently on the ${currentTier} plan. Upgrade to ${plan.name} (${formatInrPrice(annual.effectiveMonthlyBaseInr)}/mo billed annually, +18% GST) to unlock this workspace.`}
        </p>
      </div>

      <ul className="text-left max-w-sm mx-auto space-y-1.5 text-xs text-nv-ink-2 pt-2 border-t border-nv-border/60">
        {plan.highlights.slice(0, 4).map((h) => (
          <li key={h} className="flex items-start gap-2">
            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>{h}</span>
          </li>
        ))}
      </ul>

      <div className="flex items-center justify-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => openPricingModal(requiredTier)}
          className="inline-flex items-center gap-1.5 h-9 px-5 rounded-lg bg-nv-accent text-white text-xs font-bold cursor-pointer hover:opacity-90"
        >
          <Crown className="w-3.5 h-3.5" />
          View Plans &amp; Upgrade
        </button>
      </div>
    </div>
  );
};
