import test from 'node:test';
import assert from 'node:assert/strict';
import type { GoogleGenAI } from '@google/genai';
import { buildSeedDataset } from '../../src/data/seedDataset.ts';
import {
  buildSeedBrandPresets,
  buildSeedGeneratedPosts,
  SOCIAL_STYLES,
} from '../../src/data/socialStudioSeed.ts';
import {
  buildDeterministicSocialPost,
  generateSocialContentWithGemini,
  SOCIAL_FALLBACK_MODEL,
  SOCIAL_PRIMARY_MODEL,
} from './socialContentEngine.ts';

const seedDataset = buildSeedDataset();
const presets = buildSeedBrandPresets();
const seededPosts = buildSeedGeneratedPosts();

test('Seeded brand presets include Indus Equity Desk and Unlearning Technicals with Haroon Kotadiya credentials', () => {
  assert.equal(presets.length, 2);
  const indus = presets.find((p) => p.id === 'indus_equity_desk');
  const ut = presets.find((p) => p.id === 'unlearning_technicals');
  assert.ok(indus);
  assert.ok(ut);
  assert.equal(indus.colors.primary, '#070B14');
  assert.equal(indus.colors.secondary, '#10B981');
  assert.equal(indus.colors.accent, '#F59E0B');
  assert.equal(ut.colors.primary, '#0A1628');
  assert.equal(ut.colors.secondary, '#FAF8F5');
  assert.equal(ut.colors.accent, '#D97706');
  assert.equal(ut.monogram, 'UT');
  assert.equal(indus.authorName, 'Haroon Kotadiya');
  assert.equal(ut.authorCredentials, 'Equity research | Unlearning Technicals');
});

test('Seeded posts cover Style 6 Bull vs Bear 4-option Poll and hooks inside 140-char fold', () => {
  assert.equal(seededPosts.length, 4);
  for (const post of seededPosts) {
    assert.equal(post.hookVariants.length, 3);
    for (const h of post.hookVariants) {
      assert.ok(h.text.length <= 140, `Seed hook exceeded 140 chars: ${h.text.length}`);
      assert.equal(h.fitsMobileFold, true);
    }
    assert.ok(post.article.seoHeadline.length <= 100);
    assert.ok(post.article.markdownBody.includes('| --- |'));
    assert.ok(post.article.markdownBody.toLowerCase().includes('sebi'));
  }

  const pollPost = seededPosts.find((p) => p.styleId === 'bull_vs_bear_poll');
  assert.ok(pollPost?.pollPrompt);
  assert.equal(pollPost.pollPrompt.options.length, 4);
});

test('All 8 selectable LinkedIn styles generate deterministic packages cleanly', () => {
  assert.equal(SOCIAL_STYLES.length, 8);
  const hdfc = seedDataset.stocks.find((s) => s.ticker === 'HDFCBANK');
  assert.ok(hdfc);

  for (const style of SOCIAL_STYLES) {
    const generated = buildDeterministicSocialPost(
      {
        brandPresetId: presets[0].id,
        styleId: style.id,
        topic: 'HDFC Bank Institutional Cycle Analysis',
        ticker: 'HDFCBANK',
      },
      presets[0],
      hdfc
    );

    assert.equal(generated.styleId, style.id);
    assert.equal(generated.hookVariants.length, 3);
    for (const h of generated.hookVariants) {
      assert.ok(h.text.length <= 140, `${style.id} hook > 140 chars`);
    }
    assert.ok(generated.article.seoHeadline.length <= 100);
    assert.ok(generated.article.markdownBody.includes('## '));
    assert.ok(generated.article.markdownBody.includes('| --- |'));
    assert.ok(generated.article.markdownBody.toLowerCase().includes('sebi'));

    if (style.id === 'bull_vs_bear_poll') {
      assert.ok(generated.pollPrompt);
      assert.equal(generated.pollPrompt.options.length, 4);
    } else {
      assert.equal(generated.pollPrompt, undefined);
    }

    if (style.id === 'carousel_companion') {
      assert.ok(
        generated.feedPostCharCount >= 850 && generated.feedPostCharCount <= 1250,
        `Carousel Companion length ${generated.feedPostCharCount} outside expected compact range`
      );
    }
  }
});

test('generateSocialContentWithGemini calls gemini-3.8-flash with thinkingBudget 0 and falls back to gemini-3.5-flash-lite', async () => {
  const calledModels: string[] = [];
  let capturedThinkingBudget: number | undefined;

  const mockAi = {
    models: {
      generateContent: async (args: {
        model: string;
        config?: { thinkingConfig?: { thinkingBudget?: number } };
      }) => {
        calledModels.push(args.model);
        capturedThinkingBudget = args.config?.thinkingConfig?.thinkingBudget;
        if (args.model === SOCIAL_PRIMARY_MODEL) {
          throw new Error('HTTP 429 rate limited');
        }
        return {
          text: JSON.stringify({
            hookVariants: [
              { label: 'Hook A', angle: 'Valuation', text: 'TCS at 28.4x Fwd P/E and 64.2% ROCE: the institutional numbers most feeds miss.' },
              { label: 'Hook B', angle: 'Flows', text: '68.4% NSE cash delivery in TCS tells a different story than headline IT noise.' },
              { label: 'Hook C', angle: 'Margins', text: 'GenAI migration pipelines are reshaping FY27 Indian IT operating leverage.' },
            ],
            feedPostBody:
              'TCS at 28.4x Fwd P/E and 64.2% ROCE: the institutional numbers most feeds miss.\n\n1. Bull point A\n2. Bull point B\n3. Bull point C\n\n#TCS #Nifty50',
            hashtags: ['#TCS', '#IndianIT', '#Nifty50'],
            pollQuestion: 'What drives TCS multiples over the next 4 quarters?',
            pollOptions: [
              'US BFSI recovery',
              'EBIT margin >= 26%',
              'GenAI deal TCV jump',
              'Stays rangebound',
            ],
            articleSeoHeadline: 'TCS FY27 Institutional Analysis: Margin Durability & Cash Conversion',
            articleMarkdownBody: seededPosts[0].article.markdownBody,
            articleKeyTakeaways: ['64.2% ROCE', '68.4% delivery'],
          }),
        };
      },
    },
  } as unknown as GoogleGenAI;

  const res = await generateSocialContentWithGemini(
    mockAi,
    {
      brandPresetId: 'indus_equity_desk',
      styleId: 'bull_vs_bear_poll',
      topic: 'TCS FY27 Institutional Margin Analysis',
      ticker: 'TCS',
    },
    presets,
    seedDataset.stocks
  );

  assert.deepEqual(calledModels, [SOCIAL_PRIMARY_MODEL, SOCIAL_FALLBACK_MODEL]);
  assert.equal(capturedThinkingBudget, 0);
  assert.equal(res.fallbackUsed, false);
  assert.equal(res.post.sourceMode, 'GEMINI_35_FLASH_LITE');
  assert.equal(res.post.pollPrompt?.options.length, 4);
  assert.equal(res.post.hookVariants.length, 3);
});
