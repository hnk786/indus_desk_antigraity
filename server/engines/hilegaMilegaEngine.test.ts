import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateHilegaMilega,
  evaluateHilegaMilegaMarkers,
  evaluateHilegaMilegaSeries,
  type OhlcvBar,
} from './hilegaMilegaEngine.ts';

function makeSeries(prices: number[]): OhlcvBar[] {
  return prices.map((c, i) => ({
    time: 1700000000 + i * 86400,
    open: i === 0 ? c : prices[i - 1],
    high: Math.max(c, i === 0 ? c : prices[i - 1]) + 0.4,
    low: Math.min(c, i === 0 ? c : prices[i - 1]) - 0.4,
    close: c,
    volume: 100000,
  }));
}

test('BOTTOM_REVERSAL_BUY fires after prolonged <50 sell-off when RSI & EMA cross >50, followed by ADD_LONG_20SMA when WMA crosses >50', () => {
  // 40 bars steady downtrend so RSI, EMA3, WMA21 are all < 50 for many bars
  const down = Array.from({ length: 40 }, (_, i) => 200 - i * 1.4);
  // Sharp rebound so RSI & EMA3 cross >50 while WMA21 is still <50, then continued strength so WMA21 crosses >50
  const up = [148, 152, 155, 157, 159, 161, 163, 165, 167, 169, 171, 173, 175];
  const bars = makeSeries([...down, ...up]);

  const series = evaluateHilegaMilegaSeries(bars, { prolongedBars: 8 });
  const hasBottomBuy = series.some((s) => s?.signal === 'BOTTOM_REVERSAL_BUY');
  const hasAddLong = series.some((s) => s?.signal === 'ADD_LONG_20SMA');
  assert.equal(hasBottomBuy, true, 'Expected BOTTOM_REVERSAL_BUY after prolonged sell-off');
  assert.equal(hasAddLong, true, 'Expected ADD_LONG_20SMA when WMA(21) crosses >50');
});

test('TOP_REVERSAL_SHORT fires after prolonged >50 rally when RSI & EMA cross <50, followed by ADD_SHORT_20SMA when WMA crosses <50', () => {
  const up = Array.from({ length: 40 }, (_, i) => 100 + i * 1.5);
  const down = [155, 151, 148, 146, 144, 142, 140, 138, 136, 134, 132, 130];
  const bars = makeSeries([...up, ...down]);

  const series = evaluateHilegaMilegaSeries(bars, { prolongedBars: 8 });
  const hasTopShort = series.some((s) => s?.signal === 'TOP_REVERSAL_SHORT');
  const hasAddShort = series.some((s) => s?.signal === 'ADD_SHORT_20SMA');
  assert.equal(hasTopShort, true, 'Expected TOP_REVERSAL_SHORT after prolonged rally');
  assert.equal(hasAddShort, true, 'Expected ADD_SHORT_20SMA when WMA(21) crosses <50');
});

test('EXIT_LONG and HIGH_BREAKOUT_LONG fire on WMA(21) crossovers above 50', () => {
  // Realistic uptrend with pullbacks so WMA(21) sits around ~65-72 above 50
  const prices: number[] = [];
  let p = 100;
  for (let i = 0; i < 42; i++) {
    p += i % 3 === 0 ? -0.6 : 1.2;
    prices.push(Number(p.toFixed(2)));
  }
  // Controlled pullback so RSI & EMA cross under WMA while staying > 50 (EXIT_LONG), then breakout surge > WMA (HIGH_BREAKOUT_LONG)
  const dip = [p - 0.5, p - 1.1, p - 1.6, p - 1.9];
  const lastDip = dip[dip.length - 1];
  const breakout = [lastDip + 1.4, lastDip + 3.0, lastDip + 4.8, lastDip + 6.8, lastDip + 9.0, lastDip + 11.4];
  const bars = makeSeries([...prices, ...dip, ...breakout]);

  const series = evaluateHilegaMilegaSeries(bars);
  const hasExitLong = series.some((s) => s?.signal === 'EXIT_LONG');
  const hasHighBreak = series.some((s) => s?.signal === 'HIGH_BREAKOUT_LONG');
  assert.equal(hasExitLong, true, 'Expected EXIT_LONG when RSI & EMA cross under WMA above 50');
  assert.equal(hasHighBreak, true, 'Expected HIGH_BREAKOUT_LONG when RSI & EMA cross above WMA above 50');
});

test('EXIT_SHORT and LOW_BREAKDOWN_SHORT fire on WMA(21) crossovers below 50', () => {
  const prices: number[] = [];
  let p = 220;
  for (let i = 0; i < 42; i++) {
    p += i % 3 === 0 ? 0.6 : -1.2;
    prices.push(Number(p.toFixed(2)));
  }
  const bounce = [p + 0.5, p + 1.1, p + 1.6, p + 1.9];
  const lastBounce = bounce[bounce.length - 1];
  const breakdown = [lastBounce - 1.4, lastBounce - 3.0, lastBounce - 4.8, lastBounce - 6.8, lastBounce - 9.0, lastBounce - 11.4];
  const bars = makeSeries([...prices, ...bounce, ...breakdown]);

  const series = evaluateHilegaMilegaSeries(bars);
  const hasExitShort = series.some((s) => s?.signal === 'EXIT_SHORT');
  const hasLowBreak = series.some((s) => s?.signal === 'LOW_BREAKDOWN_SHORT');
  assert.equal(hasExitShort, true, 'Expected EXIT_SHORT when RSI & EMA cross above WMA below 50');
  assert.equal(hasLowBreak, true, 'Expected LOW_BREAKDOWN_SHORT when RSI & EMA cross below WMA below 50');

  const markers = evaluateHilegaMilegaMarkers(bars);
  assert.ok(markers.length > 0);
  assert.ok(evaluateHilegaMilega(bars) !== null);
});
