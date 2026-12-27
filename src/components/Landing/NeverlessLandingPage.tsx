import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  CalendarClock,
  Check,
  Compass,
  Play,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { NavSectionId } from '../../types/market';
import { LegalModal, type LegalDocTab } from '../Legal/LegalModal';
import { PublicTrackRecordSection } from './PublicTrackRecordSection';
import {
  PLAN_DEFINITIONS,
  PLAN_ORDER,
  formatInrPrice,
  getPlanPriceBreakdown,
} from '../../../shared/subscriptionPlans';

interface NeverlessLandingPageProps {
  onLaunchDesk: (targetSection?: NavSectionId, options?: { skipNextTime?: boolean; applyEditorialTheme?: boolean }) => void;
  liveStockCount?: number;
}

type PreviewKey = 'TODAY' | 'SCREENER' | 'FNO' | 'EARNINGS' | 'AUTOPILOT';
type CalcAsset = 'OPTIONS' | 'FUTURES' | 'INTRADAY' | 'SWING';
type CalcStyle = 'DISCIPLINED' | 'MODERATE' | 'AGGRESSIVE';

const PREVIEW_TABS: Array<{
  id: PreviewKey;
  label: string;
  headline: string;
  desc: string;
  target: NavSectionId;
  bullets: string[];
  badge: string;
}> = [
  {
    id: 'TODAY',
    label: 'Today',
    headline: 'Start every morning in 60 seconds.',
    desc: 'One calm screen combining market mood, sector rotation, Q3 earnings alerts, and global macro catalysts.',
    target: 'briefing',
    badge: 'Market Pulse',
    bullets: [
      'Live NIFTY 50, Bank Nifty, VIX & breadth strip',
      'Q3 FY27 Earnings Season countdown (60 names)',
      'Investing.com-style India + US Macro & Policy calendar',
    ],
  },
  {
    id: 'SCREENER',
    label: 'Edge Desk',
    headline: 'Rank setups with zero hindsight bias.',
    desc: 'ORB Strike, Momentum Flow, and Edge Desk cross-check VGM quality, RRG sectors, and real warehouse bars before you enter.',
    target: 'screener',
    badge: 'A+++ Setups',
    bullets: [
      'Strict same-day candle validation (no cross-day leakage)',
      'Dual Options Mode + Near-Month Futures Mode',
      'Quant Journal with cumulative profit & daily capital needed',
    ],
  },
  {
    id: 'FNO',
    label: 'F&O Studio',
    headline: 'Built for both buyers and option sellers.',
    desc: 'Read option chains, Calm Zone safety scores, 10D Futures Built-Up Cycle, VRP/IVP, and multi-leg payoff charts in one studio.',
    target: 'options-opstra',
    badge: '5-Tab Studio',
    bullets: [
      'Streamlined from 11 crowded tabs into 5 clean groups',
      'Option-Seller Calm Zone with earnings-before-expiry penalty',
      '12 MCX F&O parity contracts & Index Contribution A/D',
    ],
  },
  {
    id: 'EARNINGS',
    label: 'Earnings & Macro',
    headline: 'Never get blindsided by a binary print.',
    desc: 'Track every Q3 FY27 result date with real January return/RV seasonality, F&O expiry flags, and 1-click Telegram digests.',
    target: 'calendars',
    badge: '0 API Cost',
    bullets: [
      '60 scheduled Q3 FY27 results starting 07 Jan 2027',
      'Real 12-month return & volatility seasonality from local SQLite',
      '28 India/US/EU/CN policy prints incl. Budget & RBI MPC',
    ],
  },
  {
    id: 'AUTOPILOT',
    label: 'Auto-Pilot',
    headline: 'One engine. Hard risk guards. Real alerts.',
    desc: 'Unified paper and live execution control room with sticky daily caps, Kill Switch, and threaded Telegram updates.',
    target: 'portfolio',
    badge: 'Unified Hub',
    bullets: [
      'Legacy duplicate daemons turned OFF — zero double trades',
      'Same-day entry check, loss circuit breaker & Kill Switch',
      'Reply-threaded Telegram alerts to Indus Research Desk',
    ],
  },
];

const ASSET_CHARGE_PER_RT: Record<CalcAsset, number> = {
  OPTIONS: 120,
  FUTURES: 320,
  INTRADAY: 180,
  SWING: 240,
};

const STYLE_RISK_PCT: Record<CalcStyle, number> = {
  DISCIPLINED: 1.5,
  MODERATE: 3.0,
  AGGRESSIVE: 5.0,
};

const STYLE_WASTE_MULT: Record<CalcStyle, number> = {
  DISCIPLINED: 0.25,
  MODERATE: 0.45,
  AGGRESSIVE: 0.65,
};

export const NeverlessLandingPage: React.FC<NeverlessLandingPageProps> = ({
  onLaunchDesk,
  liveStockCount = 500,
}) => {
  const [scrolled, setScrolled] = useState(false);
  const [activePreview, setActivePreview] = useState<PreviewKey>('TODAY');
  const [legalTab, setLegalTab] = useState<LegalDocTab | null>(null);
  const [orangeTab, setOrangeTab] = useState<'DATA' | 'CONTROL'>('DATA');
  const [skipNextTime, setSkipNextTime] = useState(false);

  // Interactive calculator state (Neverless-style sliders + chips)
  const [capitalLakhs, setCapitalLakhs] = useState(10); // ₹10L default
  const [tradesPerMonth, setTradesPerMonth] = useState(30);
  const [calcAsset, setCalcAsset] = useState<CalcAsset>('OPTIONS');
  const [calcStyle, setCalcStyle] = useState<CalcStyle>('MODERATE');

  // Optional real stats pulled lazily from local zero-API endpoints
  const [earningsCount, setEarningsCount] = useState(60);
  const [macroCount, setMacroCount] = useState(28);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/macro-calendar')
      .then((r) => r.json())
      .then((d: { macroCount?: number; events?: Array<{ category?: string }> }) => {
        if (cancelled) return;
        if (typeof d.macroCount === 'number' && d.macroCount > 0) setMacroCount(d.macroCount);
        const eCount = (d.events ?? []).filter((e) => e.category === 'EARNINGS').length;
        if (eCount > 0) setEarningsCount(eCount);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const calc = useMemo(() => {
    const capitalInr = capitalLakhs * 100_000;
    const riskPerTradeInr = Math.round(capitalInr * (STYLE_RISK_PCT[calcStyle] / 100));
    const skippedBadTradesPerMonth = Math.round(tradesPerMonth * STYLE_WASTE_MULT[calcStyle]);
    const annualChargesSaved = skippedBadTradesPerMonth * 12 * ASSET_CHARGE_PER_RT[calcAsset];
    // Illustrative capital protected assuming avg -0.6R drag on low-conviction chop trades
    const annualSlippageAvoided = Math.round(skippedBadTradesPerMonth * 12 * riskPerTradeInr * 0.08);
    const totalProtected = annualChargesSaved + annualSlippageAvoided;
    return {
      capitalInr,
      riskPerTradeInr,
      skippedBadTradesPerMonth,
      annualChargesSaved,
      totalProtected,
    };
  }, [capitalLakhs, tradesPerMonth, calcAsset, calcStyle]);

  const activePreviewObj = PREVIEW_TABS.find((t) => t.id === activePreview) ?? PREVIEW_TABS[0];

  const handleEnter = (target?: NavSectionId, applyEditorial = false) => {
    onLaunchDesk(target, { skipNextTime, applyEditorialTheme: applyEditorial });
  };

  const capitalPct = ((capitalLakhs - 1) / 49) * 100;
  const tradesPct = ((tradesPerMonth - 5) / 145) * 100;

  return (
    <div
      className="min-h-screen w-full bg-[#F8F3E7] text-[#1C1C1E] overflow-x-hidden selection:bg-[#F05C00]/20"
      data-testid="neverless-landing-page"
    >
      {/* 1. Adaptive Fixed Header (Neverless scroll transition) */}
      <header
        className={`fixed top-0 left-0 right-0 z-50 transition-all duration-500 ${
          scrolled
            ? 'bg-[#F8F3E7]/85 backdrop-blur-md border-b border-[#4F4F58]/25 text-[#1C1C1E] py-3.5'
            : 'bg-gradient-to-b from-black/45 to-transparent text-[#F8F3E7] py-5'
        }`}
      >
        <div className="max-w-[1440px] mx-auto px-6 md:px-14 flex items-center justify-between gap-4">
          <a
            href="#top"
            className="flex items-center gap-2.5 select-none"
            aria-label="VectorEdge Home"
          >
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm transition-colors ${
                scrolled ? 'bg-[#1C1C1E] text-[#F8F3E7]' : 'bg-[#F8F3E7] text-[#1C1C1E]'
              }`}
            >
              VE
            </span>
            <span className="nl-poster text-[26px] tracking-wide uppercase">VectorEdge</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-[14px] font-medium">
            <a href="#preview" className="hover:underline underline-offset-4">
              Markets
            </a>
            <a href="#calculator" className="hover:underline underline-offset-4">
              Risk Calc
            </a>
            <a href="#features" className="hover:underline underline-offset-4">
              Desks
            </a>
            <a href="#data" className="hover:underline underline-offset-4">
              Live Data
            </a>
            <a href="#principles" className="hover:underline underline-offset-4">
              Principles
            </a>
          </nav>

          <button
            type="button"
            onClick={() => handleEnter('briefing', true)}
            className={`h-10 px-6 rounded-full border-2 text-[14px] font-semibold cursor-pointer transition-all whitespace-nowrap ${
              scrolled
                ? 'bg-[#F8F3E7]/80 border-[#1C1C1E] text-[#1C1C1E] hover:bg-[#1C1C1E] hover:text-[#F8F3E7]'
                : 'bg-black/40 border-[#F8F3E7] text-[#F8F3E7] hover:bg-[#F8F3E7] hover:text-[#1C1C1E]'
            }`}
          >
            Open Desk
          </button>
        </div>
      </header>

      {/* 2. Full-Bleed Sunlit Editorial Hero */}
      <section
        id="top"
        className="relative min-h-[100svh] w-full flex flex-col justify-between overflow-hidden bg-[#241B14]"
      >
        <img
          src="/landing/hero-desk.jpg"
          alt="Sunlit editorial morning desk with smartphone"
          className="absolute inset-0 w-full h-full object-cover object-center scale-[1.01]"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(90deg, rgba(20,14,10,0.78) 0%, rgba(20,14,10,0.48) 46%, rgba(20,14,10,0.16) 100%), linear-gradient(180deg, rgba(20,14,10,0.22) 0%, transparent 45%, rgba(20,14,10,0.58) 100%)',
          }}
        />

        <div className="relative z-10 flex-1 flex items-center">
          <div className="max-w-[1440px] w-full mx-auto px-6 md:px-14 pt-24 pb-12">
            <div className="max-w-[600px] space-y-6">
              <h1 className="nl-poster text-[58px] sm:text-[78px] lg:text-[98px] text-[#F8F3E7] uppercase">
                Trade with
                <br />
                real edge
              </h1>
              <p className="text-[16px] md:text-[18px] leading-[1.45] text-[#F8F3E7]/90 max-w-[460px]">
                Screen {liveStockCount}+ NSE stocks, options, futures, mutual funds, earnings, and
                macro from one calm workstation. Built on real local data — zero hype, zero fake
                backtests.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  data-testid="landing-launch-desk"
                  onClick={() => handleEnter('briefing', false)}
                  className="inline-flex items-center gap-2 h-11 px-7 rounded-full border-2 border-[#F8F3E7] bg-black/45 hover:bg-[#F8F3E7] text-[#F8F3E7] hover:text-[#1C1C1E] text-[15px] font-semibold cursor-pointer transition-colors"
                >
                  <span>Launch Workstation</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleEnter('briefing', true)}
                  className="inline-flex items-center gap-2 h-11 px-6 rounded-full border border-[#F8F3E7]/50 bg-[#F05C00] hover:bg-[#D45100] text-[#F8F3E7] text-[14px] font-semibold cursor-pointer transition-colors"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Try Editorial Theme</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleEnter('tutorials', false)}
                  className="inline-flex items-center gap-1.5 h-11 px-4 text-[14px] font-medium text-[#F8F3E7]/90 hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>2-min tour</span>
                </button>
              </div>

              <label className="inline-flex items-center gap-2 text-[12px] text-[#F8F3E7]/80 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={skipNextTime}
                  onChange={(e) => setSkipNextTime(e.target.checked)}
                  className="accent-[#F05C00]"
                />
                <span>Open straight into my desk next time</span>
              </label>
            </div>
          </div>
        </div>

        {/* Bottom-right Trust Strip */}
        <div className="relative z-10 max-w-[1440px] w-full mx-auto px-6 md:px-14 pb-8 flex flex-wrap items-end justify-end gap-8 md:gap-12 text-[#F8F3E7]">
          <div>
            <div className="text-[22px] font-semibold leading-none">{liveStockCount}+</div>
            <div className="text-[12px] text-[#F8F3E7]/75 mt-1">NSE equities tracked</div>
          </div>
          <div>
            <div className="text-[22px] font-semibold leading-none">224 F&amp;O</div>
            <div className="text-[12px] text-[#F8F3E7]/75 mt-1">Live Futures &amp; Options</div>
          </div>
          <div>
            <div className="text-[22px] font-semibold leading-none flex items-center gap-1.5">
              <ShieldCheck className="w-5 h-5 text-[#FEC76F]" />
              <span>0 Fake</span>
            </div>
            <div className="text-[12px] text-[#F8F3E7]/75 mt-1">SQLite candle verified</div>
          </div>
        </div>
      </section>

      {/* 3. Editorial Display Showcase + Interactive Workspace Preview */}
      <section id="preview" className="max-w-[1320px] mx-auto px-6 md:px-14 py-24 md:py-36 space-y-12">
        <div className="text-center space-y-4">
          <h2 className="nl-editorial text-[48px] sm:text-[72px] lg:text-[92px] leading-[0.98] text-[#1C1C1E]">
            <em>Every</em> market. <em>One</em> desk. <em>Zero</em> noise.
          </h2>
          <p className="text-[16px] text-[#6C6964] max-w-[540px] mx-auto">
            Pick a workflow below to jump straight in — no 40-button overwhelm required.
          </p>
        </div>

        <div className="rounded-[12px] bg-[#F7E4D0] border border-[#C5C2BC]/70 p-6 md:p-10 space-y-8">
          <div className="flex flex-wrap items-center justify-center gap-2">
            {PREVIEW_TABS.map((t) => {
              const active = t.id === activePreview;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActivePreview(t.id)}
                  className={`h-9 px-4 rounded-full text-[13px] font-medium border cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#1C1C1E] border-[#1C1C1E] text-[#F8F3E7]'
                      : 'bg-[#F8F3E7]/75 border-[#C5C2BC] text-[#1C1C1E] hover:border-[#F05C00]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-6 space-y-4">
              <span className="inline-block px-3 py-1 rounded-full text-[11px] font-semibold uppercase tracking-wider bg-[#F05C00]/12 text-[#F05C00] border border-[#F05C00]/30">
                {activePreviewObj.badge}
              </span>
              <h3 className="nl-editorial text-[38px] md:text-[48px] leading-[1.05] text-[#1C1C1E]">
                {activePreviewObj.headline}
              </h3>
              <p className="text-[15.5px] leading-[1.55] text-[#3A3835]">
                {activePreviewObj.desc}
              </p>
              <button
                type="button"
                onClick={() => handleEnter(activePreviewObj.target, false)}
                className="inline-flex items-center gap-2 h-10 px-6 rounded-full border-2 border-[#1C1C1E] bg-[#F8F3E7] text-[#F05C00] hover:bg-[#1C1C1E] hover:text-[#F8F3E7] text-[14px] font-semibold cursor-pointer transition-colors"
              >
                <span>Open {activePreviewObj.label}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-[10px] bg-[#1C1C1E] text-[#F8F3E7] p-6 md:p-7 space-y-4 shadow-xl">
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <span className="text-[12px] font-mono uppercase tracking-widest text-[#FEC76F]">
                    VectorEdge · {activePreviewObj.label}
                  </span>
                  <span className="text-[11px] font-mono text-[#27C47D]">● Ready</span>
                </div>
                <ul className="space-y-3">
                  {activePreviewObj.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-3 text-[14px] text-[#F8F3E7]/90">
                      <span className="mt-0.5 w-5 h-5 rounded-full bg-[#049554]/25 text-[#27C47D] flex items-center justify-center shrink-0">
                        <Check className="w-3 h-3" />
                      </span>
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Interactive Risk & Overtrading Cost Calculator (Neverless Section 3 clone) */}
      <section id="calculator" className="max-w-[1320px] mx-auto px-6 md:px-14 py-20 md:py-32 space-y-12">
        <h2 className="nl-editorial text-[38px] md:text-[54px] leading-[1.06] text-center text-[#1C1C1E] max-w-[780px] mx-auto">
          How much is overtrading <em>really</em> costing you?
        </h2>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left 7/12: Sliders & Chips */}
          <div className="lg:col-span-7 space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-[12px] bg-[#F7E4D0] border border-[#C5C2BC] p-5 space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-[12px] text-[#6C6964]">Trading capital</span>
                  <span className="font-mono text-[20px] font-semibold text-[#1C1C1E]">
                    ₹{capitalLakhs}L
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={50}
                  step={1}
                  value={capitalLakhs}
                  onChange={(e) => setCapitalLakhs(Number(e.target.value))}
                  aria-label="Trading capital in lakhs"
                  className="nl-slider"
                  style={{
                    background: `linear-gradient(90deg, #F05C00 ${capitalPct}%, #E5CBB0 ${capitalPct}%)`,
                  }}
                />
              </div>

              <div className="rounded-[12px] bg-[#F7E4D0] border border-[#C5C2BC] p-5 space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-[12px] text-[#6C6964]">Trades per month</span>
                  <span className="font-mono text-[20px] font-semibold text-[#1C1C1E]">
                    {tradesPerMonth}
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={150}
                  step={5}
                  value={tradesPerMonth}
                  onChange={(e) => setTradesPerMonth(Number(e.target.value))}
                  aria-label="Trades per month"
                  className="nl-slider"
                  style={{
                    background: `linear-gradient(90deg, #F05C00 ${tradesPct}%, #E5CBB0 ${tradesPct}%)`,
                  }}
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-[12px] text-[#6C6964]">Segment</div>
              <div className="flex flex-wrap gap-2">
                {(['OPTIONS', 'FUTURES', 'INTRADAY', 'SWING'] as CalcAsset[]).map((a) => {
                  const active = calcAsset === a;
                  return (
                    <button
                      key={a}
                      type="button"
                      onClick={() => setCalcAsset(a)}
                      className={`h-9 px-4 rounded-[8px] text-[13px] font-medium border cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#F6CDAC]/50 border-[#F05C00] text-[#F05C00]'
                          : 'bg-[#F8F3E7] border-[#C5C2BC] text-[#1C1C1E] hover:border-[#1C1C1E]'
                      }`}
                    >
                      {a.charAt(0) + a.slice(1).toLowerCase()}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-[12px] text-[#6C6964]">Your risk habit</div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: 'DISCIPLINED', label: 'Disciplined (1.5% risk)' },
                    { id: 'MODERATE', label: 'Moderate (3% risk)' },
                    { id: 'AGGRESSIVE', label: 'Aggressive (5% risk)' },
                  ] as const
                ).map((s) => {
                  const active = calcStyle === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setCalcStyle(s.id)}
                      className={`h-9 px-4 rounded-[8px] text-[13px] font-medium border cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#F6CDAC]/50 border-[#F05C00] text-[#F05C00]'
                          : 'bg-[#F8F3E7] border-[#C5C2BC] text-[#1C1C1E] hover:border-[#1C1C1E]'
                      }`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right 5/12: Giant Instrument Serif Readout */}
          <div className="lg:col-span-5 space-y-3 lg:pl-6">
            <div className="text-[19px] text-[#1C1C1E]">
              Every year you could protect about:
            </div>
            <div className="nl-editorial text-[56px] sm:text-[68px] leading-none text-[#1C1C1E]">
              ₹{calc.totalProtected.toLocaleString('en-IN')}
            </div>
            <div className="text-[13px] text-[#6C6964] leading-relaxed">
              By filtering ~{calc.skippedBadTradesPerMonth} low-conviction trades/mo (₹
              {calc.annualChargesSaved.toLocaleString('en-IN')} est. charges saved). Max planned
              risk/trade: <strong>₹{calc.riskPerTradeInr.toLocaleString('en-IN')}</strong>.
            </div>
            <div className="pt-3">
              <button
                type="button"
                onClick={() => handleEnter('portfolio', true)}
                className="inline-flex items-center gap-2 h-10 px-6 rounded-full border-2 border-[#1C1C1E] bg-[#F8F3E7] text-[#F05C00] hover:bg-[#1C1C1E] hover:text-[#F8F3E7] text-[14px] font-semibold cursor-pointer transition-colors"
              >
                <span>Set my risk guardrails</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 5. 2x2 Apricot Bento Grid (Neverless Section 4) */}
      <section id="features" className="max-w-[1320px] mx-auto px-6 md:px-14 py-20 md:py-28 space-y-12">
        <h2 className="nl-editorial text-[38px] md:text-[52px] leading-[1.08] text-center text-[#1C1C1E]">
          Gain an <em>edge</em> with four integrated desks
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            {
              icon: Zap,
              title: 'Edge Desk & A+++ setups',
              copy: 'Zero-lookahead confluence across ORB Strike, Momentum Flow, VGM quality, and Sector RRG — in both Options and Futures modes.',
              metric: 'Same-day verified',
              target: 'screener' as NavSectionId,
            },
            {
              icon: Compass,
              title: 'Options, Futures & MCX',
              copy: 'Live chain, Option-Seller Calm Zone, 10D Futures Built-Up Cycle, VRP/IVP labs, and 12 MCX commodity parity contracts.',
              metric: '224 F&O names',
              target: 'options-opstra' as NavSectionId,
            },
            {
              icon: CalendarClock,
              title: 'Q3 Earnings & Policy calendar',
              copy: '60 upcoming result dates with real January volatility seasonality, F&O expiry risk flags, plus an Investing.com-style macro schedule.',
              metric: `${earningsCount} earnings · ${macroCount} macro`,
              target: 'calendars' as NavSectionId,
            },
            {
              icon: BarChart3,
              title: 'Auto-Pilot & Telegram Bot',
              copy: 'One unified paper/live execution hub with Kill Switch, sticky daily caps, and reply-threaded alerts to your Telegram group.',
              metric: 'Single control room',
              target: 'portfolio' as NavSectionId,
            },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.title}
                type="button"
                onClick={() => handleEnter(card.target, false)}
                className="group text-left rounded-[10px] bg-[#F7E4D0] border border-[#E5CEB5] hover:border-[#F05C00] p-8 min-h-[290px] flex flex-col justify-between transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between">
                  <span className="w-11 h-11 rounded-full bg-[#1C1C1E] text-[#F8F3E7] flex items-center justify-center group-hover:bg-[#F05C00] transition-colors">
                    <Icon className="w-5 h-5" />
                  </span>
                  <span className="font-mono text-[11px] uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#F8F3E7] text-[#1C1C1E] border border-[#C5C2BC]">
                    {card.metric}
                  </span>
                </div>
                <div className="space-y-2.5 pt-10">
                  <h3 className="text-[24px] font-medium tracking-[-0.02em] text-[#1C1C1E]">
                    {card.title}
                  </h3>
                  <p className="text-[15px] leading-[1.5] text-[#4B4742] max-w-[460px]">
                    {card.copy}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 6. Pinned Burnt-Orange → Marigold Showcase (Neverless Section 5) */}
      <section id="data" className="py-16 md:py-24 px-0 md:px-6">
        <div className="max-w-[1380px] mx-auto rounded-none md:rounded-[14px] nl-orange-band text-[#F8F3E7] p-8 md:p-16 min-h-[580px] flex flex-col justify-between gap-12">
          <div className="flex flex-wrap items-center gap-4">
            {(['DATA', 'CONTROL'] as const).map((tab) => {
              const active = orangeTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setOrangeTab(tab)}
                  className="text-left cursor-pointer group"
                >
                  <div className="text-[13px] font-semibold uppercase tracking-wider mb-1.5 opacity-95">
                    {tab === 'DATA' ? 'Verified Data' : 'One Control Room'}
                  </div>
                  <div className="w-32 h-[3px] rounded-full bg-[#F8F3E7]/30 overflow-hidden">
                    <div
                      className={`h-full bg-[#F8F3E7] transition-all duration-300 ${
                        active ? 'w-full' : 'w-0 group-hover:w-1/3'
                      }`}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-end">
            <div className="lg:col-span-6 space-y-6">
              <h2 className="nl-editorial text-[46px] sm:text-[64px] leading-[0.98] text-[#F8F3E7]">
                {orangeTab === 'DATA' ? (
                  <>
                    Real local warehouses. <em>Zero</em> hallucinated fills.
                  </>
                ) : (
                  <>
                    Every alert, cap, and kill switch — <em>in one place</em>.
                  </>
                )}
              </h2>
              <p className="text-[16px] text-[#F8F3E7]/90 max-w-[460px]">
                {orangeTab === 'DATA'
                  ? 'Every metric in Edge Desk, Futures Desk, Earnings, and Mutual Funds reads straight from your persisted SQLite caches — fast, auditable, and zero-quota.'
                  : 'We removed duplicate Auto-Pilot switches and streamlined 11-tab clutter so you never wonder which button actually trades.'}
              </p>
              <button
                type="button"
                onClick={() => handleEnter(orangeTab === 'DATA' ? 'calendars' : 'portfolio', false)}
                className="inline-flex items-center gap-2 h-10 px-6 rounded-full border-2 border-[#F8F3E7] bg-black/25 hover:bg-[#F8F3E7] text-[#F8F3E7] hover:text-[#1C1C1E] text-[14px] font-semibold cursor-pointer transition-colors"
              >
                <span>{orangeTab === 'DATA' ? 'Explore live data' : 'Open Algo & Auto-Pilot'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            {/* Stepped open-frame vertical bars (Neverless signature motif) */}
            <div className="lg:col-span-6 flex items-end justify-start lg:justify-end gap-4 h-[290px]">
              {(orangeTab === 'DATA'
                ? [
                    { val: `${macroCount}`, label: 'Macro Events', h: '52%' },
                    { val: `${earningsCount}`, label: 'Q3 Earnings', h: '68%' },
                    { val: '2,267', label: 'MF Schemes', h: '88%' },
                  ]
                : [
                    { val: '5 Tabs', label: 'F&O Studio', h: '56%' },
                    { val: '6 Tabs', label: 'Portfolio Lab', h: '72%' },
                    { val: '1 Hub', label: 'Auto-Pilot', h: '90%' },
                  ]
              ).map((bar) => (
                <div
                  key={bar.label}
                  className="w-28 sm:w-36 border-t border-l border-[#F8F3E7]/85 rounded-tl-[6px] p-3.5 flex flex-col justify-start"
                  style={{ height: bar.h }}
                >
                  <div className="font-mono text-[22px] sm:text-[26px] font-bold leading-none">
                    {bar.val}
                  </div>
                  <div className="text-[12px] text-[#F8F3E7]/85 mt-1.5">{bar.label}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 7. Calm Editorial Interlude */}
      <section className="max-w-[1320px] mx-auto px-6 md:px-14 py-20 md:py-28 space-y-10">
        <h2 className="nl-editorial text-[44px] sm:text-[68px] lg:text-[84px] leading-[0.98] text-center text-[#1C1C1E]">
          Sleep soundly while <em>rules</em> protect capital
        </h2>
        <div className="rounded-[12px] overflow-hidden border border-[#C5C2BC]/60 max-h-[540px]">
          <img
            src="/landing/lifestyle-calm.jpg"
            alt="Calm morning workspace"
            className="w-full h-full max-h-[540px] object-cover"
          />
        </div>
      </section>

      {/* 8. 5-Pillar Principles (#01–#05, Neverless Section 8) */}
      <section id="principles" className="max-w-[1320px] mx-auto px-6 md:px-14 py-20 md:py-28 space-y-12">
        <h2 className="nl-editorial text-[38px] md:text-[50px] leading-[1.08] text-[#1C1C1E]">
          Our principles put clarity first
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-8">
          {[
            {
              num: '01',
              title: 'No hallucinated data',
              body: 'Every price, return, and seasonality number comes from loaded market quotes or verified SQLite bars.',
            },
            {
              num: '02',
              title: 'Zero duplicate engines',
              body: 'One Auto-Pilot, one ledger, one Kill Switch. Never wonder which toggle fires a trade.',
            },
            {
              num: '03',
              title: 'Calm by default',
              body: 'Grouped tabs, clean headers, and plain-English workflows replace cockpit button overload.',
            },
            {
              num: '04',
              title: 'Risk before return',
              body: 'Every desk leads with expiry warnings, stop-loss labs, and position sizing — not hype.',
            },
            {
              num: '05',
              title: 'Private & local-first',
              body: 'Your broker tokens, Telegram keys, and watchlists stay securely on your own workstation.',
            },
          ].map((p) => (
            <div key={p.num} className="border-t border-[#1C1C1E] pt-5 space-y-3">
              <div className="nl-poster text-[42px] text-[#F05C00] leading-none">#{p.num}</div>
              <h3 className="text-[17px] font-semibold text-[#1C1C1E]">{p.title}</h3>
              <p className="text-[14.5px] leading-[1.5] text-[#6C6964]">{p.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 8.2. Public Verified Paper Track Record Showcase */}
      <PublicTrackRecordSection />

      {/* 8.5. SaaS Plans & Pricing (Exclusive of 18% GST) */}
      <section id="pricing" className="max-w-[1320px] mx-auto px-6 md:px-14 py-16 md:py-24 space-y-8 border-t border-[#4F4F58]/20">
        <div className="space-y-3 max-w-2xl">
          <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#F05C00]">
            Simple, Transparent Plans
          </div>
          <h2 className="nl-editorial text-[36px] md:text-[48px] leading-[1.08] text-[#1C1C1E]">
            Replace 4 subscriptions with one desk.
          </h2>
          <p className="text-[15px] text-[#6C6964]">
            All prices are billed in INR and <strong>exclusive of 18% GST</strong>. Save <strong>up to 38%</strong> with annual billing.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {PLAN_ORDER.map((id) => {
            const p = PLAN_DEFINITIONS[id];
            const annual = getPlanPriceBreakdown(id, 'ANNUAL');
            const monthly = getPlanPriceBreakdown(id, 'MONTHLY');
            return (
              <div
                key={id}
                className={`rounded-2xl border p-6 flex flex-col justify-between gap-6 ${
                  p.highlighted
                    ? 'border-[#F05C00] bg-[#1C1C1E] text-[#F8F3E7]'
                    : 'border-[#4F4F58]/30 bg-white/60 text-[#1C1C1E]'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[17px] font-bold">{p.name}</span>
                    {p.badge && (
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          p.highlighted ? 'bg-[#F05C00] text-white' : 'bg-[#1C1C1E]/10 text-[#1C1C1E]'
                        }`}
                      >
                        {p.badge}
                      </span>
                    )}
                  </div>
                  <p className={`text-[12.5px] leading-snug ${p.highlighted ? 'text-[#F8F3E7]/75' : 'text-[#6C6964]'}`}>
                    {p.tagline}
                  </p>
                  <div>
                    <div className="flex items-baseline gap-1">
                      <span className="nl-poster text-[34px] leading-none">
                        {formatInrPrice(annual.effectiveMonthlyBaseInr)}
                      </span>
                      <span className={`text-[12px] ${p.highlighted ? 'text-[#F8F3E7]/70' : 'text-[#6C6964]'}`}>/mo</span>
                    </div>
                    <div className={`text-[11px] mt-1 font-mono ${p.highlighted ? 'text-[#F8F3E7]/70' : 'text-[#6C6964]'}`}>
                      {id === 'FREE'
                        ? 'Free forever'
                        : `${formatInrPrice(monthly.baseInr)}/mo monthly · ${formatInrPrice(annual.baseInr)}/yr annual (+GST)`}
                    </div>
                  </div>
                  <ul className={`space-y-1.5 text-[12px] pt-3 border-t ${p.highlighted ? 'border-white/15 text-[#F8F3E7]/85' : 'border-[#4F4F58]/20 text-[#2D2C2A]'}`}>
                    {p.highlights.slice(0, 5).map((h) => (
                      <li key={h} className="flex items-start gap-2">
                        <Check className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${p.highlighted ? 'text-[#F05C00]' : 'text-[#1C1C1E]'}`} />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={() => handleEnter('briefing', true)}
                  className={`w-full h-10 rounded-full text-[13px] font-semibold cursor-pointer transition-colors ${
                    p.highlighted
                      ? 'bg-[#F05C00] text-white hover:opacity-90'
                      : 'border border-[#1C1C1E] bg-transparent hover:bg-[#1C1C1E] hover:text-[#F8F3E7]'
                  }`}
                >
                  {p.ctaLabel}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 9. Closing Hook & Minimal Footer */}
      <footer className="border-t border-[#4F4F58]/30 bg-[#F8F3E7]">
        <div className="max-w-[1320px] mx-auto px-6 md:px-14 py-20 space-y-12">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-8">
            <h2 className="nl-editorial text-[46px] sm:text-[64px] leading-[1.0] text-[#1C1C1E] max-w-[680px]">
              Markets move fast. <em>Clarity</em> wins.
            </h2>
            <button
              type="button"
              onClick={() => handleEnter('briefing', true)}
              className="self-start md:self-auto inline-flex items-center gap-2 h-11 px-8 rounded-full border-2 border-[#1C1C1E] bg-[#1C1C1E] text-[#F8F3E7] hover:bg-[#F05C00] hover:border-[#F05C00] text-[15px] font-semibold cursor-pointer transition-colors"
            >
              <span>Open VectorEdge</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-8 border-t border-[#4F4F58]/20 text-[12px] text-[#6C6964]">
            <span>VectorEdge — Institutional Indian Equity, F&amp;O &amp; Mutual Fund Research</span>
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => setLegalTab('privacy')}
                className="hover:text-[#1C1C1E] underline underline-offset-2 cursor-pointer"
              >
                Privacy Policy
              </button>
              <button
                type="button"
                onClick={() => setLegalTab('terms')}
                className="hover:text-[#1C1C1E] underline underline-offset-2 cursor-pointer"
              >
                Terms &amp; Conditions
              </button>
              <button
                type="button"
                onClick={() => setLegalTab('refunds')}
                className="hover:text-[#1C1C1E] underline underline-offset-2 cursor-pointer"
              >
                Refund Policy
              </button>
              <button
                type="button"
                onClick={() => setLegalTab('disclaimer')}
                className="hover:text-[#1C1C1E] underline underline-offset-2 cursor-pointer"
              >
                Risk Disclaimer
              </button>
            </div>
            <span>Research &amp; analytical tooling only. Not SEBI-registered investment advice.</span>
          </div>
        </div>
      </footer>

      <LegalModal
        open={legalTab !== null}
        initialTab={legalTab ?? 'privacy'}
        onClose={() => setLegalTab(null)}
      />
    </div>
  );
};
