import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getConvictionDisplay,
  getDataSourceDisplay,
  getOiDisplay,
  getSignalDisplay,
  TONE_CLASSES,
} from './setupDisplayLabels.ts';

test('getSignalDisplay maps known Hilega and Altron enums to plain English', () => {
  const hm = getSignalDisplay('LOW_BREAKDOWN_SHORT');
  assert.equal(hm.label, 'Breakdown · Short');
  assert.equal(hm.tone, 'bear');

  const alt = getSignalDisplay('ALTRON_LONG_CONFIRMED');
  assert.equal(alt.label, 'Breakout Confirmed');
  assert.equal(alt.tone, 'bull');

  const fallback = getSignalDisplay('SOME_NEW_BULL_SETUP');
  assert.equal(fallback.label, 'Some New Bull Setup');
  assert.equal(fallback.tone, 'bull');
});

test('getConvictionDisplay, getOiDisplay, and getDataSourceDisplay return light/dark safe tones', () => {
  assert.equal(getConvictionDisplay('DOUBLE_ALIGNED_PLUS').label, 'Apex Setup');
  assert.equal(getConvictionDisplay('CONTRARIAN_TURN').label, 'Early Turn');
  assert.equal(getOiDisplay('LONG_BUILDUP').label, 'Long Buildup');
  assert.equal(getDataSourceDisplay('UPSTOX_LIVE (CACHE)').label, 'Cached');
  assert.equal(getDataSourceDisplay('UPSTOX_LIVE').label, 'Live');

  for (const cls of Object.values(TONE_CLASSES)) {
    assert.ok(cls.length > 0);
  }
});
