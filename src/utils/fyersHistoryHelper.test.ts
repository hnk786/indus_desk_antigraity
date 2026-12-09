import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateDailyBarsToPeriod,
  buildFyersHistoryPlan,
} from './fyersHistoryHelper.ts';

test('buildFyersHistoryPlan respects Fyers intraday 90-day chunk limits and maps indices', () => {
  const now = Date.parse('2026-12-08T08:00:00Z'); // 13:30 IST
  const plan5m = buildFyersHistoryPlan('RELIANCE', '5m', '1mo', now);
  assert.ok(plan5m);
  assert.equal(plan5m.fyersSymbol, 'NSE:RELIANCE-EQ');
  assert.equal(plan5m.fyersResolution, '5');
  assert.equal(plan5m.isIntraday, true);
  assert.equal(plan5m.chunks.length, 1);
  assert.equal(plan5m.chunks[0].rangeTo, '2026-12-08');
  assert.equal(plan5m.chunks[0].rangeFrom, '2026-11-08');

  const planNifty = buildFyersHistoryPlan('NIFTY 50', '75m', '1mo', now);
  assert.ok(planNifty);
  assert.equal(planNifty.fyersSymbol, 'NSE:NIFTY50-INDEX');
  assert.equal(planNifty.fyersResolution, '15');
  assert.equal(planNifty.bucketMinutes, 75);

  const plan4h = buildFyersHistoryPlan('BANK NIFTY', '4h', '6mo', now);
  assert.ok(plan4h);
  assert.equal(plan4h.fyersSymbol, 'NSE:NIFTYBANK-INDEX');
  assert.equal(plan4h.chunks.length, 2);
  for (const ch of plan4h.chunks) {
    const days = (Date.parse(ch.rangeTo) - Date.parse(ch.rangeFrom)) / 86400000;
    assert.ok(days <= 95, `Intraday chunk exceeded Fyers limit: ${days}`);
  }
});

test('buildFyersHistoryPlan chunks multi-year daily history under 350 days per call', () => {
  const now = Date.parse('2026-12-08T08:00:00Z');
  const planDaily = buildFyersHistoryPlan('TCS', '1d', '2y', now);
  assert.ok(planDaily);
  assert.equal(planDaily.fyersResolution, 'D');
  assert.equal(planDaily.isIntraday, false);
  assert.equal(planDaily.chunks.length, 2);
  for (const ch of planDaily.chunks) {
    const days = (Date.parse(ch.rangeTo) - Date.parse(ch.rangeFrom)) / 86400000;
    assert.ok(days <= 355, `Daily chunk exceeded Fyers limit: ${days}`);
  }
  assert.equal(planDaily.chunks[planDaily.chunks.length - 1].rangeTo, '2026-12-08');

  assert.equal(buildFyersHistoryPlan('USD/INR', '5m', '1mo', now), null);
});

test('aggregateDailyBarsToPeriod collapses daily candles cleanly into weekly and monthly OHLCV', () => {
  const days = [
    { timestamp: Date.parse('2026-12-07T03:45:00Z'), open: 100, high: 105, low: 98, close: 104, volume: 1000 },
    { timestamp: Date.parse('2026-12-08T03:45:00Z'), open: 104, high: 109, low: 102, close: 108, volume: 1500 },
  ];
  const weekly = aggregateDailyBarsToPeriod(days, 'week');
  assert.equal(weekly.length, 1);
  assert.equal(weekly[0].open, 100);
  assert.equal(weekly[0].high, 109);
  assert.equal(weekly[0].low, 98);
  assert.equal(weekly[0].close, 108);
  assert.equal(weekly[0].volume, 2500);
});
