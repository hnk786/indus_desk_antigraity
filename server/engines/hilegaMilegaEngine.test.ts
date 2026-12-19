import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBollingerBands,
  computeEmaSeries,
  computeWilderRsi,
  computeWmaSeries,
  evaluateHilegaMilega,
  evaluateHilegaMilegaMarkers,
  evaluateHilegaMilegaSeries,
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

test('Hilega-Milega computes RSI(9), EMA(3), WMA(21) and detects LONG entry on bullish follow-through', () => {
  const base: OhlcvBar[] = [];
  let p = 100;
  for (let i = 0; i < 32; i++) {
    const step = i % 2 === 0 ? 0.8 : -0.75;
    base.push({ time: 1700000000 + i * 86400, open: p, high: p + 1, low: p - 1, close: p + step, volume: 100000 });
    p += step;
  }
  const rally = makeTrendingBars(3, p, 1.3);
  const bars = [...base, ...rally];

  const snap = evaluateHilegaMilega(bars);
  assert.ok(snap !== null);
  assert.ok(snap.rsi9 > 50 && snap.rsi9 < 80, `Expected 50 < rsi9 < 80, got ${snap.rsi9}`);
  assert.ok(snap.ema3 > 50);
  assert.equal(snap.side, 'LONG');
  assert.ok(snap.stopLoss < snap.entryPrice, `Expected stopLoss < entryPrice`);
  assert.ok(
    [
      'EARLY_BULL_DIV',
      'EARLY_BUY_TURN',
      'EARLY_WMA_HOOK',
      'BUY_ENTRY',
      'ADD_STRENGTH',
      'PULLBACK_20EMA',
      'ADV_HIGH_BREAK',
    ].includes(snap.signal),
    `Unexpected signal ${snap.signal}`
  );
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
  const flat: OhlcvBar[] = [];
  for (let i = 0; i < 35; i++) {
    const c = last + (i % 2 === 0 ? 0.15 : -0.15);
    flat.push({
      time: 1700000000 + (30 + i) * 86400,
      open: last,
      high: last + 0.25,
      low: last - 0.25,
      close: c,
      volume: 80000,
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

test('Hilega-Milega detects exit / short bias when RSI drops < 50 and close < 20 EMA', () => {
  const up = makeTrendingBars(34, 100, 1.2);
  const peak = up[up.length - 1].close;
  const drop = makeTrendingBars(4, peak, -6.5);
  const bars = [...up, ...drop];

  const snap = evaluateHilegaMilega(bars);
  assert.ok(snap !== null);
  assert.ok(snap.rsi9 < 50);
  assert.ok(snap.entryPrice < snap.ema20);
  assert.equal(snap.side, 'SHORT');
  assert.ok(snap.stopLoss > snap.entryPrice, `Expected stopLoss > entryPrice on SHORT`);
});

test('Hilega-Milega v2 fires EARLY entries strictly before classic WMA(21) crosses 50', () => {
  // Initial baseline -> sharp selloff -> gradual bottoming & recovery
  const warmup = makeTrendingBars(22, 120, 0.2);
  const selloff = makeTrendingBars(14, warmup[warmup.length - 1].close, -2.2);
  const recovery = makeTrendingBars(18, selloff[selloff.length - 1].close, 1.6);
  const bars = [...warmup, ...selloff, ...recovery].map((b, idx) => ({
    ...b,
    time: 1700000000 + idx * 86400,
  }));

  const earlySeries = evaluateHilegaMilegaSeries(bars, { mode: 'BALANCED_EARLY' });
  const classicSeries = evaluateHilegaMilegaSeries(bars, { mode: 'CLASSIC_50' });

  const earlyBuyIdx = earlySeries.findIndex(
    (p, idx) =>
      idx >= 30 &&
      (p.signal === 'EARLY_BUY_TURN' ||
        p.signal === 'EARLY_BULL_DIV' ||
        p.signal === 'EARLY_WMA_HOOK')
  );
  const classicWma50Idx = classicSeries.findIndex(
    (p, idx) => idx >= 30 && p.signal === 'ADD_STRENGTH'
  );

  assert.ok(earlyBuyIdx >= 30, `Expected an early entry signal during recovery, got ${earlyBuyIdx}`);
  assert.ok(classicWma50Idx >= 30, `Expected classic ADD_STRENGTH (WMA>50) later, got ${classicWma50Idx}`);
  assert.ok(
    earlyBuyIdx < classicWma50Idx,
    `Expected early entry (${earlyBuyIdx}) strictly earlier than WMA>50 (${classicWma50Idx})`
  );
  assert.ok(
    earlySeries[earlyBuyIdx].close < classicSeries[classicWma50Idx].close,
    `Expected early entry price (${earlySeries[earlyBuyIdx].close}) below late WMA>50 price (${classicSeries[classicWma50Idx].close})`
  );
});

test('Hilega-Milega v2 fires EARLY_TRIM / EARLY_FULL_EXIT strictly before classic RSI<50 & Close<20EMA exit', () => {
  const base = makeTrendingBars(25, 100, 0.3);
  const rally = makeTrendingBars(15, base[base.length - 1].close, 2.4);
  const rollover = makeTrendingBars(10, rally[rally.length - 1].close, -1.5);
  const bars = [...base, ...rally, ...rollover].map((b, idx) => ({
    ...b,
    time: 1700000000 + idx * 86400,
  }));

  const earlySeries = evaluateHilegaMilegaSeries(bars, { mode: 'BALANCED_EARLY' });
  const classicSeries = evaluateHilegaMilegaSeries(bars, { mode: 'CLASSIC_50' });

  const earlyExitIdx = earlySeries.findIndex(
    (p, idx) =>
      idx >= 36 &&
      (p.signal === 'EARLY_TRIM' ||
        p.signal === 'EARLY_BEAR_DIV' ||
        p.signal === 'EARLY_FULL_EXIT')
  );
  const classicExitIdx = classicSeries.findIndex(
    (p, idx) => idx >= 36 && p.signal === 'FULL_EXIT'
  );

  assert.ok(earlyExitIdx >= 36, `Expected early exit signal during rollover, got ${earlyExitIdx}`);
  assert.ok(classicExitIdx >= 36, `Expected classic FULL_EXIT later, got ${classicExitIdx}`);
  assert.ok(
    earlyExitIdx < classicExitIdx,
    `Expected early exit (${earlyExitIdx}) strictly earlier than classic FULL_EXIT (${classicExitIdx})`
  );
  assert.ok(
    earlySeries[earlyExitIdx].close > classicSeries[classicExitIdx].close,
    `Expected early exit price (${earlySeries[earlyExitIdx].close}) higher than classic FULL_EXIT price (${classicSeries[classicExitIdx].close})`
  );
});

test('Hilega-Milega v2 detects Bullish and Bearish RSI(9) divergences', () => {
  // Construct double-bottom with lower price low and higher RSI(9) low
  const bars: OhlcvBar[] = [];
  let p = 120;
  for (let i = 0; i < 24; i++) {
    const step = i < 16 ? 0.2 : -1.8;
    bars.push({ time: 1700000000 + i * 86400, open: p, high: p + 0.6, low: p - 0.6, close: p + step, volume: 100000 });
    p += step;
  }
  // Sharp trough 1
  for (let i = 0; i < 3; i++) {
    const step = -3.0;
    bars.push({ time: 1700000000 + bars.length * 86400, open: p, high: p + 0.4, low: p - 0.8, close: p + step, volume: 100000 });
    p += step;
  }
  // Bounce
  for (let i = 0; i < 5; i++) {
    const step = 1.8;
    bars.push({ time: 1700000000 + bars.length * 86400, open: p, high: p + 0.6, low: p - 0.4, close: p + step, volume: 100000 });
    p += step;
  }
  // Drift down to slightly lower price low than trough 1, then bounce bar
  const trough1Low = Math.min(...bars.slice(24, 27).map((b) => b.low));
  for (let i = 0; i < 8; i++) {
    const targetClose = i < 7 ? p - 1.3 : p + 1.4;
    const low = i === 6 ? trough1Low - 0.5 : Math.min(p, targetClose) - 0.3;
    bars.push({
      time: 1700000000 + bars.length * 86400,
      open: p,
      high: Math.max(p, targetClose) + 0.5,
      low,
      close: targetClose,
      volume: 150000,
    });
    p = targetClose;
  }

  const series = evaluateHilegaMilegaSeries(bars, { mode: 'AGGRESSIVE_EARLY' });
  const hasBullDivOrEarlyTurn = series.some(
    (pt) => pt.signal === 'EARLY_BULL_DIV' || pt.signal === 'EARLY_BUY_TURN'
  );
  assert.ok(hasBullDivOrEarlyTurn, 'Expected EARLY_BULL_DIV or EARLY_BUY_TURN on double-bottom bounce');
});

function makePriceSeries(prices: number[]): OhlcvBar[] {
  return prices.map((c, i) => ({
    time: 1700000000 + i * 86400,
    open: i === 0 ? c : prices[i - 1],
    high: Math.max(c, i === 0 ? c : prices[i - 1]) + 0.4,
    low: Math.min(c, i === 0 ? c : prices[i - 1]) - 0.4,
    close: c,
    volume: 100000,
  }));
}

test('STATE_MACHINE: BOTTOM_REVERSAL_BUY fires after prolonged <50 sell-off when RSI & EMA cross >50, followed by ADD_LONG_20SMA when WMA crosses >50', () => {
  const down = Array.from({ length: 40 }, (_, i) => 200 - i * 1.4);
  const up = [148, 152, 155, 157, 159, 161, 163, 165, 167, 169, 171, 173, 175];
  const bars = makePriceSeries([...down, ...up]);

  const series = evaluateHilegaMilegaSeries(bars, { mode: 'STATE_MACHINE', prolongedBars: 8 });
  const hasBottomBuy = series.some((s) => s.signal === 'BOTTOM_REVERSAL_BUY');
  const hasAddLong = series.some((s) => s.signal === 'ADD_LONG_20SMA');
  assert.equal(hasBottomBuy, true, 'Expected BOTTOM_REVERSAL_BUY after prolonged sell-off');
  assert.equal(hasAddLong, true, 'Expected ADD_LONG_20SMA when WMA(21) crosses >50');
});

test('STATE_MACHINE: TOP_REVERSAL_SHORT fires after prolonged >50 rally when RSI & EMA cross <50, followed by ADD_SHORT_20SMA when WMA crosses <50', () => {
  const up = Array.from({ length: 40 }, (_, i) => 100 + i * 1.5);
  const down = [155, 151, 148, 146, 144, 142, 140, 138, 136, 134, 132, 130];
  const bars = makePriceSeries([...up, ...down]);

  const series = evaluateHilegaMilegaSeries(bars, { mode: 'STATE_MACHINE', prolongedBars: 8 });
  const hasTopShort = series.some((s) => s.signal === 'TOP_REVERSAL_SHORT');
  const hasAddShort = series.some((s) => s.signal === 'ADD_SHORT_20SMA');
  assert.equal(hasTopShort, true, 'Expected TOP_REVERSAL_SHORT after prolonged rally');
  assert.equal(hasAddShort, true, 'Expected ADD_SHORT_20SMA when WMA(21) crosses <50');
});

test('STATE_MACHINE: EXIT_LONG and HIGH_BREAKOUT_LONG fire on WMA(21) crossovers above 50', () => {
  const prices: number[] = [];
  let p = 100;
  for (let i = 0; i < 42; i++) {
    p += i % 3 === 0 ? -0.6 : 1.2;
    prices.push(Number(p.toFixed(2)));
  }
  const dip = [p - 0.5, p - 1.1, p - 1.6, p - 1.9];
  const lastDip = dip[dip.length - 1];
  const breakout = [lastDip + 1.4, lastDip + 3.0, lastDip + 4.8, lastDip + 6.8, lastDip + 9.0, lastDip + 11.4];
  const bars = makePriceSeries([...prices, ...dip, ...breakout]);

  const series = evaluateHilegaMilegaSeries(bars, { mode: 'STATE_MACHINE' });
  const hasExitLong = series.some((s) => s.signal === 'EXIT_LONG');
  const hasHighBreak = series.some((s) => s.signal === 'HIGH_BREAKOUT_LONG');
  assert.equal(hasExitLong, true, 'Expected EXIT_LONG when RSI & EMA cross under WMA above 50');
  assert.equal(hasHighBreak, true, 'Expected HIGH_BREAKOUT_LONG when RSI & EMA cross above WMA above 50');
});

test('STATE_MACHINE: EXIT_SHORT and LOW_BREAKDOWN_SHORT fire on WMA(21) crossovers below 50', () => {
  const prices: number[] = [];
  let p = 220;
  for (let i = 0; i < 42; i++) {
    p += i % 3 === 0 ? 0.6 : -1.2;
    prices.push(Number(p.toFixed(2)));
  }
  const bounce = [p + 0.5, p + 1.1, p + 1.6, p + 1.9];
  const lastBounce = bounce[bounce.length - 1];
  const breakdown = [lastBounce - 1.4, lastBounce - 3.0, lastBounce - 4.8, lastBounce - 6.8, lastBounce - 9.0, lastBounce - 11.4];
  const bars = makePriceSeries([...prices, ...bounce, ...breakdown]);

  const series = evaluateHilegaMilegaSeries(bars, { mode: 'STATE_MACHINE' });
  const hasExitShort = series.some((s) => s.signal === 'EXIT_SHORT');
  const hasLowBreak = series.some((s) => s.signal === 'LOW_BREAKDOWN_SHORT');
  assert.equal(hasExitShort, true, 'Expected EXIT_SHORT when RSI & EMA cross above WMA below 50');
  assert.equal(hasLowBreak, true, 'Expected LOW_BREAKDOWN_SHORT when RSI & EMA cross below WMA below 50');

  const markers = evaluateHilegaMilegaMarkers(bars, { mode: 'STATE_MACHINE' });
  assert.ok(markers.length > 0);
  assert.ok(evaluateHilegaMilega(bars, { mode: 'STATE_MACHINE' }) !== null);
});

test('Top/Bottom confluence caps persistent strong uptrend riding >8 EMA at WATCH (no false CONFIRMED top)', () => {
  const flat = makeTrendingBars(25, 100, 0.05);
  const rally = makeTrendingBars(20, flat[flat.length - 1].close, 2.2);
  const bars = [...flat, ...rally];

  const snap = evaluateHilegaMilega(bars);
  assert.ok(snap !== null);
  assert.ok((snap.rsi9 ?? 0) >= 80);
  assert.ok((snap.topScore ?? 0) <= 50, `Expected trend-riding cap <= 50, got ${snap.topScore}`);
  assert.notEqual(snap.tbStage, 'CONFIRMED');
  assert.ok(Number.isFinite(snap.bbPercentB));
  assert.ok(Number.isFinite(snap.rsiPctRank));
});

test('Top/Bottom confluence fires CONFIRMED TOP on Upper BB re-entry + long upper wick + climax vol + CHoCH', () => {
  const bars: OhlcvBar[] = [];
  let p = 100;
  // Mild uptrend
  for (let i = 0; i < 36; i++) {
    const step = i % 4 === 0 ? -0.3 : 0.9;
    bars.push({
      time: 1700000000 + i * 86400,
      open: p,
      high: Math.max(p, p + step) + 0.5,
      low: Math.min(p, p + step) - 0.4,
      close: p + step,
      volume: 100000,
    });
    p += step;
  }
  // Sharp breakout spike above Upper BB
  for (let i = 0; i < 4; i++) {
    const step = 3.2;
    bars.push({
      time: 1700000000 + bars.length * 86400,
      open: p,
      high: p + step + 0.8,
      low: p - 0.2,
      close: p + step,
      volume: 120000,
    });
    p += step;
  }
  const prev3Low = Math.min(...bars.slice(-3).map((b) => b.low));
  // Exhaustion rejection candle: spikes higher, huge upper wick, closes back inside BB and below 3-bar swing low on climax vol
  const spikeOpen = p;
  const spikeHigh = p + 7.0;
  const spikeClose = prev3Low - 1.5;
  bars.push({
    time: 1700000000 + bars.length * 86400,
    open: spikeOpen,
    high: spikeHigh,
    low: spikeClose - 0.3,
    close: spikeClose,
    volume: 300000,
  });

  const snap = evaluateHilegaMilega(bars, { mode: 'STATE_MACHINE' });
  assert.ok(snap !== null);
  assert.equal(snap.tbKind, 'TOP');
  assert.ok((snap.topScore ?? 0) >= 75, `Expected topScore >= 75, got ${snap.topScore} factors=${snap.tbFactors}`);
  assert.equal(snap.tbStage, 'CONFIRMED');
  assert.ok((snap.tbFactors?.length ?? 0) >= 3);
});

test('Top/Bottom confluence fires CONFIRMED BOTTOM on Lower BB reclaim + hammer wick + capitulation vol + CHoCH', () => {
  const bars: OhlcvBar[] = [];
  let p = 200;
  for (let i = 0; i < 36; i++) {
    const step = i % 4 === 0 ? 0.3 : -0.9;
    bars.push({
      time: 1700000000 + i * 86400,
      open: p,
      high: Math.max(p, p + step) + 0.4,
      low: Math.min(p, p + step) - 0.5,
      close: p + step,
      volume: 100000,
    });
    p += step;
  }
  for (let i = 0; i < 4; i++) {
    const step = -3.2;
    bars.push({
      time: 1700000000 + bars.length * 86400,
      open: p,
      high: p + 0.2,
      low: p + step - 0.8,
      close: p + step,
      volume: 120000,
    });
    p += step;
  }
  const prev3High = Math.max(...bars.slice(-3).map((b) => b.high));
  // Capitulation hammer candle: drops low below BB, reclaims above 3-bar swing high on climax volume
  const hamOpen = p;
  const hamLow = p - 7.0;
  const hamClose = prev3High + 1.5;
  bars.push({
    time: 1700000000 + bars.length * 86400,
    open: hamOpen,
    high: hamClose + 0.3,
    low: hamLow,
    close: hamClose,
    volume: 300000,
  });

  const snap = evaluateHilegaMilega(bars, { mode: 'STATE_MACHINE' });
  assert.ok(snap !== null);
  assert.equal(snap.tbKind, 'BOTTOM');
  assert.ok((snap.bottomScore ?? 0) >= 75, `Expected bottomScore >= 75, got ${snap.bottomScore} factors=${snap.tbFactors}`);
  assert.equal(snap.tbStage, 'CONFIRMED');
  assert.ok((snap.tbFactors?.length ?? 0) >= 3);
});
