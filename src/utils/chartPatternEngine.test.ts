import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChartOhlcvBar } from '../types/market.ts';
import { detectStructuralChartPatterns } from './chartPatternEngine.ts';

function makeBars(closes: number[], volBase = 1_000_000): ChartOhlcvBar[] {
  const start = 1700000000000;
  return closes.map((close, idx) => {
    const prev = idx > 0 ? closes[idx - 1] : close;
    const high = Math.max(close, prev) * 1.008;
    const low = Math.min(close, prev) * 0.992;
    return {
      timestamp: start + idx * 86400 * 1000,
      open: prev,
      high,
      low,
      close,
      volume: volBase,
    };
  });
}

test('detects Double Bottom (W) breakout cleanly', () => {
  const closes: number[] = [];
  // Uptrend then peak at 120, drop to 100, bounce to 118, drop to 101, rally to 121
  for (let i = 0; i < 15; i++) closes.push(100 + i * 1.2);
  for (let i = 0; i < 8; i++) closes.push(118 - i * 2.2); // down to ~100.4
  for (let i = 0; i < 8; i++) closes.push(101 + i * 2.1); // up to ~115.7
  for (let i = 0; i < 8; i++) closes.push(115 - i * 1.9); // down to ~101.7
  for (let i = 0; i < 10; i++) closes.push(102 + i * 2.1); // breakout ~120.9
  const bars = makeBars(closes);
  bars[bars.length - 1].volume = 2_000_000;

  const patterns = detectStructuralChartPatterns(bars);
  const w = patterns.find((p) => p.patternType === 'DOUBLE_BOTTOM');
  assert.ok(w, `Expected DOUBLE_BOTTOM, got: ${patterns.map((p) => p.patternType).join(', ')}`);
  assert.equal(w.polarity, 'BULLISH');
  assert.ok(w.stopLoss < w.breakoutPrice && w.breakoutPrice < w.targetPrice);
  assert.ok(w.confidence >= 50 && w.confidence <= 100);
});

test('detects Bull Flag continuation setup', () => {
  const closes: number[] = [];
  // Flat base 10 bars
  for (let i = 0; i < 12; i++) closes.push(100 + (i % 2) * 0.5);
  // Sharp impulse pole +22% in 10 bars
  for (let i = 1; i <= 10; i++) closes.push(100 + i * 2.2);
  // Tight pullback flag (6 bars)
  const flag = [121, 120, 119, 118.5, 119.5, 122.8];
  closes.push(...flag);

  const bars = makeBars(closes);
  bars[bars.length - 1].volume = 1_800_000;

  const patterns = detectStructuralChartPatterns(bars);
  const bf = patterns.find((p) => p.patternType === 'BULL_FLAG');
  assert.ok(bf, `Expected BULL_FLAG, got: ${patterns.map((p) => p.patternType).join(', ')}`);
  assert.equal(bf.polarity, 'BULLISH');
  assert.ok(bf.rrRatio > 0);
});

test('detects Flat Base Box near highs', () => {
  const closes: number[] = [];
  // Prior uptrend
  for (let i = 0; i < 30; i++) closes.push(80 + i * 1.4);
  // Tight 26-bar horizontal box around 118–124
  for (let i = 0; i < 25; i++) closes.push(120 + Math.sin(i * 0.7) * 2.2);
  closes.push(124.2);

  const bars = makeBars(closes);
  bars[bars.length - 1].volume = 1_600_000;

  const patterns = detectStructuralChartPatterns(bars);
  const fb = patterns.find((p) => p.patternType === 'FLAT_BASE');
  assert.ok(fb, `Expected FLAT_BASE, got: ${patterns.map((p) => p.patternType).join(', ')}`);
  assert.ok(fb.stopLoss < fb.breakoutPrice && fb.breakoutPrice < fb.targetPrice);
});
