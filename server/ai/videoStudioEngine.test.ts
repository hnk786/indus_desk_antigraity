import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeedDataset } from '../../src/data/seedDataset.ts';
import {
  buildDeterministicVoiceoverScript,
  ensureWavBuffer,
  estimateWavDurationSec,
  resolveBrandWatermark,
  sanitizeReelCopy,
  synthesizeVoiceoverWithGeminiTts,
} from './videoStudioEngine.ts';

test('resolveBrandWatermark assigns Unlearning Technicals with swipe suppression on UT decks', () => {
  const ut = resolveBrandWatermark('UT');
  assert.equal(ut.brandWatermark, 'Unlearning Technicals');
  assert.equal(ut.suppressSwipePrompt, true);

  const bbb = resolveBrandWatermark('BBB');
  assert.equal(bbb.brandWatermark, 'Indus Equity Desk');
  assert.equal(bbb.suppressSwipePrompt, false);
});

test('sanitizeReelCopy strips all Swipe prompts when suppressSwipePrompt is true', () => {
  const cleaned = sanitizeReelCopy('RSI Divergence Masterclass. Swipe › to see lesson 2. Keep swiping!', true);
  assert.equal(/swipe/i.test(cleaned), false);
  assert.match(cleaned, /RSI Divergence Masterclass/);
});

test('buildDeterministicVoiceoverScript produces 45-60s slide-synced cues across all decks with zero Swipe on UT', () => {
  const dataset = buildSeedDataset();
  for (const deck of dataset.scheduledCarousels) {
    const template = dataset.customPdfTemplates.find((t) => t.id === deck.templateId);
    assert.ok(template, `Template missing for ${deck.badge}`);
    const stock = deck.ticker
      ? dataset.stocks.find((s) => s.ticker === deck.ticker)
      : undefined;

    const script = buildDeterministicVoiceoverScript(deck, template, stock);
    assert.equal(script.cues.length, template.pages.length);
    assert.ok(
      script.totalDurationSec >= 45 && script.totalDurationSec <= 60,
      `Expected 45-60s duration for ${deck.badge}, got ${script.totalDurationSec}s`
    );

    if (deck.badge === 'UT') {
      assert.equal(script.brandWatermark, 'Unlearning Technicals');
      assert.equal(script.suppressSwipePrompt, true);
      assert.equal(/swipe/i.test(script.fullTranscript), false, 'UT transcript must contain zero Swipe prompts');
      for (const cue of script.cues) {
        assert.equal(/swipe/i.test(cue.captionHeadline), false);
      }
    } else {
      assert.equal(script.brandWatermark, 'Indus Equity Desk');
    }
  }
});

test('ensureWavBuffer does not double-wrap RIFF WAV files and wraps raw PCM cleanly', () => {
  const rawPcm = Buffer.alloc(48000, 1); // 1.0 sec at 24kHz 16-bit mono
  const wrapped = ensureWavBuffer(rawPcm, 24000, 1, 16);
  assert.equal(wrapped.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wrapped.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wrapped.length, rawPcm.length + 44);
  assert.equal(estimateWavDurationSec(wrapped), 1);

  // Passing an already-wrapped WAV must return identical length without double-wrapping
  const rechecked = ensureWavBuffer(wrapped, 24000, 1, 16);
  assert.equal(rechecked.length, wrapped.length);
});

test('synthesizeVoiceoverWithGeminiTts returns graceful Web Speech fallback when AI client is null', async () => {
  const res = await synthesizeVoiceoverWithGeminiTts(
    null,
    'Welcome to Indus Equity Desk. Today we examine HDFC Bank valuation multiples.',
    'Kore'
  );
  assert.equal(res.ok, false);
  assert.equal(res.fallbackToWebSpeech, true);
  assert.equal(res.voiceName, 'Kore');
  assert.ok((res.fallbackReason || '').length > 10);
});
