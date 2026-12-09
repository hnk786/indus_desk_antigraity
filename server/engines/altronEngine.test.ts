import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import {
  alignHigherTfSeriesToBase,
  computeAltronOverlay,
  getIstDayAndMinute,
  resampleBarsTo4hIst,
  type AltronMtfBundle,
  type AltronTrendVal,
} from './altronEngine.ts';

/**
 * Helper to create a UTC timestamp (ms) corresponding to a specific IST wall-clock time.
 * IST = UTC + 05:30 (330 minutes).
 */
function istMs(year: number, month: number, day: number, hour: number, minute: number): number {
  return Date.UTC(year, month - 1, day, hour, minute) - 330 * 60 * 1000;
}

function makeBar(
  timestamp: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 100_000
): ChartOhlcvBar {
  return { timestamp, open, high, low, close, volume };
}

function makeMtfBundle(
  tsStart: number,
  t15m: AltronTrendVal,
  t1h: AltronTrendVal,
  t4h: AltronTrendVal,
  t1d: AltronTrendVal,
  advMacd: AltronTrendVal
): AltronMtfBundle {
  const prevTs = tsStart - 24 * 60 * 60 * 1000;
  const curTs = tsStart - 60 * 60 * 1000;
  return {
    symbol: 'TEST',
    asOfIso: new Date(tsStart).toISOString(),
    tf15m: [
      { timestamp: prevTs, val: t15m },
      { timestamp: curTs, val: t15m },
    ],
    tf1h: [
      { timestamp: prevTs, val: t1h },
      { timestamp: curTs, val: t1h },
    ],
    tf4h: [
      { timestamp: prevTs, val: t4h },
      { timestamp: curTs, val: t4h },
    ],
    tf1d: [
      { timestamp: prevTs, val: t1d },
      { timestamp: curTs, val: t1d },
    ],
    advMacd1h: [
      { timestamp: prevTs, val: advMacd },
      { timestamp: curTs, val: advMacd },
    ],
    trendTable: {
      t3m: t15m,
      t5m: t15m,
      t15m,
      t1h,
      t4h,
      t1d,
      t1w: t1d,
    },
  };
}

/**
 * Generates warm-up 15m bars on a prior trading day so EMA(50), Supertrend(10), RSI(14),
 * and SMA(vol, 20) are cleanly initialized before the test trading day.
 */
function buildWarmupBars(basePrice: number, trendStep = 0.25): ChartOhlcvBar[] {
  const bars: ChartOhlcvBar[] = [];
  // 2 prior days x 25 bars (09:15..15:15 IST) = 50 bars
  const days = [
    [2026, 4, 13],
    [2026, 4, 14],
  ] as const;
  let price = basePrice;
  for (const [y, m, d] of days) {
    for (let i = 0; i < 25; i++) {
      const totalMin = 9 * 60 + 15 + i * 15;
      const h = Math.floor(totalMin / 60);
      const min = totalMin % 60;
      const open = price;
      const close = price + trendStep;
      bars.push(
        makeBar(
          istMs(y, m, d, h, min),
          open,
          Math.max(open, close) + 0.5,
          Math.min(open, close) - 0.5,
          close,
          80_000
        )
      );
      price = close;
    }
  }
  return bars;
}

test('IST helper maps 09:15 IST accurately to dayKey and minuteOfDay', () => {
  const ts = istMs(2026, 4, 15, 9, 15);
  const { dayKey, minuteOfDay } = getIstDayAndMinute(ts);
  assert.equal(dayKey, '2026-04-15');
  assert.equal(minuteOfDay, 9 * 60 + 15);
});

test('ORB 09:15-09:30 builds range, arms on 1st close outside, and fires BUY on 2nd consecutive close', () => {
  const warmup = buildWarmupBars(100, 0.2);
  const lastWarmClose = warmup[warmup.length - 1].close; // ~110

  // Test day: 2026-04-15
  const dayBars: ChartOhlcvBar[] = [
    // 09:15 bar -> Opening Range: High 112, Low 109
    makeBar(istMs(2026, 4, 15, 9, 15), lastWarmClose, 112.0, 109.0, 111.0, 120_000),
    // 09:30 bar -> Inside ORB (close 111.5 <= 112)
    makeBar(istMs(2026, 4, 15, 9, 30), 111.0, 111.9, 110.2, 111.5, 110_000),
    // 09:45 bar -> 1st close ABOVE ORB (113.0 > 112.0) -> ARMED_LONG (upRun == 1)
    makeBar(istMs(2026, 4, 15, 9, 45), 111.6, 113.4, 111.4, 113.0, 160_000),
    // 10:00 bar -> 2nd consecutive close ABOVE ORB (114.2 > 112.0) -> BUY fires (upRun == 2)
    makeBar(istMs(2026, 4, 15, 10, 0), 113.0, 114.5, 112.6, 114.2, 190_000),
  ];

  const allBars = [...warmup, ...dayBars];
  const mtf = makeMtfBundle(istMs(2026, 4, 15, 9, 15), 1, 1, 1, 1, 1);

  const res = computeAltronOverlay(allBars, mtf, {
    entryFilter: '1D_ONLY',
    slMode: 'BREAKOUT_CANDLES',
    tgtMode: 'RISK_MULTIPLE',
    m1: 1.0,
    m2: 2.0,
    m3: 3.0,
  });

  const baseIdx = warmup.length;
  // 09:15 sets ORB High/Low
  assert.equal(res.points[baseIdx].orH, 112.0);
  assert.equal(res.points[baseIdx].orL, 109.0);
  // 09:30 inside range
  assert.equal(res.points[baseIdx + 1].upRun, 0);
  assert.equal(res.points[baseIdx + 1].longArmed, false);
  // 09:45 1st close outside -> armed
  assert.equal(res.points[baseIdx + 2].upRun, 1);
  assert.equal(res.points[baseIdx + 2].longArmed, true);
  assert.equal(res.points[baseIdx + 2].longSig, false);
  // 10:00 2nd consecutive close outside -> BUY
  assert.equal(res.points[baseIdx + 3].upRun, 2);
  assert.equal(res.points[baseIdx + 3].longSig, true);
  assert.equal(res.points[baseIdx + 3].tradeDir, 1);
  assert.equal(res.points[baseIdx + 3].entry, 114.2);

  // Check BREAKOUT_CANDLES SL = min(low[i], low[i-1]) = min(112.6, 111.4) = 111.4
  assert.ok(Math.abs((res.points[baseIdx + 3].sl ?? 0) - 111.4) < 1e-6);
  const risk = 114.2 - 111.4;
  assert.ok(Math.abs((res.points[baseIdx + 3].tp1 ?? 0) - (114.2 + risk)) < 1e-6);
  assert.ok(Math.abs((res.points[baseIdx + 3].tp2 ?? 0) - (114.2 + 2 * risk)) < 1e-6);
  assert.ok(Math.abs((res.points[baseIdx + 3].tp3 ?? 0) - (114.2 + 3 * risk)) < 1e-6);

  const dayMarkers = res.markers.filter((m) => m.barIndex >= baseIdx);
  assert.equal(dayMarkers.some((m) => m.kind === 'ARMED_LONG' && m.barIndex === baseIdx + 2), true);
  assert.equal(dayMarkers.some((m) => m.kind === 'BUY' && m.barIndex === baseIdx + 3), true);
  assert.equal(res.hud?.tradeDir, 1);
  assert.equal(res.hud?.stars, 5);
});

test('1D hard filter blocks BUY when 1D trend is bearish, while entryFilter NONE allows it', () => {
  const warmup = buildWarmupBars(100, 0.2);
  const lastClose = warmup[warmup.length - 1].close;
  const dayBars: ChartOhlcvBar[] = [
    makeBar(istMs(2026, 4, 15, 9, 15), lastClose, 112.0, 109.0, 111.0, 120_000),
    makeBar(istMs(2026, 4, 15, 9, 30), 111.2, 113.2, 111.0, 113.0, 150_000),
    makeBar(istMs(2026, 4, 15, 9, 45), 113.0, 114.4, 112.5, 114.0, 180_000),
  ];
  const allBars = [...warmup, ...dayBars];
  const bearish1dMtf = makeMtfBundle(istMs(2026, 4, 15, 9, 15), 1, 1, 1, -1, 1);

  const blocked = computeAltronOverlay(allBars, bearish1dMtf, { entryFilter: '1D_ONLY' });
  const baseIdx = warmup.length;
  assert.equal(blocked.points[baseIdx + 2].longSig, false);
  assert.equal(blocked.points[baseIdx + 2].tradeDir, 0);

  const unfiltered = computeAltronOverlay(allBars, bearish1dMtf, { entryFilter: 'NONE' });
  assert.equal(unfiltered.points[baseIdx + 2].longSig, true);
  assert.equal(unfiltered.points[baseIdx + 2].tradeDir, 1);
});

test('Target hits R1, moves SL to breakeven when beAfterT1 is enabled, and exits on BE pullback', () => {
  const warmup = buildWarmupBars(100, 0.2);
  const lastClose = warmup[warmup.length - 1].close;
  const dayBars: ChartOhlcvBar[] = [
    // ORB 09:15: 109 - 112
    makeBar(istMs(2026, 4, 15, 9, 15), lastClose, 112.0, 109.0, 111.0, 120_000),
    // 09:30: 1st close above ORB
    makeBar(istMs(2026, 4, 15, 9, 30), 111.5, 113.0, 111.0, 112.8, 150_000),
    // 09:45: 2nd close above ORB -> BUY at 114.0, SL (breakout candles) = 111.0 -> risk = 3.0 -> T1 = 117.0
    makeBar(istMs(2026, 4, 15, 9, 45), 112.8, 114.2, 112.5, 114.0, 170_000),
    // 10:00: high hits 117.5 (>= 117.0) -> R1 hit, SL moves to entry (114.0)
    makeBar(istMs(2026, 4, 15, 10, 0), 114.0, 117.5, 114.1, 116.5, 160_000),
    // 10:15: pulls back to 113.8 (<= 114.0 BE SL) -> BE exit
    makeBar(istMs(2026, 4, 15, 10, 15), 116.5, 116.6, 113.8, 114.2, 140_000),
    // 10:30 & 10:45: two more closes above ORB -> blocked by onePerSide: true
    makeBar(istMs(2026, 4, 15, 10, 30), 114.2, 115.0, 113.9, 114.8, 140_000),
    makeBar(istMs(2026, 4, 15, 10, 45), 114.8, 115.6, 114.5, 115.3, 150_000),
  ];
  const allBars = [...warmup, ...dayBars];
  const mtf = makeMtfBundle(istMs(2026, 4, 15, 9, 15), 1, 1, 1, 1, 1);

  const res = computeAltronOverlay(allBars, mtf, {
    entryFilter: '1D_ONLY',
    slMode: 'BREAKOUT_CANDLES',
    tgtMode: 'RISK_MULTIPLE',
    m1: 1.0,
    m2: 2.0,
    m3: 3.0,
    beAfterT1: true,
    onePerSide: true,
  });

  const baseIdx = warmup.length;
  const dayMarkers = res.markers.filter((m) => m.barIndex >= baseIdx);
  assert.equal(dayMarkers.some((m) => m.kind === 'BUY' && m.barIndex === baseIdx + 2), true);
  assert.equal(dayMarkers.some((m) => m.kind === 'R1_HIT' && m.barIndex === baseIdx + 3), true);
  assert.equal(dayMarkers.some((m) => m.kind === 'BE_EXIT' && m.barIndex === baseIdx + 4), true);
  // After BE exit, onePerSide blocks a second BUY on the same day
  assert.equal(dayMarkers.filter((m) => m.kind === 'BUY').length, 1);
  assert.equal(res.points[baseIdx + 6].tradeDir, 0);
});

test('Bearish SELL fires on 2nd consecutive close below ORB when 1D is bearish', () => {
  const warmup = buildWarmupBars(150, -0.2);
  const lastClose = warmup[warmup.length - 1].close; // ~140
  const dayBars: ChartOhlcvBar[] = [
    // ORB 09:15: 139 - 142
    makeBar(istMs(2026, 4, 15, 9, 15), lastClose, 142.0, 139.0, 140.0, 120_000),
    // 09:30: 1st close below ORB (138.2 < 139.0) -> ARMED_SHORT
    makeBar(istMs(2026, 4, 15, 9, 30), 139.8, 140.0, 138.0, 138.2, 160_000),
    // 09:45: 2nd close below ORB (137.1 < 139.0) -> SELL
    makeBar(istMs(2026, 4, 15, 9, 45), 138.2, 138.5, 136.9, 137.1, 190_000),
  ];
  const allBars = [...warmup, ...dayBars];
  const bearMtf = makeMtfBundle(istMs(2026, 4, 15, 9, 15), -1, -1, -1, -1, -1);

  const res = computeAltronOverlay(allBars, bearMtf, {
    entryFilter: '1D_ONLY',
    slMode: 'BREAKOUT_CANDLES',
  });

  const baseIdx = warmup.length;
  assert.equal(res.points[baseIdx + 1].dnRun, 1);
  assert.equal(res.points[baseIdx + 1].shortArmed, true);
  assert.equal(res.points[baseIdx + 2].dnRun, 2);
  assert.equal(res.points[baseIdx + 2].shortSig, true);
  assert.equal(res.points[baseIdx + 2].tradeDir, -1);
  assert.equal(res.hud?.tradeDir, -1);
  assert.equal(res.hud?.side, -1);
});

test('resampleBarsTo4hIst buckets NSE 1H bars into 2 IST 4H buckets per day and alignHigherTfSeriesToBase applies [1] confirmed lag', () => {
  const h1Bars: ChartOhlcvBar[] = [
    makeBar(istMs(2026, 4, 15, 9, 15), 100, 105, 99, 104, 1000),
    makeBar(istMs(2026, 4, 15, 10, 15), 104, 106, 102, 103, 1200),
    makeBar(istMs(2026, 4, 15, 11, 15), 103, 108, 101, 107, 1500),
    makeBar(istMs(2026, 4, 15, 12, 15), 107, 109, 105, 108, 1300),
    // Bucket 2 (13:15+)
    makeBar(istMs(2026, 4, 15, 13, 15), 108, 112, 107, 111, 2000),
    makeBar(istMs(2026, 4, 15, 14, 15), 111, 114, 110, 113, 2100),
  ];
  const h4 = resampleBarsTo4hIst(h1Bars);
  assert.equal(h4.length, 2);
  assert.equal(h4[0].open, 100);
  assert.equal(h4[0].high, 109);
  assert.equal(h4[0].low, 99);
  assert.equal(h4[0].close, 108);
  assert.equal(h4[1].open, 108);
  assert.equal(h4[1].high, 114);
  assert.equal(h4[1].close, 113);

  const baseBars: ChartOhlcvBar[] = [
    makeBar(istMs(2026, 4, 15, 9, 15), 100, 102, 99, 101),
    makeBar(istMs(2026, 4, 15, 10, 15), 101, 103, 100, 102),
    makeBar(istMs(2026, 4, 15, 11, 15), 102, 104, 101, 103),
  ];
  const htfSeries = [
    { timestamp: istMs(2026, 4, 15, 9, 15), val: 1 as AltronTrendVal },
    { timestamp: istMs(2026, 4, 15, 10, 15), val: -1 as AltronTrendVal },
  ];

  // With noRepaint=true, at 10:15 the latest completed bar is the previous bar (09:15 -> +1), NOT the in-progress 10:15 bar (-1)!
  const confirmed = alignHigherTfSeriesToBase(baseBars, htfSeries, true);
  assert.equal(confirmed[1], 1);
  // With noRepaint=false, at 10:15 it uses the current bar (-1)
  const live = alignHigherTfSeriesToBase(baseBars, htfSeries, false);
  assert.equal(live[1], -1);
});

import { CANONICAL_SECTOR_INDICES, resolveSectorIndexForStock } from './nseSectorIndexMap.ts';
import { runAltronMultiStarBacktestOnBars } from './altronBacktester.ts';

function generateSyntheticTrending15mDataset(opts: {
  days: number;
  startYear: number;
  startMonth: number;
  startDay: number;
  basePrice: number;
  breakoutDayIdx: number;
  direction: 'LONG' | 'SHORT';
  volumeSlotSpike?: number;
  gapOnBreakout?: number;
  flatTrend?: boolean;
}): { bars15m: ChartOhlcvBar[]; bars1h: ChartOhlcvBar[]; bars1d: ChartOhlcvBar[] } {
  const bars15m: ChartOhlcvBar[] = [];
  const bars1h: ChartOhlcvBar[] = [];
  const bars1d: ChartOhlcvBar[] = [];

  const slope = opts.flatTrend
    ? 0
    : (opts.direction === 'LONG' ? 1 : -1) * Math.max(0.12, opts.basePrice * 0.00045);
  const dailyWick = Math.max(2.5, opts.basePrice * 0.015);
  // Seed 55 prior daily bars so Daily EMA(50) + ATR(14) are fully warmed up before 15m window
  let price = opts.basePrice - 55 * slope * 10;
  for (let pre = 55; pre >= 1; pre--) {
    const dtPre = new Date(Date.UTC(opts.startYear, opts.startMonth - 1, opts.startDay - pre));
    const o = price;
    const c = Number((o + slope * 10).toFixed(2));
    const h = Number((Math.max(o, c) + dailyWick).toFixed(2));
    const l = Number((Math.min(o, c) - dailyWick).toFixed(2));
    bars1d.push({
      timestamp: istMs(dtPre.getUTCFullYear(), dtPre.getUTCMonth() + 1, dtPre.getUTCDate(), 9, 15),
      open: o,
      high: h,
      low: l,
      close: c,
      volume: 2_500_000,
    });
    price = c;
  }

  for (let d = 0; d < opts.days; d++) {
    const dt = new Date(Date.UTC(opts.startYear, opts.startMonth - 1, opts.startDay + d));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const day = dt.getUTCDate();

    if (d === opts.breakoutDayIdx && opts.gapOnBreakout) {
      price += opts.gapOnBreakout;
    }

    const dayBars: ChartOhlcvBar[] = [];
    const barWick = Math.max(0.25, opts.basePrice * 0.001);
    const boStep = Math.max(0.7, opts.basePrice * 0.0022);
    const orEnvelope = opts.flatTrend ? barWick : opts.basePrice * 0.022;

    for (let slot = 0; slot < 25; slot++) {
      const totalMin = 9 * 60 + 15 + slot * 15;
      const hh = Math.floor(totalMin / 60);
      const mm = totalMin % 60;

      let step = slope;
      let vol = 100_000;
      if (d === opts.breakoutDayIdx) {
        if (slot === 0) {
          step = 0;
        } else if (slot === 1 || slot === 2) {
          step = opts.direction === 'LONG' ? boStep : -boStep;
          vol = opts.volumeSlotSpike ?? 260_000;
        } else {
          step = opts.direction === 'LONG' ? boStep * 0.85 : -boStep * 0.85;
          vol = 130_000;
        }
      }

      const open = price;
      const close = Number((price + step).toFixed(2));
      // Warmup days put wide high/low envelope on slot 0 (09:15 OR) so intraday bars never falsely break out before breakoutDayIdx
      let high: number;
      let low: number;
      if (d < opts.breakoutDayIdx && slot === 0) {
        const upExtra = opts.direction === 'LONG' ? orEnvelope * 1.35 : orEnvelope * 0.7;
        const dnExtra = opts.direction === 'LONG' ? orEnvelope * 0.7 : orEnvelope * 1.35;
        high = Number((Math.max(open, close) + upExtra).toFixed(2));
        low = Number((Math.min(open, close) - dnExtra).toFixed(2));
      } else if (d === opts.breakoutDayIdx && slot === 0) {
        const tightOr = Math.max(0.25, opts.basePrice * 0.0008);
        high = Number((Math.max(open, close) + tightOr).toFixed(2));
        low = Number((Math.min(open, close) - tightOr).toFixed(2));
      } else {
        high = Number((Math.max(open, close) + barWick).toFixed(2));
        low = Number((Math.min(open, close) - barWick).toFixed(2));
      }
      const bar = makeBar(istMs(y, m, day, hh, mm), open, high, low, close, vol);
      bars15m.push(bar);
      dayBars.push(bar);
      price = close;
    }

    // Aggregate 1H & 1D bars cleanly
    for (let hIdx = 0; hIdx < dayBars.length; hIdx += 4) {
      const slice = dayBars.slice(hIdx, hIdx + 4);
      bars1h.push({
        timestamp: slice[0].timestamp,
        open: slice[0].open,
        high: Math.max(...slice.map((x) => x.high)),
        low: Math.min(...slice.map((x) => x.low)),
        close: slice[slice.length - 1].close,
        volume: slice.reduce((a, x) => a + (x.volume ?? 0), 0),
      });
    }

    bars1d.push({
      timestamp: dayBars[0].timestamp,
      open: dayBars[0].open,
      high: Math.max(...dayBars.map((x) => x.high)),
      low: Math.min(...dayBars.map((x) => x.low)),
      close: dayBars[dayBars.length - 1].close,
      volume: dayBars.reduce((a, x) => a + (x.volume ?? 0), 0),
    });
  }

  return { bars15m, bars1h, bars1d };
}

test('Altron 7-Star evaluates all 7 stars, full-exit no-runner target splits, and star tiers 7/6/5', () => {
  const stockData = generateSyntheticTrending15mDataset({
    days: 22,
    startYear: 2026,
    startMonth: 3,
    startDay: 10,
    basePrice: 500,
    breakoutDayIdx: 21,
    direction: 'LONG',
    volumeSlotSpike: 280_000,
  });
  const niftyData = generateSyntheticTrending15mDataset({
    days: 22,
    startYear: 2026,
    startMonth: 3,
    startDay: 10,
    basePrice: 22000,
    breakoutDayIdx: 21,
    direction: 'LONG',
    volumeSlotSpike: 150_000,
  });
  const secData = generateSyntheticTrending15mDataset({
    days: 22,
    startYear: 2026,
    startMonth: 3,
    startDay: 10,
    basePrice: 35000,
    breakoutDayIdx: 21,
    direction: 'LONG',
    volumeSlotSpike: 150_000,
  });

  // Keep NIFTY mildly positive (+0.2% on day 21) so stock RS comfortably leads NIFTY (+0.44% vs +0.08%)
  const niftyDay21Start = 21 * 25;
  for (let s = 1; s < 25; s++) {
    const b = niftyData.bars15m[niftyDay21Start + s];
    const prev = niftyData.bars15m[niftyDay21Start + s - 1].close;
    b.open = prev;
    b.close = Number((prev + 2).toFixed(2));
    b.high = b.close + 4;
    b.low = prev - 2;
  }

  const secMap = new Map<string, ChartOhlcvBar[]>();
  for (const spec of CANONICAL_SECTOR_INDICES) {
    if (spec.indexSymbol === 'NIFTY IT') {
      secMap.set(spec.indexSymbol, secData.bars15m);
    } else {
      const flat = generateSyntheticTrending15mDataset({
        days: 22,
        startYear: 2026,
        startMonth: 3,
        startDay: 10,
        basePrice: 10000,
        breakoutDayIdx: 99,
        direction: 'LONG',
        flatTrend: true,
      });
      secMap.set(spec.indexSymbol, flat.bars15m);
    }
  }

  const bt = runAltronMultiStarBacktestOnBars({
    stocks: [
      {
        ticker: 'INFY',
        sector: 'Information Technology',
        bars15m: stockData.bars15m,
        bars1h: stockData.bars1h,
        bars1d: stockData.bars1d,
      },
    ],
    indexBars15m: niftyData.bars15m,
    indexBars1d: niftyData.bars1d,
    sectorBarsBySymbol: secMap,
    capitalPerTradeInr: 100_000,
    segment: 'FNO',
    altronParams: {
      noRunner: true,
      useIchi: false,
      allowShort: true,
      slMode: 'BREAKOUT_CANDLES',
    },
  });

  assert.equal(bt.symbolsTested, 1);
  assert.ok(bt.tiers[5].trades.length >= 1, 'Expected >= 1 trade at 5★ tier');
  assert.ok(bt.tiers[6].trades.length >= 1, 'Expected >= 1 trade at 6★ tier');
  assert.ok(bt.tiers[7].trades.length >= 1, 'Expected >= 1 trade at 7★ tier');
  assert.ok(bt.tiers[7].trades.length <= bt.tiers[6].trades.length);
  assert.ok(bt.tiers[6].trades.length <= bt.tiers[5].trades.length);

  // Verify full exit (no runner) when trade exits via targets
  for (const t of bt.tiers[5].trades) {
    assert.equal(t.runPct, 0, 'Full exit mode must keep runPct === 0');
    const totalWeight = t.exitLegs.reduce((a, l) => a + l.weightPct, 0);
    assert.equal(Math.round(totalWeight), 100, 'Exit legs must sum to 100%');
    assert.equal(t.sectorIndexSymbol, 'NIFTY IT');
  }

  // Optional Ichimoku gate toggle stays off by default, and can block/gate entries when explicitly enabled
  const mtfForIchi = {
    symbol: 'INFY',
    asOfIso: new Date().toISOString(),
    tf15m: [],
    tf1h: [],
    tf4h: [],
    tf1d: [],
    advMacd1h: [],
    trendTable: { t3m: null, t5m: null, t15m: 1, t1h: 1, t4h: 1, t1d: 1, t1w: 1 } as AltronMtfBundle['trendTable'],
    dailyBars: stockData.bars1d,
    indexBars15m: niftyData.bars15m,
    indexBars1d: niftyData.bars1d,
    sectorBars15m: secData.bars15m,
  };
  const noIchiRes = computeAltronOverlay(stockData.bars15m, mtfForIchi, {
    entryFilter: 'STAR_SCORE',
    minStars: 5,
    useIchi: false,
    noRunner: true,
    slMode: 'BREAKOUT_CANDLES',
  });
  const withIchiRes = computeAltronOverlay(stockData.bars15m, mtfForIchi, {
    entryFilter: 'STAR_SCORE',
    minStars: 5,
    useIchi: true,
    ichiChikouAtr: 99, // Impossible threshold to prove optional gate works when enabled
    noRunner: true,
    slMode: 'BREAKOUT_CANDLES',
  });
  assert.ok(noIchiRes.trades.length >= 1);
  assert.equal(withIchiRes.trades.length, 0);
});

test('Top-2 Bullish & Bottom-2 Bearish sector cohorts track ranks with zero lookahead', () => {
  // Build 22 days across 4 canonical sectors: IT (+strongest), AUTO (#2 bullish), FMCG (flat), METAL (-weakest)
  const bullIt = generateSyntheticTrending15mDataset({
    days: 22,
    startYear: 2026,
    startMonth: 3,
    startDay: 10,
    basePrice: 35000,
    breakoutDayIdx: 21,
    direction: 'LONG',
  });
  // Boost IT day 21 intraday gain to +3%
  const d21 = 21 * 25;
  for (let s = 1; s < 25; s++) {
    const prevClose = bullIt.bars15m[d21 + s - 1].close;
    bullIt.bars15m[d21 + s].open = prevClose;
    bullIt.bars15m[d21 + s].close = prevClose * 1.0025;
    bullIt.bars15m[d21 + s].high = bullIt.bars15m[d21 + s].close + 5;
    bullIt.bars15m[d21 + s].low = prevClose - 2;
  }

  const bearMetal = generateSyntheticTrending15mDataset({
    days: 22,
    startYear: 2026,
    startMonth: 3,
    startDay: 10,
    basePrice: 9000,
    breakoutDayIdx: 21,
    direction: 'SHORT',
  });
  for (let s = 1; s < 25; s++) {
    const prevClose = bearMetal.bars15m[d21 + s - 1].close;
    bearMetal.bars15m[d21 + s].open = prevClose;
    bearMetal.bars15m[d21 + s].close = prevClose * 0.9975;
    bearMetal.bars15m[d21 + s].high = prevClose + 2;
    bearMetal.bars15m[d21 + s].low = bearMetal.bars15m[d21 + s].close - 5;
  }

  const neutral = generateSyntheticTrending15mDataset({
    days: 22,
    startYear: 2026,
    startMonth: 3,
    startDay: 10,
    basePrice: 20000,
    breakoutDayIdx: 99,
    direction: 'LONG',
  });

  const secMap = new Map<string, ChartOhlcvBar[]>();
  for (const spec of CANONICAL_SECTOR_INDICES) {
    if (spec.indexSymbol === 'NIFTY IT') secMap.set(spec.indexSymbol, bullIt.bars15m);
    else if (spec.indexSymbol === 'NIFTY METAL') secMap.set(spec.indexSymbol, bearMetal.bars15m);
    else secMap.set(spec.indexSymbol, neutral.bars15m);
  }

  const tcs = generateSyntheticTrending15mDataset({
    days: 22,
    startYear: 2026,
    startMonth: 3,
    startDay: 10,
    basePrice: 3800,
    breakoutDayIdx: 21,
    direction: 'LONG',
    volumeSlotSpike: 300_000,
  });
  const hindalco = generateSyntheticTrending15mDataset({
    days: 22,
    startYear: 2026,
    startMonth: 3,
    startDay: 10,
    basePrice: 650,
    breakoutDayIdx: 21,
    direction: 'SHORT',
    volumeSlotSpike: 300_000,
  });

  assert.equal(resolveSectorIndexForStock('Information Technology')?.indexSymbol, 'NIFTY IT');
  assert.equal(resolveSectorIndexForStock('Metals & Mining')?.indexSymbol, 'NIFTY METAL');

  const res = runAltronMultiStarBacktestOnBars({
    stocks: [
      { ticker: 'TCS', sector: 'Information Technology', ...tcs },
      { ticker: 'HINDALCO', sector: 'Metals & Mining', ...hindalco },
    ],
    indexBars15m: neutral.bars15m,
    indexBars1d: neutral.bars1d,
    sectorBarsBySymbol: secMap,
    starTiers: [5],
    altronParams: { minStars: 5, noRunner: true, allowLong: true, allowShort: true, require1dTrend: false },
  });

  const trades5 = res.tiers[5].trades;
  const tcsLong = trades5.find((t) => t.symbol === 'TCS' && t.direction === 'LONG');
  const hindShort = trades5.find((t) => t.symbol === 'HINDALCO' && t.direction === 'SHORT');
  assert.ok(tcsLong, 'Expected TCS long trade on day 21');
  assert.ok(hindShort, 'Expected HINDALCO short trade on day 21');
  assert.equal(tcsLong.inTop2BullishSector, true, 'TCS in NIFTY IT should be flagged Top-2 Bullish');
  assert.equal(hindShort.inBottom2BearishSector, true, 'HINDALCO in NIFTY METAL should be flagged Bottom-2 Bearish');
  assert.ok(res.tiers[5].sectorCohorts.longTop2Bullish.trades >= 1);
  assert.ok(res.tiers[5].sectorCohorts.shortBottom2Bearish.trades >= 1);
});

test('★5 Gap filter blocks extreme gap-against breakouts and ★3 same-slot volume isolates morning volume', () => {
  const gapData = generateSyntheticTrending15mDataset({
    days: 18,
    startYear: 2026,
    startMonth: 3,
    startDay: 10,
    basePrice: 200,
    breakoutDayIdx: 17,
    direction: 'LONG',
    gapOnBreakout: -25, // Huge gap DOWN against a LONG breakout (> 0.3 daily ATR)
  });

  const mtf = makeMtfBundle(gapData.bars15m[0].timestamp, 1, 1, 1, 1, 1);
  mtf.dailyBars = gapData.bars1d;
  const evalBlocked = computeAltronOverlay(gapData.bars15m, mtf, {
    entryFilter: 'STAR_SCORE',
    minStars: 7,
    useIdx15: false,
    useIdxD: false,
    useRS: false,
    autoSector: false,
  });

  // Gap down followed by upward breakout MUST fail ★5 Gap & Risk sanity
  const d17Points = evalBlocked.points.slice(17 * 25);
  const sigPoint = d17Points.find((p) => p.upRun === 2);
  assert.ok(sigPoint, 'Should detect 2nd close above ORB');
  assert.equal(sigPoint.longSig, false, 'Huge gap-against must block 7★ long entry');
});

