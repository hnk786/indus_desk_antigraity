import test from 'node:test';
import assert from 'node:assert/strict';
import type { GoogleGenAI } from '@google/genai';
import {
  runEditorialAutopilotForDay,
  runFullWeekEditorialAutopilot,
} from './carouselAutopilot';
import { buildSeedDataset } from '../../src/data/seedDataset';

test('runEditorialAutopilotForDay injects live metrics, calls gemini-3.8-flash with thinkingBudget: 0, enforces maxChars, and syncs companion post', async () => {
  const dataset = buildSeedDataset();
  const tueTemplate = dataset.customPdfTemplates.find((t) => t.dayOfWeek === 'Tuesday');
  assert.ok(tueTemplate, 'Tuesday BBB template must exist');

  const capturedCalls: Array<{ model: string; thinkingBudget?: number }> = [];
  const narrativeSlots = tueTemplate.pages.flatMap((p) =>
    p.slots.filter((s) => s.bindingType === 'AI_NARRATIVE')
  );

  const mockAi = {
    models: {
      generateContent: async (args: {
        model: string;
        config?: { thinkingConfig?: { thinkingBudget?: number }; responseSchema?: unknown };
      }) => {
        capturedCalls.push({
          model: args.model,
          thinkingBudget: args.config?.thinkingConfig?.thinkingBudget,
        });

        // Distinguish carousel narrative schema call vs companion post call
        if (args.model === 'gemini-3.8-flash') {
          return {
            text: JSON.stringify({
              slots: narrativeSlots.map((slot) => ({
                id: slot.id,
                text: `**$P/E$** at $\\sim 18\\%$ with $\\text{Rs. 25,000 cr/mo}$ SIPs. Institutional synthesis for ${slot.label} exceeding budget `.repeat(3),
              })),
            }),
          };
        }

        return {
          text: JSON.stringify({
            title: 'TCS Bull Base Bear Companion Note',
            hooks: [
              'Hook 1: Why TCS margin expansion matters now.',
              'Hook 2: Reverse DCF implies 11.4% FCF CAGR.',
              'Hook 3: Institutional delivery at 68.4% confirms accumulation.',
            ],
            postBody: 'Compact institutional LinkedIn feed post grounded in live NSE data.',
            articleHeadline: 'TCS 12M Valuation Matrix: Bull, Base & Bear Institutional Deep Dive',
            articleMarkdown: '## Executive Summary\nFull long-form LinkedIn article with scenario table.',
            hashtags: ['#IndianEquities', '#Nifty500', '#IndusEquityDesk'],
            pollQuestion: 'Which TCS scenario plays out over FY27?',
            pollOptions: ['Bull Case', 'Base Case', 'Bear Case', 'Range-bound'],
            dataPointsUsed: ['TCS CMP', 'ROCE 64.2%'],
          }),
        };
      },
    },
  } as unknown as GoogleGenAI;

  const result = await runEditorialAutopilotForDay(mockAi, dataset, {
    dayOfWeek: 'Tuesday',
    template: tueTemplate,
    override: {
      ticker: 'TCS',
      topic: 'TCS Bull Base Bear Live Valuation Matrix',
      styleId: 'institutional_research_note',
    },
  });

  assert.equal(result.deck.dayOfWeek, 'Tuesday');
  assert.equal(result.deck.badge, 'BBB');
  assert.equal(result.deck.ticker, 'TCS');
  assert.equal(result.deck.status, 'READY');
  assert.equal(result.deck.modelUsed, 'gemini-3.8-flash');

  // Verify gemini-3.8-flash was invoked with thinkingBudget: 0
  const primaryCall = capturedCalls.find((c) => c.model === 'gemini-3.8-flash');
  assert.ok(primaryCall, 'Expected gemini-3.8-flash call');
  assert.equal(primaryCall.thinkingBudget, 0);

  // Verify maxChars hard enforcement, zero ellipsis truncation, and zero raw LaTeX/Markdown
  for (const slot of narrativeSlots) {
    const val = result.deck.filledSlots[slot.id];
    assert.ok(val && val.length > 0, `Expected filled value for ${slot.id}`);
    assert.ok(
      val.length <= slot.maxChars,
      `Slot ${slot.id} length ${val.length} exceeded maxChars ${slot.maxChars}`
    );
    assert.equal(val.includes('...'), false, `Slot ${slot.id} must never truncate with ellipsis: ${val}`);
    assert.equal(val.includes('\\sim'), false, `Slot ${slot.id} leaked LaTeX \\sim: ${val}`);
    assert.equal(val.includes('\\text'), false, `Slot ${slot.id} leaked LaTeX \\text: ${val}`);
    assert.equal(val.includes('**'), false, `Slot ${slot.id} leaked Markdown **: ${val}`);
  }

  // Verify metric slots injected live TCS values
  const metricSlot = tueTemplate.pages
    .flatMap((p) => p.slots)
    .find((s) => s.bindingType === 'METRIC' && s.metricKey === 'companyName');
  if (metricSlot) {
    assert.match(result.deck.filledSlots[metricSlot.id], /Tata Consultancy/i);
  }

  // Verify synced companion post + full LinkedIn article
  assert.equal(result.deck.companionPost.styleId, 'institutional_research_note');
  assert.ok(result.deck.companionPost.hookVariants.length >= 3);
  assert.ok(result.deck.companionPost.article.markdownBody.length > 20);
});

test('runFullWeekEditorialAutopilot generates all 6 Monday-Saturday decks deterministically when Gemini is unavailable', async () => {
  const dataset = buildSeedDataset();
  const result = await runFullWeekEditorialAutopilot(null, dataset);

  assert.equal(result.decks.length, 6);
  assert.deepEqual(
    result.decks.map((d) => `${d.dayOfWeek}:${d.badge}`),
    [
      'Monday:HH',
      'Tuesday:BBB',
      'Wednesday:IX',
      'Thursday:SD',
      'Friday:WT',
      'Saturday:UT',
    ]
  );

  const satDeck = result.decks.find((d) => d.dayOfWeek === 'Saturday');
  assert.ok(satDeck, 'Saturday deck must exist');
  assert.equal(satDeck.brandPresetId, 'unlearning_technicals');
  assert.ok(Object.keys(satDeck.filledSlots).length >= 16, 'Saturday 7-lesson masterclass should populate all slide slots');
  assert.ok(satDeck.companionPost.article.markdownBody.length > 50);
});
