import type {
  BrandPreset,
  GeneratedSocialPost,
  SocialPostStyleId,
  SocialStyleDefinition,
} from '../types/market.ts';
import { countArticleWords } from '../utils/ownerAccess.ts';

export const DEFAULT_SEBI_DISCLAIMER =
  'SEBI Educational Disclaimer: This note is prepared solely for educational and institutional market-structure research purposes by Haroon Kotadiya (Indus Equity Desk / Unlearning Technicals). It does not constitute SEBI-registered investment advice, a buy/sell recommendation, or a solicitation to trade any security. Readers should verify primary exchange filings and consult a SEBI-registered investment adviser before acting.';

export const SOCIAL_STYLES: SocialStyleDefinition[] = [
  {
    id: 'institutional_research_note',
    number: 1,
    label: 'Institutional Research Note',
    shortLabel: 'Research Note',
    badge: 'BUY-SIDE',
    description: 'Equity desk memo with variant perception, valuation multiples, catalysts, and risk guardrails.',
    structureHint: 'Hook <=140c · Variant Thesis · 3 Quant Pillars · Valuation Frame · Risk & Catalyst',
    includesPoll: false,
  },
  {
    id: 'contrarian_myth_buster',
    number: 2,
    label: 'Contrarian / Myth-Buster',
    shortLabel: 'Myth-Buster',
    badge: 'CONTRARIAN',
    description: 'Challenges a crowded consensus market narrative using filing data, cycle math, and forensics.',
    structureHint: 'Consensus Myth Hook · Why the Street Gets It Wrong · 3 Data Proofs · Reality Reframe',
    includesPoll: false,
  },
  {
    id: 'business_model_moat',
    number: 3,
    label: 'Business Model & Moat Story',
    shortLabel: 'Moat Story',
    badge: 'COMPOUNDER',
    description: 'Deconstructs unit economics, pricing power, switching costs, and ROCE reinvestment runways.',
    structureHint: 'Counter-Intuitive Moat Hook · Value Chain Edge · Unit Economics · Reinvestment Loop',
    includesPoll: false,
  },
  {
    id: 'high_density_data_brief',
    number: 4,
    label: 'High Density Data Brief',
    shortLabel: 'Data Brief',
    badge: 'QUANT TAPE',
    description: 'Zero-fluff telemetry digest packed with exact bps shifts, multiples, flows, and ratios.',
    structureHint: 'Headline Stat Hook · 6-8 Numbered Telemetry Lines · Spread/Cycle Read · Bottom Line',
    includesPoll: false,
  },
  {
    id: 'carousel_companion',
    number: 5,
    label: 'Carousel Companion Post',
    shortLabel: 'Carousel Post',
    badge: '900–1.2K CHARS',
    description: 'Compact 900–1,200 char swipe-teaser built to drive PDF/carousel saves and slide-throughs.',
    structureHint: 'Hook <=140c -> Core Reframe -> 4-Slide Curiosity Teaser -> Save & Comment CTA',
    includesPoll: false,
  },
  {
    id: 'bull_vs_bear_poll',
    number: 6,
    label: 'Bull Vs Bear Poll Debate',
    shortLabel: 'Bull vs Bear Poll',
    badge: '+ 4-OPTION POLL',
    description: 'Balanced 3-point Bull vs. 3-point Bear institutional debate paired with a 4-option LinkedIn Poll.',
    structureHint: 'Tension Hook · 3 Bull Catalysts · 3 Bear Risks · 4 Copy-Ready LinkedIn Poll Options',
    includesPoll: true,
  },
  {
    id: 'alex_hormozi',
    number: 7,
    label: 'Alex Hormozi Style',
    shortLabel: 'Hormozi Style',
    badge: 'DIRECT RESPONSE',
    description: 'Short punchy single-sentence paragraphs, visceral numerical hooks, and high-retention save loops.',
    structureHint: 'Visceral Number Hook · Problem -> Mechanism -> Proof -> Actionable Rule · Save Loop',
    includesPoll: false,
  },
  {
    id: 'vaibhav_sisinty',
    number: 8,
    label: 'Vaibhav Sisinty (Outskill) Style',
    shortLabel: 'Sisinty Style',
    badge: 'GROWTH SYSTEM',
    description: 'High-energy Indian growth-creator framework with bold pattern interrupt and numbered system steps.',
    structureHint: 'Pattern-Interrupt Hook · Step-by-Step System · Steal This Checklist · Save + Comment CTA',
    includesPoll: false,
  },
];

export function getSocialStyleById(styleId: SocialPostStyleId): SocialStyleDefinition {
  return SOCIAL_STYLES.find((s) => s.id === styleId) ?? SOCIAL_STYLES[0];
}

const INDUS_SVG_LOGO = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="10" fill="#070B14" stroke="#F59E0B" stroke-width="2.5"/><path d="M16 44V20h5v24h-5zm12 0V20h20v4.5H33v5.2h12.5v4.4H33v5.4h15.5V44H28z" fill="#F8FAFC"/><rect x="16" y="48" width="32" height="3" rx="1.5" fill="#10B981"/></svg>`
)}`;

const UNLEARNING_TECHNICALS_SVG_LOGO = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="10" fill="#0A1628" stroke="#D97706" stroke-width="2.5"/><path d="M14 18h5.5v16.5c0 4.4 2.4 6.8 6.2 6.8 3.8 0 6.2-2.4 6.2-6.8V18h5.5v16.8c0 7.6-4.7 11.8-11.7 11.8S14 42.4 14 34.8V18z" fill="#FAF8F5"/><path d="M39 18h14v4.8h-4.4V46h-5.2V22.8H39V18z" fill="#D97706"/></svg>`
)}`;

export function buildSeedBrandPresets(updatedAtIso = '2026-11-26T10:30:00+05:30'): BrandPreset[] {
  return [
    {
      id: 'indus_equity_desk',
      brandName: 'Indus Equity Desk',
      tagline: 'Institutional Equity Research · NSE 500 & Macro Flows',
      channelType: 'INSTITUTIONAL_RESEARCH',
      authorName: 'Haroon Kotadiya',
      authorCredentials: 'Equity research | Unlearning Technicals',
      handle: '@indusequitydesk',
      monogram: 'IE',
      logoDataUrl: INDUS_SVG_LOGO,
      colors: {
        primary: '#070B14',
        secondary: '#10B981',
        accent: '#F59E0B',
        text: '#F8FAFC',
      },
      sebiDisclaimerFooter: DEFAULT_SEBI_DISCLAIMER,
      updatedAtIso,
    },
    {
      id: 'unlearning_technicals',
      brandName: 'Unlearning Technicals',
      tagline: 'Educational Market & Technical Series · Institutional Price-Volume Mechanics',
      channelType: 'EDUCATIONAL_SERIES',
      authorName: 'Haroon Kotadiya',
      authorCredentials: 'Equity research | Unlearning Technicals',
      handle: '@unlearningtechnicals',
      monogram: 'UT',
      logoDataUrl: UNLEARNING_TECHNICALS_SVG_LOGO,
      colors: {
        primary: '#0A1628',
        secondary: '#FAF8F5',
        accent: '#D97706',
        text: '#FAF8F5',
      },
      sebiDisclaimerFooter: DEFAULT_SEBI_DISCLAIMER,
      updatedAtIso,
    },
  ];
}

function buildArticleRecord(
  seoHeadline: string,
  markdownBody: string,
  keyTakeaways: string[]
) {
  const words = countArticleWords(markdownBody);
  return {
    seoHeadline: seoHeadline.slice(0, 100),
    seoHeadlineChars: Math.min(100, seoHeadline.length),
    markdownBody,
    wordCount: words,
    readingTimeMin: Math.max(5, Math.round(words / 220)),
    keyTakeaways,
  };
}

const HDFCBANK_POLL_ARTICLE = `# HDFC Bank at 2.6x P/B: Credit-Deposit Normalization vs. Margin Re-Rating

## Executive Summary: Why India's Largest Private Bank Remains a Battleground

Few stocks on the National Stock Exchange divide institutional desks as sharply as HDFC Bank (NSE: HDFCBANK). Over two years after absorbing HDFC Ltd's wholesale mortgage book, the franchise sits at a pivotal inflection point. At roughly ₹1,748 per share and 2.6x trailing price-to-book (P/B), the market is no longer pricing HDFC Bank like an unassailable 4.0x P/B compounder, yet it has not abandoned the franchise either. Instead, domestic mutual funds have quietly added 180 bps of aggregate portfolio weight over the last four AMFI disclosure cycles, while foreign institutional desks remain split over the pace of Credit-to-Deposit (CD) ratio normalization.

For equity analysts evaluating Indian private financials, the real question is not whether HDFC Bank possesses deposit-gathering muscle. Its branch productivity and affluent customer franchise remain best-in-class. The real debate is timing: how many quarters will it take for the bank to bring its CD ratio below the 90% comfort band without surrendering core Net Interest Margins (NIM) below 3.40%, and what multiple does a 1.85% ROA bank deserve in a slowing nominal GDP cycle?

## The Post-Merger Balance Sheet Math

Understanding HDFC Bank today requires dissecting the liability transition rather than anchoring to pre-2023 historical growth rates. When the mortgage book migrated onto the bank's balance sheet, HDFC Bank inherited long-duration borrowings and a headline CD ratio north of 104%. Under the Reserve Bank of India's heightened scrutiny on liquidity coverage and system credit-deposit divergence, management deliberately stepped off the loan-growth accelerator.

Over the past four quarters, HDFC Bank grew deposits roughly twice as fast as gross advances. That deliberate deceleration brought the CD ratio down into the mid-90s, but it carried an unmistakable short-term cost: slower headline NII growth, elevated cost of term deposits, and investor fatigue as mid-cap cyclicals and PSU banks outperformed on near-term earnings revisions.

| Institutional Metric | HDFCBANK (Current) | ICICIBANK (Peer) | SBIN (PSU Peer) | 5Y HDFCBANK Median |
| --- | --- | --- | --- | --- |
| Price / Book (Trailing P/B) | 2.60x | 3.15x | 1.78x | 3.42x |
| Forward P/E (FY27E) | 18.2x | 19.1x | 10.6x | 21.8x |
| Net Interest Margin (NIM) | 3.46% | 4.27% | 3.18% | 4.05% |
| Return on Assets (ROA) | 1.88% | 2.34% | 1.09% | 1.98% |
| Gross NPA / Net NPA | 1.36% / 0.41% | 2.15% / 0.43% | 2.13% / 0.53% | 1.24% / 0.35% |
| Credit-to-Deposit (CD) Ratio | 96.4% | 85.2% | 76.8% | 86.5% |
| Cost-to-Income Ratio | 40.6% | 38.9% | 51.2% | 38.4% |

The table illustrates the core valuation tension. On price-to-book, HDFC Bank trades at a ~24% discount to its own five-year median and a meaningful discount to ICICI Bank despite superior asset quality (GNPA at 1.36%) and structurally lower credit costs. Yet ICICI Bank commands a ~80 bps NIM advantage and a much cleaner 85% CD ratio, enabling faster loan book compounding without fighting for high-cost bulk deposits.

## The Three-Point Institutional Bull Case

### 1. Liability Repricing Tailwinds Are Now Visible
High-cost legacy HDFC Ltd bonds maturing across FY26–FY28 are being replaced systematically by granular retail deposits and lower-cost infrastructure bonds. Each 100 bps reduction in blended wholesale borrowing cost adds roughly 4–6 bps to core NIMs once the transition completes. Furthermore, as system liquidity normalizes and the RBI transitions from liquidity absorption toward calibrated easing, term deposit rate competition has plateaued.

### 2. Asymmetric Valuation Floor With Institutional Ownership Support
Trading near 2.6x trailing P/B and ~18.2x forward earnings, the downside multiple risk is well cushioned. Historical NSE drawdown studies show that whenever HDFC Bank's valuation compressed below 2.5x P/B with stable sub-1.5% GNPAs, subsequent 24-month forward returns beat the Nifty 50 by over 600 bps annualized. Domestic institutions—including Parag Parikh Flexi Cap, HDFC Flexi Cap, and Mirae Asset Large Cap—have steadily accumulated shares across the ₹1,580–₹1,750 consolidation band.

### 3. Untapped Branch Operating Leverage
Over the last 24 months, HDFC Bank aggressively front-loaded physical branch expansion, adding over 2,000 semi-urban and urban outlets. New bank branches typically break even between months 18 and 24 before generating high-CASA retail liabilities in years three through five. As branch additions moderate, operating expense growth should decelerate sharply below revenue growth, compressing the Cost-to-Income ratio back toward 38% and lifting ROA toward 1.95%–2.00%.

## The Three-Point Institutional Bear Case

### 1. Structural CASA Erosion Across Indian Banking
The single biggest secular risk is not bank-specific; it is structural. Indian household savings continue to migrate from 3% savings accounts into equity SIPs, money-market funds, and higher-yielding term deposits. Across Tier-1 private banks, CASA ratios have compressed by 350–500 bps since FY22. If HDFC Bank's CASA ratio fails to reclaim the 38%–40% zone, structural NIMs may remain capped around 3.55%–3.65% rather than returning to the historical 4.0%+ era.

### 2. Loan Growth Lag Relative to System & Peers
To compress the CD ratio below 90%, HDFC Bank must deliberately grow advances slower than deposits for several more quarters. In an equity market obsessed with near-term EPS momentum and quarterly earnings surprises, a 9%–11% loan growth print looks uninspiring next to peers growing at 15%–17%. Without an earnings-revision catalyst, valuation re-rating can stall in a prolonged time correction.

### 3. Unsecured Retail & Micro-Cycle Credit Normalization
While HDFC Bank has historically underwritten cleaner retail credit than peers, industry-wide delinquencies in credit cards, personal loans, and microfinance have edged upward. Even if HDFC Bank's credit cost remains contained at 45–55 bps, any macro slowdown in urban salaried employment or higher RBI provisioning overlays on unsecured portfolios could offset margin gains from liability repricing.

## What Institutional Desks Track Each Quarter

Rather than reacting to headline quarterly PAT beats driven by treasury gains or tax reversals, institutional bank analysts focus on four high-signal line items in every quarterly investor presentation:

- **Quarterly Incremental CD Ratio**: Is incremental deposit mobilization consistently outpacing incremental credit growth by at least 1.4x–1.6x without relying on bulk certificates of deposit?
- **Core NIM vs. Cost of Funds Trajectory**: Does the spread between yield on advances and cost of deposits stabilize above 3.45% as high-cost wholesale bonds roll off?
- **Retail CASA Share of Incremental Deposits**: Are newly matured branches converting footfall into sticky low-cost current and savings balances rather than rate-sensitive fixed deposits?
- **Slippage Ratio & Contingent Provisions**: Do gross slippages stay anchored below 1.25% while maintaining floating and contingent buffers above 1.1% of advances?

## Portfolio Positioning & Risk Framework

In a diversified Indian equity allocation, HDFC Bank functions less as a high-beta momentum trade and more as a quality-value ballast with embedded mean-reversion optionality. If the bank delivers two consecutive quarters where CD ratio drops below 92% alongside NIM expansion above 3.55%, multiple expansion from 2.6x toward 3.0x–3.1x P/B combined with ~14% book-value compounding creates a compelling risk-adjusted return profile. Conversely, if deposit competition forces NIMs below 3.35%, capital remains better deployed in higher-ROA private peers until the margin trough is confirmed.

## Key Institutional Takeaways

- **Valuation Cushion**: At 2.6x P/B and 18.2x forward P/E, HDFC Bank trades at a ~24% discount to its 5-year historical multiple despite sub-1.4% GNPA quality.
- **The Single Trigger**: Watch quarterly CD ratio glide path toward 90% paired with core NIM stability above 3.45%—that dual signal unlocks foreign institutional re-rating.
- **Operating Leverage Lag**: Over 2,000 recently commissioned branches are entering their year-3 deposit harvesting phase, supporting a Cost-to-Income drop toward 38%.
- **Key Risk to Monitor**: Structural CASA migration into mutual funds and capital markets caps NIM recovery if retail deposit betas remain elevated.

---

*${DEFAULT_SEBI_DISCLAIMER}*`;

const HINDALCO_HORMOZI_ARTICLE = `# Why Hindalco's Downstream Aluminium Margin Math Breaks the Commodity Stereotype

## The Single Mistake Investors Make With Metals Stocks

Most retail participants treat every metals stock on the NSE as a pure lottery ticket on London Metal Exchange (LME) spot prices. They pull up a 1-year aluminium futures chart, assume earnings move linearly with spot metal, and buy at peak cycle multiples right before margins mean-revert. That mental model completely misunderstands what Hindalco Industries (NSE: HINDALCO) actually is today.

When you separate Hindalco's consolidated EBITDA into two buckets—upstream primary smelting in India and downstream value-added rolling and recycling through Novelis—the earnings durability looks radically different from a conventional commodity miner. Novelis operates largely on a conversion-margin model: metal price fluctuations pass through to beverage-can and automotive customers, while profitability hinges on EBITDA per tonne of rolled flat product, scrap-to-LME spreads, and plant utilization.

## Breaking Down the Margin Mechanism

To see why institutional desks keep Hindalco on their core Nifty 500 compounder watchlists, compare the operating mechanics of a pure upstream smelter versus Hindalco's integrated footprint.

| Operational Pillar | Pure Upstream Smelter | Hindalco India Upstream | Novelis Downstream |
| --- | --- | --- | --- |
| Primary Earnings Driver | LME Spot Price Minus Power | Captive Coal + Bauxite Integration | Conversion Spread (EBITDA / Tonne) |
| Earnings Volatility | High (Cycle Dependent) | Moderate-Low (First-Quartile Cost) | Low-Moderate (Contracted Can/Auto) |
| Capital Intensity | Very High | Moderate (Brownfield Expansion) | High (Bay Minette Greenfield) |
| Current Margin Anchor | Spot Sensitive | ~28%–32% Upstream EBITDA Margin | ~$500–$525 / Tonne Target Band |
| Key Risk Variable | Coal Price Spikes | Domestic Alumina & Energy Costs | Scrap Spreads & Capex Overruns |

In India, Hindalco sits in the first quartile of the global aluminium cost curve because of captive bauxite mines, captive thermal power plants, and progressive coal-block integration. When LME aluminium rallies toward $2,650–$2,800 per tonne, India upstream EBITDA surges because Hindalco's domestic input costs remain anchored. Conversely, when LME aluminium softens during global growth scares, Novelis's stable beverage-can shipments and multi-year automotive body-sheet contracts act as a shock absorber.

## The Proof: Balance Sheet De-Leveraging and Cash Conversion

Historically, Indian metals conglomerates destroyed shareholder value during upcycles by loading up on high-cost foreign debt for overpriced acquisitions. Hindalco spent the last five years running the exact opposite playbook. Consolidated Net Debt-to-EBITDA compressed steadily below 1.4x, interest coverage expanded comfortably above 8x, and return on capital employed (ROCE) stabilized well above its cost of capital across the cycle.

Look at three forensic health markers that separate disciplined capital allocators from value traps in the commodities sector:

### 1. Cumulative Operating Cash Flow to EBITDA Conversion
Over the trailing three-year window, Hindalco converted over 78% of cumulative EBITDA into operating cash flow. In capital-intensive manufacturing, anything above 70% confirms that reported accounting profits are backed by real rupee and dollar cash inflows rather than bloated working-capital receivables.

### 2. Benign Accounting Forensics
A clean Beneish M-Score below -2.22 combined with a strong Piotroski F-Score of 7/9 indicates expanding asset turnover, disciplined leverage, and zero aggressive accrual manipulation. For institutional buy-side committees, forensic cleanliness matters twice as much in cyclicals because balance-sheet cracks always appear first in working capital.

### 3. High-Return Downstream Capex Visibility
Novelis's Bay Minette greenfield rolling and recycling facility in Alabama suffered well-publicized capital expenditure inflation, which briefly rattled the stock. Yet the critical institutional question is contracted utilization: a substantial majority of beverage-can capacity at Bay Minette is already locked under long-term customer agreements with inflation-indexed pricing clauses. Once commissioning ramps, recycling mix rises and consolidated EBITDA per tonne has a clear bridge back toward the $525–$550/tonne institutional target zone.

## The Four-Rule Actionable Framework for Evaluating Integrated Metals

Whenever you analyze a metals or commodity-linked franchise in the Nifty 500, replace spot-price guesswork with four mechanical rules:

- **Rule 1: Separate Conversion EBITDA From Commodity Beta.** Identify what percentage of consolidated operating profit comes from contracted value-added margins versus unhedged spot realizations.
- **Rule 2: Anchor on Cost-Curve Quartile, Not Peak Margin.** First-quartile producers survive downturns cash-flow positive while third- and fourth-quartile competitors curtail capacity—setting up the next upcycle.
- **Rule 3: Track Scrap Spreads and Captive Coal Linkage.** For Hindalco, domestic coal-linkage costs and North American UBC (used beverage can) scrap discounts drive quarterly earnings surprises far more reliably than headline headlines.
- **Rule 4: Demand Net Debt/EBITDA Below 2.0x Before Mid-Cycle Entry.** Balance-sheet resilience ensures you are never diluted at the bottom of a macro drawdown.

## Key Risks That Could Break the Thesis

No institutional thesis is complete without explicit invalidation triggers. Three variables warrant continuous surveillance:

- **Bay Minette Execution & Return on Invested Capital**: Any further timeline slippage or capital-cost escalation beyond revised guidance would push free cash flow inflection out by two to four quarters.
- **Scrap Spread Compression**: Tightening aluminium scrap supply in North America and Europe narrows Novelis's recycling cost advantage directly against primary ingot prices.
- **China Smelter Supply Discipline**: Global aluminium balances depend heavily on China maintaining its 45-million-tonne primary smelting cap. A policy relaxation or sharp Chinese industrial demand slowdown would pressure LME realizations and India upstream margins simultaneously.

## Scenario Matrix: Modeling Hindalco Through Commodity Volatility

Institutional portfolio managers rarely underwrite a metals business on a single base-case LME aluminium forecast. Instead, they run a three-regime stress matrix spanning spot realizations, domestic power costs, and Novelis EBITDA per tonne. In a **bear macro regime** (LME aluminium sliding toward $2,200/tonne alongside soft European automotive builds), Novelis beverage-can shipments still hold resilient volumes near $475–$490/tonne EBITDA, capping consolidated drawdown and keeping free cash flow positive after maintenance capex. In a **base regime** (LME $2,550–$2,700/tonne and Novelis stabilizing near $510–$525/tonne), Hindalco generates sufficient internal accruals to fund Bay Minette and Indian downstream FRP expansions without crossing 1.6x Net Debt/EBITDA. In a **bull reflation regime** (LME breaking above $2,850/tonne on Chinese smelter constraints and grid-electrification demand), India upstream EBITDA expands sharply while consolidated ROCE pushes into the high teens, triggering a classic earnings-plus-multiple re-rating.

## Bottom Line for Institutional Investors

Hindalco demonstrates why business-model evolution matters more than sector labels. At roughly 7.1x EV/EBITDA and 13.4x trailing P/E, the market still applies a traditional cyclical discount to a franchise generating over half its operating profit from global downstream conversion contracts and captive low-cost Indian operations. Patience through capex peaks, anchored by strict balance-sheet and scrap-spread tracking, is how institutional desks capture multi-year re-rating in industrial leaders.

## Key Institutional Takeaways

- **Two-Engine Cash Flow**: First-quartile Indian smelting captures LME upside while Novelis's conversion model cushions macro drawdowns.
- **Balance Sheet Discipline**: Sub-1.4x Net Debt/EBITDA and >78% 3Y CFO/EBITDA conversion keep downside risk controlled.
- **What Moves the Needle**: Track Novelis EBITDA/tonne trajectory ($500+ floor), North American scrap spreads, and Bay Minette ramp milestones.
- **Valuation Asymmetry**: ~7.1x EV/EBITDA offers margin of safety if consolidated ROCE sustains above 14% post-capex commissioning.

---

*${DEFAULT_SEBI_DISCLAIMER}*`;

const UNLEARNING_SISINTY_ARTICLE = `# The 5-Step Relative Rotation & Delivery Breakout System for NSE 500 Stocks

## Why 90% of Retail Chart Breakouts Fail on the NSE

Open any social feed during a bullish Nifty session and you will see dozens of triangle breakouts, cup-and-handle drawings, and RSI divergence alerts. Yet if you backtest blind candlestick breakouts across the Nifty 500 over the last five years, the hit rate barely clears a coin flip after slippage and taxes. Why? Because price lines drawn in isolation ignore the two forces that actually move Indian equities: institutional sector rotation and real cash delivery absorption.

At Unlearning Technicals, our core philosophy is simple: unlearn indicator clutter and align chart structure with institutional footprints. Large domestic mutual funds and foreign portfolio investors cannot enter a ₹2,500 crore position in a single 15-minute candle. They leave measurable footprints across Relative Rotation Graphs (RRG), NSE delivery percentages, and multi-quarter earnings revision breadth.

## The Architecture of the 5-Step Institutional System

Instead of scanning 500 charts randomly after market close, institutional momentum and quant desks filter top-down through five sequential gates. Every gate eliminates low-probability noise before you ever look at an entry candle.

| System Gate | Quantitative Metric | Institutional Pass Threshold | Failure Mode Eliminated |
| --- | --- | --- | --- |
| Step 1: Sector RRG | JdK RS-Ratio & RS-Momentum | Leading or Improving Quadrant | Fighting Sector Headwinds |
| Step 2: Trend Structure | Price vs. 50-DMA & 200-DMA | CMP > 50-DMA > 200-DMA | Catching Falling Knives |
| Step 3: Delivery Footprint | NSE Delivery % (5D vs. 20D Avg) | >= 55% or +12% Above 20D Avg | Intraday Operator Traps |
| Step 4: Earnings & Quality | VGM Grade + EPS Revisions | VGM Grade A/B & Positive Revisions | Pure Speculative Spikes |
| Step 5: Forensic Floor | Beneish M-Score & Pledge % | M-Score <= -2.22 & Pledge < 5% | Governance Blow-Ups |

### Step 1: Start With Sector Relative Rotation (RRG), Never Single Stocks
Roughly 45% to 55% of a stock's medium-term price variance comes from its sector and industry group. Plot the six major NSE sector indices against the Nifty 500 benchmark on a Relative Rotation Graph. Focus 80% of your research bandwidth on sectors sitting in the **Improving** quadrant (rotating clockwise toward Leading) or freshly entered into the **Leading** quadrant. Avoid chasing sectors deep in the **Weakening** quadrant even if an individual stock prints a flashy green bar.

### Step 2: Enforce Moving-Average Alignment for Trend Hygiene
Once you isolate two leading sectors—say Metals and Digital ER&D IT—filter for stocks trading cleanly above both their 50-day and 200-day simple moving averages, with the 50-DMA sloping above the 200-DMA. Institutional accumulation almost always defends the 50-DMA during healthy pullbacks. When a stock loses its 200-DMA on heavy volume, institutional risk desks systematically trim exposure; never argue with that flow.

### Step 3: Verify Cash Delivery Absorption on NSE Bhavcopy
This is the single most underutilized public dataset in Indian markets. Every evening after 18:00 IST, NSE publishes security-wise deliverable quantity as a percentage of traded volume. A 4% price breakout accompanied by 28% delivery is usually driven by intraday short covering or momentum algos—and frequently retraces within three sessions. A 3% breakout backed by 65%+ delivery volume (especially when total traded volume is 1.8x the 20-day average) signals sticky cash-market institutional accumulation.

### Step 4: Cross-Check VGM Composite Grade and EPS Revision Velocity
Technical strength without fundamental acceleration eventually exhausts itself. Before elevating a chart to your actionable watchlist, check whether consensus FY27E EPS estimates are moving up or down. Stocks combining VGM Grade A or B (balanced Value, Growth, and Momentum percentiles) with positive 3-month earnings revision momentum exhibit significantly shallower drawdowns during Nifty pullbacks.

### Step 5: Run a 30-Second Accounting Forensic & Pledge Check
Never let a great chart pull you into a governance minefield. Run a deterministic Beneish M-Score screen (clean threshold <= -2.22), check 3-year cumulative CFO/EBITDA conversion (> 70%), and verify zero sudden jumps in promoter share pledges or receivable days. If a company fails basic cash-conversion hygiene, skip the setup immediately regardless of how clean the breakout looks.

## Steal This 15-Minute Post-Market NSE Checklist

You do not need six monitors or 14 oscillators to run this workflow every evening between 18:30 and 18:45 IST:

- **Minute 1–3**: Check Nifty 500 breadth, India VIX regime, and FII/DII cash-market net flow direction.
- **Minute 4–6**: Inspect the Sector RRG quadrant map to identify which two sectors gained relative momentum over the last 5 sessions.
- **Minute 7–10**: Filter the Nifty 500 Screener for stocks inside those top two sectors with CMP > 50-DMA > 200-DMA and Delivery % > 55%.
- **Minute 11–13**: Confirm VGM Grade A/B, positive 1M/3M institutional MF holding trend, and clean Beneish M-Score.
- **Minute 14–15**: Log invalidation levels (typically below the 50-DMA or base pivot) and upcoming earnings or RBI macro dates so you are never blindsided by event risk.

## Common Failure Modes When Applying Technical-Fundamental Filters

Even with a crisp five-step checklist, execution breaks down if analysts skip two behavioral safeguards. First, **respect earnings event gaps**: never initiate a full-sized breakout position two sessions before quarterly results or an RBI Monetary Policy Committee decision unless your position size explicitly budgets for a 6%–8% overnight gap. Second, **audit sector correlation across your book**: holding four stocks from the exact same RRG Leading sector (for instance, four non-ferrous metals producers tied to the same LME copper/aluminium cycle) looks diversified on paper but behaves as a single concentrated macro bet during a China PMI miss. Capping single-sector allocation at 25%–30% while letting the strongest relative-strength leader carry the highest weight preserves upside capture without exposing the portfolio to correlated air pockets.

## Why Unlearning Complexity Compounds Discipline

Most traders keep adding indicators because every new tool creates the illusion of certainty. Institutional desks do the opposite: they strip away redundant price oscillators and combine uncorrelated signals—relative sector flow, cash delivery absorption, earnings revision direction, and forensic cash quality. When all five align, your job stops being prediction and becomes disciplined risk execution.

## Key Institutional Takeaways

- **Flow Beats Lines**: Sector RRG rotation explains nearly half of an NSE 500 stock's intermediate move; always screen top-down.
- **Delivery Is Truth**: Pair price breakouts with >=55% NSE cash delivery to separate sticky institutional buying from intraday noise.
- **Fundamental Anchor**: Require positive EPS revision trends and VGM Grade A/B so technical breakouts have earnings fuel.
- **Forensic Guardrail**: Clean Beneish M-Score and >70% CFO/EBITDA conversion protect capital from hidden balance-sheet traps.

---

*${DEFAULT_SEBI_DISCLAIMER}*`;

const PERSISTENT_CAROUSEL_ARTICLE = `# How Persistent Systems Built an 18-Quarter Sequential Growth Engine in Indian IT

## Beyond Legacy Tier-1 IT: The Structural Shift Toward Product Engineering

While India's legacy Tier-1 IT services bellwethers spent the last eight quarters navigating tepid discretionary consulting budgets and sluggish single-digit revenue growth, Persistent Systems (NSE: PERSISTENT) quietly assembled one of the most consistent execution records in Indian enterprise technology: 18 consecutive quarters of sequential USD revenue expansion.

For students of business models and institutional technicals alike, Persistent offers a textbook case study in why market leadership rotates toward specialized engineering franchises during technology platform shifts. Unlike traditional ADM (Application Development and Maintenance) vendors defending legacy billable hours against automation, Persistent built its revenue architecture around outsourced product engineering (ER&D), cloud-native modernization, and enterprise AI workflow integration.

## Anatomy of the Product Engineering Moat

To understand why Persistent commands a valuation premium over legacy IT peers—and what could sustain or compress that multiple—examine the underlying unit economics across key operational vectors.

| Benchmark Metric | PERSISTENT | HCLTECH | TCS | INFY |
| --- | --- | --- | --- | --- |
| 3Y Revenue CAGR | 26.4% | 12.6% | 11.4% | 10.8% |
| 3Y PAT CAGR | 28.9% | 13.8% | 11.9% | 9.8% |
| Operating Margin (OPM %) | 17.6% | 22.4% | 26.8% | 23.9% |
| Return on Equity (ROE %) | 26.2% | 24.8% | 51.4% | 32.1% |
| Forward P/E (FY27E) | 52.4x | 27.1x | 28.4x | 26.8x |
| Domestic MF Ownership (%) | 22.4% | 8.9% | 4.4% | 20.1% |

### 1. Embedded Inside Client R&D Budgets, Not Just IT Support
When an enterprise CFO cuts costs during a macro slowdown, generic back-office maintenance contracts face immediate rate-card renegotiation. By contrast, software product roadmaps for healthcare, hyperscale ISVs, and modern financial platforms cannot be paused without ceding market share. Persistent embeds its engineering pods directly into client R&D teams, generating stickier multi-year renewal rates and higher annual contract value (ACV) expansion within existing $5M+ accounts.

### 2. Platform-First AI Positioning (SASVA)
Many IT vendors talk about generative AI in slide decks while quietly worrying that AI coding assistants will cannibalize time-and-materials billing. Persistent leaned directly into the transition via its SASVA engineering platform, using AI-assisted legacy code refactoring to win displacement deals against slower incumbents. When you lead with productivity gains, you gain market share even when total enterprise IT budgets remain flat.

### 3. Domestic Institutional Accumulation Footprint
AMFI monthly portfolio disclosures confirm persistent institutional conviction: over 22% of Persistent's equity base sits inside domestic mutual funds, with flagship mid-cap and flexi-cap funds adding weight on every consolidation toward the 50-DMA. Institutional sponsorship of this depth creates steady bid support during broad market volatility, keeping relative strength pinned in the top decile of the Nifty 500.

## Valuation Discipline: Respecting the 52x Forward P/E Bar

A great business is not automatically an asymmetric entry at any price. At ~52.4x forward earnings, Persistent carries zero room for an operational air pocket. Institutional investors buying into high-multiple compounders enforce strict margin and deal-intake checkpoints:

- **Quarterly ACV and TCV Book-to-Bill**: New and renewal ACV must consistently stay above 1.15x quarterly revenue to underwrite 18%–20%+ forward USD growth.
- **EBIT Margin Bridge Toward 16%–17%**: Persistent's operating margin trails Tier-1 peers by 500–900 bps because of ongoing SG&A investments and ESOP costs. Sustained multiple support requires visible operating leverage—expanding EBIT margins by 80–120 bps annually as deal scale matures.
- **Top-Client Concentration Guardrails**: Monitoring revenue concentration in the top 5 and top 10 accounts ensures that a single hyperscaler or healthcare platform pause cannot derail sequential momentum.
- **Technical Risk Anchor**: On the price chart, disciplined operators watch the 50-DMA and 200-DMA slope alongside 60%+ cash delivery confirmation rather than chasing extended vertical extensions far above moving-average bands.

## Institutional Earnings Sensitivity: Currency, Utilization & Deal Ramp Math

For buy-side analysts building an FY27–FY28 financial model on Persistent Systems, three operational levers explain nearly 85% of quarterly EBIT margin variance. First, **USD/INR realization**: with the rupee hovering near 92.5 per dollar, every 1% depreciation in INR provides roughly 25–30 bps of gross margin cushion, which Persistent typically reinvests into senior sales hiring and AI solution architects rather than letting it flow passively to net income. Second, **utilization and fresher pyramid optimization**: keeping blended engineering utilization inside the 82%–84% sweet spot prevents delivery burnout while steadily compressing subcontracting costs as a share of revenue. Third, **large-deal transition costs**: multi-year $50M+ vendor-consolidation deals carry lower upfront margins during the first two quarters of knowledge transfer before ramping to company-average profitability by quarters four through six.

Tracking these three levers alongside quarterly ACV book-to-bill explains why sophisticated institutional desks frequently accumulate Persistent during temporary 40–60 bps margin digestion quarters—provided sequential USD revenue growth and cash collection efficiency remain intact.

## How to Study High-Multiple Compounders Without Chasing

When studying leaders like Persistent Systems inside Unlearning Technicals, separate business quality analysis from entry timing:

- **Track Relative Strength During Nifty Pullbacks**: True institutional leaders hold higher lows while the broader index corrects 5%–8%, signaling that long-only mutual funds are absorbing supply rather than liquidating.
- **Audit Cash Conversion Alongside Growth**: Fast-growing mid-cap IT firms sometimes stretch DSOs (Days Sales Outstanding) or capitalize software development costs aggressively to flatter reported margins. Persistent's clean Beneish M-Score, disciplined debtor days, and healthy operating cash conversion validate revenue quality.
- **Map Institutional Accumulation Zones**: Overlay 4-month AMFI mutual fund holding changes onto weekly price bases near the 50-DMA and 200-DMA; when high-conviction flexi-cap and mid-cap funds add share count during sideways consolidations, breakout follow-through improves substantially.
- **Size Positions to Valuation Volatility**: High-P/E compounders react violently to even a 50 bps miss on guidance or a cautious commentary line on US enterprise software budgets; position sizing and staggered tranche entries must reflect elevated multiple beta.

## Key Institutional Takeaways

- **Consistent Execution**: 18 consecutive quarters of sequential USD growth sets Persistent apart from legacy Tier-1 IT services.
- **R&D Budget Resilience**: Outsourced product engineering and AI-assisted modernization (SASVA) drive sticky multi-year client expansion.
- **Institutional Sponsorship**: 22.4% domestic MF ownership provides structural demand on disciplined technical pullbacks.
- **Valuation Guardrail**: At 52.4x forward P/E, sustained 18%+ USD growth and steady EBIT margin expansion are non-negotiable.

---

*${DEFAULT_SEBI_DISCLAIMER}*`;

export function buildSeedGeneratedPosts(updatedAtIso = '2026-11-26T10:35:00+05:30'): GeneratedSocialPost[] {
  const post1Hooks = [
    {
      id: 'h1',
      label: 'Hook A · Valuation Tension',
      angle: 'Highlights 2.6x P/B discount vs. 96.4% CD ratio friction',
      text: 'HDFC Bank trades at 2.6x P/B—a 24% discount to its 5Y median—yet FIIs still hesitate. Here is the exact Bull vs. Bear math:',
      charCount: 124,
      fitsMobileFold: true,
    },
    {
      id: 'h2',
      label: 'Hook B · Institutional Divergence',
      angle: 'Contrasts domestic MF accumulation with foreign caution',
      text: 'Domestic MFs added 180 bps to HDFC Bank over 4 months while FIIs stayed cautious. Which side gets the next 12 months right?',
      charCount: 123,
      fitsMobileFold: true,
    },
    {
      id: 'h3',
      label: 'Hook C · Single Metric Trigger',
      angle: 'Focuses on the 90% CD ratio and 3.45% NIM threshold',
      text: 'One number will decide HDFC Bank’s re-rating over the next 4 quarters: a sub-90% CD ratio without breaking 3.45% NIM.',
      charCount: 116,
      fitsMobileFold: true,
    },
  ];

  const post1Body = `${post1Hooks[0].text}

India's largest private bank is no longer priced like an untouchable 4x P/B compounder.

At ₹1,748 (18.2x FY27E P/E | 1.88% ROA), institutional desks are split right down the middle.

THE 3-POINT BULL CASE:
1. Liability Repricing: High-cost legacy HDFC Ltd bonds are rolling off and being replaced by granular retail deposits, adding 4–6 bps to NIM per 100 bps cost reduction.
2. Valuation Cushion: 2.6x P/B with 1.36% GNPA leaves asymmetric upside; domestic MFs (PPFAS, HDFC Flexi, Mirae) accumulated steadily across ₹1,580–₹1,750.
3. Branch Operating Leverage: 2,000+ branches opened in the last 24 months are entering their year-3 deposit harvest phase, pushing Cost-to-Income back toward 38%.

THE 3-POINT BEAR CASE:
1. Structural CASA Erosion: Household savings are migrating into equity SIPs, pressuring low-cost CASA ratios across Indian private banks.
2. Deliberate Loan-Growth Lag: Bringing CD ratio from 96.4% below 90% forces slower advance growth (9–11%) vs. peers compounding at 15–17%.
3. Unsecured Retail Seasoning: Rising industry delinquencies in cards & personal loans could keep credit costs sticky near 50 bps.

Vote in the poll below — what breaks the stalemate first for HDFCBANK?

#HDFCBank #IndianEquities #BFSI #Nifty50 #InstitutionalResearch`;

  const post2Hooks = [
    {
      id: 'h1',
      label: 'Hook A · Visceral Number',
      angle: 'Challenges commodity label using conversion EBITDA math',
      text: 'Most investors think Hindalco is an LME aluminium gamble. Over 55% of its profit doesn’t even depend on spot metal prices.',
      charCount: 121,
      fitsMobileFold: true,
    },
    {
      id: 'h2',
      label: 'Hook B · Contrarian Proof',
      angle: 'Leads with 7.1x EV/EBITDA and 78% CFO conversion',
      text: '7.1x EV/EBITDA. Sub-1.4x Net Debt/EBITDA. 78% cash conversion. Yet the market still prices Hindalco like a risky miner.',
      charCount: 120,
      fitsMobileFold: true,
    },
    {
      id: 'h3',
      label: 'Hook C · Direct Rule',
      angle: 'Short punchy lesson on first-quartile cost curves',
      text: 'If you analyze metals stocks using only spot charts, you will buy every cycle top. Here is the 4-rule math pros use:',
      charCount: 117,
      fitsMobileFold: true,
    },
  ];

  const post2Body = `${post2Hooks[0].text}

That single misunderstanding costs retail investors every metals cycle.

Here is the problem.

People look at HINDALCO and pull up an LME aluminium spot chart.
They assume earnings swing wildly with every $100 commodity move.

Here is the real mechanism.

Hindalco runs two completely different profit engines:
→ India Upstream: First-quartile cost curve with captive bauxite and coal blocks.
→ Novelis Downstream: Global beverage-can and auto rolling operating on contracted conversion margins (EBITDA/tonne).

When LME rallies, India upstream prints cash.
When LME softens, Novelis conversion spreads protect the floor.

Here is the proof.
→ Consolidated Net Debt/EBITDA sits under 1.4x.
→ 3-year cumulative CFO / EBITDA conversion exceeds 78%.
→ Clean Beneish M-Score (<= -2.22) and 7/9 Piotroski F-Score.
→ Yet the stock trades near 7.1x EV/EBITDA.

Here is the actionable rule.

Stop predicting next quarter's LME spot price.
Track three numbers instead: Novelis EBITDA/tonne ($500+ floor), North American scrap spreads, and Bay Minette commissioning milestones.

Save this post before the next metals breakout hits your feed.

#Hindalco #Metals #EquityResearch #Nifty500 #ValueInvesting`;

  const post3Hooks = [
    {
      id: 'h1',
      label: 'Hook A · Pattern Interrupt',
      angle: 'Challenges retail triangle breakouts with NSE delivery math',
      text: '90% of NSE chart breakouts fail for one reason: traders draw trendlines and completely ignore NSE cash delivery footprints.',
      charCount: 122,
      fitsMobileFold: true,
    },
    {
      id: 'h2',
      label: 'Hook B · System Promise',
      angle: 'Promises a repeatable 15-minute evening NSE 500 system',
      text: 'I replaced 14 chart indicators with one 5-step NSE 500 institutional checklist that takes 15 minutes at 6:30 PM IST:',
      charCount: 114,
      fitsMobileFold: true,
    },
    {
      id: 'h3',
      label: 'Hook C · Institutional Truth',
      angle: 'Highlights how funds cannot hide 2,500 Cr accumulation',
      text: 'Mutual funds cannot hide a ₹2,500 Cr entry inside a 15-minute candle. Here is how to spot their exact footprint on NSE:',
      charCount: 119,
      fitsMobileFold: true,
    },
  ];

  const post3Body = `${post3Hooks[0].text}

Stop scanning 500 random candlestick patterns after market close.
Here is the exact 5-step Unlearning Technicals system used to filter high-conviction NSE 500 leaders in 15 minutes:

Step 1 → Start with Sector RRG (Never single stocks)
45%+ of a stock's move comes from its sector. Only hunt inside sectors rotating into Improving or Leading quadrants.

Step 2 → Enforce Moving-Average Hygiene
Require CMP > 50-DMA > 200-DMA. Institutional desks defend the 50-DMA on pullbacks and exit below the 200-DMA.

Step 3 → Check NSE Bhavcopy Delivery %
A 4% breakout on 28% delivery is intraday noise. A 3% breakout on 65%+ delivery + 1.8x volume is sticky institutional cash.

Step 4 → Verify VGM Grade & EPS Revisions
Require VGM Grade A or B with rising FY27E EPS estimates so the chart has fundamental fuel.

Step 5 → Run a 30-Second Forensic Check
Beneish M-Score <= -2.22, CFO/EBITDA > 70%, and Promoter Pledge < 5%. Never let a pretty chart hide a governance trap.

Steal this 15-minute evening checklist:
[1] Sector RRG leaders
[2] 50/200-DMA trend filter
[3] >55% NSE delivery confirmation
[4] VGM A/B + clean forensics

Bookmark this post so you can run it tonight at 6:30 PM IST.
Comment "SYSTEM" if you want our next breakdown on Relative Rotation Quadrants!

#UnlearningTechnicals #NSE500 #TechnicalAnalysis #IndianStockMarket #QuantInvesting`;

  const post4Hooks = [
    {
      id: 'h1',
      label: 'Hook A · Streak Contrast',
      angle: 'Contrasts 18 quarters of sequential growth vs. Tier-1 IT slowdown',
      text: 'Tier-1 Indian IT stalled for 8 quarters. Meanwhile, Persistent Systems delivered 18 straight quarters of sequential USD growth.',
      charCount: 125,
      fitsMobileFold: true,
    },
    {
      id: 'h2',
      label: 'Hook B · Carousel Curiosity',
      angle: 'Invites reader to swipe through the 4-slide moat & valuation deck',
      text: 'Why do domestic MFs own 22.4% of Persistent Systems at 52x forward P/E? Swipe through the exact 4-part moat teardown:',
      charCount: 118,
      fitsMobileFold: true,
    },
    {
      id: 'h3',
      label: 'Hook C · Moat Reframe',
      angle: 'Distinguishes R&D product engineering from legacy IT support',
      text: 'Not all IT stocks sell billable hours. One ₹91,000 Cr mid-cap embedded itself inside global R&D budgets—and changed the math.',
      charCount: 124,
      fitsMobileFold: true,
    },
  ];

  const post4Body = `${post4Hooks[0].text}

The market treats Persistent like "just another mid-cap IT stock."
It isn't. It is an outsourced product-engineering engine plugged straight into client R&D roadmaps—not discretionary back-office support.

Inside this 4-slide teardown, we unpack the exact institutional playbook:

→ Slide 1: The Growth Divergence — 26.4% 3Y revenue CAGR & 28.9% PAT CAGR vs. Tier-1 peers stuck near 10–12%.
→ Slide 2: The SASVA AI Edge — how Persistent uses AI-led legacy code modernization to win displacement deals instead of fearing cannibalization.
→ Slide 3: Smart Money Footprint — why domestic mutual funds steadily built a 22.4% ownership stake on every 50-DMA consolidation.
→ Slide 4: The 52.4x P/E Guardrail — the exact ACV book-to-bill (1.15x+) and EBIT margin bridge (16–17%) needed to avoid a valuation air pocket.

Great businesses still require disciplined entry rules.

Save this carousel for your Q3 IT earnings prep, and comment which NSE 500 compounder we should dissect next.

#PersistentSystems #IndianIT #UnlearningTechnicals #Nifty500 #EquityResearch`;

  return [
    {
      id: 'social_seed_hdfcbank_poll',
      brandPresetId: 'indus_equity_desk',
      brandName: 'Indus Equity Desk',
      styleId: 'bull_vs_bear_poll',
      styleLabel: 'Bull Vs Bear Poll Debate',
      topic: 'HDFC Bank Valuation Reset: 2.6x P/B vs. CD Ratio Normalization',
      ticker: 'HDFCBANK',
      hookVariants: post1Hooks,
      selectedHookIndex: 0,
      feedPostBody: post1Body,
      feedPostCharCount: post1Body.length,
      hashtags: ['#HDFCBank', '#IndianEquities', '#BFSI', '#Nifty50', '#InstitutionalResearch'],
      pollPrompt: {
        question: 'What unlocks the next 20% re-rating in HDFC Bank (HDFCBANK) first?',
        options: [
          'CD ratio drops below 90%',
          'Core NIM rebounds above 3.6%',
          'FII flows reverse into BFSI',
          'Stays rangebound into FY27',
        ],
        durationSuggestion: '3 days',
      },
      article: buildArticleRecord(
        'HDFC Bank at 2.6x P/B: Credit-Deposit Normalization vs. Margin Re-Rating',
        HDFCBANK_POLL_ARTICLE,
        [
          '2.6x P/B represents a ~24% discount to HDFCBANK 5-year median despite sub-1.4% GNPA quality.',
          'Sub-90% CD ratio paired with >=3.45% NIM stability is the primary FII re-rating trigger.',
          '2,000+ newly opened branches entering year-3 harvesting lift Cost-to-Income leverage.',
          'Structural CASA migration to equity SIPs remains the core industry margin cap.',
        ]
      ),
      sebiDisclaimerApplied: true,
      modelUsed: 'gemini-3.8-flash (Seed Benchmark)',
      sourceMode: 'SEED',
      createdAtIso: updatedAtIso,
      updatedAtIso,
    },
    {
      id: 'social_seed_hindalco_hormozi',
      brandPresetId: 'indus_equity_desk',
      brandName: 'Indus Equity Desk',
      styleId: 'alex_hormozi',
      styleLabel: 'Alex Hormozi Style',
      topic: 'Hindalco Downstream Conversion Margin Moat & Capital Allocation',
      ticker: 'HINDALCO',
      hookVariants: post2Hooks,
      selectedHookIndex: 0,
      feedPostBody: post2Body,
      feedPostCharCount: post2Body.length,
      hashtags: ['#Hindalco', '#Metals', '#EquityResearch', '#Nifty500', '#ValueInvesting'],
      article: buildArticleRecord(
        'Why Hindalco Downstream Aluminium Margin Math Breaks the Commodity Stereotype',
        HINDALCO_HORMOZI_ARTICLE,
        [
          'Novelis conversion-margin model shields >55% of EBITDA from pure LME spot swings.',
          'First-quartile Indian smelter cost curve captures upside when LME aluminium rises.',
          'Net Debt/EBITDA <1.4x and >78% 3Y CFO/EBITDA confirm disciplined balance-sheet health.',
          'Monitor Novelis EBITDA/tonne ($500+ floor), scrap spreads, and Bay Minette ramp.',
        ]
      ),
      sebiDisclaimerApplied: true,
      modelUsed: 'gemini-3.8-flash (Seed Benchmark)',
      sourceMode: 'SEED',
      createdAtIso: updatedAtIso,
      updatedAtIso,
    },
    {
      id: 'social_seed_unlearning_sisinty',
      brandPresetId: 'unlearning_technicals',
      brandName: 'Unlearning Technicals',
      styleId: 'vaibhav_sisinty',
      styleLabel: 'Vaibhav Sisinty (Outskill) Style',
      topic: '5-Step Relative Rotation & NSE Delivery Breakout System',
      hookVariants: post3Hooks,
      selectedHookIndex: 0,
      feedPostBody: post3Body,
      feedPostCharCount: post3Body.length,
      hashtags: ['#UnlearningTechnicals', '#NSE500', '#TechnicalAnalysis', '#IndianStockMarket', '#QuantInvesting'],
      article: buildArticleRecord(
        'The 5-Step Relative Rotation & Delivery Breakout System for NSE 500 Stocks',
        UNLEARNING_SISINTY_ARTICLE,
        [
          'Screen top-down using Sector RRG Improving and Leading quadrants before inspecting charts.',
          'Require CMP > 50-DMA > 200-DMA alignment to align with institutional trend risk controls.',
          'Confirm >=55% NSE cash delivery absorption to filter out intraday operator spikes.',
          'Validate VGM Grade A/B and clean Beneish M-Score <= -2.22 before sizing risk.',
        ]
      ),
      sebiDisclaimerApplied: true,
      modelUsed: 'gemini-3.8-flash (Seed Benchmark)',
      sourceMode: 'SEED',
      createdAtIso: updatedAtIso,
      updatedAtIso,
    },
    {
      id: 'social_seed_persistent_carousel',
      brandPresetId: 'unlearning_technicals',
      brandName: 'Unlearning Technicals',
      styleId: 'carousel_companion',
      styleLabel: 'Carousel Companion Post',
      topic: 'Persistent Systems: 18-Quarter Product Engineering Compounder Breakdown',
      ticker: 'PERSISTENT',
      hookVariants: post4Hooks,
      selectedHookIndex: 0,
      feedPostBody: post4Body,
      feedPostCharCount: post4Body.length,
      hashtags: ['#PersistentSystems', '#IndianIT', '#UnlearningTechnicals', '#Nifty500', '#EquityResearch'],
      article: buildArticleRecord(
        'How Persistent Systems Built an 18-Quarter Sequential Growth Engine in IT',
        PERSISTENT_CAROUSEL_ARTICLE,
        [
          '18 consecutive quarters of sequential USD revenue growth driven by outsourced R&D engineering.',
          'SASVA AI-assisted modernization platform converts legacy IT disruption into displacement wins.',
          '22.4% domestic mutual fund ownership anchors institutional support near the 50-DMA.',
          'At 52.4x forward P/E, 1.15x+ ACV book-to-bill and steady EBIT expansion are essential.',
        ]
      ),
      sebiDisclaimerApplied: true,
      modelUsed: 'gemini-3.8-flash (Seed Benchmark)',
      sourceMode: 'SEED',
      createdAtIso: updatedAtIso,
      updatedAtIso,
    },
  ];
}
