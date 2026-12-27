import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAssCaptions,
  extractHeroStat,
  pickVoicePresetForCatalyst,
} from './reelVoiceRouter.ts';

test('pickVoicePresetForCatalyst routes each Reel type to the right VoiceStudio voice and theme', () => {
  const earn = pickVoicePresetForCatalyst('Q3_EARNINGS');
  assert.equal(earn.voiceId, '258c3b9c');
  assert.equal(earn.theme, 'EDITORIAL_WARM');

  const macro = pickVoicePresetForCatalyst('MACRO_POLICY');
  assert.equal(macro.id, 'news_anchor');
  assert.equal(macro.theme, 'NEWSROOM_DARK');
  assert.ok(macro.instruct);

  const edge = pickVoicePresetForCatalyst('EDGE_APLUS');
  assert.equal(edge.id, 'energetic');
  assert.equal(edge.theme, 'SIGNAL_TERMINAL');

  const flow = pickVoicePresetForCatalyst('FII_DII_FLOW');
  assert.equal(flow.id, 'corporate');
  assert.equal(flow.theme, 'SLATE_INSTITUTIONAL');

  const rrg = pickVoicePresetForCatalyst('SECTOR_RRG');
  assert.equal(rrg.id, 'narrator');

  const mf = pickVoicePresetForCatalyst('MF_FLOW');
  assert.equal(mf.voiceId, '258c3b9c');
});

test('extractHeroStat pulls punchy stat tokens from slide copy', () => {
  assert.equal(extractHeroStat('January Avg Realized Vol: 37%'), '37%');
  assert.equal(extractHeroStat('CMP ₹3,430 | VGM F'), '₹3,430');
  assert.equal(extractHeroStat('Countdown T-11d before print'), 'T-11d');
  assert.equal(extractHeroStat('Manage risk before entry'), null);
});

test('buildAssCaptions emits valid ASS pop-caption Dialogue lines covering duration', () => {
  const ass = buildAssCaptions({
    script: 'DMART reports Q3 earnings on January seventh with 37% volatility.',
    durationSec: 10.0,
    theme: 'EDITORIAL_WARM',
    wordsPerChunk: 3,
  });
  assert.ok(ass.includes('[Script Info]'));
  assert.ok(ass.includes('PlayResX: 1080'));
  assert.ok(ass.includes('PlayResY: 1920'));
  const lines = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.ok(lines.length >= 3);
  assert.ok(lines[0].includes('0:00:00.00'));
  assert.ok(lines[lines.length - 1].includes('0:00:10.00'));
  assert.ok(lines.some((l) => l.includes('37%')));
});
