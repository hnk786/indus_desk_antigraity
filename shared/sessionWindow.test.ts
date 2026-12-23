import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatRunwayCountdown,
  getSessionWindowMeta,
  isBeforeCutoff,
  isBtstWatchCandidate,
  parseIstMinutes,
} from './sessionWindow.ts';

test('parseIstMinutes parses HH:MM strings safely', () => {
  assert.equal(parseIstMinutes('09:15'), 555);
  assert.equal(parseIstMinutes('13:30 IST'), 810);
  assert.equal(parseIstMinutes('invalid'), null);
  assert.equal(parseIstMinutes(null), null);
});

test('getSessionWindowMeta classifies all 5 intraday session buckets', () => {
  assert.equal(getSessionWindowMeta('09:15').bucket, 'MORNING_PRIME');
  assert.equal(getSessionWindowMeta('10:29').bucket, 'MORNING_PRIME');
  assert.equal(getSessionWindowMeta('10:30').bucket, 'MID_MORNING');
  assert.equal(getSessionWindowMeta('12:00').bucket, 'MIDDAY');
  assert.deepEqual(getSessionWindowMeta('12:15').recommendedTargetsPct, [8, 12, 18]);
  assert.equal(getSessionWindowMeta('13:30').bucket, 'LATE');
  assert.equal(getSessionWindowMeta('14:30').bucket, 'FINAL_HOUR');
  assert.equal(getSessionWindowMeta('15:15').isFinalHour, true);
  assert.equal(getSessionWindowMeta('11:00').isLateSession, false);
});

test('formatRunwayCountdown formats remaining market minutes', () => {
  assert.equal(formatRunwayCountdown(210), '3h 30m left');
  assert.equal(formatRunwayCountdown(60), '1h left');
  assert.equal(formatRunwayCountdown(45), '45m left');
  assert.equal(formatRunwayCountdown(0), 'Closed');
});

test('isBeforeCutoff enforces strict < cutoff IST boundary', () => {
  assert.equal(isBeforeCutoff('13:29', '13:30'), true);
  assert.equal(isBeforeCutoff('13:30', '13:30'), false);
  assert.equal(isBeforeCutoff('14:45', 'ALL'), true);
  assert.equal(isBeforeCutoff('11:59', '12:00'), true);
  assert.equal(isBeforeCutoff('12:00', '12:00'), false);
});

test('isBtstWatchCandidate promotes 14:30+ 6★+ breakouts only', () => {
  assert.equal(isBtstWatchCandidate({ timeIst: '14:30', stars: 6 }), true);
  assert.equal(isBtstWatchCandidate({ timeIst: '15:15', stars: 7 }), true);
  assert.equal(isBtstWatchCandidate({ timeIst: '14:30', stars: 5 }), false);
  assert.equal(isBtstWatchCandidate({ timeIst: '14:15', stars: 7 }), false);
});
