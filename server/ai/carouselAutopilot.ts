import { Type, type GoogleGenAI } from '@google/genai';
import type {
  AutopilotQueueOverride,
  CustomPdfTemplate,
  MarketDataset,
  PdfTemplateSlot,
  PublishingDay,
  ScheduledCarouselDeck,
  SocialPostStyleId,
} from '../../src/types/market.ts';
import {
  fitTextToCharBudget,
  getDayScheduleConfig,
  resolveDeskMetricValue,
  sanitizePdfText,
  WEEKLY_EDITORIAL_SCHEDULE,
} from '../../src/utils/pdfTemplateEngine.ts';
import {
  buildDeterministicNarrativeForSlot,
  buildFilledSlotsDeterministically,
} from '../../src/data/carouselAutopilotSeed.ts';
import { generateSocialContentWithGemini } from './socialContentEngine.ts';

const PRIMARY_AUTOPILOT_MODEL = 'gemini-3.8-flash';
const FALLBACK_AUTOPILOT_MODEL = 'gemini-3.5-flash-lite';

export interface AutopilotRunInput {
  dayOfWeek: PublishingDay;
  template: CustomPdfTemplate;
  override?: Partial<AutopilotQueueOverride>;
}

export interface AutopilotRunOutput {
  deck: ScheduledCarouselDeck;
  latencyMs: number;
  fallbackUsed: boolean;
}

function getScheduledDateLabel(dayOfWeek: PublishingDay): string {
  const labels: Record<PublishingDay, string> = {
    Monday: 'Mon, Next Release',
    Tuesday: 'Tue, Next Release',
    Wednesday: 'Wed, Next Release',
    Thursday: 'Thu, Next Release',
    Friday: 'Fri, Next Release',
    Saturday: 'Sat, Masterclass Release',
  };
  return labels[dayOfWeek] ?? dayOfWeek;
}

function enforceCharBudget(text: string, maxChars: number): string {
  return fitTextToCharBudget(sanitizePdfText(text), maxChars);
}

async function generateNarrativeSlotsWithGemini(
  ai: GoogleGenAI | null,
  narrativeSlots: PdfTemplateSlot[],
  context: {
    dayOfWeek: PublishingDay;
    badge: string;
    seriesTitle: string;
    topic: string;
    customAngle?: string;
    dataset: MarketDataset;
    ticker?: string;
  }
): Promise<{ values: Record<string, string>; modelUsed: string; fallbackUsed: boolean }> {
  const fallbackValues: Record<string, string> = {};
  for (const slot of narrativeSlots) {
    fallbackValues[slot.id] = buildDeterministicNarrativeForSlot(
      slot,
      context.dayOfWeek,
      context.topic,
      context.dataset,
      context.ticker
    );
  }

  if (!ai || narrativeSlots.length === 0) {
    return {
      values: fallbackValues,
      modelUsed: 'Indus Desk Live Metrics + Deterministic Copy Engine',
      fallbackUsed: true,
    };
  }

  const stock = context.ticker
    ? context.dataset.stocks.find(
        (s) => s.ticker.toUpperCase() === context.ticker?.toUpperCase()
      )
    : undefined;
  const latestFlow = context.dataset.fiiDiiFlows[context.dataset.fiiDiiFlows.length - 1];
  const brent = context.dataset.commoditiesExtended.find((c) => c.id === 'brent_crude');
  const fx = context.dataset.commoditiesExtended.find((c) => c.id === 'usd_inr');

  const slotSpecText = narrativeSlots
    .map((s) => {
      const targetChars = Math.max(5, Math.floor(s.maxChars * 0.85));
      return `- id: "${s.id}" | slide: ${s.pageIndex + 1} | label: "${s.label}" | targetChars: ${targetChars} (hardMax: ${s.maxChars})`;
    })
    .join('\n');

  const activeSector = stock?.sector ?? 'Nifty 500';
  const prompt = `Populate EVERY narrative slot for an Indian institutional LinkedIn PDF carousel deck.
Series: ${context.badge} | ${context.seriesTitle} (${context.dayOfWeek})
Topic: ${context.topic}
${context.customAngle ? `Editorial Angle: ${context.customAngle}` : ''}
${
  context.badge === 'UT'
    ? 'SPECIAL REQUIREMENT: This is the Saturday Unlearning Technicals 7-Lesson Masterclass — deliver 7 cohesive, progressively deeper institutional trading lessons in one complete deck.'
    : ''
}
Live Indus Equity Desk Grounding (${context.dataset.asOfDate}):
- Featured Stock: ${
    stock
      ? `${stock.ticker} (${stock.name}, ${stock.sector}): CMP Rs.${stock.cmp}, 1D ${stock.change1dPct}%, Fwd P/E ${stock.fwdPe}x, ROCE ${stock.rocePct}%, ROE ${stock.roePct}%, VGM ${stock.vgmGrade} (${stock.vgmScore}/100), Delivery ${stock.deliveryPct}%. Thesis: ${stock.thesisSummary}`
      : 'Broad Nifty 500 Institutional Coverage'
  }
- Latest Flows: FII ${latestFlow?.fiiNetCr ?? 2184} cr, DII ${latestFlow?.diiNetCr ?? 1462} cr
- Macro: Brent $${brent?.lastValue ?? 90.7}/bbl, USD/INR ${fx?.lastValue ?? 92.52}

STRICT RULES:
1. Return one entry per slotId below.
2. Write complete, self-contained sentences strictly UNDER each slot's targetChars (85% of hardMax) so no sentence is ever truncated or clipped!
3. NEVER use LaTeX or Markdown delimiters ($, \\sim, ~, **, \\text{...}, backticks). Use clean plain ASCII such as "Rs. 25,000 cr/mo", "P/E", "65 bps", and genuine USD prices like "$90.7/bbl".
4. Keep peer tickers strictly within the active sector (${activeSector}) — never mix IT or Metals tickers into an Auto deck, and for BFSI Industry X-Ray decks use banking unit economics (Interest Income, NIM %, Cost-to-Income, RoA %) rather than manufacturing raw-material metrics.
5. For score/severity slots ending in "/5" (e.g. "4/5"), return strictly "N/5" where N is an integer 1 to 5.

Slots to fill:
${slotSpecText}`;

  const modelsToTry = [PRIMARY_AUTOPILOT_MODEL, FALLBACK_AUTOPILOT_MODEL];
  for (const modelName of modelsToTry) {
    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            systemInstruction:
              'You are the Managing Editor of Indus Equity Desk and Unlearning Technicals. Fill PDF carousel text boxes strictly within their character budgets using real numbers.',
            thinkingConfig: { thinkingBudget: 0 },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                slots: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      text: { type: Type.STRING },
                    },
                    required: ['id', 'text'],
                  },
                },
              },
              required: ['slots'],
            },
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Autopilot Gemini timeout')), 16000)
        ),
      ]);

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        slots?: Array<{ id?: string; text?: string }>;
      };
      if (Array.isArray(parsed.slots) && parsed.slots.length > 0) {
        const merged = { ...fallbackValues };
        const byId = new Map(narrativeSlots.map((s) => [s.id, s]));
        for (const item of parsed.slots) {
          if (!item?.id || typeof item.text !== 'string') continue;
          const slotDef = byId.get(item.id);
          if (!slotDef) continue;
          const trimmed = item.text.trim();
          if (trimmed.length > 0) {
            merged[item.id] = enforceCharBudget(trimmed, slotDef.maxChars);
          }
        }
        return {
          values: merged,
          modelUsed: modelName,
          fallbackUsed: false,
        };
      }
    } catch {
      // Fall through to next model or deterministic fallback
    }
  }

  return {
    values: fallbackValues,
    modelUsed: 'Indus Desk Live Metrics + Deterministic Copy Engine',
    fallbackUsed: true,
  };
}

/**
 * Runs the Editorial Autopilot for a single publishing day (Mon-Sat):
 * 1. Injects live Indus Equity Desk metrics into all METRIC-bound PDF slots.
 * 2. Populates all AI_NARRATIVE slots within their box char budgets using gemini-3.8-flash (thinkingBudget: 0).
 * 3. Simultaneously synthesizes the companion LinkedIn Feed Post (3 hooks + optional poll) & Full LinkedIn Article in the selected 8-style format.
 */
export async function runEditorialAutopilotForDay(
  ai: GoogleGenAI | null,
  dataset: MarketDataset,
  input: AutopilotRunInput
): Promise<AutopilotRunOutput> {
  const startedAt = Date.now();
  const sched = getDayScheduleConfig(input.dayOfWeek);
  const queueDefault = dataset.autopilotQueue?.find((q) => q.dayOfWeek === input.dayOfWeek);

  const ticker = input.override?.ticker ?? queueDefault?.ticker ?? sched.defaultTicker;
  const topic = (input.override?.topic || queueDefault?.topic || sched.defaultTopic).trim();
  const customAngle = input.override?.customAngle ?? queueDefault?.customAngle ?? sched.description;
  const styleId: SocialPostStyleId =
    input.override?.styleId ?? queueDefault?.styleId ?? sched.defaultStyleId;
  const brandPresetId =
    input.override?.brandPresetId ??
    queueDefault?.brandPresetId ??
    input.template.brandPresetId ??
    sched.brandPresetId;

  const filledSlots = buildFilledSlotsDeterministically(
    input.template,
    dataset,
    input.dayOfWeek,
    topic,
    ticker
  );

  // Refresh all metric-bound slots directly from live Indus Equity Desk numbers
  const narrativeSlots: PdfTemplateSlot[] = [];
  for (const page of input.template.pages) {
    for (const slot of page.slots) {
      if (slot.bindingType === 'METRIC' && slot.metricKey) {
        filledSlots[slot.id] = resolveDeskMetricValue(slot.metricKey, dataset, ticker);
      } else if (slot.bindingType === 'STATIC') {
        filledSlots[slot.id] = slot.staticValue || slot.rawToken;
      } else {
        narrativeSlots.push(slot);
      }
    }
  }

  // Run slide narrative synthesis and 8-style companion post/article generation in parallel
  const [narrativeResult, socialResult] = await Promise.all([
    generateNarrativeSlotsWithGemini(ai, narrativeSlots, {
      dayOfWeek: input.dayOfWeek,
      badge: input.template.badge,
      seriesTitle: input.template.seriesTitle,
      topic,
      customAngle,
      dataset,
      ticker,
    }),
    generateSocialContentWithGemini(
      ai,
      {
        brandPresetId,
        styleId,
        topic,
        ticker,
        customAngle: `${customAngle} Companion post & long-form article synced with the ${input.template.badge} | ${input.template.seriesTitle} (${input.template.pageCount}-slide PDF carousel).`,
      },
      dataset.brandPresets,
      dataset.stocks
    ),
  ]);

  Object.assign(filledSlots, narrativeResult.values);

  const nowIso = new Date().toISOString();
  const deck: ScheduledCarouselDeck = {
    id: `deck_${input.dayOfWeek.toLowerCase()}_${input.template.badge.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
    dayOfWeek: input.dayOfWeek,
    scheduledDateLabel: getScheduledDateLabel(input.dayOfWeek),
    badge: input.template.badge,
    seriesTitle: input.template.seriesTitle,
    templateId: input.template.id,
    templateName: input.template.name,
    brandPresetId,
    ticker,
    topic,
    styleId,
    status: 'READY',
    filledSlots,
    companionPost: socialResult.post,
    generatedAtIso: nowIso,
    updatedAtIso: nowIso,
    modelUsed: narrativeResult.modelUsed,
  };

  return {
    deck,
    latencyMs: Date.now() - startedAt,
    fallbackUsed: narrativeResult.fallbackUsed && socialResult.fallbackUsed,
  };
}

/**
 * Generates the entire Monday-Saturday weekly carousel + post + article pipeline in one batch run.
 */
export async function runFullWeekEditorialAutopilot(
  ai: GoogleGenAI | null,
  dataset: MarketDataset,
  queueOverrides?: AutopilotQueueOverride[]
): Promise<{
  decks: ScheduledCarouselDeck[];
  latencyMs: number;
  fallbackUsed: boolean;
}> {
  const startedAt = Date.now();
  const effectiveQueue = queueOverrides ?? dataset.autopilotQueue ?? [];

  const results = await Promise.all(
    WEEKLY_EDITORIAL_SCHEDULE.map((sched) => {
      const template =
        dataset.customPdfTemplates.find((t) => t.dayOfWeek === sched.dayOfWeek) ??
        dataset.customPdfTemplates[0];
      const override = effectiveQueue.find((q) => q.dayOfWeek === sched.dayOfWeek);
      return runEditorialAutopilotForDay(ai, dataset, {
        dayOfWeek: sched.dayOfWeek,
        template,
        override,
      });
    })
  );

  return {
    decks: results.map((r) => r.deck),
    latencyMs: Date.now() - startedAt,
    fallbackUsed: results.every((r) => r.fallbackUsed),
  };
}
