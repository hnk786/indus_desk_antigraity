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
  assert.ok(w.zones.length >= 1, 'Expected shaded zone for Double Bottom');
  assert.ok(w.anchors.length >= 3, 'Expected key anchors for Double Bottom');
  assert.ok(Number.isFinite(w.badgeAnchor.timestamp) && w.badgeAnchor.price > 0);
  assert.ok(w.lines.some((l) => l.kind === 'CONTOUR' && l.points.length >= 4));
  assert.ok(
    typeof w.startedAtTs === 'number' &&
      typeof w.formedAtTs === 'number' &&
      w.startedAtTs < w.formedAtTs &&
      w.formedAtTs <= bars[bars.length - 1].timestamp
  );
  assert.ok(typeof w.formedBarsAgo === 'number' && w.formedBarsAgo >= 0);
});

test('detects Bull Flag continuation setup with pole and flag zone', () => {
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
  assert.ok(bf.lines.some((l) => l.kind === 'POLE' && l.points.length === 2));
  assert.ok(bf.zones.some((z) => z.kind === 'RECT'));
  assert.ok(bf.anchors.length >= 3);
});

test('detects Flat Base Box near highs with RECT zone', () => {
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
  assert.ok(fb.zones.some((z) => z.kind === 'RECT'));
  assert.ok(fb.badgeAnchor.price === fb.breakoutPrice);
});

test('detects Cup & Handle with smooth U-arc, BAND cup bowl, and RECT handle zone', () => {
  const closes: number[] = [];
  // Left rim near 130
  for (let i = 0; i < 10; i++) closes.push(120 + i * 1.1); // peaks near 129.9
  // U-shaped cup down to ~104 and back to ~129
  for (let i = 0; i <= 40; i++) {
    const t = (i / 40) * 2 - 1; // -1 to +1
    closes.push(104 + 25 * t * t);
  }
  // Tight 7-bar handle pullback (~4%)
  closes.push(128, 126.5, 125.2, 124.5, 125.8, 127.4, 129.8);
  const bars = makeBars(closes);
  bars[bars.length - 1].volume = 2_200_000;

  const patterns = detectStructuralChartPatterns(bars);
  const cup = patterns.find((p) => p.patternType === 'CUP_HANDLE');
  assert.ok(cup, `Expected CUP_HANDLE, got: ${patterns.map((p) => p.patternType).join(', ')}`);
  assert.ok(cup.zones.some((z) => z.kind === 'BAND'));
  assert.ok(cup.zones.some((z) => z.kind === 'RECT'));
  assert.ok(cup.lines.some((l) => l.kind === 'CONTOUR' && l.smooth && l.points.length >= 5));
  assert.ok(cup.anchors.length === 4);
});

test('detects Falling Wedge (bullish reversal)', () => {
  const closes: number[] = [];
  // Prior peak then lower highs (140 -> 124) & slower falling lows (116 -> 110)
  for (let i = 0; i < 8; i++) closes.push(115 + i * 3.1); // up to ~136.7
  for (let i = 0; i < 10; i++) closes.push(138 - i * 2.2); // down to ~118.2 (L1)
  for (let i = 0; i < 10; i++) closes.push(118 + i * 0.8); // lower high ~125.2 (H2)
  for (let i = 0; i < 10; i++) closes.push(125 - i * 1.4); // slower lower low ~112.4 (L2)
  for (let i = 0; i < 6; i++) closes.push(112.5 + i * 2.7); // breakout above 125.2

  const bars = makeBars(closes);
  bars[bars.length - 1].volume = 2_000_000;
  const patterns = detectStructuralChartPatterns(bars);
  const fw = patterns.find((p) => p.patternType === 'FALLING_WEDGE');
  assert.ok(fw, `Expected FALLING_WEDGE, got: ${patterns.map((p) => p.patternType).join(', ')}`);
  assert.equal(fw.polarity, 'BULLISH');
  assert.ok(fw.stopLoss < fw.breakoutPrice && fw.breakoutPrice < fw.targetPrice);
  assert.ok(fw.zones.some((z) => z.kind === 'POLYGON'));
  assert.ok(typeof fw.formedAtTs === 'number' && typeof fw.startedAtTs === 'number');
});

test('detects Rising Wedge (bearish breakdown)', () => {
  const closes: number[] = [];
  for (let i = 0; i < 8; i++) closes.push(115 - i * 1.8); // trough ~102.4
  for (let i = 0; i < 9; i++) closes.push(103 + i * 2.6); // H1 ~123.8
  for (let i = 0; i < 9; i++) closes.push(123 - i * 1.6); // L1 ~110.2
  for (let i = 0; i < 9; i++) closes.push(111 + i * 2.1); // H2 ~127.8 (+3.2%)
  for (let i = 0; i < 7; i++) closes.push(127 - i * 1.2); // L2 ~119.8 (+8.7%)
  for (let i = 0; i < 3; i++) closes.push(120.4 + i * 0.4); // 3 higher bars confirm L2
  for (let i = 0; i < 2; i++) closes.push(120.2 - i * 1.0); // turning down toward L2 breakdown (<3 bars so no lower H3)

  const bars = makeBars(closes);
  const patterns = detectStructuralChartPatterns(bars);
  const rw = patterns.find((p) => p.patternType === 'RISING_WEDGE');
  assert.ok(rw, `Expected RISING_WEDGE, got: ${patterns.map((p) => p.patternType).join(', ')}`);
  assert.equal(rw.polarity, 'BEARISH');
  assert.ok(rw.targetPrice < rw.breakoutPrice && rw.breakoutPrice < rw.stopLoss);
  assert.ok(rw.zones.some((z) => z.kind === 'POLYGON'));
});

test('detects Bear Flag continuation breakdown', () => {
  const closes: number[] = [];
  for (let i = 0; i < 12; i++) closes.push(140 + (i % 2) * 0.4);
  for (let i = 1; i <= 10; i++) closes.push(140 - i * 2.4); // drop to 116 (-17%)
  // Tight counter-bounce flag (6 bars) then breakdown
  closes.push(117, 118.5, 119.5, 120.2, 118.4, 115.2);

  const bars = makeBars(closes);
  const patterns = detectStructuralChartPatterns(bars);
  const bf = patterns.find((p) => p.patternType === 'BEAR_FLAG');
  assert.ok(bf, `Expected BEAR_FLAG, got: ${patterns.map((p) => p.patternType).join(', ')}`);
  assert.equal(bf.polarity, 'BEARISH');
  assert.ok(bf.lines.some((l) => l.kind === 'POLE'));
  assert.ok(bf.zones.some((z) => z.kind === 'RECT'));
  assert.ok(bf.targetPrice < bf.breakoutPrice && bf.breakoutPrice < bf.stopLoss);
});

test('detects Bull Pennant continuation triangle', () => {
  const closes: number[] = [];
  for (let i = 0; i < 10; i++) closes.push(100 + (i % 2) * 0.4);
  for (let i = 1; i <= 10; i++) closes.push(100 + i * 2.5); // impulse to 125 (+25%)
  // Converging pennant: early swing 124.5 -> 118.0, late swing 122.4 -> 120.0 -> 122.6
  closes.push(124.2, 121.0, 118.2, 123.0, 119.4, 122.2, 120.2, 121.8, 120.6, 122.7);

  const bars = makeBars(closes);
  bars[bars.length - 1].volume = 1_900_000;
  const patterns = detectStructuralChartPatterns(bars);
  const bp = patterns.find((p) => p.patternType === 'BULL_PENNANT');
  assert.ok(bp, `Expected BULL_PENNANT, got: ${patterns.map((p) => p.patternType).join(', ')}`);
  assert.equal(bp.polarity, 'BULLISH');
  assert.ok(bp.lines.some((l) => l.kind === 'POLE'));
  assert.ok(bp.zones.some((z) => z.kind === 'POLYGON'));
});

test('detects Triple Bottom and Triple Top structures', () => {
  // Triple Bottom: 3 lows near 100 separated by peaks near 116
  const tbCloses: number[] = [];
  for (let i = 0; i < 10; i++) tbCloses.push(116 - i * 1.6); // L1 ~101.6
  for (let i = 0; i < 8; i++) tbCloses.push(101 + i * 2.0); // N1 ~115
  for (let i = 0; i < 8; i++) tbCloses.push(115 - i * 1.9); // L2 ~101.7
  for (let i = 0; i < 8; i++) tbCloses.push(101 + i * 2.0); // N2 ~115
  for (let i = 0; i < 8; i++) tbCloses.push(115 - i * 1.9); // L3 ~101.7
  for (let i = 0; i < 8; i++) tbCloses.push(102 + i * 2.1); // rally to ~116.7

  const tbBars = makeBars(tbCloses);
  tbBars[tbBars.length - 1].volume = 2_100_000;
  const tbPatterns = detectStructuralChartPatterns(tbBars);
  const tb = tbPatterns.find((p) => p.patternType === 'TRIPLE_BOTTOM');
  assert.ok(tb, `Expected TRIPLE_BOTTOM, got: ${tbPatterns.map((p) => p.patternType).join(', ')}`);
  assert.equal(tb.polarity, 'BULLISH');
  assert.equal(tb.anchors.length, 5);

  // Triple Top: 3 peaks near 120 separated by troughs near 105
  const ttCloses: number[] = [];
  for (let i = 0; i < 10; i++) ttCloses.push(104 + i * 1.6); // H1 ~118.4
  for (let i = 0; i < 8; i++) ttCloses.push(119 - i * 1.9); // N1 ~105.7
  for (let i = 0; i < 8; i++) ttCloses.push(106 + i * 1.9); // H2 ~119.3
  for (let i = 0; i < 8; i++) ttCloses.push(119 - i * 1.9); // N2 ~105.7
  for (let i = 0; i < 8; i++) ttCloses.push(106 + i * 1.9); // H3 ~119.3
  for (let i = 0; i < 8; i++) ttCloses.push(118 - i * 1.9); // drop ~104.7

  const ttBars = makeBars(ttCloses);
  const ttPatterns = detectStructuralChartPatterns(ttBars);
  const tt = ttPatterns.find((p) => p.patternType === 'TRIPLE_TOP');
  assert.ok(tt, `Expected TRIPLE_TOP, got: ${ttPatterns.map((p) => p.patternType).join(', ')}`);
  assert.equal(tt.polarity, 'BEARISH');
  assert.equal(tt.anchors.length, 5);
});

test('detects Rounding Bottom smooth saucer recovery', () => {
  const closes: number[] = [];
  for (let i = 0; i < 8; i++) closes.push(120 + i * 1.2); // left rim near 128.4
  for (let i = 0; i <= 50; i++) {
    const t = (i / 50) * 2 - 1; // -1 to +1
    closes.push(98 + 30 * t * t); // smooth saucer bottom at 98 back to 128
  }
  const bars = makeBars(closes);
  bars[bars.length - 1].volume = 1_800_000;
  const patterns = detectStructuralChartPatterns(bars);
  const rb = patterns.find((p) => p.patternType === 'ROUNDING_BOTTOM');
  assert.ok(rb, `Expected ROUNDING_BOTTOM, got: ${patterns.map((p) => p.patternType).join(', ')}`);
  assert.equal(rb.polarity, 'BULLISH');
  assert.ok(rb.zones.some((z) => z.kind === 'BAND'));
  assert.ok(rb.lines.some((l) => l.kind === 'CONTOUR' && l.smooth));
});

test('detects Ascending Channel parallel uptrend rails', () => {
  const closes: number[] = [];
  for (let i = 0; i < 8; i++) closes.push(100 - i * 0.6); // trough ~95.8
  for (let i = 0; i < 10; i++) closes.push(96 + i * 1.8); // H1 ~112.2
  for (let i = 0; i < 9; i++) closes.push(112 - i * 1.1); // L1 ~103.2
  for (let i = 0; i < 10; i++) closes.push(103.5 + i * 1.9); // H2 ~120.6
  for (let i = 0; i < 9; i++) closes.push(120 - i * 1.0); // L2 ~112.0
  for (let i = 0; i < 6; i++) closes.push(112.5 + i * 1.4); // pushing toward upper rail ~119.5

  const bars = makeBars(closes);
  const patterns = detectStructuralChartPatterns(bars);
  const ch = patterns.find((p) => p.patternType === 'ASC_CHANNEL');
  assert.ok(ch, `Expected ASC_CHANNEL, got: ${patterns.map((p) => p.patternType).join(', ')}`);
  assert.equal(ch.polarity, 'BULLISH');
  assert.ok(ch.zones.some((z) => z.kind === 'POLYGON'));
});
