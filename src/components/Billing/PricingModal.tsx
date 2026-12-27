import React, { useEffect, useState } from 'react';
import { Check, Crown, Sparkles, Tag, X } from 'lucide-react';
import {
  PLAN_DEFINITIONS,
  PLAN_ORDER,
  formatInrPrice,
  getPlanPriceBreakdown,
  type BillingCycle,
  type PlanTier,
} from '../../../shared/subscriptionPlans';
import { authFetch } from '../../lib/authFetch';
import { useSubscription } from '../../hooks/useSubscription';
import { trackClientEvent } from '../../hooks/useClientTracker';
import { LegalModal, type LegalDocTab } from '../Legal/LegalModal';

interface PricingModalProps {
  onRequireSignIn?: () => void;
  isSignedIn: boolean;
}

export const PricingModal: React.FC<PricingModalProps> = ({ onRequireSignIn, isSignedIn }) => {
  const {
    tier: currentTier,
    isOwner,
    pricingOpen,
    pricingHighlightTier,
    closePricingModal,
    refreshSubscription,
  } = useSubscription();

  const [cycle, setCycle] = useState<BillingCycle>('ANNUAL');
  const [promoCode, setPromoCode] = useState('');
  const [busyTier, setBusyTier] = useState<PlanTier | null>(null);
  const [promoBusy, setPromoBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [legalTab, setLegalTab] = useState<LegalDocTab | null>(null);

  useEffect(() => {
    if (!pricingOpen) return;
    setNotice(null);
    trackClientEvent('PRICING_VIEW', 'pricing', { highlightTier: pricingHighlightTier ?? 'NONE' });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !legalTab) closePricingModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pricingOpen, legalTab, closePricingModal]);

  if (!pricingOpen) return null;

  const handleSelectPlan = async (targetTier: PlanTier) => {
    if (targetTier === 'FREE') {
      closePricingModal();
      return;
    }
    if (!isSignedIn) {
      onRequireSignIn?.();
      setNotice({ ok: false, text: 'Please sign in with Google first to upgrade your plan.' });
      return;
    }
    setBusyTier(targetTier);
    setNotice(null);
    trackClientEvent('CHECKOUT_CLICK', 'pricing', { tier: targetTier, cycle });
    try {
      const res = await authFetch('/api/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ tier: targetTier, cycle }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        mode?: 'MANUAL' | 'RAZORPAY';
        url?: string;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      if (json.mode === 'RAZORPAY' && json.url) {
        window.open(json.url, '_blank', 'noopener,noreferrer');
        setNotice({ ok: true, text: 'Opened secure Razorpay checkout link in a new tab.' });
      } else {
        setNotice({ ok: true, text: json.message || 'Request noted — contact support to activate.' });
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Checkout failed.' });
    } finally {
      setBusyTier(null);
    }
  };

  const handleRedeemPromo = async () => {
    if (!promoCode.trim()) return;
    if (!isSignedIn) {
      onRequireSignIn?.();
      setNotice({ ok: false, text: 'Sign in with Google first to redeem a promo code.' });
      return;
    }
    setPromoBusy(true);
    setNotice(null);
    try {
      const res = await authFetch('/api/billing/redeem-promo', {
        method: 'POST',
        body: JSON.stringify({ code: promoCode.trim() }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not redeem code.');
      setPromoCode('');
      setNotice({ ok: true, text: json.message || 'Promo redeemed!' });
      await refreshSubscription();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Promo redemption failed.' });
    } finally {
      setPromoBusy(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-[110] flex items-center justify-center p-3 sm:p-5 bg-black/65 backdrop-blur-xs"
        onClick={closePricingModal}
        role="dialog"
        aria-modal="true"
        aria-label="VectorEdge Subscription Plans"
      >
        <div
          className="w-full max-w-6xl max-h-[92vh] flex flex-col rounded-2xl border border-nv-border bg-nv-canvas text-nv-ink shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-nv-border bg-nv-surface">
            <div className="flex items-center gap-2.5">
              <Crown className="w-5 h-5 text-nv-accent" />
              <div>
                <h2 className="text-base font-bold leading-tight">
                  VectorEdge Plans &amp; Pricing
                </h2>
                <p className="text-[11px] text-nv-ink-muted">
                  All prices shown in INR, <strong>exclusive of 18% GST</strong>. Replace 4 separate tools in one desk.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="inline-flex rounded-full border border-nv-border bg-nv-canvas p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setCycle('MONTHLY')}
                  className={`px-3 py-1 rounded-full font-semibold cursor-pointer transition-colors ${
                    cycle === 'MONTHLY' ? 'bg-nv-primary text-nv-on-primary' : 'text-nv-ink-muted'
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setCycle('ANNUAL')}
                  className={`px-3 py-1 rounded-full font-semibold cursor-pointer transition-colors ${
                    cycle === 'ANNUAL' ? 'bg-nv-primary text-nv-on-primary' : 'text-nv-ink-muted'
                  }`}
                >
                  Annual · Save up to 38%
                </button>
              </div>
              <button
                type="button"
                onClick={closePricingModal}
                aria-label="Close pricing modal"
                className="p-1.5 rounded-lg text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {notice && (
              <div
                className={`px-3.5 py-2 rounded-lg text-xs border ${
                  notice.ok
                    ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/35 text-rose-700 dark:text-rose-300'
                }`}
              >
                {notice.text}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {PLAN_ORDER.map((id) => {
                const def = PLAN_DEFINITIONS[id];
                const breakdown = getPlanPriceBreakdown(id, cycle);
                const isCurrent = currentTier === id && !isOwner;
                const isEmphasized = pricingHighlightTier ? pricingHighlightTier === id : Boolean(def.highlighted);

                return (
                  <div
                    key={id}
                    className={`rounded-xl border p-4 flex flex-col justify-between gap-4 bg-nv-surface transition-all ${
                      isEmphasized
                        ? 'border-nv-accent ring-1 ring-nv-accent/40 shadow-lg'
                        : 'border-nv-border'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold">{def.name}</span>
                        {def.badge && (
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                              isEmphasized
                                ? 'bg-nv-accent text-white'
                                : 'bg-nv-canvas border border-nv-border text-nv-ink-muted'
                            }`}
                          >
                            {def.badge}
                          </span>
                        )}
                      </div>

                      <p className="text-[11.5px] text-nv-ink-muted leading-snug min-h-[30px]">
                        {def.tagline}
                      </p>

                      <div>
                        <div className="flex items-baseline gap-1">
                          <span className="text-2xl font-extrabold font-mono">
                            {formatInrPrice(breakdown.effectiveMonthlyBaseInr)}
                          </span>
                          <span className="text-[11px] text-nv-ink-muted">/mo</span>
                        </div>
                        {id === 'FREE' ? (
                          <div className="text-[10.5px] text-nv-ink-muted mt-0.5">Free forever</div>
                        ) : (
                          <div className="text-[10.5px] text-nv-ink-muted mt-0.5 font-mono">
                            {cycle === 'ANNUAL'
                              ? `${formatInrPrice(breakdown.baseInr)}/yr`
                              : `${formatInrPrice(breakdown.baseInr)}/mo`}{' '}
                            + 18% GST ({formatInrPrice(breakdown.totalInr)} total)
                          </div>
                        )}
                      </div>

                      <ul className="space-y-1.5 text-[11.5px] text-nv-ink-2 pt-2 border-t border-nv-border/60">
                        {def.highlights.map((h) => (
                          <li key={h} className="flex items-start gap-1.5">
                            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                            <span>{h}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      disabled={isCurrent || busyTier === id || isOwner}
                      onClick={() => void handleSelectPlan(id)}
                      className={`w-full h-9 rounded-lg text-xs font-bold cursor-pointer transition-opacity disabled:opacity-55 disabled:cursor-default ${
                        isCurrent || isOwner
                          ? 'border border-nv-border bg-nv-canvas text-nv-ink-muted'
                          : isEmphasized
                          ? 'bg-nv-accent text-white hover:opacity-90'
                          : 'bg-nv-primary text-nv-on-primary hover:opacity-90'
                      }`}
                    >
                      {isOwner
                        ? 'Owner Access (Elite)'
                        : isCurrent
                        ? 'Current Plan'
                        : busyTier === id
                        ? 'Preparing...'
                        : def.ctaLabel}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Promo code bar */}
            <div className="rounded-xl border border-nv-border bg-nv-surface px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-nv-ink-muted">
                <Tag className="w-3.5 h-3.5 text-nv-accent" />
                <span>Have a promo or trial code? (Try <strong className="font-mono text-nv-ink">TRIAL7</strong>)</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                  onKeyDown={(e) => e.key === 'Enter' && void handleRedeemPromo()}
                  placeholder="ENTER CODE"
                  className="h-7 px-2.5 rounded border border-nv-border bg-nv-canvas text-xs font-mono uppercase w-36"
                />
                <button
                  type="button"
                  disabled={promoBusy || !promoCode.trim()}
                  onClick={() => void handleRedeemPromo()}
                  className="inline-flex items-center gap-1 h-7 px-3 rounded bg-nv-accent/15 border border-nv-accent/40 text-nv-accent font-bold cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3 h-3" />
                  {promoBusy ? 'Applying...' : 'Apply'}
                </button>
              </div>
            </div>
          </div>

          {/* Footer with legal links */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 border-t border-nv-border bg-nv-surface text-[11px] text-nv-ink-muted">
            <span>All paid plans exclude 18% GST. Cancel anytime before renewal.</span>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => setLegalTab('terms')} className="hover:text-nv-ink underline cursor-pointer">
                Terms
              </button>
              <button type="button" onClick={() => setLegalTab('privacy')} className="hover:text-nv-ink underline cursor-pointer">
                Privacy
              </button>
              <button type="button" onClick={() => setLegalTab('refunds')} className="hover:text-nv-ink underline cursor-pointer">
                Refund Policy
              </button>
              <button type="button" onClick={() => setLegalTab('disclaimer')} className="hover:text-nv-ink underline cursor-pointer">
                Risk Disclaimer
              </button>
            </div>
          </div>
        </div>
      </div>

      <LegalModal
        open={legalTab !== null}
        initialTab={legalTab ?? 'terms'}
        onClose={() => setLegalTab(null)}
      />
    </>
  );
};
