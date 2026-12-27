import React, { useEffect, useState } from 'react';
import { FileText, ShieldCheck, X } from 'lucide-react';
import { BRAND } from '../../../shared/brand';

export type LegalDocTab = 'privacy' | 'terms' | 'refunds' | 'disclaimer';

interface LegalModalProps {
  open: boolean;
  initialTab?: LegalDocTab;
  onClose: () => void;
  supportEmail?: string;
}

const LAST_UPDATED = '27 December 2026';

const TABS: Array<{ id: LegalDocTab; label: string }> = [
  { id: 'privacy', label: 'Privacy Policy' },
  { id: 'terms', label: 'Terms & Conditions' },
  { id: 'refunds', label: 'Refund & Cancellation' },
  { id: 'disclaimer', label: 'Risk Disclaimer' },
];

export const LegalModal: React.FC<LegalModalProps> = ({
  open,
  initialTab = 'privacy',
  onClose,
  supportEmail = 'support@vectoredge.in',
}) => {
  const [tab, setTab] = useState<LegalDocTab>(initialTab);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Legal Policies and Disclosures"
    >
      <div
        className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-2xl border border-[#4F4F58]/30 bg-[#FBF9F4] dark:bg-nv-surface text-[#1C1C1E] dark:text-nv-ink shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#4F4F58]/20 dark:border-nv-border">
          <div className="flex items-center gap-2.5">
            {tab === 'privacy' || tab === 'disclaimer' ? (
              <ShieldCheck className="w-4.5 h-4.5 text-[#F05C00] dark:text-nv-accent" />
            ) : (
              <FileText className="w-4.5 h-4.5 text-[#F05C00] dark:text-nv-accent" />
            )}
            <div>
              <h2 className="text-[15px] font-bold leading-tight">
                {BRAND.name} Legal &amp; Policies
              </h2>
              <p className="text-[11px] text-[#6C6964] dark:text-nv-ink-muted">
                Last updated: {LAST_UPDATED}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close legal modal"
            className="p-1.5 rounded-lg text-[#6C6964] hover:text-[#1C1C1E] hover:bg-black/5 dark:text-nv-ink-muted dark:hover:text-nv-ink dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="flex items-center gap-1 px-5 py-2 border-b border-[#4F4F58]/15 dark:border-nv-border bg-[#F8F3E7]/80 dark:bg-nv-canvas overflow-x-auto no-scrollbar">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-full text-[12px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#1C1C1E] text-[#F8F3E7] dark:bg-nv-primary dark:text-nv-on-primary'
                    : 'text-[#6C6964] hover:text-[#1C1C1E] dark:text-nv-ink-muted dark:hover:text-nv-ink'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4 text-[13px] leading-[1.65] text-[#2D2C2A] dark:text-nv-ink-2">
          {tab === 'privacy' && (
            <>
              <p className="text-[#1C1C1E] dark:text-nv-ink font-medium">
                {BRAND.name} respects your privacy and handles personal data in accordance with applicable
                Indian law, including the Digital Personal Data Protection Act, 2023 (DPDP Act).
              </p>

              <Section title="1. Information We Collect">
                <ul className="list-disc pl-5 space-y-1">
                  <li><strong>Account Data:</strong> When you sign in with Google (Firebase Auth), we receive your name, verified email address, user ID (`uid`), and profile photo URL.</li>
                  <li><strong>Workspace Preferences:</strong> Watchlists, saved Chartink-style rules, custom screens, UI theme/layout preferences, and daily usage counters (e.g., AI Copilot queries, backtest runs).</li>
                  <li><strong>Subscription &amp; Billing Metadata:</strong> Plan tier, billing cycle, renewal dates, promo codes redeemed, and payment gateway reference IDs. We do <strong>not</strong> store raw card numbers, CVVs, or UPI PINs.</li>
                  <li><strong>Optional Integrations:</strong> If you connect a Telegram chat ID or broker API credentials (Upstox, Dhan, Fyers), those keys are used solely to fetch market data, stream ticks, or deliver alerts you explicitly enable.</li>
                  <li><strong>First-Party Usage &amp; Device Analytics:</strong> To improve reliability and prevent account sharing, we collect first-party telemetry (no third-party ad trackers): sections visited, active visible time spent, feature actions, OS/browser/device type, screen size bucket, approximate city/state/country (with raw IP replaced by a SHA-256 hash), and a random browser device ID.</li>
                </ul>
              </Section>

              <Section title="2. How We Use Your Data">
                <ul className="list-disc pl-5 space-y-1">
                  <li>Authenticate your account, enforce subscription entitlements, and sync your watchlists and saved scans.</li>
                  <li>Deliver requested alerts, morning/EOD briefs, and customer support responses.</li>
                  <li>Monitor platform reliability, prevent abuse or credential sharing, and improve product performance.</li>
                </ul>
              </Section>

              <Section title="3. Third-Party Processors">
                <p>
                  We integrate with trusted infrastructure providers strictly to deliver core features:
                  <strong> Google Firebase</strong> (authentication &amp; optional cloud sync),
                  <strong> payment gateway partners</strong> (such as Razorpay, if you subscribe online),
                  <strong> Telegram Bot API</strong> (if you opt into alerts),
                  <strong> Google Gemini API</strong> (for AI Copilot queries), and
                  <strong> connected broker APIs</strong> (only if configured by you).
                </p>
              </Section>

              <Section title="4. Cookies & Local Storage">
                <p>
                  {BRAND.name} uses browser <code>localStorage</code> to remember your theme, layout density,
                  Simple/Pro view mode, watchlists, and session preferences. You can clear these anytime in
                  your browser settings.
                </p>
              </Section>

              <Section title="5. Data Retention & Your Rights (DPDP Act, 2023)">
                <p>
                  You may request access to, correction of, or deletion of your account data at any time by
                  emailing <a href={`mailto:${supportEmail}`} className="underline font-semibold text-[#F05C00] dark:text-nv-accent">{supportEmail}</a>.
                  Certain billing records may be retained as required by Indian tax and accounting laws.
                </p>
              </Section>

              <Section title="6. Security">
                <p>
                  All authenticated API calls use cryptographically verified Firebase RS256 ID tokens,
                  role-based server checks, and HTTPS in production. However, no internet transmission is
                  100% immune to risk; please keep your Google account and broker credentials secure.
                </p>
              </Section>
            </>
          )}

          {tab === 'terms' && (
            <>
              <p className="text-[#1C1C1E] dark:text-nv-ink font-medium">
                By accessing or using {BRAND.name}, you agree to be bound by these Terms &amp; Conditions.
                If you do not agree, please discontinue use of the platform.
              </p>

              <Section title="1. Eligibility & Account Responsibility">
                <p>
                  You must be at least 18 years old and legally competent to enter into a binding contract
                  under the Indian Contract Act, 1872. You are responsible for maintaining the confidentiality
                  of your login credentials and all activity conducted under your account.
                </p>
              </Section>

              <Section title="2. Nature of Service (Software & Analytics Only)">
                <p>
                  {BRAND.name} provides market analytics, stock screening, backtesting, charting, and
                  research workflow software. Nothing on {BRAND.name} constitutes investment advice,
                  research analyst recommendations, portfolio management, or a solicitation to buy or sell
                  any security or derivative contract.
                </p>
              </Section>

              <Section title="3. Subscriptions, Pricing & Billing">
                <ul className="list-disc pl-5 space-y-1">
                  <li>Paid plans (`STARTER`, `PRO`, `ELITE`) are billed in INR on a Monthly or Annual basis, inclusive or exclusive of applicable GST as displayed at checkout.</li>
                  <li>Features, usage quotas (e.g., AI Copilot queries, backtest runs), and Telegram tier entitlements depend on your active plan.</li>
                  <li>We reserve the right to update pricing or plan limits with reasonable prior notice before your next renewal cycle.</li>
                </ul>
              </Section>

              <Section title="4. Acceptable Use & Restrictions">
                <ul className="list-disc pl-5 space-y-1">
                  <li>Each subscription is for a single individual user and is limited to <strong>one (1) active device at a time</strong>. Switching devices rapidly or sharing credentials may trigger a temporary cooldown lock or suspension without refund.</li>
                  <li>Reselling signals/data feeds or running automated scraping against {BRAND.name} endpoints is strictly prohibited.</li>
                  <li>Reverse-engineering proprietary ranking formulas, bypassing tier checks, or abusing API rate limits may result in immediate suspension without refund.</li>
                </ul>
              </Section>

              <Section title="5. Broker Connections & Auto-Pilot Execution">
                <p>
                  Any broker API connection, paper trade, or live execution rule configured via Auto-Pilot
                  is strictly initiated and controlled by you. {BRAND.name} is not liable for broker
                  outages, API errors, slippage, execution delays, rejected orders, or trading losses.
                </p>
              </Section>

              <Section title="6. Intellectual Property & Availability">
                <p>
                  All software, UI designs, analytical models, and branding remain the property of{' '}
                  {BRAND.name}. While we strive for high uptime, market data feeds depend on upstream
                  exchanges and third-party APIs and are provided &ldquo;as is&rdquo; without warranty of
                  uninterrupted accuracy.
                </p>
              </Section>

              <Section title="7. Limitation of Liability & Governing Law">
                <p>
                  To the maximum extent permitted by law, {BRAND.name}&rsquo;s total liability for any claim
                  arising from your use of the service shall not exceed the subscription fees paid by you
                  in the preceding three (3) months. These Terms are governed by the laws of India, and
                  disputes shall be subject to the exclusive jurisdiction of competent courts in India.
                </p>
              </Section>
            </>
          )}

          {tab === 'refunds' && (
            <>
              <p className="text-[#1C1C1E] dark:text-nv-ink font-medium">
                We aim to keep billing transparent and fair across all {BRAND.name} subscription tiers.
              </p>

              <Section title="1. Cancellation Policy">
                <p>
                  You may cancel your subscription at any time before your next billing renewal. After
                  cancellation, your account continues to retain paid access until the end of the current
                  paid period, after which it automatically moves to the <strong>FREE</strong> tier with no
                  further charges.
                </p>
              </Section>

              <Section title="2. Refund Eligibility">
                <ul className="list-disc pl-5 space-y-1">
                  <li><strong>Duplicate or Failed Charges:</strong> If you were charged twice or debited without plan activation, email us within 7 days and we will issue a full refund or activate your plan immediately.</li>
                  <li><strong>Partial Billing Periods:</strong> Except where required by law, fees for partially used monthly or annual cycles and accounts suspended for Terms violations are non-refundable.</li>
                  <li><strong>First-Time Subscribers:</strong> If you encounter a verified technical issue preventing core usage within 7 days of your first paid purchase, contact support for a review and potential prorated/full refund.</li>
                </ul>
              </Section>

              <Section title="3. Processing Timeline">
                <p>
                  Approved refunds are returned to the original payment method within <strong>5–7 business days</strong>{' '}
                  (bank/UPI settlement timelines may vary). To request support, email{' '}
                  <a href={`mailto:${supportEmail}`} className="underline font-semibold text-[#F05C00] dark:text-nv-accent">{supportEmail}</a>{' '}
                  with your registered email and payment reference ID.
                </p>
              </Section>
            </>
          )}

          {tab === 'disclaimer' && (
            <>
              <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-[#1C1C1E] dark:text-nv-ink text-[12.5px]">
                <strong>Important Notice:</strong> {BRAND.name} is <strong>not</strong> registered with
                SEBI (Securities and Exchange Board of India) as an Investment Adviser, Research Analyst,
                or Stock Broker. All tools, scanners, scores, backtests, and AI outputs are strictly for
                educational and analytical use.
              </div>

              <Section title="1. Derivatives (F&O) Risk Disclosure">
                <p>
                  Trading in Futures &amp; Options involves substantial leverage and risk of capital loss,
                  including losses exceeding your initial margin on short option positions. Evaluate your
                  risk tolerance and consult a SEBI-registered advisor before placing real trades.
                </p>
              </Section>

              <Section title="2. Backtesting & Historical Data Limitations">
                <p>
                  Simulated backtest results, Quant Journal metrics, win rates, profit factors, and
                  seasonality figures are derived from historical warehouse data and carry inherent
                  limitations. Past performance does <strong>not</strong> guarantee future returns, and live
                  execution results differ due to slippage, liquidity, taxes, and market volatility.
                </p>
              </Section>

              <Section title="3. AI-Generated Summaries">
                <p>
                  Desk Copilot responses and news/filing summaries are generated using AI models and may
                  occasionally contain omissions or inaccuracies. Always verify figures against official
                  NSE/BSE filings and your broker terminal before making financial decisions.
                </p>
              </Section>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-5 py-3 border-t border-[#4F4F58]/15 dark:border-nv-border bg-[#F8F3E7]/60 dark:bg-nv-canvas text-[11.5px] text-[#6C6964] dark:text-nv-ink-muted">
          <span>Questions? Contact <a href={`mailto:${supportEmail}`} className="underline hover:text-[#1C1C1E] dark:hover:text-nv-ink">{supportEmail}</a></span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-full bg-[#1C1C1E] text-[#F8F3E7] dark:bg-nv-primary dark:text-nv-on-primary font-semibold text-[12px] cursor-pointer hover:opacity-90"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="space-y-1.5">
    <h3 className="text-[13.5px] font-bold text-[#1C1C1E] dark:text-nv-ink">{title}</h3>
    {children}
  </div>
);
