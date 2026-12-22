import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSpotInitialSl,
  evaluateStopLossLadder,
  getDefaultOptionSlPct,
} from './initialStopLossEngine.ts';

test('getDefaultOptionSlPct returns calibrated option SL per timeframe', () => {
  assert.equal(getDefaultOptionSlPct('15m'), 12);
  assert.equal(getDefaultOptionSlPct('1h'), 18);
  assert.equal(getDefaultOptionSlPct('1d'), 25);
  assert.equal(getDefaultOptionSlPct('1w'), 30);
});

test('computeSpotInitialSl clamps too-tight and too-wide stops via ATR guard', () => {
  // Too tight (entry=100, candleLow=99.9, atr=4 -> widened to 0.5*4 = 2.0 => SL 98)
  const tight = computeSpotInitialSl({
    side: 'LONG',
    entryPrice: 100,
    candleLow: 99.9,
    atr14: 4,
    setupKind: 'ORB',
  });
  assert.equal(tight.clampedByAtr, 'MIN_ATR');
  assert.equal(tight.initialSl, 98);

  // Too wide (entry=100, candleLow=85, atr=4 -> capped at 2.0*4 = 8.0 => SL 92)
  const wide = computeSpotInitialSl({
    side: 'LONG',
    entryPrice: 100,
    candleLow: 85,
    atr14: 4,
    setupKind: 'BREAKOUT',
  });
  assert.equal(wide.clampedByAtr, 'MAX_ATR');
  assert.equal(wide.initialSl, 92);

  // SHORT mirrored clamp
  const shortWide = computeSpotInitialSl({
    side: 'SHORT',
    entryPrice: 100,
    candleHigh: 120,
    atr14: 4,
    setupKind: 'REVERSAL',
  });
  assert.equal(shortWide.clampedByAtr, 'MAX_ATR');
  assert.equal(shortWide.initialSl, 108);
});

test('evaluateStopLossLadder handles SL before T1 vs T1 hit with breakeven trail', () => {
  const base = 1766375100000;
  // Hits -12% SL first before ever reaching +10% T1
  const loss = evaluateStopLossLadder({
    entryOptionPrice: 100,
    sinceTsMs: base,
    slPct: 12,
    targets: [10, 20, 30],
    bars: [
      { timestamp: base + 60_000, open: 100, high: 103, low: 87, close: 88 },
      { timestamp: base + 120_000, open: 88, high: 115, low: 88, close: 114 },
    ],
  });
  assert.equal(loss.slHit, true);
  assert.equal(loss.slHitBeforeT1, true);
  assert.equal(loss.t1Hit, false);
  assert.equal(loss.exitGainPct, -12);

  // Hits T1 (+10%) first, moves SL to BE (0%), then stops at BE -> blended +3.33%
  const winBe = evaluateStopLossLadder({
    entryOptionPrice: 100,
    sinceTsMs: base,
    slPct: 12,
    targets: [10, 20, 30],
    bars: [
      { timestamp: base + 60_000, open: 100, high: 112, low: 98, close: 110 },
      { timestamp: base + 120_000, open: 110, high: 111, low: 99, close: 100 },
    ],
  });
  assert.equal(winBe.t1Hit, true);
  assert.equal(winBe.slHit, true);
  assert.equal(winBe.slHitBeforeT1, false);
  assert.equal(winBe.slStage, 'BREAKEVEN');
  assert.equal(winBe.exitReason, 'BE_STOP');
  assert.equal(winBe.exitGainPct, 3.33);
});
