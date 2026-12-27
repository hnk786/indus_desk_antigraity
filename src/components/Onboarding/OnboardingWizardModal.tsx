import React, { useState } from 'react';
import { ArrowRight, CheckCircle2, Compass, Sparkles, X } from 'lucide-react';
import type { NavSectionId } from '../../types/market';
import type { DeskMode } from '../../utils/workspaceNavigation';
import { trackClientEvent } from '../../hooks/useClientTracker';

const STORAGE_KEY = 've_onboarding_v1';

export type TradingStyle = 'CASH_SWING' | 'FNO_BUY' | 'OPTION_SELL' | 'INVESTOR';
export type ExperienceLevel = 'BEGINNER' | 'INTERMEDIATE' | 'PRO';

export function hasCompletedOnboarding(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'done';
  } catch {
    return true;
  }
}

export function markOnboardingDone(): void {
  try {
    localStorage.setItem(STORAGE_KEY, 'done');
  } catch {
    // ignore
  }
}

interface OnboardingWizardModalProps {
  open: boolean;
  onClose: () => void;
  onApplyPreset: (opts: {
    deskMode: DeskMode;
    uiMode: 'SIMPLE' | 'PRO';
    ethicalOnly?: boolean;
    targetSection: NavSectionId;
  }) => void;
}

export const OnboardingWizardModal: React.FC<OnboardingWizardModalProps> = ({
  open,
  onClose,
  onApplyPreset,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [style, setStyle] = useState<TradingStyle>('CASH_SWING');
  const [level, setLevel] = useState<ExperienceLevel>('BEGINNER');
  const [ethicalPref, setEthicalPref] = useState(false);

  if (!open) return null;

  const finish = () => {
    markOnboardingDone();
    const deskMode: DeskMode =
      style === 'INVESTOR' ? 'INVESTOR' : style === 'FNO_BUY' || style === 'OPTION_SELL' ? 'TRADER' : 'ALL';
    const uiMode = level === 'PRO' ? 'PRO' : 'SIMPLE';
    const targetSection: NavSectionId =
      style === 'OPTION_SELL'
        ? 'theta-desk'
        : style === 'FNO_BUY'
        ? 'edge-desk'
        : style === 'INVESTOR'
        ? 'screener'
        : 'no-code-lab';

    trackClientEvent('ONBOARDING_COMPLETE', targetSection, { style, level, ethical: ethicalPref });
    onApplyPreset({ deskMode, uiMode, ethicalOnly: ethicalPref, targetSection });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="VectorEdge 90-Second Setup"
    >
      <div className="w-full max-w-lg rounded-2xl border border-nv-border bg-nv-surface p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase text-nv-accent">
              <Sparkles className="w-3.5 h-3.5" />
              90-Second Setup · Step {step} of 3
            </div>
            <h2 className="text-lg font-bold text-nv-ink mt-0.5">
              {step === 1
                ? 'What do you trade most?'
                : step === 2
                ? 'Pick your workspace comfort level'
                : 'Your 3-step 9:15 AM routine'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              markOnboardingDone();
              onClose();
            }}
            className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 1 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {[
              { id: 'CASH_SWING' as const, title: 'Cash & Swing', desc: 'No-Code Lab, GFS presets & RRG rotation' },
              { id: 'FNO_BUY' as const, title: 'F&O Momentum', desc: 'Edge Desk dual Options/Futures & Quant Journal' },
              { id: 'OPTION_SELL' as const, title: 'Option Selling', desc: 'Theta Desk Broker IV, VRP & Calm Zone' },
              { id: 'INVESTOR' as const, title: 'Long-Term Investing', desc: 'VGM Screener, Mutual Funds & Earnings' },
            ].map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => setStyle(o.id)}
                className={`text-left rounded-xl border p-3 cursor-pointer transition-colors ${
                  style === o.id ? 'border-nv-accent bg-nv-accent/10' : 'border-nv-border bg-nv-canvas hover:border-nv-accent/50'
                }`}
              >
                <div className="font-bold text-nv-ink">{o.title}</div>
                <div className="text-[11px] text-nv-ink-muted mt-0.5">{o.desc}</div>
              </button>
            ))}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'BEGINNER' as const, label: 'Beginner', hint: 'Clean Simple view' },
                { id: 'INTERMEDIATE' as const, label: 'Intermediate', hint: 'Balanced Simple view' },
                { id: 'PRO' as const, label: 'Pro', hint: 'All power controls' },
              ].map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setLevel(l.id)}
                  className={`rounded-xl border p-3 text-center cursor-pointer ${
                    level === l.id ? 'border-nv-accent bg-nv-accent/10' : 'border-nv-border bg-nv-canvas'
                  }`}
                >
                  <div className="font-bold text-nv-ink">{l.label}</div>
                  <div className="text-[10.5px] text-nv-ink-muted mt-0.5">{l.hint}</div>
                </button>
              ))}
            </div>
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 cursor-pointer">
              <input
                type="checkbox"
                checked={ethicalPref}
                onChange={(e) => setEthicalPref(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <div className="font-bold text-nv-ink">Enable Ethical / Shariah Compliance Mode</div>
                <div className="text-[11px] text-nv-ink-muted">
                  Optional 1-click filter excluding conventional banks, alcohol, tobacco, defense &amp; high-debt stocks (&gt;33%).
                </div>
              </div>
            </label>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-2 text-xs">
            {[
              '1. Check Market Overview & Earnings Calendar before 09:15 AM.',
              '2. Run a focused scan in No-Code Lab and push top 5–8 stocks to Watchlist.',
              '3. Open VectorEdge Academy anytime for short tracks, quizzes & certificates.',
            ].map((line) => (
              <div key={line} className="flex items-start gap-2 p-2.5 rounded-lg bg-nv-canvas border border-nv-border">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span className="text-nv-ink">{line}</span>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={() => {
              if (step > 1) setStep((step - 1) as 1 | 2);
              else {
                markOnboardingDone();
                onClose();
              }
            }}
            className="h-9 px-3 rounded-lg text-xs font-semibold text-nv-ink-muted hover:text-nv-ink cursor-pointer"
          >
            {step > 1 ? 'Back' : 'Skip for now'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (step < 3) setStep((step + 1) as 2 | 3);
              else finish();
            }}
            className="inline-flex items-center gap-1.5 h-9 px-5 rounded-lg bg-nv-accent text-white text-xs font-bold cursor-pointer hover:opacity-90"
          >
            <Compass className="w-3.5 h-3.5" />
            {step < 3 ? 'Continue' : 'Launch My Desk'}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
