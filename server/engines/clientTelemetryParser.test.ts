import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampActiveSeconds,
  classifyIstSessionPhase,
  extractGeoFromHeaders,
  hashIpForAnalytics,
  isPrivateOrLocalIp,
  parseUserAgent,
  sanitizeErrorMessage,
} from './clientTelemetryParser.ts';

test('parseUserAgent disambiguates Windows Edge, macOS Safari, iPhone iOS, and Android Chrome', () => {
  const winEdge = parseUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
  );
  assert.equal(winEdge.os, 'Windows');
  assert.equal(winEdge.osVersion, '10/11');
  assert.equal(winEdge.browser, 'Edge');
  assert.equal(winEdge.deviceType, 'DESKTOP');

  const macSafari = parseUserAgent(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
  );
  assert.equal(macSafari.os, 'macOS');
  assert.equal(macSafari.browser, 'Safari');
  assert.equal(macSafari.deviceType, 'DESKTOP');

  const iphone = parseUserAgent(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
  );
  assert.equal(iphone.os, 'iOS');
  assert.equal(iphone.deviceType, 'MOBILE');

  const android = parseUserAgent(
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36'
  );
  assert.equal(android.os, 'Android');
  assert.equal(android.browser, 'Chrome');
  assert.equal(android.deviceType, 'MOBILE');
});

test('IP privacy helpers detect LAN/localhost and hash deterministically', () => {
  assert.equal(isPrivateOrLocalIp('127.0.0.1'), true);
  assert.equal(isPrivateOrLocalIp('::1'), true);
  assert.equal(isPrivateOrLocalIp('192.168.1.12'), true);
  assert.equal(isPrivateOrLocalIp('172.20.0.4'), true);
  assert.equal(isPrivateOrLocalIp('10.0.0.1'), true);
  assert.equal(isPrivateOrLocalIp('49.36.122.10'), false);

  const h1 = hashIpForAnalytics('49.36.122.10');
  const h2 = hashIpForAnalytics('49.36.122.10');
  assert.equal(h1, h2);
  assert.equal(h1.length, 16);
  assert.notEqual(h1, '49.36.122.10');

  const geo = extractGeoFromHeaders({
    'cf-ipcountry': 'IN',
    'cf-region': 'Maharashtra',
    'cf-ipcity': 'Mumbai',
  });
  assert.deepEqual(geo, { country: 'IN', region: 'Maharashtra', city: 'Mumbai', source: 'HEADERS' });
});

test('dwell clamp, IST phase classification & error secret redaction', () => {
  assert.equal(clampActiveSeconds(-5), 0);
  assert.equal(clampActiveSeconds(42.6), 43);
  assert.equal(clampActiveSeconds(9999), 120);

  assert.equal(classifyIstSessionPhase(8, 45, false), 'PRE_MARKET');
  assert.equal(classifyIstSessionPhase(9, 30, false), 'OPEN_RUSH');
  assert.equal(classifyIstSessionPhase(12, 0, false), 'MID_DAY');
  assert.equal(classifyIstSessionPhase(15, 0, false), 'CLOSING_RUSH');
  assert.equal(classifyIstSessionPhase(19, 0, false), 'POST_MARKET');
  assert.equal(classifyIstSessionPhase(11, 0, true), 'POST_MARKET');

  const clean = sanitizeErrorMessage('Failed Bearer eyJhbGc.abc.def api_key=123456');
  assert.equal(clean.includes('eyJhbGc'), false);
  assert.equal(clean.includes('123456'), false);
});
