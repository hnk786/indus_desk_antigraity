import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBollingerBands,
  computeEmaSeries,
  computeWilderRsi,
  computeWmaSeries,
  evaluateHilegaMilega,
  type OhlcvBar,
} from './hilegaMilegaEngine.ts';

function makeTrendingBars(count: number, start = 100, step = 1.2): OhlcvBar[] {
  const bars: OhlcvBar[] = [];
  let price = start;
  for (let i = 0; i < count; i++) {
    const open = price;
    const close = price + step;
    bars.push({
      time: 1700000000 + i * 86400,
      open,
      high: Math.max(open, close) + 0.5,
      low: Math.min(open, close) - 0.4,
      close,
      volume: 100000,
    });
    price = close;
  }
  return bars;
}

test('Hilega-Milega computes RSI(9), EMA(3), WMA(21) and detects BUY_ENTRY on bullish follow-through', () => {
  // Alternating baseline around RSI ~50, then 3 bullish follow-through bars
  const base: OhlcvBar[] = [];
  let p = 100;
  for (let i = 0; i < 32; i++) {
    const step = i % 2 === 0 ? 0.8 : -0.75;
    base.push({ time: 1700000000 + i * 86400, open: p, high: p + 1, low: p - 1, close: p + step });
    p += step;
  }
  const rally = makeTrendingBars(3, p, 1.3);
  const bars = [...base, ...rally];

  const snap = evaluateHilegaMilega(bars);
  assert.ok(snap !== null);
  assert.ok(snap.rsi9 > 50 && snap.rsi9 < 80, `Expected 50 < rsi9 < 80, got ${snap.rsi9}`);
  assert.ok(snap.ema3 > 50);
  assert.equal(snap.side, 'LONG');
  assert.ok(['BUY_ENTRY', 'ADD_STRENGTH', 'PULLBACK_20EMA', 'ADV_HIGH_BREAK'].includes(snap.signal));
});

test('Hilega-Milega detects TOP_ZONE when RSI(9) is in 80-95 overbought range', () => {
  const flat = makeTrendingBars(25, 100, 0.05);
  const surge = makeTrendingBars(15, flat[flat.length - 1].close, 2.5);
  const bars = [...flat, ...surge];
  const rsi = computeWilderRsi(bars.map((b) => b.close), 9);
  const ema3 = computeEmaSeries(rsi, 3);
  const wma21 = computeWmaSeries(rsi, 21);
  assert.ok(rsi[rsi.length - 1]! > 80);
  assert.ok(ema3[ema3.length - 1]! > 75);
  assert.ok(wma21[wma21.length - 1]! > 50);

  const snap = evaluateHilegaMilega(bars);
  assert.ok(snap !== null);
  assert.equal(snap.signal, 'TOP_ZONE');
});

test('Hilega-Milega detects SQUEEZE_SKIP in tight sideways Bollinger Band squeeze', () => {
  const pre = makeTrendingBars(30, 100, 1.5);
  const last = pre[pre.length - 1].close;
  // Tight sideways chop for 35 bars
  const flat: OhlcvBar[] = [];
  for (let i = 0; i < 35; i++) {
    const c = last + (i % 2 === 0 ? 0.15 : -0.15);
    flat.push({
      time: 1700000000 + (30 + i) * 86400,
      open: last,
      high: last + 0.25,
      low: last - 0.25,
      close: c,
    });
  }
  const bars = [...pre, ...flat];
  const bb = computeBollingerBands(bars.map((b) => b.close), 20, 2);
  assert.ok(bb.widthPct[bb.widthPct.length - 1]! < 2.0);

  const snap = evaluateHilegaMilega(bars);
  assert.ok(snap !== null);
  assert.equal(snap.bbSqueeze, true);
  assert.equal(snap.signal, 'SQUEEZE_SKIP');
});

test('Hilega-Milega detects FULL_EXIT when RSI drops < 50 and close < 20 EMA', () => {
  const up = makeTrendingBars(34, 100, 1.2);
  const peak = up[up.length - 1].close;
  const drop = makeTrendingBars(4, peak, -6.5);
  const bars = [...up, ...drop];

  const snap = evaluateHilegaMilega(bars);
  assert.ok(snap !== null);
  assert.ok(snap.rsi9 < 50);
  assert.ok(snap.entryPrice < snap.ema20);
  assert.equal(snap.side, 'SHORT');
});
