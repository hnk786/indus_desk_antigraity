import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVoiceStudioSpeechPayload,
  DEFAULT_VOICESTUDIO_VOICE_ID,
  sanitizeMediaFilename,
} from './voiceStudioTtsService.ts';
import { wrapCaptionText } from './reelRendererService.ts';

test('buildVoiceStudioSpeechPayload matches VoiceStudio OpenAPI SpeechRequest schema', () => {
  const payload = buildVoiceStudioSpeechPayload({
    text: 'Testing Haroon cloned voice on VectorEdge.',
    speed: 1.05,
    numStep: 32,
  });
  assert.equal(payload.model, 'omnivoice');
  assert.equal(payload.voice, DEFAULT_VOICESTUDIO_VOICE_ID);
  assert.equal(payload.voice, '258c3b9c');
  assert.equal(payload.response_format, 'wav');
  assert.equal(payload.denoise, false);
  assert.equal(payload.num_step, 32);
  assert.equal(payload.speed, 1.05);
});

test('sanitizeMediaFilename blocks path traversal and disallowed extensions', () => {
  assert.equal(sanitizeMediaFilename('pack_123.mp3'), 'pack_123.mp3');
  assert.equal(sanitizeMediaFilename('pack_123.mp4'), 'pack_123.mp4');
  assert.equal(sanitizeMediaFilename('../secret.mp3'), 'secret.mp3');
  assert.equal(sanitizeMediaFilename('bad..file.mp3'), null);
  assert.equal(sanitizeMediaFilename('shell.exe'), null);
});

test('wrapCaptionText wraps long headlines neatly for 1080x1920 vertical reels', () => {
  const wrapped = wrapCaptionText(
    'DMART Q3 FY27 Earnings Preview Ahead of Active Monthly Expiry',
    20,
    5
  );
  const lines = wrapped.split('\n');
  assert.ok(lines.length >= 2 && lines.length <= 5);
  for (const line of lines) {
    assert.ok(line.length <= 24, `Line unexpectedly long: ${line}`);
  }
});
