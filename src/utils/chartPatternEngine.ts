import type { ChartOhlcvBar } from '../types/market.ts';

export type StructuralPatternType =
  | 'VCP'
  | 'CUP_HANDLE'
  | 'DOUBLE_BOTTOM'
  | 'DOUBLE_TOP'
  | 'ASC_TRIANGLE'
  | 'DESC_TRIANGLE'
  | 'SYM_TRIANGLE'
  | 'BULL_FLAG'
  | 'BEAR_FLAG'
  | 'INV_HEAD_SHOULDERS'
  | 'HEAD_SHOULDERS'
  | 'FLAT_BASE';

export type StructuralPatternStatus = 'BREAKOUT' | 'NEAR_PIVOT' | 'FORMING';
export type StructuralPatternPolarity = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export interface StructuralPatternPoint {
  timestamp: number;
  price: number;
  barIndex: number;
}

export interface StructuralPatternLine {
  label: string;
  kind: 'RESISTANCE' | 'SUPPORT' | 'NECKLINE' | 'TARGET' | 'STOP';
  points: StructuralPatternPoint[];
}

export interface StructuralChartPattern {
  id: string;
  patternType: StructuralPatternType;
  label: string;
  polarity: StructuralPatternPolarity;
  status: StructuralPatternStatus;
  confidence: number; // 0-100
  detail: string;
  breakoutPrice: number;
  stopLoss: number;
  targetPrice: number;
  rrRatio: number;
  distanceToBreakoutPct: number;
  durationBars: number;
  lines: StructuralPatternLine[];
}

export interface StructuralChartPatternSummary {
  id: string;
  patternType: StructuralPatternType;
  label: string;
  polarity: StructuralPatternPolarity;
  status: StructuralPatternStatus;
  confidence: number;
  breakoutPrice: number;
  stopLoss: number;
  targetPrice: number;
  rrRatio: number;
  distanceToBreakoutPct: number;
  durationBars: number;
}

export interface SwingPivot {
  index: number;
  timestamp: number;
  price: number;
  type: 'HIGH' | 'LOW';
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function computeAvgVolume(bars: ChartOhlcvBar[], start: number, end: number): number {
  const s = Math.max(0, start);
  const e = Math.min(bars.length, end);
  let sum = 0;
  let cnt = 0;
  for (let i = s; i < e; i++) {
    if (bars[i].volume > 0) {
      sum += bars[i].volume;
      cnt += 1;
    }
  }
  return cnt > 0 ? sum / cnt : 0;
}

function computeStatusAndDistance(
  cmp: number,
  breakoutPrice: number,
  polarity: StructuralPatternPolarity,
  lastBarVol: number,
  avgVol20: number
): { status: StructuralPatternStatus; distanceToBreakoutPct: number } {
  if (breakoutPrice <= 0) {
    return { status: 'FORMING', distanceToBreakoutPct: 0 };
  }
  if (polarity === 'BEARISH') {
    const distPct = round2(((cmp - breakoutPrice) / cmp) * 100);
    if (cmp < breakoutPrice * 0.997) {
      return { status: 'BREAKOUT', distanceToBreakoutPct: distPct };
    }
    if (distPct <= 3.0) {
      return { status: 'NEAR_PIVOT', distanceToBreakoutPct: distPct };
    }
    return { status: 'FORMING', distanceToBreakoutPct: distPct };
  }

  const distPct = round2(((breakoutPrice - cmp) / cmp) * 100);
  const volConfirm = avgVol20 > 0 ? lastBarVol >= avgVol20 * 1.15 : true;
  if (cmp >= breakoutPrice * 1.001 && (volConfirm || cmp >= breakoutPrice * 1.015)) {
    return { status: 'BREAKOUT', distanceToBreakoutPct: distPct };
  }
  if (distPct <= 3.5 && distPct >= -1.0) {
    return { status: 'NEAR_PIVOT', distanceToBreakoutPct: distPct };
  }
  return { status: 'FORMING', distanceToBreakoutPct: distPct };
}

function computeRr(
  entry: number,
  target: number,
  stop: number,
  polarity: StructuralPatternPolarity
): number {
  if (polarity === 'BEARISH') {
    const risk = Math.max(0.01, stop - entry);
    const reward = Math.max(0, entry - target);
    return round2(clamp(reward / risk, 0, 15));
  }
  const risk = Math.max(0.01, entry - stop);
  const reward = Math.max(0, target - entry);
  return round2(clamp(reward / risk, 0, 15));
}

/**
 * Extracts alternating local swing highs and lows across OHLCV bars.
 */
export function extractSwingPivots(
  bars: ChartOhlcvBar[],
  leftBars = 4,
  rightBars = 3
): SwingPivot[] {
  if (bars.length < leftBars + rightBars + 3) return [];
  const raw: SwingPivot[] = [];

  for (let i = leftBars; i < bars.length - rightBars; i++) {
    const curHigh = bars[i].high;
    const curLow = bars[i].low;
    let isHigh = true;
    let isLow = true;

    for (let j = i - leftBars; j <= i + rightBars; j++) {
      if (j === i) continue;
      if (bars[j].high > curHigh) isHigh = false;
      if (bars[j].low < curLow) isLow = false;
      if (!isHigh && !isLow) break;
    }

    if (isHigh) {
      raw.push({
        index: i,
        timestamp: bars[i].timestamp,
        price: curHigh,
        type: 'HIGH',
      });
    } else if (isLow) {
      raw.push({
        index: i,
        timestamp: bars[i].timestamp,
        price: curLow,
        type: 'LOW',
      });
    }
  }

  // Enforce strict alternation (keep the more extreme pivot when two consecutive share type)
  const alternating: SwingPivot[] = [];
  for (const p of raw) {
    const last = alternating[alternating.length - 1];
    if (!last) {
      alternating.push(p);
      continue;
    }
    if (last.type === p.type) {
      if (
        (p.type === 'HIGH' && p.price >= last.price) ||
        (p.type === 'LOW' && p.price <= last.price)
      ) {
        alternating[alternating.length - 1] = p;
      }
    } else {
      alternating.push(p);
    }
  }

  return alternating;
}

function detectVcp(
  bars: ChartOhlcvBar[],
  pivots: SwingPivot[],
  avgVol20: number
): StructuralChartPattern | null {
  if (bars.length < 40 || pivots.length < 4) return null;
  const recentBars = bars.slice(-90);
  const startOffset = bars.length - recentBars.length;
  const recentPivots = pivots.filter((p) => p.index >= startOffset);
  if (recentPivots.length < 4) return null;

  // Look for pairs of (HIGH -> LOW) contractions moving forward
  const contractions: Array<{
    high: SwingPivot;
    low: SwingPivot;
    depthPct: number;
  }> = [];

  for (let i = 0; i < recentPivots.length - 1; i++) {
    const a = recentPivots[i];
    const b = recentPivots[i + 1];
    if (a.type === 'HIGH' && b.type === 'LOW' && a.price > b.price) {
      const depthPct = ((a.price - b.price) / a.price) * 100;
      if (depthPct >= 2.5 && depthPct <= 35) {
        contractions.push({ high: a, low: b, depthPct });
      }
    }
  }

  if (contractions.length < 2) return null;
  const tail = contractions.slice(-3);
  const t1 = tail[0];
  const t2 = tail[1];
  const t3 = tail[2];

  // Must contract progressively (T1 > T2 * 1.15, and if T3 exists, T2 >= T3)
  if (t1.depthPct < t2.depthPct * 1.18) return null;
  if (t3 && t2.depthPct < t3.depthPct * 1.05) return null;

  const lastC = tail[tail.length - 1];
  if (lastC.depthPct > 14) return null; // final contraction must be tight

  const pivotHigh = Math.max(...tail.map((c) => c.high.price));
  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;
  if (cmp < lastC.low.price * 0.98) return null; // pattern invalidated below last contraction low

  const stopLoss = round2(lastC.low.price * 0.99);
  const measuredMove = Math.max(pivotHigh - lastC.low.price, pivotHigh * 0.12);
  const targetPrice = round2(pivotHigh + measuredMove);
  const { status, distanceToBreakoutPct } = computeStatusAndDistance(
    cmp,
    pivotHigh,
    'BULLISH',
    lastBar.volume,
    avgVol20
  );
  if (distanceToBreakoutPct > 10) return null;

  const recentVol5 = computeAvgVolume(bars, bars.length - 5, bars.length);
  const volDryUpBonus = avgVol20 > 0 && recentVol5 < avgVol20 * 0.85 ? 10 : 0;
  const tCountBonus = t3 ? 12 : 4;
  const confidence = Math.round(
    clamp(64 + tCountBonus + volDryUpBonus + (status !== 'FORMING' ? 10 : 0), 50, 96)
  );

  const firstIdx = tail[0].high.index;
  const lines: StructuralPatternLine[] = [
    {
      label: 'VCP Pivot',
      kind: 'RESISTANCE',
      points: [
        { timestamp: bars[firstIdx].timestamp, price: round2(pivotHigh), barIndex: firstIdx },
        { timestamp: lastBar.timestamp, price: round2(pivotHigh), barIndex: bars.length - 1 },
      ],
    },
    {
      label: 'Tightening Lows',
      kind: 'SUPPORT',
      points: tail.map((c) => ({
        timestamp: c.low.timestamp,
        price: round2(c.low.price),
        barIndex: c.low.index,
      })),
    },
  ];

  const tDesc = tail.map((c) => `${c.depthPct.toFixed(1)}%`).join(' → ');
  return {
    id: 'vcp',
    patternType: 'VCP',
    label: `VCP (${tail.length}T Contraction)`,
    polarity: 'BULLISH',
    status,
    confidence,
    detail: `Volatility contractions ${tDesc}; pivot at ₹${round2(pivotHigh)}`,
    breakoutPrice: round2(pivotHigh),
    stopLoss,
    targetPrice,
    rrRatio: computeRr(pivotHigh, targetPrice, stopLoss, 'BULLISH'),
    distanceToBreakoutPct,
    durationBars: bars.length - 1 - firstIdx,
    lines,
  };
}

function detectCupAndHandle(
  bars: ChartOhlcvBar[],
  avgVol20: number
): StructuralChartPattern | null {
  if (bars.length < 45) return null;
  const winLen = Math.min(bars.length, 130);
  const startOffset = bars.length - winLen;
  const win = bars.slice(startOffset);

  // Left rim: max high in first 35% of window
  const leftSplit = Math.floor(winLen * 0.35);
  let leftRimIdx = 0;
  for (let i = 1; i < leftSplit; i++) {
    if (win[i].high > win[leftRimIdx].high) leftRimIdx = i;
  }
  const leftRim = win[leftRimIdx].high;

  // Cup bottom: min low between leftRimIdx+5 and 80% of window
  const cupEndSearch = Math.floor(winLen * 0.82);
  if (cupEndSearch - leftRimIdx < 12) return null;
  let bottomIdx = leftRimIdx + 4;
  for (let i = leftRimIdx + 4; i < cupEndSearch; i++) {
    if (win[i].low < win[bottomIdx].low) bottomIdx = i;
  }
  const cupBottom = win[bottomIdx].low;
  const cupDepthPct = ((leftRim - cupBottom) / leftRim) * 100;
  if (cupDepthPct < 12 || cupDepthPct > 38) return null;

  // Right rim: peak after bottomIdx before final handle
  const rightSearchEnd = winLen - 4;
  if (rightSearchEnd - bottomIdx < 8) return null;
  let rightRimIdx = bottomIdx + 4;
  for (let i = bottomIdx + 4; i <= rightSearchEnd; i++) {
    if (win[i].high > win[rightRimIdx].high) rightRimIdx = i;
  }
  const rightRim = win[rightRimIdx].high;
  const rimDiffPct = (Math.abs(rightRim - leftRim) / leftRim) * 100;
  if (rimDiffPct > 7) return null;

  // Handle: bars after rightRimIdx (at least 4 bars, pullback <= 12% and stays in upper half of cup)
  const handleBars = win.slice(rightRimIdx);
  if (handleBars.length < 4 || handleBars.length > 28) return null;
  const handleLow = Math.min(...handleBars.map((b) => b.low));
  const handleDepthPct = ((rightRim - handleLow) / rightRim) * 100;
  const cupMidpoint = cupBottom + (rightRim - cupBottom) * 0.5;
  if (handleDepthPct < 1.5 || handleDepthPct > 12 || handleLow < cupMidpoint) return null;

  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;
  const breakoutPrice = round2(Math.max(rightRim, leftRim));
  const stopLoss = round2(handleLow * 0.99);
  const targetPrice = round2(breakoutPrice + (breakoutPrice - cupBottom) * 0.85);
  const { status, distanceToBreakoutPct } = computeStatusAndDistance(
    cmp,
    breakoutPrice,
    'BULLISH',
    lastBar.volume,
    avgVol20
  );
  if (distanceToBreakoutPct > 10) return null;

  const symmetryBonus = rimDiffPct <= 3 ? 12 : 5;
  const confidence = Math.round(
    clamp(62 + symmetryBonus + (handleDepthPct <= 8 ? 8 : 3) + (status !== 'FORMING' ? 10 : 0), 55, 95)
  );

  return {
    id: 'cup_handle',
    patternType: 'CUP_HANDLE',
    label: 'Cup & Handle',
    polarity: 'BULLISH',
    status,
    confidence,
    detail: `Cup depth ${cupDepthPct.toFixed(1)}%, tight handle ${handleDepthPct.toFixed(1)}% · rim ₹${breakoutPrice}`,
    breakoutPrice,
    stopLoss,
    targetPrice,
    rrRatio: computeRr(breakoutPrice, targetPrice, stopLoss, 'BULLISH'),
    distanceToBreakoutPct,
    durationBars: winLen - 1 - leftRimIdx,
    lines: [
      {
        label: 'Cup Rim Breakout',
        kind: 'RESISTANCE',
        points: [
          { timestamp: win[leftRimIdx].timestamp, price: breakoutPrice, barIndex: startOffset + leftRimIdx },
          { timestamp: lastBar.timestamp, price: breakoutPrice, barIndex: bars.length - 1 },
        ],
      },
      {
        label: 'Cup Base Arc',
        kind: 'SUPPORT',
        points: [
          { timestamp: win[leftRimIdx].timestamp, price: round2(leftRim), barIndex: startOffset + leftRimIdx },
          { timestamp: win[bottomIdx].timestamp, price: round2(cupBottom), barIndex: startOffset + bottomIdx },
          { timestamp: win[rightRimIdx].timestamp, price: round2(rightRim), barIndex: startOffset + rightRimIdx },
        ],
      },
    ],
  };
}

function detectDoubleBottom(
  bars: ChartOhlcvBar[],
  pivots: SwingPivot[],
  avgVol20: number
): StructuralChartPattern | null {
  const lows = pivots.filter((p) => p.type === 'LOW' && p.index >= bars.length - 120);
  if (lows.length < 2) return null;
  const l2 = lows[lows.length - 1];
  const l1 = lows[lows.length - 2];
  if (l2.index - l1.index < 8) return null;

  const lowDiffPct = (Math.abs(l2.price - l1.price) / Math.min(l1.price, l2.price)) * 100;
  if (lowDiffPct > 3.5) return null;

  // Neckline = highest high between l1 and l2
  const betweenHighs = pivots.filter(
    (p) => p.type === 'HIGH' && p.index > l1.index && p.index < l2.index
  );
  if (betweenHighs.length === 0) return null;
  const necklinePivot = betweenHighs.reduce((a, b) => (b.price > a.price ? b : a));
  const neckline = round2(necklinePivot.price);
  const floor = Math.min(l1.price, l2.price);
  const depthPct = ((neckline - floor) / neckline) * 100;
  if (depthPct < 6 || depthPct > 35) return null;

  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;
  if (cmp < floor * 0.985) return null;

  const stopLoss = round2(floor * 0.99);
  const targetPrice = round2(neckline + (neckline - floor));
  const { status, distanceToBreakoutPct } = computeStatusAndDistance(
    cmp,
    neckline,
    'BULLISH',
    lastBar.volume,
    avgVol20
  );
  if (distanceToBreakoutPct > 12) return null;

  const confidence = Math.round(
    clamp(62 + (lowDiffPct <= 1.8 ? 12 : 5) + (status !== 'FORMING' ? 12 : 0), 52, 93)
  );

  return {
    id: 'double_bottom',
    patternType: 'DOUBLE_BOTTOM',
    label: 'Double Bottom (W)',
    polarity: 'BULLISH',
    status,
    confidence,
    detail: `Twin lows ₹${round2(l1.price)} / ₹${round2(l2.price)} (${lowDiffPct.toFixed(1)}% spread) · neckline ₹${neckline}`,
    breakoutPrice: neckline,
    stopLoss,
    targetPrice,
    rrRatio: computeRr(neckline, targetPrice, stopLoss, 'BULLISH'),
    distanceToBreakoutPct,
    durationBars: bars.length - 1 - l1.index,
    lines: [
      {
        label: 'W Neckline',
        kind: 'NECKLINE',
        points: [
          { timestamp: l1.timestamp, price: neckline, barIndex: l1.index },
          { timestamp: lastBar.timestamp, price: neckline, barIndex: bars.length - 1 },
        ],
      },
      {
        label: 'Double Bottom Floor',
        kind: 'SUPPORT',
        points: [
          { timestamp: l1.timestamp, price: round2(l1.price), barIndex: l1.index },
          { timestamp: l2.timestamp, price: round2(l2.price), barIndex: l2.index },
        ],
      },
    ],
  };
}

function detectDoubleTop(
  bars: ChartOhlcvBar[],
  pivots: SwingPivot[],
  avgVol20: number
): StructuralChartPattern | null {
  const highs = pivots.filter((p) => p.type === 'HIGH' && p.index >= bars.length - 110);
  if (highs.length < 2) return null;
  const h2 = highs[highs.length - 1];
  const h1 = highs[highs.length - 2];
  if (h2.index - h1.index < 8) return null;

  const highDiffPct = (Math.abs(h2.price - h1.price) / Math.max(h1.price, h2.price)) * 100;
  if (highDiffPct > 3.5) return null;

  const betweenLows = pivots.filter(
    (p) => p.type === 'LOW' && p.index > h1.index && p.index < h2.index
  );
  if (betweenLows.length === 0) return null;
  const neckPivot = betweenLows.reduce((a, b) => (b.price < a.price ? b : a));
  const neckline = round2(neckPivot.price);
  const roof = Math.max(h1.price, h2.price);
  const depthPct = ((roof - neckline) / roof) * 100;
  if (depthPct < 5 || depthPct > 30) return null;

  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;
  if (cmp > roof * 1.015) return null;

  const stopLoss = round2(roof * 1.01);
  const targetPrice = round2(Math.max(1, neckline - (roof - neckline)));
  const { status, distanceToBreakoutPct } = computeStatusAndDistance(
    cmp,
    neckline,
    'BEARISH',
    lastBar.volume,
    avgVol20
  );
  if (distanceToBreakoutPct > 10) return null;

  const confidence = Math.round(
    clamp(60 + (highDiffPct <= 1.8 ? 10 : 4) + (status !== 'FORMING' ? 12 : 0), 50, 90)
  );

  return {
    id: 'double_top',
    patternType: 'DOUBLE_TOP',
    label: 'Double Top (M)',
    polarity: 'BEARISH',
    status,
    confidence,
    detail: `Twin peaks ₹${round2(h1.price)} / ₹${round2(h2.price)} · breakdown below ₹${neckline}`,
    breakoutPrice: neckline,
    stopLoss,
    targetPrice,
    rrRatio: computeRr(neckline, targetPrice, stopLoss, 'BEARISH'),
    distanceToBreakoutPct,
    durationBars: bars.length - 1 - h1.index,
    lines: [
      {
        label: 'M Neckline',
        kind: 'NECKLINE',
        points: [
          { timestamp: h1.timestamp, price: neckline, barIndex: h1.index },
          { timestamp: lastBar.timestamp, price: neckline, barIndex: bars.length - 1 },
        ],
      },
      {
        label: 'Double Top Resistance',
        kind: 'RESISTANCE',
        points: [
          { timestamp: h1.timestamp, price: round2(h1.price), barIndex: h1.index },
          { timestamp: h2.timestamp, price: round2(h2.price), barIndex: h2.index },
        ],
      },
    ],
  };
}

function detectTriangles(
  bars: ChartOhlcvBar[],
  pivots: SwingPivot[],
  avgVol20: number
): StructuralChartPattern | null {
  const recent = pivots.filter((p) => p.index >= bars.length - 85);
  const highs = recent.filter((p) => p.type === 'HIGH');
  const lows = recent.filter((p) => p.type === 'LOW');
  if (highs.length < 2 || lows.length < 2) return null;

  const h1 = highs[highs.length - 2];
  const h2 = highs[highs.length - 1];
  const l1 = lows[lows.length - 2];
  const l2 = lows[lows.length - 1];
  if (h2.index - h1.index < 6 || l2.index - l1.index < 6) return null;

  const upperSlopePct = ((h2.price - h1.price) / h1.price) * 100;
  const lowerSlopePct = ((l2.price - l1.price) / l1.price) * 100;
  const startGap = Math.max(h1.price, h2.price) - Math.min(l1.price, l2.price);
  const endGap = h2.price - l2.price;
  if (endGap <= 0 || endGap >= startGap * 0.92) return null; // must converge

  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;

  // Ascending Triangle: flat top (|upperSlope| <= 2.2%), rising bottoms (lowerSlope >= 2.2%)
  if (Math.abs(upperSlopePct) <= 2.5 && lowerSlopePct >= 2.0) {
    const resistance = round2(Math.max(h1.price, h2.price));
    const stopLoss = round2(l2.price * 0.99);
    const targetPrice = round2(resistance + (resistance - l1.price));
    const { status, distanceToBreakoutPct } = computeStatusAndDistance(
      cmp,
      resistance,
      'BULLISH',
      lastBar.volume,
      avgVol20
    );
    if (cmp < l2.price * 0.97 || distanceToBreakoutPct > 9) return null;

    return {
      id: 'asc_triangle',
      patternType: 'ASC_TRIANGLE',
      label: 'Ascending Triangle',
      polarity: 'BULLISH',
      status,
      confidence: Math.round(clamp(66 + (status !== 'FORMING' ? 14 : 6), 55, 92)),
      detail: `Flat resistance ₹${resistance} with higher lows (+${lowerSlopePct.toFixed(1)}%)`,
      breakoutPrice: resistance,
      stopLoss,
      targetPrice,
      rrRatio: computeRr(resistance, targetPrice, stopLoss, 'BULLISH'),
      distanceToBreakoutPct,
      durationBars: bars.length - 1 - Math.min(h1.index, l1.index),
      lines: [
        {
          label: 'Resistance Ceiling',
          kind: 'RESISTANCE',
          points: [
            { timestamp: h1.timestamp, price: resistance, barIndex: h1.index },
            { timestamp: lastBar.timestamp, price: resistance, barIndex: bars.length - 1 },
          ],
        },
        {
          label: 'Rising Support',
          kind: 'SUPPORT',
          points: [
            { timestamp: l1.timestamp, price: round2(l1.price), barIndex: l1.index },
            { timestamp: l2.timestamp, price: round2(l2.price), barIndex: l2.index },
          ],
        },
      ],
    };
  }

  // Descending Triangle: lower highs (upperSlope <= -2.0%), flat support (|lowerSlope| <= 2.5%)
  if (upperSlopePct <= -2.0 && Math.abs(lowerSlopePct) <= 2.5) {
    const support = round2(Math.min(l1.price, l2.price));
    const stopLoss = round2(h2.price * 1.01);
    const targetPrice = round2(Math.max(1, support - (h1.price - support)));
    const { status, distanceToBreakoutPct } = computeStatusAndDistance(
      cmp,
      support,
      'BEARISH',
      lastBar.volume,
      avgVol20
    );
    if (cmp > h2.price * 1.03 || distanceToBreakoutPct > 9) return null;

    return {
      id: 'desc_triangle',
      patternType: 'DESC_TRIANGLE',
      label: 'Descending Triangle',
      polarity: 'BEARISH',
      status,
      confidence: Math.round(clamp(64 + (status !== 'FORMING' ? 12 : 5), 54, 90)),
      detail: `Flat support ₹${support} under lower highs (${upperSlopePct.toFixed(1)}%)`,
      breakoutPrice: support,
      stopLoss,
      targetPrice,
      rrRatio: computeRr(support, targetPrice, stopLoss, 'BEARISH'),
      distanceToBreakoutPct,
      durationBars: bars.length - 1 - Math.min(h1.index, l1.index),
      lines: [
        {
          label: 'Falling Resistance',
          kind: 'RESISTANCE',
          points: [
            { timestamp: h1.timestamp, price: round2(h1.price), barIndex: h1.index },
            { timestamp: h2.timestamp, price: round2(h2.price), barIndex: h2.index },
          ],
        },
        {
          label: 'Horizontal Support',
          kind: 'SUPPORT',
          points: [
            { timestamp: l1.timestamp, price: support, barIndex: l1.index },
            { timestamp: lastBar.timestamp, price: support, barIndex: bars.length - 1 },
          ],
        },
      ],
    };
  }

  // Symmetrical Triangle: lower highs (upperSlope <= -1.5%) AND higher lows (lowerSlope >= 1.5%)
  if (upperSlopePct <= -1.5 && lowerSlopePct >= 1.5) {
    const upperTrigger = round2(h2.price);
    const stopLoss = round2(l2.price * 0.99);
    const targetPrice = round2(upperTrigger + (h1.price - l1.price) * 0.85);
    const { status, distanceToBreakoutPct } = computeStatusAndDistance(
      cmp,
      upperTrigger,
      'BULLISH',
      lastBar.volume,
      avgVol20
    );
    if (distanceToBreakoutPct > 8) return null;

    return {
      id: 'sym_triangle',
      patternType: 'SYM_TRIANGLE',
      label: 'Symmetrical Triangle',
      polarity: 'NEUTRAL',
      status,
      confidence: Math.round(clamp(63 + (status !== 'FORMING' ? 10 : 5), 52, 88)),
      detail: `Coiling apex between ₹${round2(l2.price)} and ₹${upperTrigger}`,
      breakoutPrice: upperTrigger,
      stopLoss,
      targetPrice,
      rrRatio: computeRr(upperTrigger, targetPrice, stopLoss, 'BULLISH'),
      distanceToBreakoutPct,
      durationBars: bars.length - 1 - Math.min(h1.index, l1.index),
      lines: [
        {
          label: 'Upper Trendline',
          kind: 'RESISTANCE',
          points: [
            { timestamp: h1.timestamp, price: round2(h1.price), barIndex: h1.index },
            { timestamp: h2.timestamp, price: round2(h2.price), barIndex: h2.index },
          ],
        },
        {
          label: 'Lower Trendline',
          kind: 'SUPPORT',
          points: [
            { timestamp: l1.timestamp, price: round2(l1.price), barIndex: l1.index },
            { timestamp: l2.timestamp, price: round2(l2.price), barIndex: l2.index },
          ],
        },
      ],
    };
  }

  return null;
}

function detectBullFlag(
  bars: ChartOhlcvBar[],
  avgVol20: number
): StructuralChartPattern | null {
  if (bars.length < 25) return null;
  const flagLen = 8;
  const poleLen = 14;
  const poleStartIdx = Math.max(0, bars.length - flagLen - poleLen);
  const poleEndIdx = bars.length - flagLen;

  let poleLowIdx = poleStartIdx;
  let poleHighIdx = poleStartIdx;
  for (let i = poleStartIdx; i <= poleEndIdx; i++) {
    if (bars[i].low < bars[poleLowIdx].low) poleLowIdx = i;
    if (bars[i].high > bars[poleHighIdx].high) poleHighIdx = i;
  }
  if (poleHighIdx <= poleLowIdx) return null;
  const poleGainPct = ((bars[poleHighIdx].high - bars[poleLowIdx].low) / bars[poleLowIdx].low) * 100;
  if (poleGainPct < 11) return null;

  const flagSlice = bars.slice(poleHighIdx + 1);
  if (flagSlice.length < 4 || flagSlice.length > 18) return null;
  const flagHigh = Math.max(...flagSlice.map((b) => b.high));
  const flagLow = Math.min(...flagSlice.map((b) => b.low));
  const poleHeight = bars[poleHighIdx].high - bars[poleLowIdx].low;
  const retraceRatio = (bars[poleHighIdx].high - flagLow) / Math.max(0.01, poleHeight);
  if (retraceRatio > 0.45 || flagHigh > bars[poleHighIdx].high * 1.03) return null;

  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;
  const breakoutPrice = round2(flagHigh);
  const stopLoss = round2(flagLow * 0.99);
  const targetPrice = round2(breakoutPrice + poleHeight * 0.85);
  const { status, distanceToBreakoutPct } = computeStatusAndDistance(
    cmp,
    breakoutPrice,
    'BULLISH',
    lastBar.volume,
    avgVol20
  );
  if (distanceToBreakoutPct > 7) return null;

  const confidence = Math.round(
    clamp(65 + (retraceRatio <= 0.3 ? 10 : 4) + (status !== 'FORMING' ? 12 : 0), 56, 92)
  );

  return {
    id: 'bull_flag',
    patternType: 'BULL_FLAG',
    label: 'Bull Flag',
    polarity: 'BULLISH',
    status,
    confidence,
    detail: `Impulse pole +${poleGainPct.toFixed(1)}% with ${(retraceRatio * 100).toFixed(0)}% tight retrace`,
    breakoutPrice,
    stopLoss,
    targetPrice,
    rrRatio: computeRr(breakoutPrice, targetPrice, stopLoss, 'BULLISH'),
    distanceToBreakoutPct,
    durationBars: bars.length - 1 - poleLowIdx,
    lines: [
      {
        label: 'Flag Breakout',
        kind: 'RESISTANCE',
        points: [
          { timestamp: bars[poleHighIdx].timestamp, price: breakoutPrice, barIndex: poleHighIdx },
          { timestamp: lastBar.timestamp, price: breakoutPrice, barIndex: bars.length - 1 },
        ],
      },
      {
        label: 'Flag Support',
        kind: 'SUPPORT',
        points: [
          { timestamp: bars[poleHighIdx + 1].timestamp, price: round2(flagLow), barIndex: poleHighIdx + 1 },
          { timestamp: lastBar.timestamp, price: round2(flagLow), barIndex: bars.length - 1 },
        ],
      },
    ],
  };
}

function detectFlatBase(
  bars: ChartOhlcvBar[],
  avgVol20: number
): StructuralChartPattern | null {
  if (bars.length < 30) return null;
  const win = bars.slice(-26);
  const startIdx = bars.length - win.length;
  const baseHigh = Math.max(...win.slice(0, -1).map((b) => b.high));
  const baseLow = Math.min(...win.map((b) => b.low));
  const rangePct = ((baseHigh - baseLow) / baseLow) * 100;
  if (rangePct < 2.5 || rangePct > 14.5) return null;

  // Ensure base is in upper 30% of 1Y range (constructive consolidation)
  const yearHigh = Math.max(...bars.map((b) => b.high));
  if (baseHigh < yearHigh * 0.82) return null;

  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;
  const breakoutPrice = round2(baseHigh);
  const stopLoss = round2(baseLow * 0.99);
  const targetPrice = round2(breakoutPrice + (baseHigh - baseLow) * 1.5);
  const { status, distanceToBreakoutPct } = computeStatusAndDistance(
    cmp,
    breakoutPrice,
    'BULLISH',
    lastBar.volume,
    avgVol20
  );
  if (distanceToBreakoutPct > 6) return null;

  const confidence = Math.round(
    clamp(62 + (rangePct <= 9 ? 10 : 4) + (status !== 'FORMING' ? 12 : 0), 54, 90)
  );

  return {
    id: 'flat_base',
    patternType: 'FLAT_BASE',
    label: 'Flat Base Box',
    polarity: 'BULLISH',
    status,
    confidence,
    detail: `Tight ${rangePct.toFixed(1)}% horizontal box over 26 bars near highs`,
    breakoutPrice,
    stopLoss,
    targetPrice,
    rrRatio: computeRr(breakoutPrice, targetPrice, stopLoss, 'BULLISH'),
    distanceToBreakoutPct,
    durationBars: win.length,
    lines: [
      {
        label: 'Box Ceiling',
        kind: 'RESISTANCE',
        points: [
          { timestamp: bars[startIdx].timestamp, price: breakoutPrice, barIndex: startIdx },
          { timestamp: lastBar.timestamp, price: breakoutPrice, barIndex: bars.length - 1 },
        ],
      },
      {
        label: 'Box Floor',
        kind: 'SUPPORT',
        points: [
          { timestamp: bars[startIdx].timestamp, price: round2(baseLow), barIndex: startIdx },
          { timestamp: lastBar.timestamp, price: round2(baseLow), barIndex: bars.length - 1 },
        ],
      },
    ],
  };
}

function detectHeadAndShoulders(
  bars: ChartOhlcvBar[],
  pivots: SwingPivot[],
  avgVol20: number
): StructuralChartPattern | null {
  const recent = pivots.filter((p) => p.index >= bars.length - 130);
  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;

  // Inverse Head & Shoulders: 3 consecutive LOWs (L1, H, L2) where H < L1 & H < L2
  const lows = recent.filter((p) => p.type === 'LOW');
  if (lows.length >= 3) {
    const ls = lows[lows.length - 3];
    const hd = lows[lows.length - 2];
    const rs = lows[lows.length - 1];
    if (hd.price < ls.price * 0.97 && hd.price < rs.price * 0.97) {
      const shoulderDiffPct = (Math.abs(ls.price - rs.price) / Math.min(ls.price, rs.price)) * 100;
      const p1 = recent.find((p) => p.type === 'HIGH' && p.index > ls.index && p.index < hd.index);
      const p2 = recent.find((p) => p.type === 'HIGH' && p.index > hd.index && p.index < rs.index);
      if (shoulderDiffPct <= 7.5 && p1 && p2) {
        const neckline = round2(Math.max(p1.price, p2.price));
        const stopLoss = round2(rs.price * 0.99);
        const targetPrice = round2(neckline + (neckline - hd.price));
        const { status, distanceToBreakoutPct } = computeStatusAndDistance(
          cmp,
          neckline,
          'BULLISH',
          lastBar.volume,
          avgVol20
        );
        if (cmp >= rs.price * 0.98 && distanceToBreakoutPct <= 11) {
          return {
            id: 'inv_head_shoulders',
            patternType: 'INV_HEAD_SHOULDERS',
            label: 'Inv. Head & Shoulders',
            polarity: 'BULLISH',
            status,
            confidence: Math.round(clamp(64 + (shoulderDiffPct <= 3.5 ? 10 : 4) + (status !== 'FORMING' ? 12 : 0), 54, 92)),
            detail: `Head ₹${round2(hd.price)} flanked by symmetric shoulders · neckline ₹${neckline}`,
            breakoutPrice: neckline,
            stopLoss,
            targetPrice,
            rrRatio: computeRr(neckline, targetPrice, stopLoss, 'BULLISH'),
            distanceToBreakoutPct,
            durationBars: bars.length - 1 - ls.index,
            lines: [
              {
                label: 'IHS Neckline',
                kind: 'NECKLINE',
                points: [
                  { timestamp: p1.timestamp, price: round2(p1.price), barIndex: p1.index },
                  { timestamp: p2.timestamp, price: round2(p2.price), barIndex: p2.index },
                  { timestamp: lastBar.timestamp, price: neckline, barIndex: bars.length - 1 },
                ],
              },
            ],
          };
        }
      }
    }
  }

  // Bearish Head & Shoulders: 3 consecutive HIGHs (H1, Head, H2) where Head > H1 & Head > H2
  const highs = recent.filter((p) => p.type === 'HIGH');
  if (highs.length >= 3) {
    const ls = highs[highs.length - 3];
    const hd = highs[highs.length - 2];
    const rs = highs[highs.length - 1];
    if (hd.price > ls.price * 1.03 && hd.price > rs.price * 1.03) {
      const shoulderDiffPct = (Math.abs(ls.price - rs.price) / Math.max(ls.price, rs.price)) * 100;
      const t1 = recent.find((p) => p.type === 'LOW' && p.index > ls.index && p.index < hd.index);
      const t2 = recent.find((p) => p.type === 'LOW' && p.index > hd.index && p.index < rs.index);
      if (shoulderDiffPct <= 7.5 && t1 && t2) {
        const neckline = round2(Math.min(t1.price, t2.price));
        const stopLoss = round2(rs.price * 1.01);
        const targetPrice = round2(Math.max(1, neckline - (hd.price - neckline)));
        const { status, distanceToBreakoutPct } = computeStatusAndDistance(
          cmp,
          neckline,
          'BEARISH',
          lastBar.volume,
          avgVol20
        );
        if (cmp <= rs.price * 1.02 && distanceToBreakoutPct <= 11) {
          return {
            id: 'head_shoulders',
            patternType: 'HEAD_SHOULDERS',
            label: 'Head & Shoulders',
            polarity: 'BEARISH',
            status,
            confidence: Math.round(clamp(62 + (shoulderDiffPct <= 3.5 ? 10 : 4) + (status !== 'FORMING' ? 12 : 0), 52, 90)),
            detail: `Head peak ₹${round2(hd.price)} · bearish breakdown below ₹${neckline}`,
            breakoutPrice: neckline,
            stopLoss,
            targetPrice,
            rrRatio: computeRr(neckline, targetPrice, stopLoss, 'BEARISH'),
            distanceToBreakoutPct,
            durationBars: bars.length - 1 - ls.index,
            lines: [
              {
                label: 'H&S Neckline',
                kind: 'NECKLINE',
                points: [
                  { timestamp: t1.timestamp, price: round2(t1.price), barIndex: t1.index },
                  { timestamp: t2.timestamp, price: round2(t2.price), barIndex: t2.index },
                  { timestamp: lastBar.timestamp, price: neckline, barIndex: bars.length - 1 },
                ],
              },
            ],
          };
        }
      }
    }
  }

  return null;
}

/**
 * Runs all structural chart pattern detectors on daily/swing OHLCV bars.
 * Returns patterns sorted by status priority (BREAKOUT > NEAR_PIVOT > FORMING) and confidence.
 */
export function detectStructuralChartPatterns(bars: ChartOhlcvBar[]): StructuralChartPattern[] {
  if (!Array.isArray(bars) || bars.length < 25) return [];
  const pivots = extractSwingPivots(bars, 4, 3);
  const avgVol20 = computeAvgVolume(bars, bars.length - 21, bars.length - 1);

  const candidates = [
    detectVcp(bars, pivots, avgVol20),
    detectCupAndHandle(bars, avgVol20),
    detectDoubleBottom(bars, pivots, avgVol20),
    detectDoubleTop(bars, pivots, avgVol20),
    detectTriangles(bars, pivots, avgVol20),
    detectBullFlag(bars, avgVol20),
    detectHeadAndShoulders(bars, pivots, avgVol20),
    detectFlatBase(bars, avgVol20),
  ].filter((p): p is StructuralChartPattern => p !== null);

  const statusRank: Record<StructuralPatternStatus, number> = {
    BREAKOUT: 3,
    NEAR_PIVOT: 2,
    FORMING: 1,
  };

  candidates.sort((a, b) => {
    const sr = statusRank[b.status] - statusRank[a.status];
    if (sr !== 0) return sr;
    return b.confidence - a.confidence;
  });

  return candidates;
}

export function summarizeStructuralPatterns(
  patterns: StructuralChartPattern[]
): StructuralChartPatternSummary[] {
  return patterns.map((p) => ({
    id: p.id,
    patternType: p.patternType,
    label: p.label,
    polarity: p.polarity,
    status: p.status,
    confidence: p.confidence,
    breakoutPrice: p.breakoutPrice,
    stopLoss: p.stopLoss,
    targetPrice: p.targetPrice,
    rrRatio: p.rrRatio,
    distanceToBreakoutPct: p.distanceToBreakoutPct,
    durationBars: p.durationBars,
  }));
}
