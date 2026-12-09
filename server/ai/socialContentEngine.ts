import { Type, type GoogleGenAI } from '@google/genai';
import type {
  BrandPreset,
  GeneratedSocialPost,
  LinkedInHookVariant,
  LinkedInPollPrompt,
  SocialGenerateRequest,
  SocialPostStyleId,
  StockRecord,
} from '../../src/types/market.ts';
import {
  buildSeedBrandPresets,
  DEFAULT_SEBI_DISCLAIMER,
  getSocialStyleById,
} from '../../src/data/socialStudioSeed.ts';
import { countArticleWords } from '../../src/utils/ownerAccess.ts';

export const SOCIAL_PRIMARY_MODEL = 'gemini-3.8-flash';
export const SOCIAL_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

const STYLE_PROMPT_INSTRUCTIONS: Record<SocialPostStyleId, string> = {
  institutional_research_note:
    'Style 1 — Institutional Research Note: Buy-side desk tone. Crisp variant perception, 3 quantitative fundamental/forensic pillars, exact valuation multiples, and explicit catalyst + invalidation risk.',
  contrarian_myth_buster:
    'Style 2 — Contrarian / Myth-Buster: Open by dismantling a popular consensus market myth inside 140 chars. Contrast narrative vs. filing reality using 3 sharp quantitative proofs and a clear institutional reframe.',
  business_model_moat:
    'Style 3 — Business Model & Moat Story: Focus on unit economics, pricing power, switching costs, ROCE reinvestment flywheel, and why competitors fail to replicate the value-chain advantage.',
  high_density_data_brief:
    'Style 4 — High Density Data Brief: Zero fluff. Tight monospace-friendly telemetry layout with 6 to 8 numbered numerical lines (bps deltas, multiples, flows, ratios) followed by a sharp 2-line desk bottom line.',
  carousel_companion:
    'Style 5 — Carousel Companion Post: MUST be 900 to 1,200 characters total. Exact arc: Hook (<=140 chars) -> Core Reframe (2 short lines) -> 4-Slide Curiosity Teaser (Slide 1..Slide 4 bulleted) -> Save & Comment CTA.',
  bull_vs_bear_poll:
    'Style 6 — Bull Vs Bear Poll Debate: Balanced institutional debate with exactly 3 crisp Bull thesis points and 3 crisp Bear risk points, PLUS a copy-ready 4-option LinkedIn Poll prompt (each poll option <= 30 chars for LinkedIn Poll limits).',
  alex_hormozi:
    'Style 7 — Alex Hormozi Style: Short punchy single-sentence paragraphs separated by blank lines. Visceral numerical hook <= 140 chars. Exact arc: Problem -> Mechanism -> Proof -> Actionable Rule -> high-retention Save loop.',
  vaibhav_sisinty:
    'Style 8 — Vaibhav Sisinty (Outskill) Style: High-energy Indian growth-creator framework. Bold pattern-interrupt hook <= 140 chars, numbered step-by-step system breakdown, "Steal this checklist" compact block, and crisp Save + Comment CTA.',
};

function truncateToFold(text: string, maxLen = 138): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  const sliced = cleaned.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > 80 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function buildStockContextBlock(stock?: StockRecord): string {
  if (!stock) {
    return 'No specific NSE 500 ticker bound; anchor analysis to current Indian equity market structure (Nifty 50 ~24,862, Bank Nifty ~53,418, USD/INR ~92.52, Brent ~$90.7/bbl, AMFI domestic SIP flows).';
  }
  const forensic = stock.forensicProfile;
  const forensicLine = forensic
    ? forensic.isBfsi && forensic.bfsiMetrics
      ? `BFSI Metrics: NIM ${forensic.bfsiMetrics.nimPct}%, GNPA ${forensic.bfsiMetrics.gnpaPct}%, NNPA ${forensic.bfsiMetrics.nnpaPct}%, ROA ${forensic.bfsiMetrics.roaPct}%, CAR ${forensic.bfsiMetrics.carPct}%, CASA ${forensic.bfsiMetrics.casaRatioPct ?? 'N/A'}%.`
      : `Forensics: Beneish M-Score ${forensic.beneish?.score ?? 'N/A'} (${forensic.beneish?.zone ?? 'N/A'}), Piotroski F-Score ${forensic.piotroski?.score ?? 'N/A'}/9, 3Y CFO/EBITDA ${forensic.cashGovernance.cfoToEbitda3yPct}%, Promoter Pledge ${stock.promoterPledgePct}%.`
    : `Promoter Holding ${stock.promoterHoldingPct}%, Pledge ${stock.promoterPledgePct}%.`;

  return [
    `Ticker: NSE:${stock.ticker} (${stock.name}) | Sector: ${stock.sector} (${stock.industry})`,
    `CMP: INR ${stock.cmp} | 1D: ${stock.change1dPct}% | 1M: ${stock.change1mPct}% | 6M: ${stock.change6mPct}% | 52W Range: INR ${stock.low52w} - ${stock.high52w}`,
    `Market Cap: INR ${stock.marketCapCr} Cr | Fwd P/E: ${stock.fwdPe}x | Trailing P/E: ${stock.trailingPe}x | P/B: ${stock.pbRatio}x | EV/EBITDA: ${stock.evEbitda}x`,
    `Profitability & Growth: ROE ${stock.roePct}% | ROCE ${stock.rocePct}% | OPM ${stock.opmPct}% | 3Y Rev CAGR ${stock.revenueCagr3yPct}% | 3Y PAT CAGR ${stock.patCagr3yPct}%`,
    `Technicals & Flows: 50-DMA INR ${stock.dma50} | 200-DMA INR ${stock.dma200} | Delivery ${stock.deliveryPct}% | VGM Grade ${stock.vgmGrade} (Score ${stock.vgmScore}/100) | MF Ownership ${stock.mfHoldingPct}% | FII ${stock.fiiHoldingPct}% | DII ${stock.diiHoldingPct}%`,
    forensicLine,
    `Desk Thesis: ${stock.thesisSummary}`,
  ].join('\n');
}

function buildDeterministicArticle(
  topic: string,
  brand: BrandPreset,
  styleLabel: string,
  stock?: StockRecord,
  customAngle?: string
): { seoHeadline: string; markdownBody: string; keyTakeaways: string[] } {
  const subject = stock ? `${stock.name} (${stock.ticker})` : topic;
  const rawHeadline = stock
    ? `${stock.ticker} Institutional Breakdown: ${topic.slice(0, 56)}`
    : `${topic.slice(0, 74)} — Institutional Playbook`;
  const seoHeadline = rawHeadline.length <= 100 ? rawHeadline : `${rawHeadline.slice(0, 97).trim()}...`;

  const angleLine = customAngle?.trim()
    ? `This briefing specifically investigates the analytical angle: *${customAngle.trim()}*.`
    : `This briefing combines institutional fundamental data, cash-delivery positioning, and valuation discipline under the ${brand.brandName} editorial framework.`;

  const metricTable = stock
    ? `| Institutional Metric | ${stock.ticker} Current | Sector Context | Desk Interpretation |
| --- | --- | --- | --- |
| Current Market Price (CMP) | ₹${stock.cmp.toLocaleString('en-IN')} | 52W: ₹${stock.low52w} – ₹${stock.high52w} | ${stock.above200Dma ? 'Structural Uptrend Above 200-DMA' : 'Below 200-DMA Consolidation'} |
| Forward P/E / P/B | ${stock.fwdPe}x / ${stock.pbRatio}x | EV/EBITDA: ${stock.evEbitda}x | ${stock.vGrade === 'A' || stock.vGrade === 'B' ? 'Reasonable Margin of Safety' : 'Growth Premium Embedded'} |
| ROE / ROCE | ${stock.roePct}% / ${stock.rocePct}% | OPM: ${stock.opmPct}% | Capital Efficiency Benchmark |
| 3Y Revenue / PAT CAGR | ${stock.revenueCagr3yPct}% / ${stock.patCagr3yPct}% | EPS Rev: ${stock.epsRevisionTrendPct >= 0 ? '+' : ''}${stock.epsRevisionTrendPct}% | Compounding Velocity |
| NSE Delivery / VGM Grade | ${stock.deliveryPct}% / Grade ${stock.vgmGrade} | Composite ${stock.vgmScore}/100 | Institutional Absorption Signal |
| Institutional Ownership | FII ${stock.fiiHoldingPct}% / DII ${stock.diiHoldingPct}% | MF Share: ${stock.mfHoldingPct}% | Ownership Sponsorship |`
    : `| Institutional Pillar | Nifty 500 Benchmark Signal | Desk Threshold | Analytical Purpose |
| --- | --- | --- | --- |
| Relative Rotation (RRG) | Leading / Improving Sectors | RS-Ratio & RS-Momentum > 100 | Align With Sector Flow |
| Trend Structure | Price vs. 50-DMA & 200-DMA | CMP > 50-DMA > 200-DMA | Avoid Value Traps |
| NSE Cash Delivery % | Deliverable Qty / Volume | >= 55% on Breakout Sessions | Verify Institutional Buying |
| Composite VGM Factor | Value + Growth + Momentum | Grade A or Grade B | Balance Multiple & Earnings |
| Forensic Earnings Quality | Beneish M-Score & CFO/EBITDA | M-Score <= -2.22 & CFO > 70% | Eliminate Governance Risk |
| Ownership Trajectory | Quarterly MF & Promoter Flow | Rising MF Weight, Pledge < 5% | Track Sticky Capital |`;

  const markdownBody = `# ${seoHeadline}

## Executive Framing: ${brand.brandName} Perspective

In Indian capital markets, headline narratives almost always move faster than balance-sheet reality. Whether tracking ${subject} during quarterly earnings season or positioning across Nifty 500 sector rotations, institutional buy-side analysts rely on a disciplined separation between market noise and cash-flow truth. ${angleLine}

Prepared in the **${styleLabel}** editorial format by **${brand.authorName}** (${brand.authorCredentials}), this long-form institutional note lays out the quantitative baseline, the structural operating mechanism, the competitive moat dynamics, the key institutional risks, and the exact quarterly checkpoints required to monitor ${subject} with rigor.

## Quantitative Baseline & Market Structure

Before debating qualitative stories or macroeconomic headlines, every credible research process begins with an objective audit of valuation, capital efficiency, earnings durability, and institutional flow footprints. The telemetry snapshot below anchors our current assessment of ${subject} against NSE 500 institutional guardrails.

${metricTable}

What stands out immediately from the data is the interplay between capital returns and market expectations. In the Indian equity landscape, multiples rarely re-rate in isolation. Sustained wealth creation over a three-to-five-year horizon requires two simultaneous forces: predictable return on incremental invested capital (ROIIC) and positive earnings-estimate revisions that force skeptical institutional desks to raise target multiples.

## Dissecting the Core Operating Mechanism

To understand why ${subject} commands institutional attention right now, we need to look beneath surface revenue growth and examine unit economics, operating leverage, and cash conversion.

### 1. Pricing Power and Margin Architecture
Businesses that survive commodity volatility, currency swings (with USD/INR hovering near 92.5), and shifting RBI liquidity regimes share a common structural trait: they pass through input-cost inflation without losing customer wallet share. ${
    stock
      ? `${stock.name} currently operates at a ${stock.opmPct}% operating margin with a ${stock.rocePct}% ROCE, underscoring ${stock.rocePct >= 20 ? 'elite capital productivity and strong reinvestment economics' : 'capital-intensive scale where cycle timing and asset utilization dictate shareholder returns'}.`
      : `Across the Nifty 500, companies sustaining ROCE above 20% with disciplined working-capital cycles consistently command tighter drawdowns during FII outflow episodes.`
  }

### 2. Institutional Flow Footprints and Ownership Sponsorship
Price action on the NSE is ultimately governed by marginal institutional demand. Domestic mutual funds—fueled by resilient monthly retail SIP inflows—have transformed into the primary liquidity stabilizer whenever foreign portfolio investors de-risk emerging markets. ${
    stock
      ? `In ${stock.ticker}, combined institutional ownership stands at ${(stock.fiiHoldingPct + stock.diiHoldingPct).toFixed(1)}% (FII ${stock.fiiHoldingPct}% and DII ${stock.diiHoldingPct}%, including ${stock.mfHoldingPct}% domestic mutual fund participation), while NSE cash delivery averages ${stock.deliveryPct}%.`
      : `Tracking 4-month AMFI mutual fund holding changes alongside daily NSE Bhavcopy cash-delivery percentages reveals where institutional desks are quietly accumulating before earnings inflections become consensus.`
  }

### 3. Accounting Forensics and Balance-Sheet Resilience
Great narratives collapse rapidly when accounting quality deteriorates. Institutional research desks therefore screen every thesis through deterministic forensic gates: Beneish M-Score earnings-manipulation thresholds, Piotroski F-Score fundamental strength across nine signals, three-year cumulative CFO-to-EBITDA conversion, receivable-days discipline, and promoter share pledges. ${
    stock
      ? `For ${stock.ticker}, promoter holding sits at ${stock.promoterHoldingPct}% with ${stock.promoterPledgePct}% pledged, and its desk thesis centers on: ${stock.thesisSummary}`
      : `Eliminating companies with persistent cash-conversion shortfalls (<70% CFO/EBITDA) or escalating contingent liabilities protects long-term compounding far more than chasing high-beta breakouts.`
  }

## Evaluating the Bull Case vs. Bear Case Asymmetry

Every disciplined allocation weighs upside optionality against explicit downside scenarios. Treating a thesis as a probability distribution—rather than a binary prediction—prevents emotional whipsaws when quarterly numbers print slightly above or below street consensus.

### Constructive Institutional Drivers (Upside Catalysts)
- **Earnings Revision Momentum**: Consistent execution on revenue mix and operating margins forces sell-side analysts to revise FY27E–FY28E EPS estimates upward, creating dual returns from earnings growth and multiple expansion.
- **Operating Leverage Inflection**: As front-loaded capital expenditure, branch networks, or platform R&D investments reach mature utilization, incremental EBITDA margins exceed blended historical margins.
- **Institutional Allocation Tailwinds**: Steady domestic mutual fund accumulation and stabilizing global rate expectations support valuation floors near long-term moving-average zones.
- **Cash Generation Visibility**: High free cash flow conversion funds organic expansion and shareholder distributions without diluting equity or stretching net leverage.

### Structural Risk Factors (Invalidation Triggers)
- **Valuation Compression Risk**: ${
    stock
      ? `At ${stock.fwdPe}x forward earnings and ${stock.pbRatio}x book value, any deceleration in growth rates or margin guidance can trigger swift multiple derating.`
      : `Elevated Indian mid- and large-cap multiples leave narrow tolerance for consecutive quarterly guidance misses.`
  }
- **Macro & Input-Cost Transmission**: Shifts in Brent crude, industrial metals, domestic inflation prints, or RBI policy liquidity directly affect sector margins and discount rates.
- **Competitive Intensity**: New entrants or aggressive discounting by peers can compress gross spreads and force elevated promotional or capex spending.
- **Working-Capital & Governance Drift**: Any sudden jump in receivable days, unexplained auditor commentary, or rising promoter pledges invalidates a quality-compounder thesis immediately.

## Quarterly Institutional Surveillance Checklist

Rather than reacting to intraday volatility or social media commentary, anchor your ongoing review of ${subject} to five repeatable checkpoints every earnings cycle:

- **Checkpoint 1 — Core Margin & Mix Quality**: Strip out one-time treasury gains or tax reversals and track core operating margin bps changes YoY and QoQ.
- **Checkpoint 2 — Cash Flow Backing**: Confirm trailing twelve-month operating cash flow keeps pace with EBITDA and that debtor days remain stable.
- **Checkpoint 3 — Management Guidance vs. Delivery**: Audit prior-quarter commentary against actual prints to measure management credibility and execution predictability.
- **Checkpoint 4 — AMFI & Delivery Absorption**: Verify whether top-quartile domestic mutual funds are increasing or trimming share count across rolling four-month disclosures.
- **Checkpoint 5 — Technical Risk Structure**: Monitor 50-DMA and 200-DMA slope alongside relative strength versus the Nifty 500 benchmark so portfolio risk management stays objective.

## Practical Portfolio Application

Inside a structured Indian equity framework, research depth only creates value when paired with disciplined position sizing and clear invalidation rules. Use high-conviction fundamental work to decide *what* belongs on your watchlist, forensic quality screens to decide *what to exclude*, and relative rotation plus cash-delivery confirmation to decide *when* institutional demand aligns with your thesis.

When valuation safety, earnings revision velocity, and institutional accumulation converge on ${subject}, the resulting risk-reward profile allows patient capital to compound calmly through routine market noise.

## Key Institutional Takeaways

- **Anchor on Unit Economics**: Focus on ROCE sustainability, margin durability, and cash conversion rather than short-term headline volatility.
- **Verify Institutional Footprints**: Combine AMFI ownership trends and NSE delivery percentages to confirm real cash-market sponsorship.
- **Respect Valuation Guardrails**: Track forward multiples against 3Y–5Y historical bands and explicit earnings-revision triggers.
- **Enforce Forensic Discipline**: Require clean cash-conversion ratios and transparent governance across every Nifty 500 position.

---

*${brand.sebiDisclaimerFooter || DEFAULT_SEBI_DISCLAIMER}*`;

  return {
    seoHeadline,
    markdownBody,
    keyTakeaways: [
      `Anchor ${subject} evaluation on ROCE durability, operating margin stability, and cash conversion.`,
      'Cross-verify fundamental momentum against AMFI institutional flows and NSE cash delivery.',
      'Maintain explicit valuation guardrails and quarterly guidance-vs-actual accountability.',
      'Apply strict accounting forensics and governance thresholds before sizing exposure.',
    ],
  };
}

function buildDeterministicHooks(
  topic: string,
  styleId: SocialPostStyleId,
  stock?: StockRecord
): LinkedInHookVariant[] {
  const label = stock ? `${stock.ticker}` : topic.slice(0, 48);
  const rawHooks: Array<{ label: string; angle: string; text: string }> =
    styleId === 'bull_vs_bear_poll'
      ? [
          {
            label: 'Hook A · Institutional Split',
            angle: 'Highlights valuation vs. catalyst tension inside 140 chars',
            text: stock
              ? `${stock.ticker} trades at ${stock.fwdPe}x Fwd P/E with ${stock.rocePct}% ROCE—yet desks are split. Here is the exact Bull vs. Bear math:`
              : `Institutional desks are split right down the middle on ${label}. Here is the balanced 3v3 Bull vs. Bear math:`,
          },
          {
            label: 'Hook B · Ownership Signal',
            angle: 'Frames the debate around institutional flows and risk',
            text: stock
              ? `DIIs hold ${stock.diiHoldingPct}% and FIIs hold ${stock.fiiHoldingPct}% in ${stock.ticker}. Which side wins the next 4 quarters?`
              : `Smart money is rotating fast around ${label}. Are you positioned with the Bull catalysts or Bear risks?`,
          },
          {
            label: 'Hook C · Single Trigger',
            angle: 'Zooms in on the decisive quarterly checkpoint',
            text: stock
              ? `One quarterly number will decide whether ${stock.ticker} re-rates or stalls at ₹${stock.cmp}. Let’s break down both sides:`
              : `One decisive institutional metric will settle the ${label} debate over the next two quarters:`,
          },
        ]
      : styleId === 'alex_hormozi'
      ? [
          {
            label: 'Hook A · Visceral Number',
            angle: 'Hard numerical punch designed to stop the scroll',
            text: stock
              ? `${stock.rocePct}% ROCE. ${stock.deliveryPct}% cash delivery. ${stock.fwdPe}x Fwd P/E. Most investors still misread ${stock.ticker}.`
              : `90% of investors misread ${label} because they track noisy headlines instead of unit-economics math.`,
          },
          {
            label: 'Hook B · Direct Problem',
            angle: 'Calls out the costly retail mistake immediately',
            text: stock
              ? `If you judge ${stock.ticker} by its 1-week chart, you miss the actual ${stock.revenueCagr3yPct}% compounding engine underneath.`
              : `Chasing ${label} without a repeatable cash-conversion filter is how portfolios give back 12 months of gains.`,
          },
          {
            label: 'Hook C · Actionable Rule',
            angle: 'Promises a crisp Problem -> Mechanism -> Rule framework',
            text: `Here is the 4-part institutional math on ${label} that takes 60 seconds to read—and saves years of bad entries:`,
          },
        ]
      : styleId === 'vaibhav_sisinty'
      ? [
          {
            label: 'Hook A · Pattern Interrupt',
            angle: 'Bold Indian growth-creator hook that breaks feed autopilot',
            text: `Stop analyzing ${label} the old retail way. Here is the exact 5-step institutional system I use on NSE 500 setups:`,
          },
          {
            label: 'Hook B · Steal This System',
            angle: 'Action-oriented playbook promise for high saves',
            text: `Most traders spend 3 hours reading noise on ${label}. You only need this 4-step checklist to spot institutional conviction:`,
          },
          {
            label: 'Hook C · High-Energy Proof',
            angle: 'Frames smart-money telemetry as an unfair edge',
            text: stock
              ? `${stock.ticker} just printed ${stock.deliveryPct}% NSE delivery with VGM Grade ${stock.vgmGrade}. Here is how to decode the full setup:`
              : `Want to read ${label} like an institutional research desk? Steal this exact step-by-step framework:`,
          },
        ]
      : styleId === 'carousel_companion'
      ? [
          {
            label: 'Hook A · Swipe Curiosity',
            angle: 'Built specifically to maximize carousel swipes and saves',
            text: stock
              ? `Why is ${stock.ticker} scoring VGM Grade ${stock.vgmGrade} with ${stock.rocePct}% ROCE? Swipe through our 4-slide institutional teardown:`
              : `Everything institutional desks track on ${label}—condensed into 4 high-density slides you can save in 60 seconds:`,
          },
          {
            label: 'Hook B · Core Reframe',
            angle: 'Challenges surface narrative before teasing slide breakdown',
            text: `Most market commentary on ${label} misses the real margin driver. We broke down the exact numbers across 4 slides:`,
          },
          {
            label: 'Hook C · Bookmark Bait',
            angle: 'Directly frames utility for earnings prep',
            text: `Save this 4-slide institutional breakdown of ${label} before your next portfolio review:`,
          },
        ]
      : [
          {
            label: 'Hook A · Variant Perception',
            angle: 'Sharp buy-side opening anchored in numbers',
            text: stock
              ? `${stock.ticker} at ₹${stock.cmp} (${stock.fwdPe}x Fwd P/E | ${stock.rocePct}% ROCE): what the consensus tape is still overlooking.`
              : `Institutional Research Brief on ${label}: separating structural cash-flow compounding from market noise.`,
          },
          {
            label: 'Hook B · Telemetry Lead',
            angle: 'Leads with exact capital-efficiency and growth ratios',
            text: stock
              ? `${stock.revenueCagr3yPct}% 3Y Rev CAGR, ${stock.patCagr3yPct}% PAT CAGR, and ${stock.deliveryPct}% NSE delivery—decoding ${stock.ticker}:`
              : `The exact quantitative signals institutional desks are monitoring on ${label} right now:`,
          },
          {
            label: 'Hook C · Risk-Adjusted Lens',
            angle: 'Focuses on downside protection and forensic quality',
            text: `Before sizing any view on ${label}, audit these 3 balance-sheet and institutional-flow metrics first:`,
          },
        ];

  return rawHooks.map((h, idx) => {
    const text = truncateToFold(h.text, 138);
    return {
      id: `hook_${idx + 1}`,
      label: h.label,
      angle: h.angle,
      text,
      charCount: text.length,
      fitsMobileFold: text.length <= 140,
    };
  });
}

function buildDeterministicFeedBody(
  hookText: string,
  topic: string,
  styleId: SocialPostStyleId,
  brand: BrandPreset,
  stock?: StockRecord,
  customAngle?: string
): { body: string; pollPrompt?: LinkedInPollPrompt; hashtags: string[] } {
  const tickerTag = stock ? `#${stock.ticker.replace(/[^A-Za-z0-9]/g, '')}` : '#Nifty500';
  const brandTag = brand.id === 'unlearning_technicals' ? '#UnlearningTechnicals' : '#IndusEquityDesk';
  const hashtags = [tickerTag, brandTag, '#IndianEquities', '#EquityResearch', '#NSE'];
  const angleNote = customAngle?.trim() ? `\nFocus angle: ${customAngle.trim()}\n` : '';
  const stats = stock
    ? `CMP ₹${stock.cmp} | Fwd P/E ${stock.fwdPe}x | ROCE ${stock.rocePct}% | 3Y PAT CAGR ${stock.patCagr3yPct}% | Delivery ${stock.deliveryPct}% | VGM ${stock.vgmGrade}`
    : `Nifty 500 Institutional Lens | Sector RRG + Cash Delivery + Forensic Cash Conversion`;

  if (styleId === 'bull_vs_bear_poll') {
    const body = `${hookText}
${angleNote}
Snapshot: ${stats}

THE 3-POINT BULL CASE:
1. Capital Efficiency: ${stock ? `${stock.rocePct}% ROCE and ${stock.opmPct}% OPM anchor superior internal compounding.` : 'Leading franchises sustain >20% ROCE with disciplined reinvestment.'}
2. Institutional Sponsorship: ${stock ? `FII ${stock.fiiHoldingPct}% + DII ${stock.diiHoldingPct}% with ${stock.deliveryPct}% NSE delivery signals sticky demand.` : 'Steady domestic MF SIP inflows absorb FII volatility on quality dips.'}
3. Growth & Revision Runway: ${stock ? `${stock.revenueCagr3yPct}% 3Y Rev CAGR and ${stock.epsRevisionTrendPct >= 0 ? '+' : ''}${stock.epsRevisionTrendPct}% EPS revision velocity.` : 'Positive FY27E earnings revisions support multiple durability.'}

THE 3-POINT BEAR CASE:
1. Valuation Sensitivity: ${stock ? `${stock.fwdPe}x Fwd P/E (${stock.pbRatio}x P/B) leaves limited cushion for a quarterly miss.` : 'Elevated multiples penalize even modest guidance trims.'}
2. Margin & Input Risk: Shifts in crude, metals, or USD/INR (~92.5) can pressure near-term gross spreads.
3. Cycle & Liquidity Risk: Tighter domestic liquidity or sector rotation can trigger extended time corrections.

Vote in the poll below — which catalyst decides the next 12 months?

${hashtags.join(' ')}`;

    const pollPrompt: LinkedInPollPrompt = {
      question: stock
        ? `What drives the next major move in ${stock.ticker} over the next 2 quarters?`
        : `What matters most for ${topic.slice(0, 58)} right now?`,
      options: [
        'Margin & EPS beat',
        'Valuation multiple re-rate',
        'FII / MF flow surge',
        'Time correction / caution',
      ],
      durationSuggestion: '3 days',
    };
    return { body, pollPrompt, hashtags };
  }

  if (styleId === 'carousel_companion') {
    const body = `${hookText}

Most commentary stops at surface headlines.
When you combine unit economics with real institutional flow telemetry (${stats}), a much sharper picture emerges.

Inside this 4-slide institutional breakdown:

→ Slide 1: The Core Numbers — valuation multiples, ROCE efficiency, and 3-year compounding math side by side.
→ Slide 2: The Hidden Mechanism — why margin resilience and cash conversion separate leaders from crowded narratives.
→ Slide 3: Smart Money Footprint — AMFI mutual fund positioning, NSE cash delivery absorption, and 50/200-DMA structure.
→ Slide 4: The Risk Guardrail — the exact quarterly checkpoints and forensic thresholds that invalidate the thesis.

Save this carousel for your weekend research prep, and comment which NSE 500 stock or theme we should dissect next.

${hashtags.join(' ')}`;
    return { body, hashtags };
  }

  if (styleId === 'alex_hormozi') {
    const body = `${hookText}

Most investors make the exact same mistake.

They chase noisy market headlines.
They ignore the underlying cash-flow math.

Here is the actual mechanism behind ${stock ? stock.ticker : topic}:
${stats}

When capital efficiency stays high, time works for you.
When cash conversion breaks down, every dip turns into a trap.

Here is the proof:
→ ${stock ? `3Y Revenue CAGR: ${stock.revenueCagr3yPct}% | 3Y PAT CAGR: ${stock.patCagr3yPct}%` : 'Top-quartile ROCE leaders outperform across full market cycles.'}
→ ${stock ? `NSE Delivery: ${stock.deliveryPct}% | VGM Composite: Grade ${stock.vgmGrade} (${stock.vgmScore}/100)` : 'High NSE cash delivery (>55%) filters real institutional conviction.'}
→ Clean accounting forensics prevent permanent capital loss.

Here is the actionable rule:

Never buy a story you cannot verify in 3 lines of financial math.
Audit ROCE, cash conversion, and institutional delivery first.

Save this post before your next portfolio decision.

${hashtags.join(' ')}`;
    return { body, hashtags };
  }

  if (styleId === 'vaibhav_sisinty') {
    const body = `${hookText}

Most investors overcomplicate ${stock ? stock.ticker : topic} with 10 conflicting opinions.
Here is the exact 4-step system to evaluate it like an institutional desk in 10 minutes:

Step 1 → Audit Capital Efficiency
Check ROCE (${stock ? `${stock.rocePct}%` : '>20%'}) and OPM (${stock ? `${stock.opmPct}%` : 'expanding trend'}). Quality shows up in margins first.

Step 2 → Verify Institutional Footprints
Track NSE Delivery (${stock ? `${stock.deliveryPct}%` : '>55%'}) + AMFI mutual fund share changes (${stock ? `MF ${stock.mfHoldingPct}%` : 'rolling 4M adds'}).

Step 3 → Cross-Check Valuation vs. Growth
Compare Fwd P/E (${stock ? `${stock.fwdPe}x` : 'vs. 5Y median'}) against 3Y PAT growth (${stock ? `${stock.patCagr3yPct}%` : 'FY27E EPS revisions'}).

Step 4 → Run the Forensic Safety Filter
Clean Beneish M-Score (<= -2.22), 3Y CFO/EBITDA > 70%, and low promoter pledge.

Steal this checklist:
[1] ROCE + OPM durability
[2] High cash delivery + MF sponsorship
[3] VGM Grade A/B confirmation
[4] Zero forensic red flags

Save this breakdown for tonight's research prep.
Comment "CHECKLIST" if you want our next deep dive!

${hashtags.join(' ')}`;
    return { body, hashtags };
  }

  if (styleId === 'high_density_data_brief') {
    const body = `${hookText}
${angleNote}
INSTITUTIONAL TELEMETRY BRIEF — ${stock ? stock.ticker : topic.toUpperCase()}:
1. Price & Trend: ${stock ? `₹${stock.cmp} (${stock.change1dPct >= 0 ? '+' : ''}${stock.change1dPct}% 1D | ${stock.above200Dma ? 'Above' : 'Below'} 200-DMA)` : 'Benchmark trend tracking 50/200-DMA alignment'}
2. Valuation: ${stock ? `Fwd P/E ${stock.fwdPe}x | P/B ${stock.pbRatio}x | EV/EBITDA ${stock.evEbitda}x` : 'Evaluating Fwd P/E vs. 5-year historical bands'}
3. Capital Returns: ${stock ? `ROE ${stock.roePct}% | ROCE ${stock.rocePct}% | OPM ${stock.opmPct}%` : 'Targeting >=20% ROCE & disciplined working capital'}
4. Growth Velocity: ${stock ? `3Y Rev CAGR ${stock.revenueCagr3yPct}% | 3Y PAT CAGR ${stock.patCagr3yPct}%` : 'Screening positive FY27E EPS revision breadth'}
5. Flow Footprint: ${stock ? `Delivery ${stock.deliveryPct}% | FII ${stock.fiiHoldingPct}% | DII ${stock.diiHoldingPct}% | MF ${stock.mfHoldingPct}%` : 'Monitoring FII/DII net cash & AMFI 4M flows'}
6. Quant Rating: ${stock ? `VGM Grade ${stock.vgmGrade} (${stock.vgmScore}/100) | Promoter Pledge ${stock.promoterPledgePct}%` : 'VGM Grade A/B + Clean Beneish M-Score'}

Desk Bottom Line: Focus on earnings revision durability and cash conversion over intraday headline volatility.

${hashtags.join(' ')}`;
    return { body, hashtags };
  }

  // Institutional Research Note / Contrarian Myth-Buster / Business Model & Moat Story
  const body = `${hookText}
${angleNote}
Telemetry Anchor: ${stats}

Three institutional realities driving our desk thesis:

1. Structural Economics: ${stock ? `${stock.name} pairs ${stock.rocePct}% ROCE with ${stock.opmPct}% operating margins, reinforcing durable internal compounding.` : 'True market leaders protect pricing power and cash conversion across macro cycles.'}
2. Institutional Positioning: ${stock ? `Combined FII (${stock.fiiHoldingPct}%) and DII (${stock.diiHoldingPct}%) sponsorship backed by ${stock.deliveryPct}% NSE delivery reflects real institutional conviction.` : 'Pairing Sector RRG leadership with high cash-delivery absorption separates structural moves from noise.'}
3. Risk & Valuation Discipline: ${stock ? `At ${stock.fwdPe}x forward earnings, execution on ${stock.thesisSummary}` : 'Maintain explicit quarterly invalidation triggers on margins, cash flow, and valuation bands.'}

Full 1,400+ word institutional breakdown is ready in the LinkedIn Article tab.

${hashtags.join(' ')}`;
  return { body, hashtags };
}

export function buildDeterministicSocialPost(
  request: SocialGenerateRequest,
  brand: BrandPreset,
  stock?: StockRecord
): GeneratedSocialPost {
  const nowIso = new Date().toISOString();
  const styleDef = getSocialStyleById(request.styleId);
  const topic = request.topic.trim() || (stock ? `${stock.name} Institutional Thesis` : 'NSE 500 Institutional Rotation');
  const hooks = buildDeterministicHooks(topic, styleDef.id, stock);
  const feed = buildDeterministicFeedBody(
    hooks[0].text,
    topic,
    styleDef.id,
    brand,
    stock,
    request.customAngle
  );
  const articleData = buildDeterministicArticle(
    topic,
    brand,
    styleDef.label,
    stock,
    request.customAngle
  );
  const wordCount = countArticleWords(articleData.markdownBody);

  return {
    id: `social_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    brandPresetId: brand.id,
    brandName: brand.brandName,
    styleId: styleDef.id,
    styleLabel: styleDef.label,
    topic,
    ticker: stock?.ticker ?? request.ticker?.trim().toUpperCase() ?? undefined,
    hookVariants: hooks,
    selectedHookIndex: 0,
    feedPostBody: feed.body,
    feedPostCharCount: feed.body.length,
    hashtags: feed.hashtags,
    pollPrompt: feed.pollPrompt,
    article: {
      seoHeadline: articleData.seoHeadline,
      seoHeadlineChars: articleData.seoHeadline.length,
      markdownBody: articleData.markdownBody,
      wordCount,
      readingTimeMin: Math.max(5, Math.round(wordCount / 220)),
      keyTakeaways: articleData.keyTakeaways,
    },
    sebiDisclaimerApplied: true,
    modelUsed: 'Desk Editorial Engine (Deterministic Fallback)',
    sourceMode: 'DETERMINISTIC_FALLBACK',
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

const SOCIAL_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    hookVariants: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          angle: { type: Type.STRING },
          text: { type: Type.STRING },
        },
        required: ['label', 'angle', 'text'],
      },
    },
    feedPostBody: { type: Type.STRING },
    hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
    pollQuestion: { type: Type.STRING },
    pollOptions: { type: Type.ARRAY, items: { type: Type.STRING } },
    articleSeoHeadline: { type: Type.STRING },
    articleMarkdownBody: { type: Type.STRING },
    articleKeyTakeaways: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'hookVariants',
    'feedPostBody',
    'hashtags',
    'articleSeoHeadline',
    'articleMarkdownBody',
    'articleKeyTakeaways',
  ],
};

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

interface ParsedGeminiSocialPayload {
  hookVariants?: Array<{ label?: string; angle?: string; text?: string }>;
  feedPostBody?: string;
  hashtags?: string[];
  pollQuestion?: string;
  pollOptions?: string[];
  articleSeoHeadline?: string;
  articleMarkdownBody?: string;
  articleKeyTakeaways?: string[];
}

export async function generateSocialContentWithGemini(
  ai: GoogleGenAI | null,
  request: SocialGenerateRequest,
  brandPresets: BrandPreset[],
  stocks: StockRecord[],
  options: { timeoutMs?: number } = {}
): Promise<{ post: GeneratedSocialPost; fallbackUsed: boolean; latencyMs: number }> {
  const startedAt = Date.now();
  const presets = brandPresets.length > 0 ? brandPresets : buildSeedBrandPresets();
  const activeBrand =
    request.brandPreset ??
    presets.find((p) => p.id === request.brandPresetId) ??
    presets[0];

  const normalizedTicker = request.ticker?.trim().toUpperCase();
  const matchedStock = normalizedTicker
    ? stocks.find((s) => s.ticker.toUpperCase() === normalizedTicker)
    : undefined;

  const fallbackPost = buildDeterministicSocialPost(request, activeBrand, matchedStock);

  if (!ai) {
    return {
      post: fallbackPost,
      fallbackUsed: true,
      latencyMs: Date.now() - startedAt,
    };
  }

  const styleDef = getSocialStyleById(request.styleId);
  const styleInstruction = STYLE_PROMPT_INSTRUCTIONS[styleDef.id];
  const stockContext = buildStockContextBlock(matchedStock);
  const disclaimer = activeBrand.sebiDisclaimerFooter || DEFAULT_SEBI_DISCLAIMER;
  const timeoutMs = options.timeoutMs ?? 22000;

  const prompt = [
    `You are the institutional editorial strategist for ${activeBrand.brandName} (${activeBrand.tagline}).`,
    `Author: ${activeBrand.authorName} (${activeBrand.authorCredentials}), Handle: ${activeBrand.handle}.`,
    `Channel Personality: ${activeBrand.channelType === 'EDUCATIONAL_SERIES' ? 'Clear, crisp educational market & institutional technicals series.' : 'Authoritative Indian buy-side institutional equity research desk.'}`,
    ``,
    `SELECTED STYLE: ${styleInstruction}`,
    `TOPIC: ${request.topic}`,
    request.customAngle?.trim() ? `ANALYST ANGLE / FOCUS: ${request.customAngle.trim()}` : '',
    ``,
    `LIVE DESK DATA CONTEXT:`,
    stockContext,
    ``,
    `MANDATORY OUTPUT REQUIREMENTS:`,
    `1. Provide EXACTLY 3 distinct hookVariants in hookVariants[]. EVERY hook text MUST be <= 138 characters so it lands cleanly inside the 140-character LinkedIn mobile fold.`,
    `2. feedPostBody MUST open with hookVariants[0].text on the first line, follow the exact selected style structure, and include 4-5 relevant hashtags at the end.`,
    styleDef.id === 'carousel_companion'
      ? `3. Because Style 5 (Carousel Companion Post) is selected, keep feedPostBody strictly between 900 and 1,200 characters: Hook -> Core Reframe -> 4-Slide Curiosity Teaser -> Save & Comment CTA.`
      : styleDef.id === 'bull_vs_bear_poll'
      ? `3. Because Style 6 (Bull Vs Bear Poll Debate) is selected, include balanced 3 Bull points vs 3 Bear points AND populate pollQuestion + pollOptions with EXACTLY 4 copy-ready LinkedIn Poll options (each option <= 30 characters).`
      : `3. Keep feedPostBody crisp, scannable, and faithful to the exact style cadence.`,
    `4. articleSeoHeadline MUST be <= 100 characters, SEO-optimized for institutional Indian equity readers.`,
    `5. articleMarkdownBody MUST be a comprehensive 1,250 to 2,000 word LinkedIn Article in clean Markdown with:`,
    `   - H2 (##) and H3 (###) subheadings`,
    `   - At least one clean Markdown comparison table (| Col | Col |)`,
    `   - Bulleted Key Institutional Takeaways section`,
    `   - End with the exact SEBI educational disclaimer: "${disclaimer}"`,
    `6. Never give buy/sell advice or price targets as recommendations; frame strictly as institutional education and market analysis.`,
  ]
    .filter(Boolean)
    .join('\n');

  const modelsToTry: Array<{ model: string; sourceMode: GeneratedSocialPost['sourceMode'] }> = [
    { model: SOCIAL_PRIMARY_MODEL, sourceMode: 'GEMINI_38_FLASH' },
    { model: SOCIAL_FALLBACK_MODEL, sourceMode: 'GEMINI_35_FLASH_LITE' },
  ];

  for (const candidate of modelsToTry) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: candidate.model,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: SOCIAL_RESPONSE_SCHEMA,
            thinkingConfig: { thinkingBudget: 0 },
            temperature: 0.45,
          },
        }),
        timeoutMs,
        `Social content generation (${candidate.model})`
      );

      const rawText = response.text?.trim();
      if (!rawText) continue;

      const parsed = JSON.parse(rawText) as ParsedGeminiSocialPayload;
      if (!parsed.feedPostBody || !parsed.articleMarkdownBody) continue;

      const normalizedHooks: LinkedInHookVariant[] =
        Array.isArray(parsed.hookVariants) && parsed.hookVariants.length >= 3
          ? parsed.hookVariants.slice(0, 3).map((h, idx) => {
              const text = truncateToFold(String(h.text || fallbackPost.hookVariants[idx].text), 138);
              return {
                id: `hook_${idx + 1}`,
                label: String(h.label || `Hook ${idx + 1}`).slice(0, 48),
                angle: String(h.angle || 'Institutional angle').slice(0, 120),
                text,
                charCount: text.length,
                fitsMobileFold: text.length <= 140,
              };
            })
          : fallbackPost.hookVariants;

      const feedPostBody = parsed.feedPostBody.trim();
      let articleMarkdown = parsed.articleMarkdownBody.trim();
      if (!articleMarkdown.toLowerCase().includes('sebi')) {
        articleMarkdown = `${articleMarkdown}\n\n---\n\n*${disclaimer}*`;
      }

      // Ensure article word count stays within institutional long-form depth (if Gemini returned overly short output, blend fallback depth)
      let articleWordCount = countArticleWords(articleMarkdown);
      if (articleWordCount < 900) {
        articleMarkdown = fallbackPost.article.markdownBody;
        articleWordCount = fallbackPost.article.wordCount;
      }

      const rawHeadline = String(parsed.articleSeoHeadline || fallbackPost.article.seoHeadline).trim();
      const seoHeadline = rawHeadline.length <= 100 ? rawHeadline : `${rawHeadline.slice(0, 97).trim()}...`;

      let pollPrompt: LinkedInPollPrompt | undefined;
      if (styleDef.includesPoll) {
        const opts = Array.isArray(parsed.pollOptions)
          ? parsed.pollOptions.map((o) => String(o).trim().slice(0, 30)).filter(Boolean)
          : [];
        pollPrompt = {
          question: String(parsed.pollQuestion || fallbackPost.pollPrompt?.question || `What drives ${request.topic} next?`).slice(0, 140),
          options: [
            opts[0] || fallbackPost.pollPrompt?.options[0] || 'Margin & EPS beat',
            opts[1] || fallbackPost.pollPrompt?.options[1] || 'Valuation re-rating',
            opts[2] || fallbackPost.pollPrompt?.options[2] || 'Institutional flow surge',
            opts[3] || fallbackPost.pollPrompt?.options[3] || 'Rangebound consolidation',
          ],
          durationSuggestion: '3 days',
        };
      }

      const hashtags =
        Array.isArray(parsed.hashtags) && parsed.hashtags.length > 0
          ? parsed.hashtags.slice(0, 8).map((tag) => {
              const cleaned = String(tag).trim().replace(/\s+/g, '');
              return cleaned.startsWith('#') ? cleaned : `#${cleaned}`;
            })
          : fallbackPost.hashtags;

      const keyTakeaways =
        Array.isArray(parsed.articleKeyTakeaways) && parsed.articleKeyTakeaways.length > 0
          ? parsed.articleKeyTakeaways.slice(0, 6).map((t) => String(t).trim())
          : fallbackPost.article.keyTakeaways;

      const nowIso = new Date().toISOString();
      const post: GeneratedSocialPost = {
        id: `social_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        brandPresetId: activeBrand.id,
        brandName: activeBrand.brandName,
        styleId: styleDef.id,
        styleLabel: styleDef.label,
        topic: request.topic.trim(),
        ticker: matchedStock?.ticker ?? normalizedTicker ?? undefined,
        hookVariants: normalizedHooks,
        selectedHookIndex: 0,
        feedPostBody,
        feedPostCharCount: feedPostBody.length,
        hashtags,
        pollPrompt,
        article: {
          seoHeadline,
          seoHeadlineChars: seoHeadline.length,
          markdownBody: articleMarkdown,
          wordCount: articleWordCount,
          readingTimeMin: Math.max(5, Math.round(articleWordCount / 220)),
          keyTakeaways,
        },
        sebiDisclaimerApplied: true,
        modelUsed: candidate.model,
        sourceMode: candidate.sourceMode,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };

      return {
        post,
        fallbackUsed: false,
        latencyMs: Date.now() - startedAt,
      };
    } catch {
      // Try fallback model or deterministic fallback
    }
  }

  return {
    post: fallbackPost,
    fallbackUsed: true,
    latencyMs: Date.now() - startedAt,
  };
}
