import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getDynamicFnoTickers,
  INDEX_FNO_SET,
  isNiftyFnoTicker,
  NIFTY_FNO_TICKERS,
  setDynamicFnoTickers,
} from './nseUniverses.ts';
import { NSE_FNO_LOT_SIZES } from '../../server/engines/strategy/strikeExpiryResolver.ts';
import { resolveCachedFnoLotSize } from '../../server/services/fnoInstrumentResolver.ts';

test('NIFTY_FNO_TICKERS baseline has zero duplicates, includes 8 Dec 2026 additions, excludes INOXWIND and NIFTYFPI', () => {
  const clean = NIFTY_FNO_TICKERS.map((t) => t.trim().toUpperCase());
  assert.equal(new Set(clean).size, clean.length, 'NIFTY_FNO_TICKERS should contain no duplicate symbols');
  assert.equal(clean.length, 224);

  for (const sym of [
    'CUPID',
    'GROWW',
    'HBLENGINE',
    'LENSKART',
    'LLOYDSME',
    'MAHABANK',
    'TDPOWERSYS',
    'WOCKPHARMA',
  ]) {
    assert.ok(clean.includes(sym), `Expected newly added F&O ticker ${sym}`);
    assert.equal(isNiftyFnoTicker(sym), true);
  }

  assert.equal(clean.includes('INOXWIND'), false, 'Obsolete INOXWIND must be excluded');
  assert.equal(clean.includes('NIFTYFPI'), false, 'Index NIFTYFPI must not appear in equity F&O list');
  assert.equal(INDEX_FNO_SET.has('NIFTYFPI'), true, 'NIFTYFPI should be listed in INDEX_FNO_SET');
});

test('setDynamicFnoTickers updates isNiftyFnoTicker and getDynamicFnoTickers dynamically', () => {
  const original = getDynamicFnoTickers();
  try {
    setDynamicFnoTickers(['TESTSYM', 'RELIANCE'], 'UNIT_TEST');
    assert.equal(isNiftyFnoTicker('TESTSYM'), true);
    assert.equal(isNiftyFnoTicker('CUPID'), false);
    assert.deepEqual(getDynamicFnoTickers(), ['RELIANCE', 'TESTSYM']);
  } finally {
    setDynamicFnoTickers(original, 'LOCAL_BASELINE');
  }
});

test('NSE_FNO_LOT_SIZES and resolveCachedFnoLotSize match live Jan 2027 values', () => {
  assert.equal(NSE_FNO_LOT_SIZES.NIFTY, 65);
  assert.equal(NSE_FNO_LOT_SIZES.FINNIFTY, 60);
  assert.equal(NSE_FNO_LOT_SIZES.NIFTYFPI, 1100);
  assert.equal(NSE_FNO_LOT_SIZES.TMPV, 1750);
  assert.equal(NSE_FNO_LOT_SIZES.TATAMOTORS, undefined);
  assert.equal(NSE_FNO_LOT_SIZES.CUPID, 1200);
  assert.equal(NSE_FNO_LOT_SIZES.WOCKPHARMA, 225);

  assert.equal(resolveCachedFnoLotSize('BOSCHLTD'), 300);
  assert.equal(resolveCachedFnoLotSize('KOTAKBANK'), 2000);
  assert.equal(resolveCachedFnoLotSize('NIFTY'), 65);
  assert.equal(resolveCachedFnoLotSize('CUPID'), 1200);
  assert.equal(resolveCachedFnoLotSize('WOCKPHARMA'), 225);
});
