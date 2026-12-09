import type {
  AutopilotQueueOverride,
  CustomPdfTemplate,
  MarketDataset,
  PdfTemplateSlot,
  PublishingDay,
  ScheduledCarouselDeck,
} from '../types/market.ts';
import {
  resolveDeskMetricValue,
  WEEKLY_EDITORIAL_SCHEDULE,
} from '../utils/pdfTemplateEngine.ts';
import {
  DEFAULT_SEBI_DISCLAIMER,
  getSocialStyleById,
} from './socialStudioSeed.ts';
import { countArticleWords } from '../utils/ownerAccess.ts';
import {
  buildBbbMasterTemplate,
  buildHhMasterTemplate,
  buildIxMasterTemplate,
} from './masterCarouselBlueprintsA.ts';
import {
  buildSdMasterTemplate,
  buildUtMasterTemplate,
  buildWtMasterTemplate,
} from './masterCarouselBlueprintsB.ts';
import { resolveFallbackCopyForSlot } from './masterCarouselSlotCopy.ts';

export function buildSeedCustomPdfTemplates(
  syncedAtIso = '2026-11-25T15:45:00+05:30'
): CustomPdfTemplate[] {
  return [
    buildHhMasterTemplate(syncedAtIso),
    buildBbbMasterTemplate(syncedAtIso),
    buildIxMasterTemplate(syncedAtIso),
    buildSdMasterTemplate(syncedAtIso),
    buildWtMasterTemplate(syncedAtIso),
    buildUtMasterTemplate(syncedAtIso),
  ];
}

export function buildSeedAutopilotQueue(): AutopilotQueueOverride[] {
  return WEEKLY_EDITORIAL_SCHEDULE.map((s) => ({
    dayOfWeek: s.dayOfWeek,
    ticker: s.defaultTicker,
    topic: s.defaultTopic,
    customAngle: s.description,
    styleId: s.defaultStyleId,
    brandPresetId: s.brandPresetId,
  }));
}

export function buildDeterministicNarrativeForSlot(
  slot: PdfTemplateSlot,
  dayOfWeek: PublishingDay,
  topic: string,
  dataset: MarketDataset,
  ticker?: string
): string {
  return resolveFallbackCopyForSlot(slot, dayOfWeek, topic, dataset, ticker);
}

export function buildFilledSlotsDeterministically(
  template: CustomPdfTemplate,
  dataset: MarketDataset,
  dayOfWeek: PublishingDay,
  topic: string,
  ticker?: string
): Record<string, string> {
  const filled: Record<string, string> = {};
  for (const page of template.pages) {
    for (const slot of page.slots) {
      if (slot.bindingType === 'METRIC' && slot.metricKey) {
        filled[slot.id] = resolveDeskMetricValue(slot.metricKey, dataset, ticker);
      } else if (slot.bindingType === 'STATIC') {
        filled[slot.id] = slot.staticValue || slot.rawToken;
      } else {
        filled[slot.id] = buildDeterministicNarrativeForSlot(
          slot,
          dayOfWeek,
          topic,
          dataset,
          ticker
        );
      }
    }
  }
  return filled;
}

const DAY_DATE_LABELS: Record<PublishingDay, string> = {
  Monday: 'Mon, 30 Nov 2026',
  Tuesday: 'Tue, 01 Dec 2026',
  Wednesday: 'Wed, 02 Dec 2026',
  Thursday: 'Thu, 03 Dec 2026',
  Friday: 'Fri, 04 Dec 2026',
  Saturday: 'Sat, 05 Dec 2026',
};

export function buildSeedScheduledCarousels(
  dataset: MarketDataset,
  templates: CustomPdfTemplate[],
  queue: AutopilotQueueOverride[],
  syncedAtIso = '2026-11-25T15:45:00+05:30'
): ScheduledCarouselDeck[] {
  return WEEKLY_EDITORIAL_SCHEDULE.map((sched) => {
    const template =
      templates.find((t) => t.dayOfWeek === sched.dayOfWeek) ?? templates[0];
    const override =
      queue.find((q) => q.dayOfWeek === sched.dayOfWeek) ?? {
        dayOfWeek: sched.dayOfWeek,
        ticker: sched.defaultTicker,
        topic: sched.defaultTopic,
        customAngle: sched.description,
        styleId: sched.defaultStyleId,
        brandPresetId: sched.brandPresetId,
      };

    const filledSlots = buildFilledSlotsDeterministically(
      template,
      dataset,
      sched.dayOfWeek,
      override.topic,
      override.ticker
    );

    const preset =
      dataset.brandPresets.find((b) => b.id === override.brandPresetId) ??
      dataset.brandPresets[0];
    const stock = override.ticker
      ? dataset.stocks.find(
          (s) => s.ticker.toUpperCase() === override.ticker?.toUpperCase()
        )
      : undefined;

    const styleDef = getSocialStyleById(override.styleId);
    const tickerTag = stock
      ? `#${stock.ticker.replace(/[^A-Za-z0-9]/g, '')}`
      : '#Nifty500';
    const brandTag =
      preset.id === 'unlearning_technicals'
        ? '#UnlearningTechnicals'
        : '#IndusEquityDesk';
    const hookA = stock
      ? `${sched.badge} | ${stock.ticker} at Rs. ${Math.round(stock.cmp).toLocaleString('en-IN')} (${stock.vgmGrade} VGM, ${stock.deliveryPct}% delivery): ${override.topic}`.slice(0, 136)
      : `${sched.badge} | ${sched.seriesTitle}: ${override.topic}`.slice(0, 136);
    const hookB = `${sched.dayOfWeek} ${sched.seriesTitle}: ${template.pageCount} institutional slides breaking down ${stock ? stock.name : override.topic}`.slice(0, 136);
    const hookC = `Save this ${template.pageCount}-slide ${sched.seriesTitle} deck before your next NSE 500 review.`.slice(0, 136);

    const feedPostBody = `${hookA}

${sched.description}

Inside this ${template.pageCount}-slide ${sched.badge} | ${sched.seriesTitle} deck:
-> Slide 1: Live Desk Anchor (${dataset.asOfDate}) & framing hook.
-> Slide 2: Core institutional metrics (${stock ? `CMP Rs. ${stock.cmp} | Fwd P/E ${stock.fwdPe}x | ROCE ${stock.rocePct}% | Delivery ${stock.deliveryPct}%` : 'Nifty 50, Bank Nifty, FII/DII flows & Commodity Tape'}).
-> Slides 3-${Math.max(3, template.pageCount - 1)}: Deep-dive transmission, valuation, moat & risk framework.
-> Slide ${template.pageCount}: Desk verdict & quarterly invalidation checkpoints.

Save this carousel for your research notes and comment which NSE 500 name we should dissect next.

${tickerTag} ${brandTag} #IndianEquities #EquityResearch #NSE`;

    const seoHeadline = `${sched.seriesTitle}: ${override.topic}`.slice(0, 98);
    const disclaimer = preset.sebiDisclaimerFooter || DEFAULT_SEBI_DISCLAIMER;
    const markdownBody = `# ${seoHeadline}

## Executive Framing — ${preset.brandName} (${sched.dayOfWeek} · ${sched.badge})

This companion LinkedIn Article accompanies the **${sched.badge} | ${sched.seriesTitle}** (${template.pageCount}-slide PDF carousel) authored by **${preset.authorName}** (${preset.authorCredentials}). Every metric in the carousel and this briefing is anchored directly to live Indus Equity Desk telemetry as of ${dataset.asOfDate}.

## Live Institutional Snapshot

| Telemetry Metric | Live Desk Reading | Analytical Interpretation |
| --- | --- | --- |
| Series & Schedule | ${sched.dayOfWeek} — ${sched.badge} | ${sched.seriesTitle} (${template.pageCount} slides) |
| Subject Focus | ${stock ? `${stock.name} (${stock.ticker})` : 'Nifty 500 Broad Tape'} | ${stock ? `${stock.sector} Sector` : 'Cross-Sector Positioning'} |
| Valuation / Flow Anchor | ${stock ? `CMP Rs. ${stock.cmp} · Fwd P/E ${stock.fwdPe}x · ROCE ${stock.rocePct}%` : 'Nifty 50 24,862 · FII +Rs. 2,184 cr'} | Quantitative Guardrail |
| Institutional Footprint | ${stock ? `Delivery ${stock.deliveryPct}% · VGM Grade ${stock.vgmGrade} (${stock.vgmScore}/100)` : 'DII +Rs. 1,462 cr · USD/INR 92.52'} | Sponsorship Confirmation |

## Deep-Dive Mechanism & Cycle Dynamics

${override.customAngle || sched.description}

Institutional desks separate durable compounders from crowded headline narratives by cross-verifying three layers: capital efficiency (ROCE / ROE stability), cash-flow conversion (Beneish M-Score & 3Y CFO/EBITDA), and cash-market absorption (NSE delivery % alongside 4-month AMFI mutual fund accumulation).

## Key Institutional Takeaways

- Anchor every sector or stock narrative to verifiable balance-sheet ratios and NSE cash-delivery positioning rather than intraday chatter.
- Track macro transmission variables (Brent Crude ~$90.7/bbl, USD/INR ~92.52, LME base metals) directly into EBITDA margin sensitivity bands.
- Revisit the thesis immediately if price breaks structural 200-DMA support on heavy distribution or if quarterly earnings revisions turn negative.

---

*${disclaimer}*`;

    const wordCount = countArticleWords(markdownBody);
    const companionPost = {
      id: `post_auto_${sched.badge.toLowerCase()}_${sched.dayOfWeek.toLowerCase()}`,
      brandPresetId: preset.id,
      brandName: preset.brandName,
      styleId: styleDef.id,
      styleLabel: styleDef.label,
      topic: override.topic,
      ticker: stock?.ticker ?? override.ticker,
      hookVariants: [
        { id: 'hook_1', label: 'Hook A · Data Lead', angle: 'Live desk telemetry inside 140 chars', text: hookA, charCount: hookA.length, fitsMobileFold: hookA.length <= 140 },
        { id: 'hook_2', label: 'Hook B · Carousel Teaser', angle: 'Maximizes document swipes', text: hookB, charCount: hookB.length, fitsMobileFold: hookB.length <= 140 },
        { id: 'hook_3', label: 'Hook C · Save Prompt', angle: 'High-utility bookmark trigger', text: hookC, charCount: hookC.length, fitsMobileFold: hookC.length <= 140 },
      ],
      selectedHookIndex: 0,
      feedPostBody,
      feedPostCharCount: feedPostBody.length,
      hashtags: [tickerTag, brandTag, '#IndianEquities', '#EquityResearch', '#NSE'],
      article: {
        seoHeadline,
        seoHeadlineChars: seoHeadline.length,
        markdownBody,
        wordCount,
        readingTimeMin: Math.max(5, Math.round(wordCount / 220)),
        keyTakeaways: [
          `Synced directly with ${sched.badge} | ${sched.seriesTitle} (${template.pageCount} slides).`,
          'All numeric metrics pulled deterministically from live Indus Equity Desk telemetry.',
          'SEBI educational disclaimer automatically appended for compliance.',
        ],
      },
      sebiDisclaimerApplied: true,
      modelUsed: 'Indus Editorial Autopilot Seed',
      sourceMode: 'SEED' as const,
      createdAtIso: syncedAtIso,
      updatedAtIso: syncedAtIso,
    };

    return {
      id: `deck_${sched.dayOfWeek.toLowerCase()}_${sched.badge.toLowerCase()}`,
      dayOfWeek: sched.dayOfWeek,
      scheduledDateLabel: DAY_DATE_LABELS[sched.dayOfWeek],
      badge: template.badge,
      seriesTitle: template.seriesTitle,
      templateId: template.id,
      templateName: template.name,
      brandPresetId: override.brandPresetId,
      ticker: override.ticker,
      topic: override.topic,
      styleId: override.styleId,
      status: 'READY',
      filledSlots,
      companionPost,
      generatedAtIso: syncedAtIso,
      updatedAtIso: syncedAtIso,
      modelUsed: 'Indus Desk Live Metrics + Official Master PDF Format',
    };
  });
}
