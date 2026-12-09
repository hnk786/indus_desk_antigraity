import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFyersWsSymbolList,
  getIstAlignedBarTimestamp,
  mergeLiveTickIntoBar,
  normalizeBrokerTickSymbol,
  toCanonicalFyersWsSymbol,
  toSingleHeikinAshiBar,
} from './liveTickBarUpdater.ts';
import type { ChartOhlcvBar } from '../types/market.ts';

test('normalizeBrokerTickSymbol maps NSE equities and indices cleanly', () => {
  assert.equal(normalizeBrokerTickSymbol('NSE:RELIANCE-EQ'), 'RELIANCE');
  assert.equal(normalizeBrokerTickSymbol('NSE:M&M-EQ'), 'M&M');
  assert.equal(normalizeBrokerTickSymbol('NSE:BAJAJ-AUTO-EQ'), 'BAJAJ-AUTO');
  assert.equal(normalizeBrokerTickSymbol('NSE:NIFTY50-INDEX'), 'NIFTY 50');
  assert.equal(normalizeBrokerTickSymbol('NSE:NIFTYBANK-INDEX'), 'BANK NIFTY');
  assert.equal(normalizeBrokerTickSymbol('NSE:FINNIFTY-INDEX'), 'NIFTY FIN SERVICE');
  assert.equal(normalizeBrokerTickSymbol('NSE:MIDCPNIFTY-INDEX'), 'NIFTY MIDCAP 100');
  assert.equal(normalizeBrokerTickSymbol('BSE:SENSEX-INDEX'), 'SENSEX');
  assert.equal(normalizeBrokerTickSymbol('NSE:INDIAVIX-INDEX'), 'INDIA VIX');
});

test('toCanonicalFyersWsSymbol builds valid Fyers v3 WebSocket symbols', () => {
  assert.equal(toCanonicalFyersWsSymbol('RELIANCE'), 'NSE:RELIANCE-EQ');
  assert.equal(toCanonicalFyersWsSymbol('NIFTY 50'), 'NSE:NIFTY50-INDEX');
  assert.equal(toCanonicalFyersWsSymbol('BANK NIFTY'), 'NSE:NIFTYBANK-INDEX');
  assert.equal(toCanonicalFyersWsSymbol('SENSEX'), 'BSE:SENSEX-INDEX');
  assert.equal(toCanonicalFyersWsSymbol('NSE:TCS-EQ'), 'NSE:TCS-EQ');
  assert.equal(toCanonicalFyersWsSymbol('USD/INR'), null);
});

test('buildFyersWsSymbolList deduplicates, prioritizes active charts/indices, and caps at 95', () => {
  const universe = Array.from({ length: 240 }, (_, i) => `STOCK${i}`);
  const list = buildFyersWsSymbolList({
    prioritySymbols: ['RELIANCE', 'PAYTM', 'NIFTY 50'],
    watchlistSymbols: ['TCS', 'RELIANCE', 'SBIN'],
    universeSymbols: universe,
    maxCount: 95,
  });

  assert.equal(list.length, 95);
  assert.equal(new Set(list).size, 95);
  assert.equal(list[0], 'NSE:RELIANCE-EQ');
  assert.equal(list[1], 'NSE:PAYTM-EQ');
  assert.equal(list[2], 'NSE:NIFTY50-INDEX');
  assert.ok(list.includes('NSE:NIFTYBANK-INDEX'));
  assert.ok(list.includes('NSE:TCS-EQ'));
  assert.ok(list.includes('NSE:SBIN-EQ'));
});

test('getIstAlignedBarTimestamp aligns 75m and 5m intraday timestamps to 09:15 IST', () => {
  // 2026-12-08 10:42:15 IST = 05:12:15 UTC
  const ts1042Ist = Date.parse('2026-12-08T05:12:15Z');

  // 75m candles on NSE: 09:15, 10:30, 11:45 -> 10:42 IST falls in 10:30 IST (05:00 UTC)
  assert.equal(
    getIstAlignedBarTimestamp(ts1042Ist, '75m'),
    Date.parse('2026-12-08T05:00:00Z')
  );

  // 5m candles -> 10:40 IST (05:10 UTC)
  assert.equal(
    getIstAlignedBarTimestamp(ts1042Ist, '5m'),
    Date.parse('2026-12-08T05:10:00Z')
  );
});

test('mergeLiveTickIntoBar updates intraday bar in-place within same bucket and accumulates delta volume', () => {
  const barTs = Date.parse('2026-12-08T05:10:00Z'); // 10:40 IST
  const lastBar: ChartOhlcvBar = {
    timestamp: barTs,
    open: 1300,
    high: 1304,
    low: 1298,
    close: 1302,
    volume: 12000,
  };

  const first = mergeLiveTickIntoBar({
    lastBar,
    interval: '5m',
    prevCumulativeVolume: 500_000,
    tick: {
      symbol: 'RELIANCE',
      ltp: 1307.5,
      volume: 501_250,
      timestampMs: Date.parse('2026-12-08T05:12:30Z'), // 10:42:30 IST
    },
  });

  assert.ok(first);
  assert.equal(first.isNewBar, false);
  assert.equal(first.bar.timestamp, barTs);
  assert.equal(first.bar.open, 1300);
  assert.equal(first.bar.high, 1307.5);
  assert.equal(first.bar.low, 1298);
  assert.equal(first.bar.close, 1307.5);
  assert.equal(first.bar.volume, 13250);
  assert.equal(first.nextCumulativeVolume, 501_250);
});

test('mergeLiveTickIntoBar rolls cleanly into a new bar when crossing timeframe boundary', () => {
  const barTs = Date.parse('2026-12-08T05:10:00Z'); // 10:40 IST
  const lastBar: ChartOhlcvBar = {
    timestamp: barTs,
    open: 1300,
    high: 1304,
    low: 1298,
    close: 1302,
    volume: 12000,
  };

  const rolled = mergeLiveTickIntoBar({
    lastBar,
    interval: '5m',
    prevCumulativeVolume: 501_250,
    tick: {
      symbol: 'RELIANCE',
      ltp: 1308.0,
      volume: 502_000,
      timestampMs: Date.parse('2026-12-08T05:15:02Z'), // 10:45:02 IST
    },
  });

  assert.ok(rolled);
  assert.equal(rolled.isNewBar, true);
  assert.equal(rolled.bar.timestamp, Date.parse('2026-12-08T05:15:00Z'));
  assert.equal(rolled.bar.open, 1308);
  assert.equal(rolled.bar.high, 1308);
  assert.equal(rolled.bar.low, 1308);
  assert.equal(rolled.bar.close, 1308);
  assert.equal(rolled.bar.volume, 750);
});

test('mergeLiveTickIntoBar updates daily candle on same IST date without creating duplicate day bar', () => {
  const dailyBar: ChartOhlcvBar = {
    timestamp: Date.parse('2026-12-08T03:45:00Z'), // 09:15 IST
    open: 24500,
    high: 24610,
    low: 24480,
    close: 24590,
    volume: 1000000,
  };

  const res = mergeLiveTickIntoBar({
    lastBar: dailyBar,
    interval: '1d',
    tick: {
      symbol: 'NIFTY 50',
      ltp: 24635.4,
      high: 24640,
      low: 24475,
      volume: 1450000,
      timestampMs: Date.parse('2026-12-08T07:30:00Z'), // 13:00 IST same day
    },
  });

  assert.ok(res);
  assert.equal(res.isNewBar, false);
  assert.equal(res.bar.timestamp, dailyBar.timestamp);
  assert.equal(res.bar.close, 24635.4);
  assert.equal(res.bar.high, 24640);
  assert.equal(res.bar.low, 24475);
  assert.equal(res.bar.volume, 1450000);
});

test('toSingleHeikinAshiBar derives accurate HA values from raw bar', () => {
  const ha = toSingleHeikinAshiBar(
    { timestamp: 2000, open: 102, high: 110, low: 100, close: 108, volume: 500 },
    { timestamp: 1000, open: 100, high: 105, low: 98, close: 104, volume: 400 }
  );
  assert.equal(ha.open, 102); // (100+104)/2
  assert.equal(ha.close, 105); // (102+110+100+108)/4
  assert.equal(ha.high, 110);
  assert.equal(ha.low, 100);
});
