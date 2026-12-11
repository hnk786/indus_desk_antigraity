import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import { evaluateGfsOnDailyBars } from './gfsEngine.ts';

function buildWeekdayCalendar(startIso: string, count: number): number[] {
  const out: number[] = [];
  let cur = Date.parse(startIso);
  while (out.length < count) {
    const d = new Date(cur);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) {
      out.push(cur);
    }
    cur += 24 * 60 * 60 * 1000;
  }
  return out;
}

function barAt(ts: number, open: number, high: number, low: number, close: number): ChartOhlcvBar {
  return {
    timestamp: ts,
    open,
    high,
    low,
    close,
    volume: 100_000,
  };
}

test('GFS Long: detects SIG candle on pullback near RSI 40 in Bull M/W trend, triggers BUY, exits T1 with +R stats', () => {
  const days = buildWeekdayCalendar('2023-01-02T09:15:00+05:30', 620);
  const bars: ChartOhlcvBar[] = [];

  // Phase 1: Strong 2-year steady uptrend -> Grandfather (M) & Father (W) RSI > 60
  let px = 100;
  for (let i = 0; i < 590; i++) {
    const prev = px;
    const step = i % 5 === 0 ? -0.35 : 0.75;
    px = Math.max(50, prev + step);
    bars.push(barAt(days[i], prev, Math.max(prev, px) + 1.5, Math.min(prev, px) - 1.5, px));
  }

  // Phase 2: Controlled 9-bar pullback bringing Daily RSI down from ~91 into [38, 45]
  for (let i = 590; i < 599; i++) {
    const prev = px;
    px = prev - 0.9;
    bars.push(barAt(days[i], prev, prev + 0.4, px - 0.4, px));
  }

  // Phase 3: Small-body pivot candle with slight green close -> RSI turns up (>= lowest(3)[1]) while staying in [38, 45]
  const sigOpen = px;
  const sigClose = px + 0.2;
  const sigHigh = sigClose + 1.1;
  bars.push(barAt(days[599], sigOpen, sigHigh, sigOpen - 1.1, sigClose));
  px = sigClose;

  // Phase 4: Breakout above signal candle high -> BUY trigger, then strong rally to T1
  bars.push(barAt(days[600], sigClose + 0.2, sigHigh + 4.5, sigClose - 0.2, sigHigh + 3.8));
  px = sigHigh + 3.8;

  for (let i = 601; i < days.length; i++) {
    const prev = px;
    px = prev + 2.8;
    bars.push(barAt(days[i], prev, px + 1.5, prev - 0.3, px));
  }

  const res = evaluateGfsOnDailyBars(bars, { useConfirmed: true }, { symbol: 'GFSBULL' });
  assert.ok(res.snapshot, 'Snapshot should be computed');
  assert.ok((res.snapshot!.rsiM ?? 0) > 60, `Expected Monthly RSI > 60, got ${res.snapshot!.rsiM}`);
  assert.ok((res.snapshot!.rsiW ?? 0) > 60, `Expected Weekly RSI > 60, got ${res.snapshot!.rsiW}`);
  assert.equal(res.snapshot!.trendBias, 'LONG');

  const sigMarkers = res.markers.filter((m) => m.kind === 'SIG_LONG');
  const buyMarkers = res.markers.filter((m) => m.kind === 'BUY');
  const t1Markers = res.markers.filter((m) => m.kind === 'T1_LONG');

  assert.ok(sigMarkers.length >= 1, 'Expected at least 1 LONG SIG marker');
  assert.ok(buyMarkers.length >= 1, 'Expected at least 1 LONG BUY entry marker');
  assert.ok(t1Markers.length >= 1, 'Expected at least 1 LONG T1 target exit marker');
  assert.ok(res.stats.long.trades >= 1, 'Expected >= 1 completed long trade in stats');
  assert.ok(res.stats.long.totalR > 0, `Expected positive totalR, got ${res.stats.long.totalR}`);
});

test('GFS Short: detects SIG candle on bear rally near RSI 60 in Bear M/W trend, triggers SELL, exits T1', () => {
  const days = buildWeekdayCalendar('2023-01-02T09:15:00+05:30', 620);
  const bars: ChartOhlcvBar[] = [];

  // Phase 1: Persistent 2-year downtrend -> Monthly & Weekly RSI < 40
  let px = 1200;
  for (let i = 0; i < 590; i++) {
    const prev = px;
    const step = i % 5 === 0 ? 0.5 : -1.5;
    px = Math.max(120, prev + step);
    bars.push(barAt(days[i], prev, Math.max(prev, px) + 2.0, Math.min(prev, px) - 2.0, px));
  }

  // Phase 2: Counter-trend bounce lifting Daily RSI into [55, 62] while prior 30-bar trough <= 45
  for (let i = 590; i < 599; i++) {
    const prev = px;
    px = prev + 1.8;
    bars.push(barAt(days[i], prev, px + 0.5, prev - 0.4, px));
  }

  // Phase 3: Small-body rejection candle dipping slightly so RSI <= highest(3)[1] while in [55, 62]
  const sigOpen = px;
  const sigClose = px - 0.3;
  const sigLow = sigClose - 1.1;
  bars.push(barAt(days[599], sigOpen, sigOpen + 1.2, sigLow, sigClose));
  px = sigClose;

  // Phase 4: Breakdown below signal candle low -> SELL trigger, then sell-off to T1
  bars.push(barAt(days[600], sigClose - 0.2, sigClose + 0.3, sigLow - 5.0, sigLow - 4.0));
  px = sigLow - 4.0;

  for (let i = 601; i < days.length; i++) {
    const prev = px;
    px = Math.max(40, prev - 3.5);
    bars.push(barAt(days[i], prev, prev + 0.4, px - 1.5, px));
  }

  const res = evaluateGfsOnDailyBars(bars, { useConfirmed: true }, { symbol: 'GFSBEAR' });
  assert.ok(res.snapshot, 'Snapshot should be computed');
  assert.ok((res.snapshot!.rsiM ?? 100) < 40, `Expected Monthly RSI < 40, got ${res.snapshot!.rsiM}`);
  assert.ok((res.snapshot!.rsiW ?? 100) < 40, `Expected Weekly RSI < 40, got ${res.snapshot!.rsiW}`);
  assert.equal(res.snapshot!.trendBias, 'SHORT');

  const sigMarkers = res.markers.filter((m) => m.kind === 'SIG_SHORT');
  const sellMarkers = res.markers.filter((m) => m.kind === 'SELL');
  assert.ok(sigMarkers.length >= 1, 'Expected at least 1 SHORT SIG marker');
  assert.ok(sellMarkers.length >= 1, 'Expected at least 1 SHORT SELL entry marker');
  assert.ok(res.stats.short.trades >= 1, 'Expected >= 1 completed short trade in stats');
  assert.ok(res.stats.short.totalR > 0, `Expected positive short totalR, got ${res.stats.short.totalR}`);
});

test('GFS Pending Invalidation: cancels pending Long signal if low breaks below stop before breakout', () => {
  const days = buildWeekdayCalendar('2023-01-02T09:15:00+05:30', 610);
  const bars: ChartOhlcvBar[] = [];
  let px = 100;
  for (let i = 0; i < 590; i++) {
    const prev = px;
    px = prev + (i % 5 === 0 ? -0.35 : 0.75);
    bars.push(barAt(days[i], prev, Math.max(prev, px) + 1.5, Math.min(prev, px) - 1.5, px));
  }
  for (let i = 590; i < 599; i++) {
    const prev = px;
    px = prev - 0.9;
    bars.push(barAt(days[i], prev, prev + 0.4, px - 0.4, px));
  }
  const sigOpen = px;
  const sigClose = px + 0.2;
  const sigHigh = sigClose + 1.1;
  bars.push(barAt(days[599], sigOpen, sigHigh, sigOpen - 1.1, sigClose));

  // Next bar breaks below swing low without clearing sigHigh -> cancels pending!
  bars.push(barAt(days[600], sigClose - 2.0, sigHigh - 0.5, sigClose - 40.0, sigClose - 38.0));

  for (let i = 601; i < days.length; i++) {
    const prev = bars[bars.length - 1].close;
    bars.push(barAt(days[i], prev, prev + 1.0, prev - 1.0, prev + 0.3));
  }

  const res = evaluateGfsOnDailyBars(bars, { useConfirmed: true }, { symbol: 'GFSCANCEL' });
  const sigs = res.markers.filter((m) => m.kind === 'SIG_LONG');
  const buys = res.markers.filter((m) => m.kind === 'BUY');
  assert.ok(sigs.length >= 1, 'Expected initial SIG_LONG');
  assert.equal(buys.length, 0, 'Expected cancelled pending signal not to trigger BUY');
  assert.equal(res.snapshot?.pendingLong, false);
});
