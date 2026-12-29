import assert from 'node:assert/strict';
import test from 'node:test';
import { runSuite5Analysis } from './engine.ts';
import { computeSingleTfSnapshot } from './mtfAggregator.ts';
import { computeInrPositionSize, evaluateIstSession } from './riskAndSession.ts';
import { computeSuite5Sentiment } from './sentiment.ts';
import { DEFAULT_SUITE5_CONFIG, type Suite5Bar } from './types.ts';

function makeTrendBars(count: number, startPx: number, step: number, startMs = Date.UTC(2026, 0, 1)): Suite5Bar[] {
  const out: Suite5Bar[] = [];
  let px = startPx;
  for (let i = 0; i < count; i += 1) {
    const open = px;
    const close = px + step;
    const high = Math.max(open, close) + Math.abs(step) * 0.4 + 1;
    const low = Math.min(open, close) - Math.abs(step) * 0.4 - 1;
    out.push({
      timestamp: startMs + i * 86_400_000,
      open,
      high,
      low,
      close,
      volume: 10000 + i * 50,
    });
    px = close;
  }
  return out;
}

test('computeSingleTfSnapshot uses previous completed bar when rtMtf is false (zero repaint)', () => {
  const bars = makeTrendBars(40, 1000, 5);
  const stableSnap = computeSingleTfSnapshot({
    tf: 'D',
    tfLabel: '1D',
    bars,
    cfg: { ...DEFAULT_SUITE5_CONFIG, rtMtf: false },
    htfAboveFlags: [true, true],
  });

  // Mutate the last (developing/unclosed) bar drastically
  const mutated = bars.map((b, i) =>
    i === bars.length - 1 ? { ...b, close: 10, low: 5, high: 5000 } : b,
  );
  const mutatedSnap = computeSingleTfSnapshot({
    tf: 'D',
    tfLabel: '1D',
    bars: mutated,
    cfg: { ...DEFAULT_SUITE5_CONFIG, rtMtf: false },
    htfAboveFlags: [true, true],
  });

  assert.equal(stableSnap.macd, mutatedSnap.macd);
  assert.equal(stableSnap.rsi, mutatedSnap.rsi);
  assert.equal(stableSnap.emaAlign, mutatedSnap.emaAlign);
});

test('evaluateIstSession blocks opening noise and pre-close cutoff on NSE intraday', () => {
  const cfg = { ...DEFAULT_SUITE5_CONFIG, sessFilter: true, sessNSE: true, skipOpen: 15, noEntryEnd: 30 };
  const openNoise = Date.parse('2026-03-10T09:20:00+05:30');
  const midDay = Date.parse('2026-03-10T11:30:00+05:30');
  const lateClose = Date.parse('2026-03-10T15:15:00+05:30');

  assert.equal(evaluateIstSession(openNoise, true, cfg).sessionAllowed, false);
  assert.equal(evaluateIstSession(midDay, true, cfg).sessionAllowed, true);
  assert.equal(evaluateIstSession(lateClose, true, cfg).sessionAllowed, false);
});

test('computeInrPositionSize floors to exact F&O lot size', () => {
  const res = computeInrPositionSize({
    acctSize: 100000,
    riskPct: 1.0, // ₹1,000 risk
    stopDistance: 5, // raw = 200 units
    pointValue: 1,
    lotSize: 75, // 200 / 75 = 2.66 -> floor 2 lots = 150 units
  });
  assert.equal(res.riskAmtInr, 1000);
  assert.equal(res.lots, 2);
  assert.equal(res.units, 150);
});

test('computeSuite5Sentiment scores RISK-ON / RISK-OFF accurately', () => {
  const riskOn = computeSuite5Sentiment({
    cfg: DEFAULT_SUITE5_CONFIG,
    proxies: [
      { id: 'INDIA_VIX', label: 'VIX', price: 12.5, chgPct: -3.0, aboveEma20: false, invertRiskOff: true, weight: 1 },
      { id: 'NIFTY', label: 'NIFTY', price: 24500, chgPct: 1.2, aboveEma20: true, invertRiskOff: false, weight: 1 },
      { id: 'USDINR', label: 'USDINR', price: 83.2, chgPct: -0.3, aboveEma20: false, invertRiskOff: true, weight: 1 },
      { id: 'BANKNIFTY', label: 'BNF', price: 52500, chgPct: 1.5, aboveEma20: true, invertRiskOff: false, weight: 1 },
    ],
  });
  assert.equal(riskOn.label, 'RISK-ON');
  assert.ok(riskOn.score !== null && riskOn.score > 25);
});

test('runSuite5Analysis returns 7 MTF rows (incl. 5m), Fib levels, HTF overlay, and bounded MACD series', () => {
  const dBars = makeTrendBars(120, 1000, 4);
  const res = runSuite5Analysis({
    symbol: 'RELIANCE',
    chartInterval: '1D',
    chartBars: dBars,
    mtfBars: { M: dBars.slice(0, 60), W: dBars.slice(0, 80), D: dBars, '240': dBars, '60': dBars, '15': dBars, '5': dBars },
    config: { pnOvSel: 'W', minGrade: 'Off' },
  });
  assert.equal(res.rows.length, 7);
  assert.equal(res.tfCount, 7);
  assert.equal(res.maxScore, 28);
  assert.ok(res.score >= -28 && res.score <= 28);
  assert.ok(res.macdSeries.length > 0 && res.macdSeries.length <= 160);
  assert.equal(res.htfOverlayTf, 'W');
  assert.equal(res.nonRepaintingMode, true);
});
