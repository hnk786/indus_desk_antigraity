import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeterministicSocialPack,
  createDefaultPublisherConfig,
  maskPublisherConfig,
  signWebhookPayload,
  type StudioCatalyst,
} from './socialPublisherService.ts';

test('buildDeterministicSocialPack produces all 5 platform outputs within platform limits', () => {
  const cat: StudioCatalyst = {
    id: 'cat_test_1',
    kind: 'Q3_EARNINGS',
    badge: 'Q3 Earnings',
    title: 'TCS Q3 FY27 Earnings Preview & Volatility Check Ahead of Active Monthly Expiry',
    summary: 'T-16d · Jan RV 17%',
    ticker: 'TCS',
    facts: [
      'Result Date: 12 Jan 2027 (After Market)',
      'CMP: ₹2,475 | VGM Grade: A',
      'January Avg Return: +2.8% (Win Rate 75%)',
      'January Avg Realized Vol: 17%',
    ],
  };

  const pack = buildDeterministicSocialPack(cat, 'VectorEdge', 'Research only. Not SEBI advice.');
  assert.ok(pack.linkedinHook.length <= 140, `Hook too long: ${pack.linkedinHook.length}`);
  assert.ok(pack.linkedinBody.includes('VectorEdge'));
  assert.ok(pack.xThread.length >= 4);
  for (const tw of pack.xThread) {
    assert.ok(tw.length <= 280, `Tweet too long: ${tw.length}`);
  }
  assert.ok(pack.instagramSlides.length >= 4);
  assert.ok(pack.telegramHtml.includes('<b>'));
  assert.ok(pack.reelScript.length > 30);
  assert.ok(pack.hashtags.length >= 4);
});

test('signWebhookPayload computes deterministic sha256 HMAC signature', () => {
  const sig1 = signWebhookPayload('{"hello":"world"}', 'my-secret');
  const sig2 = signWebhookPayload('{"hello":"world"}', 'my-secret');
  const sig3 = signWebhookPayload('{"hello":"other"}', 'my-secret');
  assert.ok(sig1.startsWith('sha256='));
  assert.equal(sig1, sig2);
  assert.notEqual(sig1, sig3);
});

test('maskPublisherConfig never exposes raw webhookSecret', () => {
  const cfg = {
    ...createDefaultPublisherConfig(),
    webhookSecret: 'super-secret-value-123',
  };
  const masked = maskPublisherConfig(cfg);
  assert.equal(masked.webhookSecretConfigured, true);
  assert.equal('webhookSecret' in masked, false);
  assert.equal(masked.requireApproval, true);
  assert.equal(masked.autoDraftEnabled, false);
});
