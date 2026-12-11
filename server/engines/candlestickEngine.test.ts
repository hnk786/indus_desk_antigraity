import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import {
  detectRecentCandlestickPatterns,
  evaluateCandlesticksAtBar,
} from './candlestickEngine.ts';

function makeBar(
  dayOffset: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 100_000
): ChartOhlcvBar {
  return {
    timestamp: Date.UTC(2026, 0, 1 + dayOffset),
    open,
    high,
    low,
    close,
    volume,
  };
}

describe('candlestickEngine', () => {
  it('detects Hammer after a multi-session downtrend', () => {
    const bars: ChartOhlcvBar[] = [
      makeBar(0, 120, 122, 118, 119),
      makeBar(1, 119, 120, 115, 116),
      makeBar(2, 116, 117, 112, 113),
      makeBar(3, 113, 114, 109, 110),
      makeBar(4, 110, 111, 106, 107),
      makeBar(5, 107, 108, 103, 104),
      makeBar(6, 104, 105, 100, 101),
      // Hammer: small bullish body near high, long lower shadow
      makeBar(7, 100.5, 101.6, 94.0, 101.4, 210_000),
    ];

    const hits = evaluateCandlesticksAtBar(bars, bars.length - 1);
    const hammer = hits.find((h) => h.id === 'HAMMER');
    assert.ok(hammer, 'Expected HAMMER to be detected');
    assert.equal(hammer.bias, 'BULLISH');
    assert.equal(hammer.triggerPrice, 101.6);
    assert.equal(hammer.stopPrice, 94);
    assert.ok(hammer.strength >= 80);
  });

  it('detects Morning Star 3-candle reversal', () => {
    const bars: ChartOhlcvBar[] = [
      makeBar(0, 130, 131, 126, 127),
      makeBar(1, 127, 128, 123, 124),
      makeBar(2, 124, 125, 120, 121),
      makeBar(3, 121, 122, 117, 118),
      makeBar(4, 118, 119, 114, 115),
      // Candle 1: big bearish bar
      makeBar(5, 115, 115.5, 108, 108.5),
      // Candle 2: small star near low
      makeBar(6, 108.2, 109.2, 107.0, 108.6),
      // Candle 3: strong bullish bar closing above midpoint (111.75) of candle 1
      makeBar(7, 109.0, 114.2, 108.8, 113.8, 180_000),
    ];

    const recent = detectRecentCandlestickPatterns(bars, 2);
    const ms = recent.find((h) => h.id === 'MORNING_STAR');
    assert.ok(ms, 'Expected MORNING_STAR to be detected');
    assert.equal(ms.bias, 'BULLISH');
    assert.equal(ms.daysAgo, 0);
  });

  it('detects Shooting Star and Bearish Engulfing in an uptrend', () => {
    const bars: ChartOhlcvBar[] = [
      makeBar(0, 100, 103, 99.5, 102.5),
      makeBar(1, 102.5, 106, 102, 105.5),
      makeBar(2, 105.5, 109, 105, 108.5),
      makeBar(3, 108.5, 112, 108, 111.5),
      makeBar(4, 111.5, 115, 111, 114.5),
      // Shooting star (small real body near low, long upper shadow)
      makeBar(5, 115.8, 122.0, 114.4, 114.6),
      // Bullish small candle then Bearish engulfing
      makeBar(6, 114.6, 116.5, 114.0, 116.0),
      makeBar(7, 116.6, 117.0, 111.0, 111.5, 195_000),
    ];

    const starHits = evaluateCandlesticksAtBar(bars, 5);
    assert.ok(starHits.some((h) => h.id === 'SHOOTING_STAR'), 'Expected SHOOTING_STAR');

    const engulfHits = evaluateCandlesticksAtBar(bars, 7);
    assert.ok(engulfHits.some((h) => h.id === 'BEAR_ENGULF'), 'Expected BEAR_ENGULF');
  });

  it('detects Inside Bar coil compression', () => {
    const bars: ChartOhlcvBar[] = [
      makeBar(0, 100, 102, 99, 101),
      makeBar(1, 101, 103, 100, 102),
      makeBar(2, 102, 104, 101, 103),
      makeBar(3, 103, 105, 102, 104),
      makeBar(4, 104, 106, 103, 105),
      makeBar(5, 105, 111, 104, 110),
      // Inside bar strictly inside previous high/low and <=72% range
      makeBar(6, 107.2, 109.5, 106.5, 108.8),
    ];

    const hits = detectRecentCandlestickPatterns(bars, 1);
    assert.ok(hits.some((h) => h.id === 'INSIDE_BAR'), 'Expected INSIDE_BAR');
  });
});
