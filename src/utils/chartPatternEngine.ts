import type { ChartOhlcvBar } from '../types/market.ts';

export type StructuralPatternType =
  | 'VCP'
  | 'CUP_HANDLE'
  | 'ROUNDING_BOTTOM'
  | 'DOUBLE_BOTTOM'
  | 'TRIPLE_BOTTOM'
  | 'DOUBLE_TOP'
  | 'TRIPLE_TOP'
  | 'ASC_TRIANGLE'
  | 'DESC_TRIANGLE'
  | 'SYM_TRIANGLE'
  | 'FALLING_WEDGE'
  | 'RISING_WEDGE'
  | 'BULL_FLAG'
  | 'BULL_PENNANT'
  | 'BEAR_FLAG'
  | 'ASC_CHANNEL'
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
  kind: 'RESISTANCE' | 'SUPPORT' | 'NECKLINE' | 'TARGET' | 'STOP' | 'CONTOUR' | 'POLE';
  points: StructuralPatternPoint[];
  smooth?: boolean;
}

export type StructuralPatternZone =
  | {
      kind: 'POLYGON';
      label?: string;
      points: StructuralPatternPoint[];
      smooth?: boolean;
    }
  | {
      kind: 'BAND';
      label?: string;
      upper: StructuralPatternPoint[];
      lower: StructuralPatternPoint[];
    }
  | {
      kind: 'RECT';
      label?: string;
      start: StructuralPatternPoint;
      end: StructuralPatternPoint;
    };

export interface StructuralPatternAnchor {
  timestamp: number;
  price: number;
  barIndex: number;
  label: string;
  role: 'PEAK' | 'TROUGH' | 'PIVOT' | 'NECKLINE' | 'HANDLE' | 'POLE';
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
  startedAtTs?: number;
  formedAtTs?: number;
  formedBarsAgo?: number;
  formedDaysAgo?: number;
  lines: StructuralPatternLine[];
  zones: StructuralPatternZone[];
  anchors: StructuralPatternAnchor[];
  badgeAnchor: StructuralPatternPoint;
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
  startedAtTs?: number;
  formedAtTs?: number;
  formedBarsAgo?: number;
  formedDaysAgo?: number;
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
  const pivotRounded = round2(pivotHigh);
  const contourPoints: StructuralPatternPoint[] = [];
  const anchors: StructuralPatternAnchor[] = [];
  tail.forEach((c, idx) => {
    const hiPt: StructuralPatternPoint = {
      timestamp: c.high.timestamp,
      price: round2(c.high.price),
      barIndex: c.high.index,
    };
    const loPt: StructuralPatternPoint = {
      timestamp: c.low.timestamp,
      price: round2(c.low.price),
      barIndex: c.low.index,
    };
    contourPoints.push(hiPt, loPt);
    anchors.push(
      { ...hiPt, label: `H${idx + 1}`, role: 'PEAK' },
      { ...loPt, label: `T${idx + 1} -${c.depthPct.toFixed(1)}%`, role: 'TROUGH' }
    );
  });
  const endPivotPt: StructuralPatternPoint = {
    timestamp: lastBar.timestamp,
    price: pivotRounded,
    barIndex: bars.length - 1,
  };
  contourPoints.push(endPivotPt);
  anchors.push({ ...endPivotPt, label: 'Pivot', role: 'PIVOT' });

  const lines: StructuralPatternLine[] = [
    {
      label: 'VCP Pivot',
      kind: 'RESISTANCE',
      points: [
        { timestamp: bars[firstIdx].timestamp, price: pivotRounded, barIndex: firstIdx },
        endPivotPt,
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
    {
      label: 'VCP Contraction Zigzag',
      kind: 'CONTOUR',
      points: contourPoints,
    },
  ];

  const zonePoints: StructuralPatternPoint[] = [
    { timestamp: bars[firstIdx].timestamp, price: pivotRounded, barIndex: firstIdx },
    endPivotPt,
    ...[...tail].reverse().map((c) => ({
      timestamp: c.low.timestamp,
      price: round2(c.low.price),
      barIndex: c.low.index,
    })),
  ];
  const midIdx = Math.floor((firstIdx + bars.length - 1) / 2);

  const tDesc = tail.map((c) => `${c.depthPct.toFixed(1)}%`).join(' → ');
  return {
    id: 'vcp',
    patternType: 'VCP',
    label: `VCP (${tail.length}T Contraction)`,
    polarity: 'BULLISH',
    status,
    confidence,
    detail: `Volatility contractions ${tDesc}; pivot at ₹${pivotRounded}`,
    breakoutPrice: pivotRounded,
    stopLoss,
    targetPrice,
    rrRatio: computeRr(pivotHigh, targetPrice, stopLoss, 'BULLISH'),
    distanceToBreakoutPct,
    durationBars: bars.length - 1 - firstIdx,
    lines,
    zones: [
      {
        kind: 'POLYGON',
        label: 'VCP Contraction Wedge',
        points: zonePoints,
      },
    ],
    anchors,
    badgeAnchor: {
      timestamp: bars[midIdx].timestamp,
      price: pivotRounded,
      barIndex: midIdx,
    },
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

  // Sample smooth U-shaped arc from leftRimIdx -> bottomIdx -> rightRimIdx
  const arcSpan = Math.max(4, rightRimIdx - leftRimIdx);
  const arcSteps = Math.min(10, Math.max(6, Math.floor(arcSpan / 4)));
  const cupArcPoints: StructuralPatternPoint[] = [];
  for (let s = 0; s <= arcSteps; s++) {
    const frac = s / arcSteps;
    const localIdx = Math.round(leftRimIdx + frac * arcSpan);
    if (s === 0) {
      cupArcPoints.push({
        timestamp: win[leftRimIdx].timestamp,
        price: round2(leftRim),
        barIndex: startOffset + leftRimIdx,
      });
    } else if (s === arcSteps) {
      cupArcPoints.push({
        timestamp: win[rightRimIdx].timestamp,
        price: round2(rightRim),
        barIndex: startOffset + rightRimIdx,
      });
    } else {
      // Smooth local window min clamped between cupBottom and rim
      const wStart = Math.max(leftRimIdx, localIdx - 2);
      const wEnd = Math.min(rightRimIdx, localIdx + 2);
      let minVal = win[localIdx].low;
      for (let k = wStart; k <= wEnd; k++) {
        if (win[k].low < minVal) minVal = win[k].low;
      }
      if (localIdx === bottomIdx || (Math.abs(localIdx - bottomIdx) <= Math.ceil(arcSpan / arcSteps / 2))) {
        minVal = Math.min(minVal, cupBottom);
      }
      cupArcPoints.push({
        timestamp: win[localIdx].timestamp,
        price: round2(Math.min(breakoutPrice, Math.max(cupBottom, minVal))),
        barIndex: startOffset + localIdx,
      });
    }
  }
  const cupTopPoints: StructuralPatternPoint[] = cupArcPoints.map((pt) => ({
    ...pt,
    price: breakoutPrice,
  }));
  const handleStartPt: StructuralPatternPoint = {
    timestamp: win[rightRimIdx].timestamp,
    price: round2(rightRim),
    barIndex: startOffset + rightRimIdx,
  };
  const handleLowBarIdx = rightRimIdx + handleBars.reduce((best, b, i) => (b.low < handleBars[best].low ? i : best), 0);
  const handleEndPt: StructuralPatternPoint = {
    timestamp: lastBar.timestamp,
    price: round2(handleLow),
    barIndex: bars.length - 1,
  };
  const midCupIdx = Math.floor((leftRimIdx + rightRimIdx) / 2);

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
        kind: 'CONTOUR',
        smooth: true,
        points: cupArcPoints,
      },
      {
        label: 'Handle Support',
        kind: 'SUPPORT',
        points: [
          { timestamp: win[rightRimIdx].timestamp, price: round2(handleLow), barIndex: startOffset + rightRimIdx },
          handleEndPt,
        ],
      },
    ],
    zones: [
      {
        kind: 'BAND',
        label: 'Cup Bowl',
        upper: cupTopPoints,
        lower: cupArcPoints,
      },
      {
        kind: 'RECT',
        label: 'Handle Consolidation',
        start: handleStartPt,
        end: handleEndPt,
      },
    ],
    anchors: [
      {
        timestamp: win[leftRimIdx].timestamp,
        price: round2(leftRim),
        barIndex: startOffset + leftRimIdx,
        label: 'L-Rim',
        role: 'PEAK',
      },
      {
        timestamp: win[bottomIdx].timestamp,
        price: round2(cupBottom),
        barIndex: startOffset + bottomIdx,
        label: `Cup -${cupDepthPct.toFixed(1)}%`,
        role: 'TROUGH',
      },
      {
        timestamp: win[rightRimIdx].timestamp,
        price: round2(rightRim),
        barIndex: startOffset + rightRimIdx,
        label: 'R-Rim',
        role: 'PEAK',
      },
      {
        timestamp: win[handleLowBarIdx].timestamp,
        price: round2(handleLow),
        barIndex: startOffset + handleLowBarIdx,
        label: `Handle -${handleDepthPct.toFixed(1)}%`,
        role: 'HANDLE',
      },
    ],
    badgeAnchor: {
      timestamp: win[midCupIdx].timestamp,
      price: breakoutPrice,
      barIndex: startOffset + midCupIdx,
    },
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

  const l1Pt: StructuralPatternPoint = {
    timestamp: l1.timestamp,
    price: round2(l1.price),
    barIndex: l1.index,
  };
  const neckPt: StructuralPatternPoint = {
    timestamp: necklinePivot.timestamp,
    price: neckline,
    barIndex: necklinePivot.index,
  };
  const l2Pt: StructuralPatternPoint = {
    timestamp: l2.timestamp,
    price: round2(l2.price),
    barIndex: l2.index,
  };
  const endNeckPt: StructuralPatternPoint = {
    timestamp: lastBar.timestamp,
    price: neckline,
    barIndex: bars.length - 1,
  };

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
          endNeckPt,
        ],
      },
      {
        label: 'W Silhouette',
        kind: 'CONTOUR',
        points: [
          l1Pt,
          neckPt,
          l2Pt,
          { timestamp: lastBar.timestamp, price: round2(cmp), barIndex: bars.length - 1 },
        ],
      },
      {
        label: 'Double Bottom Floor',
        kind: 'SUPPORT',
        points: [l1Pt, l2Pt],
      },
    ],
    zones: [
      {
        kind: 'POLYGON',
        label: 'Double Bottom Zone',
        points: [
          { timestamp: l1.timestamp, price: neckline, barIndex: l1.index },
          endNeckPt,
          l2Pt,
          l1Pt,
        ],
      },
    ],
    anchors: [
      { ...l1Pt, label: 'Low 1', role: 'TROUGH' },
      { ...neckPt, label: 'Neckline', role: 'NECKLINE' },
      { ...l2Pt, label: 'Low 2', role: 'TROUGH' },
    ],
    badgeAnchor: neckPt,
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

  const h1Pt: StructuralPatternPoint = {
    timestamp: h1.timestamp,
    price: round2(h1.price),
    barIndex: h1.index,
  };
  const neckPt: StructuralPatternPoint = {
    timestamp: neckPivot.timestamp,
    price: neckline,
    barIndex: neckPivot.index,
  };
  const h2Pt: StructuralPatternPoint = {
    timestamp: h2.timestamp,
    price: round2(h2.price),
    barIndex: h2.index,
  };
  const endNeckPt: StructuralPatternPoint = {
    timestamp: lastBar.timestamp,
    price: neckline,
    barIndex: bars.length - 1,
  };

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
          endNeckPt,
        ],
      },
      {
        label: 'M Silhouette',
        kind: 'CONTOUR',
        points: [
          h1Pt,
          neckPt,
          h2Pt,
          { timestamp: lastBar.timestamp, price: round2(cmp), barIndex: bars.length - 1 },
        ],
      },
      {
        label: 'Double Top Resistance',
        kind: 'RESISTANCE',
        points: [h1Pt, h2Pt],
      },
    ],
    zones: [
      {
        kind: 'POLYGON',
        label: 'Double Top Zone',
        points: [
          h1Pt,
          h2Pt,
          endNeckPt,
          { timestamp: h1.timestamp, price: neckline, barIndex: h1.index },
        ],
      },
    ],
    anchors: [
      { ...h1Pt, label: 'Peak 1', role: 'PEAK' },
      { ...neckPt, label: 'Neckline', role: 'NECKLINE' },
      { ...h2Pt, label: 'Peak 2', role: 'PEAK' },
    ],
    badgeAnchor: {
      timestamp: neckPivot.timestamp,
      price: round2(roof),
      barIndex: neckPivot.index,
    },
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

  const buildTriContour = (): StructuralPatternPoint[] =>
    recent
      .filter((p) => p.index >= Math.min(h1.index, l1.index) && p.index <= Math.max(h2.index, l2.index))
      .map((p) => ({
        timestamp: p.timestamp,
        price: round2(p.price),
        barIndex: p.index,
      }));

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

    const topStart: StructuralPatternPoint = { timestamp: h1.timestamp, price: resistance, barIndex: h1.index };
    const topEnd: StructuralPatternPoint = { timestamp: lastBar.timestamp, price: resistance, barIndex: bars.length - 1 };
    const low1: StructuralPatternPoint = { timestamp: l1.timestamp, price: round2(l1.price), barIndex: l1.index };
    const low2: StructuralPatternPoint = { timestamp: l2.timestamp, price: round2(l2.price), barIndex: l2.index };
    const contour = buildTriContour();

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
        { label: 'Resistance Ceiling', kind: 'RESISTANCE', points: [topStart, topEnd] },
        { label: 'Rising Support', kind: 'SUPPORT', points: [low1, low2] },
        ...(contour.length >= 3 ? [{ label: 'Triangle Swings', kind: 'CONTOUR' as const, points: contour }] : []),
      ],
      zones: [
        {
          kind: 'POLYGON',
          label: 'Ascending Triangle Wedge',
          points: [topStart, topEnd, low2, low1],
        },
      ],
      anchors: [
        { timestamp: h1.timestamp, price: round2(h1.price), barIndex: h1.index, label: 'R1', role: 'PEAK' },
        { timestamp: h2.timestamp, price: round2(h2.price), barIndex: h2.index, label: 'R2', role: 'PEAK' },
        { ...low1, label: 'HL1', role: 'TROUGH' },
        { ...low2, label: 'HL2', role: 'TROUGH' },
      ],
      badgeAnchor: {
        timestamp: bars[Math.floor((h1.index + bars.length - 1) / 2)].timestamp,
        price: resistance,
        barIndex: Math.floor((h1.index + bars.length - 1) / 2),
      },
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

    const hi1: StructuralPatternPoint = { timestamp: h1.timestamp, price: round2(h1.price), barIndex: h1.index };
    const hi2: StructuralPatternPoint = { timestamp: h2.timestamp, price: round2(h2.price), barIndex: h2.index };
    const botStart: StructuralPatternPoint = { timestamp: l1.timestamp, price: support, barIndex: l1.index };
    const botEnd: StructuralPatternPoint = { timestamp: lastBar.timestamp, price: support, barIndex: bars.length - 1 };
    const contour = buildTriContour();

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
        { label: 'Falling Resistance', kind: 'RESISTANCE', points: [hi1, hi2] },
        { label: 'Horizontal Support', kind: 'SUPPORT', points: [botStart, botEnd] },
        ...(contour.length >= 3 ? [{ label: 'Triangle Swings', kind: 'CONTOUR' as const, points: contour }] : []),
      ],
      zones: [
        {
          kind: 'POLYGON',
          label: 'Descending Triangle Wedge',
          points: [hi1, hi2, botEnd, botStart],
        },
      ],
      anchors: [
        { ...hi1, label: 'LH1', role: 'PEAK' },
        { ...hi2, label: 'LH2', role: 'PEAK' },
        { timestamp: l1.timestamp, price: round2(l1.price), barIndex: l1.index, label: 'S1', role: 'TROUGH' },
        { timestamp: l2.timestamp, price: round2(l2.price), barIndex: l2.index, label: 'S2', role: 'TROUGH' },
      ],
      badgeAnchor: hi1,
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

    const hi1: StructuralPatternPoint = { timestamp: h1.timestamp, price: round2(h1.price), barIndex: h1.index };
    const hi2: StructuralPatternPoint = { timestamp: h2.timestamp, price: round2(h2.price), barIndex: h2.index };
    const low1: StructuralPatternPoint = { timestamp: l1.timestamp, price: round2(l1.price), barIndex: l1.index };
    const low2: StructuralPatternPoint = { timestamp: l2.timestamp, price: round2(l2.price), barIndex: l2.index };
    const contour = buildTriContour();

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
        { label: 'Upper Trendline', kind: 'RESISTANCE', points: [hi1, hi2] },
        { label: 'Lower Trendline', kind: 'SUPPORT', points: [low1, low2] },
        ...(contour.length >= 3 ? [{ label: 'Triangle Swings', kind: 'CONTOUR' as const, points: contour }] : []),
      ],
      zones: [
        {
          kind: 'POLYGON',
          label: 'Symmetrical Coil',
          points: [hi1, hi2, low2, low1],
        },
      ],
      anchors: [
        { ...hi1, label: 'LH1', role: 'PEAK' },
        { ...hi2, label: 'LH2', role: 'PEAK' },
        { ...low1, label: 'HL1', role: 'TROUGH' },
        { ...low2, label: 'HL2', role: 'TROUGH' },
      ],
      badgeAnchor: hi1,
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
  let flagLow = flagSlice[0].low;
  let flagLowBarIdx = poleHighIdx + 1;
  for (let i = 1; i < flagSlice.length; i++) {
    if (flagSlice[i].low < flagLow) {
      flagLow = flagSlice[i].low;
      flagLowBarIdx = poleHighIdx + 1 + i;
    }
  }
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

  const poleLowPt: StructuralPatternPoint = {
    timestamp: bars[poleLowIdx].timestamp,
    price: round2(bars[poleLowIdx].low),
    barIndex: poleLowIdx,
  };
  const poleHighPt: StructuralPatternPoint = {
    timestamp: bars[poleHighIdx].timestamp,
    price: round2(bars[poleHighIdx].high),
    barIndex: poleHighIdx,
  };
  const flagTopStart: StructuralPatternPoint = {
    timestamp: bars[poleHighIdx].timestamp,
    price: breakoutPrice,
    barIndex: poleHighIdx,
  };
  const flagBotEnd: StructuralPatternPoint = {
    timestamp: lastBar.timestamp,
    price: round2(flagLow),
    barIndex: bars.length - 1,
  };
  const midFlagIdx = Math.floor((poleHighIdx + bars.length - 1) / 2);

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
        label: 'Impulse Pole',
        kind: 'POLE',
        points: [poleLowPt, poleHighPt],
      },
      {
        label: 'Flag Breakout',
        kind: 'RESISTANCE',
        points: [
          flagTopStart,
          { timestamp: lastBar.timestamp, price: breakoutPrice, barIndex: bars.length - 1 },
        ],
      },
      {
        label: 'Flag Support',
        kind: 'SUPPORT',
        points: [
          { timestamp: bars[poleHighIdx + 1].timestamp, price: round2(flagLow), barIndex: poleHighIdx + 1 },
          flagBotEnd,
        ],
      },
    ],
    zones: [
      {
        kind: 'RECT',
        label: 'Flag Channel',
        start: flagTopStart,
        end: flagBotEnd,
      },
    ],
    anchors: [
      { ...poleLowPt, label: 'Pole Base', role: 'POLE' },
      { ...poleHighPt, label: `+${poleGainPct.toFixed(0)}% Pole`, role: 'PEAK' },
      {
        timestamp: bars[flagLowBarIdx].timestamp,
        price: round2(flagLow),
        barIndex: flagLowBarIdx,
        label: 'Flag Low',
        role: 'TROUGH',
      },
    ],
    badgeAnchor: {
      timestamp: bars[midFlagIdx].timestamp,
      price: breakoutPrice,
      barIndex: midFlagIdx,
    },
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

  const boxTopStart: StructuralPatternPoint = {
    timestamp: bars[startIdx].timestamp,
    price: breakoutPrice,
    barIndex: startIdx,
  };
  const boxBotEnd: StructuralPatternPoint = {
    timestamp: lastBar.timestamp,
    price: round2(baseLow),
    barIndex: bars.length - 1,
  };
  const midBoxIdx = Math.floor((startIdx + bars.length - 1) / 2);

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
          boxTopStart,
          { timestamp: lastBar.timestamp, price: breakoutPrice, barIndex: bars.length - 1 },
        ],
      },
      {
        label: 'Box Floor',
        kind: 'SUPPORT',
        points: [
          { timestamp: bars[startIdx].timestamp, price: round2(baseLow), barIndex: startIdx },
          boxBotEnd,
        ],
      },
    ],
    zones: [
      {
        kind: 'RECT',
        label: 'Flat Base Box',
        start: boxTopStart,
        end: boxBotEnd,
      },
    ],
    anchors: [
      { ...boxTopStart, label: 'Base Ceiling', role: 'PEAK' },
      { ...boxBotEnd, label: `Base Floor (${rangePct.toFixed(1)}%)`, role: 'TROUGH' },
    ],
    badgeAnchor: {
      timestamp: bars[midBoxIdx].timestamp,
      price: breakoutPrice,
      barIndex: midBoxIdx,
    },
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
          const lsPt: StructuralPatternPoint = { timestamp: ls.timestamp, price: round2(ls.price), barIndex: ls.index };
          const p1Pt: StructuralPatternPoint = { timestamp: p1.timestamp, price: round2(p1.price), barIndex: p1.index };
          const hdPt: StructuralPatternPoint = { timestamp: hd.timestamp, price: round2(hd.price), barIndex: hd.index };
          const p2Pt: StructuralPatternPoint = { timestamp: p2.timestamp, price: round2(p2.price), barIndex: p2.index };
          const rsPt: StructuralPatternPoint = { timestamp: rs.timestamp, price: round2(rs.price), barIndex: rs.index };
          const endNeckPt: StructuralPatternPoint = { timestamp: lastBar.timestamp, price: neckline, barIndex: bars.length - 1 };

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
                points: [p1Pt, p2Pt, endNeckPt],
              },
              {
                label: 'IHS Silhouette',
                kind: 'CONTOUR',
                points: [lsPt, p1Pt, hdPt, p2Pt, rsPt, { timestamp: lastBar.timestamp, price: round2(cmp), barIndex: bars.length - 1 }],
              },
            ],
            zones: [
              {
                kind: 'POLYGON',
                label: 'Inv. H&S Cradle',
                points: [
                  lsPt,
                  p1Pt,
                  hdPt,
                  p2Pt,
                  rsPt,
                  endNeckPt,
                  { timestamp: ls.timestamp, price: neckline, barIndex: ls.index },
                ],
              },
            ],
            anchors: [
              { ...lsPt, label: 'LS', role: 'TROUGH' },
              { ...p1Pt, label: 'N1', role: 'NECKLINE' },
              { ...hdPt, label: 'HEAD', role: 'TROUGH' },
              { ...p2Pt, label: 'N2', role: 'NECKLINE' },
              { ...rsPt, label: 'RS', role: 'TROUGH' },
            ],
            badgeAnchor: { timestamp: hd.timestamp, price: neckline, barIndex: hd.index },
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
          const lsPt: StructuralPatternPoint = { timestamp: ls.timestamp, price: round2(ls.price), barIndex: ls.index };
          const t1Pt: StructuralPatternPoint = { timestamp: t1.timestamp, price: round2(t1.price), barIndex: t1.index };
          const hdPt: StructuralPatternPoint = { timestamp: hd.timestamp, price: round2(hd.price), barIndex: hd.index };
          const t2Pt: StructuralPatternPoint = { timestamp: t2.timestamp, price: round2(t2.price), barIndex: t2.index };
          const rsPt: StructuralPatternPoint = { timestamp: rs.timestamp, price: round2(rs.price), barIndex: rs.index };
          const endNeckPt: StructuralPatternPoint = { timestamp: lastBar.timestamp, price: neckline, barIndex: bars.length - 1 };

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
                points: [t1Pt, t2Pt, endNeckPt],
              },
              {
                label: 'H&S Silhouette',
                kind: 'CONTOUR',
                points: [lsPt, t1Pt, hdPt, t2Pt, rsPt, { timestamp: lastBar.timestamp, price: round2(cmp), barIndex: bars.length - 1 }],
              },
            ],
            zones: [
              {
                kind: 'POLYGON',
                label: 'H&S Distribution Dome',
                points: [
                  lsPt,
                  t1Pt,
                  hdPt,
                  t2Pt,
                  rsPt,
                  endNeckPt,
                  { timestamp: ls.timestamp, price: neckline, barIndex: ls.index },
                ],
              },
            ],
            anchors: [
              { ...lsPt, label: 'LS', role: 'PEAK' },
              { ...t1Pt, label: 'N1', role: 'NECKLINE' },
              { ...hdPt, label: 'HEAD', role: 'PEAK' },
              { ...t2Pt, label: 'N2', role: 'NECKLINE' },
              { ...rsPt, label: 'RS', role: 'PEAK' },
            ],
            badgeAnchor: hdPt,
          };
        }
      }
    }
  }

  return null;
}

function detectWedges(
  bars: ChartOhlcvBar[],
  pivots: SwingPivot[],
  avgVol20: number
): StructuralChartPattern | null {
  const recent = pivots.filter((p) => p.index >= bars.length - 95);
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
  const startGap = h1.price - l1.price;
  const endGap = h2.price - l2.price;
  if (endGap <= 0 || startGap <= 0 || endGap >= startGap * 0.78) return null;

  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;
  const contour = recent
    .filter((p) => p.index >= Math.min(h1.index, l1.index) && p.index <= Math.max(h2.index, l2.index))
    .map((p) => ({
      timestamp: p.timestamp,
      price: round2(p.price),
      barIndex: p.index,
    }));

  // Falling Wedge (Bullish): both trendlines slope down, upper falls steeper -> converging bullish breakout
  if (
    upperSlopePct <= -3.0 &&
    lowerSlopePct <= -1.0 &&
    lowerSlopePct >= -24 &&
    Math.abs(upperSlopePct) >= Math.abs(lowerSlopePct) * 1.18
  ) {
    const resistance = round2(h2.price);
    const stopLoss = round2(l2.price * 0.99);
    const targetPrice = round2(Math.max(h1.price, resistance + (h1.price - l1.price) * 0.75));
    const { status, distanceToBreakoutPct } = computeStatusAndDistance(
      cmp,
      resistance,
      'BULLISH',
      lastBar.volume,
      avgVol20
    );
    if (cmp >= l2.price * 0.975 && distanceToBreakoutPct <= 9) {
      const hi1: StructuralPatternPoint = { timestamp: h1.timestamp, price: round2(h1.price), barIndex: h1.index };
      const hi2: StructuralPatternPoint = { timestamp: h2.timestamp, price: round2(h2.price), barIndex: h2.index };
      const lo1: StructuralPatternPoint = { timestamp: l1.timestamp, price: round2(l1.price), barIndex: l1.index };
      const lo2: StructuralPatternPoint = { timestamp: l2.timestamp, price: round2(l2.price), barIndex: l2.index };
      const resEnd: StructuralPatternPoint = { timestamp: lastBar.timestamp, price: resistance, barIndex: bars.length - 1 };

      return {
        id: 'falling_wedge',
        patternType: 'FALLING_WEDGE',
        label: 'Falling Wedge',
        polarity: 'BULLISH',
        status,
        confidence: Math.round(clamp(65 + (status !== 'FORMING' ? 14 : 6) + (endGap <= startGap * 0.55 ? 6 : 0), 55, 92)),
        detail: `Converging downward wedge (${upperSlopePct.toFixed(1)}% / ${lowerSlopePct.toFixed(1)}%) · breakout ₹${resistance}`,
        breakoutPrice: resistance,
        stopLoss,
        targetPrice,
        rrRatio: computeRr(resistance, targetPrice, stopLoss, 'BULLISH'),
        distanceToBreakoutPct,
        durationBars: bars.length - 1 - Math.min(h1.index, l1.index),
        lines: [
          { label: 'Falling Resistance', kind: 'RESISTANCE', points: [hi1, hi2, resEnd] },
          { label: 'Falling Support', kind: 'SUPPORT', points: [lo1, lo2] },
          ...(contour.length >= 3 ? [{ label: 'Wedge Swings', kind: 'CONTOUR' as const, points: contour }] : []),
        ],
        zones: [
          {
            kind: 'POLYGON',
            label: 'Falling Wedge Zone',
            points: [hi1, hi2, lo2, lo1],
          },
        ],
        anchors: [
          { ...hi1, label: 'LH1', role: 'PEAK' },
          { ...hi2, label: 'LH2', role: 'PEAK' },
          { ...lo1, label: 'LL1', role: 'TROUGH' },
          { ...lo2, label: 'LL2', role: 'TROUGH' },
        ],
        badgeAnchor: hi1,
      };
    }
  }

  // Rising Wedge (Bearish): both trendlines slope up, lower rises steeper -> converging bearish breakdown
  if (
    upperSlopePct >= 1.0 &&
    upperSlopePct <= 24 &&
    lowerSlopePct >= 3.0 &&
    lowerSlopePct >= upperSlopePct * 1.18
  ) {
    const support = round2(l2.price);
    const stopLoss = round2(h2.price * 1.01);
    const targetPrice = round2(Math.max(1, Math.min(l1.price, support - (h1.price - l1.price) * 0.75)));
    const { status, distanceToBreakoutPct } = computeStatusAndDistance(
      cmp,
      support,
      'BEARISH',
      lastBar.volume,
      avgVol20
    );
    if (cmp <= h2.price * 1.025 && distanceToBreakoutPct <= 9) {
      const hi1: StructuralPatternPoint = { timestamp: h1.timestamp, price: round2(h1.price), barIndex: h1.index };
      const hi2: StructuralPatternPoint = { timestamp: h2.timestamp, price: round2(h2.price), barIndex: h2.index };
      const lo1: StructuralPatternPoint = { timestamp: l1.timestamp, price: round2(l1.price), barIndex: l1.index };
      const lo2: StructuralPatternPoint = { timestamp: l2.timestamp, price: round2(l2.price), barIndex: l2.index };
      const supEnd: StructuralPatternPoint = { timestamp: lastBar.timestamp, price: support, barIndex: bars.length - 1 };

      return {
        id: 'rising_wedge',
        patternType: 'RISING_WEDGE',
        label: 'Rising Wedge',
        polarity: 'BEARISH',
        status,
        confidence: Math.round(clamp(64 + (status !== 'FORMING' ? 13 : 5) + (endGap <= startGap * 0.55 ? 6 : 0), 54, 90)),
        detail: `Narrowing rising wedge (+${upperSlopePct.toFixed(1)}% / +${lowerSlopePct.toFixed(1)}%) · breakdown ₹${support}`,
        breakoutPrice: support,
        stopLoss,
        targetPrice,
        rrRatio: computeRr(support, targetPrice, stopLoss, 'BEARISH'),
        distanceToBreakoutPct,
        durationBars: bars.length - 1 - Math.min(h1.index, l1.index),
        lines: [
          { label: 'Rising Resistance', kind: 'RESISTANCE', points: [hi1, hi2] },
          { label: 'Rising Support', kind: 'SUPPORT', points: [lo1, lo2, supEnd] },
          ...(contour.length >= 3 ? [{ label: 'Wedge Swings', kind: 'CONTOUR' as const, points: contour }] : []),
        ],
        zones: [
          {
            kind: 'POLYGON',
            label: 'Rising Wedge Zone',
            points: [hi1, hi2, lo2, lo1],
          },
        ],
        anchors: [
          { ...hi1, label: 'HH1', role: 'PEAK' },
          { ...hi2, label: 'HH2', role: 'PEAK' },
          { ...lo1, label: 'HL1', role: 'TROUGH' },
          { ...lo2, label: 'HL2', role: 'TROUGH' },
        ],
        badgeAnchor: hi2,
      };
    }
  }

  return null;
}

function detectBearFlag(
  bars: ChartOhlcvBar[],
  avgVol20: number
): StructuralChartPattern | null {
  if (bars.length < 25) return null;
  const flagLen = 8;
  const poleLen = 14;
  const poleStartIdx = Math.max(0, bars.length - flagLen - poleLen);
  const poleEndIdx = bars.length - flagLen;

  let poleHighIdx = poleStartIdx;
  let poleLowIdx = poleStartIdx;
  for (let i = poleStartIdx; i <= poleEndIdx; i++) {
    if (bars[i].high > bars[poleHighIdx].high) poleHighIdx = i;
    if (bars[i].low < bars[poleLowIdx].low) poleLowIdx = i;
  }
  if (poleLowIdx <= poleHighIdx) return null;
  const poleDropPct = ((bars[poleHighIdx].high - bars[poleLowIdx].low) / bars[poleHighIdx].high) * 100;
  if (poleDropPct < 10) return null;

  const flagSlice = bars.slice(poleLowIdx + 1);
  if (flagSlice.length < 4 || flagSlice.length > 18) return null;
  const flagLow = Math.min(...flagSlice.map((b) => b.low));
  let flagHigh = flagSlice[0].high;
  let flagHighBarIdx = poleLowIdx + 1;
  for (let i = 1; i < flagSlice.length; i++) {
    if (flagSlice[i].high > flagHigh) {
      flagHigh = flagSlice[i].high;
      flagHighBarIdx = poleLowIdx + 1 + i;
    }
  }
  const poleHeight = bars[poleHighIdx].high - bars[poleLowIdx].low;
  const retraceRatio = (flagHigh - bars[poleLowIdx].low) / Math.max(0.01, poleHeight);
  if (retraceRatio > 0.45 || flagLow < bars[poleLowIdx].low * 0.96) return null;

  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;
  const breakoutPrice = round2(flagLow);
  const stopLoss = round2(flagHigh * 1.01);
  const targetPrice = round2(Math.max(1, breakoutPrice - poleHeight * 0.85));
  const { status, distanceToBreakoutPct } = computeStatusAndDistance(
    cmp,
    breakoutPrice,
    'BEARISH',
    lastBar.volume,
    avgVol20
  );
  if (distanceToBreakoutPct > 7) return null;

  const confidence = Math.round(
    clamp(64 + (retraceRatio <= 0.3 ? 10 : 4) + (status !== 'FORMING' ? 12 : 0), 55, 91)
  );

  const poleHighPt: StructuralPatternPoint = {
    timestamp: bars[poleHighIdx].timestamp,
    price: round2(bars[poleHighIdx].high),
    barIndex: poleHighIdx,
  };
  const poleLowPt: StructuralPatternPoint = {
    timestamp: bars[poleLowIdx].timestamp,
    price: round2(bars[poleLowIdx].low),
    barIndex: poleLowIdx,
  };
  const flagTopStart: StructuralPatternPoint = {
    timestamp: bars[poleLowIdx].timestamp,
    price: round2(flagHigh),
    barIndex: poleLowIdx,
  };
  const flagBotEnd: StructuralPatternPoint = {
    timestamp: lastBar.timestamp,
    price: breakoutPrice,
    barIndex: bars.length - 1,
  };
  const midFlagIdx = Math.floor((poleLowIdx + bars.length - 1) / 2);

  return {
    id: 'bear_flag',
    patternType: 'BEAR_FLAG',
    label: 'Bear Flag',
    polarity: 'BEARISH',
    status,
    confidence,
    detail: `Selloff pole -${poleDropPct.toFixed(1)}% with ${(retraceRatio * 100).toFixed(0)}% counter-bounce`,
    breakoutPrice,
    stopLoss,
    targetPrice,
    rrRatio: computeRr(breakoutPrice, targetPrice, stopLoss, 'BEARISH'),
    distanceToBreakoutPct,
    durationBars: bars.length - 1 - poleHighIdx,
    lines: [
      {
        label: 'Bear Pole',
        kind: 'POLE',
        points: [poleHighPt, poleLowPt],
      },
      {
        label: 'Flag Resistance',
        kind: 'RESISTANCE',
        points: [
          flagTopStart,
          { timestamp: lastBar.timestamp, price: round2(flagHigh), barIndex: bars.length - 1 },
        ],
      },
      {
        label: 'Flag Breakdown',
        kind: 'SUPPORT',
        points: [
          { timestamp: bars[poleLowIdx + 1].timestamp, price: breakoutPrice, barIndex: poleLowIdx + 1 },
          flagBotEnd,
        ],
      },
    ],
    zones: [
      {
        kind: 'RECT',
        label: 'Bear Flag Channel',
        start: flagTopStart,
        end: flagBotEnd,
      },
    ],
    anchors: [
      { ...poleHighPt, label: 'Pole Top', role: 'POLE' },
      { ...poleLowPt, label: `-${poleDropPct.toFixed(0)}% Pole`, role: 'TROUGH' },
      {
        timestamp: bars[flagHighBarIdx].timestamp,
        price: round2(flagHigh),
        barIndex: flagHighBarIdx,
        label: 'Flag High',
        role: 'PEAK',
      },
    ],
    badgeAnchor: {
      timestamp: bars[midFlagIdx].timestamp,
      price: round2(flagHigh),
      barIndex: midFlagIdx,
    },
  };
}

function detectBullPennant(
  bars: ChartOhlcvBar[],
  avgVol20: number
): StructuralChartPattern | null {
  if (bars.length < 28) return null;
  const penLen = 10;
  const poleLen = 14;
  const poleStartIdx = Math.max(0, bars.length - penLen - poleLen);
  const poleEndIdx = bars.length - penLen;

  let poleLowIdx = poleStartIdx;
  let poleHighIdx = poleStartIdx;
  for (let i = poleStartIdx; i <= poleEndIdx; i++) {
    if (bars[i].low < bars[poleLowIdx].low) poleLowIdx = i;
    if (bars[i].high > bars[poleHighIdx].high) poleHighIdx = i;
  }
  if (poleHighIdx <= poleLowIdx) return null;
  const poleGainPct = ((bars[poleHighIdx].high - bars[poleLowIdx].low) / bars[poleLowIdx].low) * 100;
  if (poleGainPct < 10) return null;

  const penSlice = bars.slice(poleHighIdx + 1);
  if (penSlice.length < 6 || penSlice.length > 20) return null;
  const half = Math.floor(penSlice.length / 2);
  if (half < 3) return null;
  const earlySlice = penSlice.slice(0, half);
  const lateSlice = penSlice.slice(half);

  let earlyHigh = earlySlice[0].high;
  let earlyHighIdx = poleHighIdx + 1;
  let earlyLow = earlySlice[0].low;
  let earlyLowIdx = poleHighIdx + 1;
  for (let i = 1; i < earlySlice.length; i++) {
    if (earlySlice[i].high > earlyHigh) {
      earlyHigh = earlySlice[i].high;
      earlyHighIdx = poleHighIdx + 1 + i;
    }
    if (earlySlice[i].low < earlyLow) {
      earlyLow = earlySlice[i].low;
      earlyLowIdx = poleHighIdx + 1 + i;
    }
  }

  let lateHigh = lateSlice[0].high;
  let lateHighIdx = poleHighIdx + 1 + half;
  let lateLow = lateSlice[0].low;
  let lateLowIdx = poleHighIdx + 1 + half;
  for (let i = 1; i < lateSlice.length; i++) {
    if (lateSlice[i].high > lateHigh) {
      lateHigh = lateSlice[i].high;
      lateHighIdx = poleHighIdx + 1 + half + i;
    }
    if (lateSlice[i].low < lateLow) {
      lateLow = lateSlice[i].low;
      lateLowIdx = poleHighIdx + 1 + half + i;
    }
  }

  const earlyRange = earlyHigh - earlyLow;
  const lateRange = lateHigh - lateLow;
  if (earlyRange <= 0 || lateRange <= 0) return null;
  // Tightening converging cone: lower highs + higher lows + 28% range compression
  if (lateHigh > earlyHigh * 0.998 || lateLow < earlyLow * 1.002) return null;
  if (lateRange > earlyRange * 0.74) return null;

  const poleHeight = bars[poleHighIdx].high - bars[poleLowIdx].low;
  const minPenLow = Math.min(earlyLow, lateLow);
  const retraceRatio = (bars[poleHighIdx].high - minPenLow) / Math.max(0.01, poleHeight);
  if (retraceRatio > 0.42) return null;

  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;
  const breakoutPrice = round2(lateHigh);
  const stopLoss = round2(lateLow * 0.99);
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
    clamp(66 + (lateRange <= earlyRange * 0.55 ? 9 : 4) + (status !== 'FORMING' ? 12 : 0), 56, 92)
  );

  const poleLowPt: StructuralPatternPoint = {
    timestamp: bars[poleLowIdx].timestamp,
    price: round2(bars[poleLowIdx].low),
    barIndex: poleLowIdx,
  };
  const poleHighPt: StructuralPatternPoint = {
    timestamp: bars[poleHighIdx].timestamp,
    price: round2(bars[poleHighIdx].high),
    barIndex: poleHighIdx,
  };
  const eHiPt: StructuralPatternPoint = { timestamp: bars[earlyHighIdx].timestamp, price: round2(earlyHigh), barIndex: earlyHighIdx };
  const lHiPt: StructuralPatternPoint = { timestamp: bars[lateHighIdx].timestamp, price: round2(lateHigh), barIndex: lateHighIdx };
  const eLoPt: StructuralPatternPoint = { timestamp: bars[earlyLowIdx].timestamp, price: round2(earlyLow), barIndex: earlyLowIdx };
  const lLoPt: StructuralPatternPoint = { timestamp: bars[lateLowIdx].timestamp, price: round2(lateLow), barIndex: lateLowIdx };

  return {
    id: 'bull_pennant',
    patternType: 'BULL_PENNANT',
    label: 'Bull Pennant',
    polarity: 'BULLISH',
    status,
    confidence,
    detail: `Impulse +${poleGainPct.toFixed(1)}% coiling into ${(lateRange / earlyRange * 100).toFixed(0)}% tighter pennant apex`,
    breakoutPrice,
    stopLoss,
    targetPrice,
    rrRatio: computeRr(breakoutPrice, targetPrice, stopLoss, 'BULLISH'),
    distanceToBreakoutPct,
    durationBars: bars.length - 1 - poleLowIdx,
    lines: [
      { label: 'Impulse Pole', kind: 'POLE', points: [poleLowPt, poleHighPt] },
      { label: 'Pennant Upper', kind: 'RESISTANCE', points: [eHiPt, lHiPt] },
      { label: 'Pennant Lower', kind: 'SUPPORT', points: [eLoPt, lLoPt] },
    ],
    zones: [
      {
        kind: 'POLYGON',
        label: 'Pennant Triangle',
        points: [eHiPt, lHiPt, lLoPt, eLoPt],
      },
    ],
    anchors: [
      { ...poleLowPt, label: 'Pole Base', role: 'POLE' },
      { ...poleHighPt, label: `+${poleGainPct.toFixed(0)}% Pole`, role: 'PEAK' },
      { ...lHiPt, label: 'Apex High', role: 'PIVOT' },
      { ...lLoPt, label: 'Apex Low', role: 'TROUGH' },
    ],
    badgeAnchor: eHiPt,
  };
}

function detectTriplePatterns(
  bars: ChartOhlcvBar[],
  pivots: SwingPivot[],
  avgVol20: number
): StructuralChartPattern[] {
  const results: StructuralChartPattern[] = [];
  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;

  // Triple Bottom: 3 swing lows within 3.8% spread with 2 intervening peaks
  const lows = pivots.filter((p) => p.type === 'LOW' && p.index >= bars.length - 140);
  if (lows.length >= 3) {
    const l1 = lows[lows.length - 3];
    const l2 = lows[lows.length - 2];
    const l3 = lows[lows.length - 1];
    if (l2.index - l1.index >= 6 && l3.index - l2.index >= 6) {
      const floor = Math.min(l1.price, l2.price, l3.price);
      const maxLow = Math.max(l1.price, l2.price, l3.price);
      const spreadPct = ((maxLow - floor) / floor) * 100;
      const p1 = pivots.find((p) => p.type === 'HIGH' && p.index > l1.index && p.index < l2.index);
      const p2 = pivots.find((p) => p.type === 'HIGH' && p.index > l2.index && p.index < l3.index);
      if (spreadPct <= 3.8 && p1 && p2) {
        const neckline = round2(Math.max(p1.price, p2.price));
        const depthPct = ((neckline - floor) / neckline) * 100;
        if (depthPct >= 5 && depthPct <= 35 && cmp >= floor * 0.985) {
          const stopLoss = round2(floor * 0.99);
          const targetPrice = round2(neckline + (neckline - floor));
          const { status, distanceToBreakoutPct } = computeStatusAndDistance(
            cmp,
            neckline,
            'BULLISH',
            lastBar.volume,
            avgVol20
          );
          if (distanceToBreakoutPct <= 11) {
            const l1Pt: StructuralPatternPoint = { timestamp: l1.timestamp, price: round2(l1.price), barIndex: l1.index };
            const p1Pt: StructuralPatternPoint = { timestamp: p1.timestamp, price: round2(p1.price), barIndex: p1.index };
            const l2Pt: StructuralPatternPoint = { timestamp: l2.timestamp, price: round2(l2.price), barIndex: l2.index };
            const p2Pt: StructuralPatternPoint = { timestamp: p2.timestamp, price: round2(p2.price), barIndex: p2.index };
            const l3Pt: StructuralPatternPoint = { timestamp: l3.timestamp, price: round2(l3.price), barIndex: l3.index };
            const endNeckPt: StructuralPatternPoint = { timestamp: lastBar.timestamp, price: neckline, barIndex: bars.length - 1 };

            results.push({
              id: 'triple_bottom',
              patternType: 'TRIPLE_BOTTOM',
              label: 'Triple Bottom',
              polarity: 'BULLISH',
              status,
              confidence: Math.round(clamp(66 + (spreadPct <= 2.0 ? 10 : 4) + (status !== 'FORMING' ? 12 : 0), 56, 94)),
              detail: `3 tested lows near ₹${round2(floor)} (${spreadPct.toFixed(1)}% spread) · neckline ₹${neckline}`,
              breakoutPrice: neckline,
              stopLoss,
              targetPrice,
              rrRatio: computeRr(neckline, targetPrice, stopLoss, 'BULLISH'),
              distanceToBreakoutPct,
              durationBars: bars.length - 1 - l1.index,
              lines: [
                {
                  label: 'Triple Neckline',
                  kind: 'NECKLINE',
                  points: [{ timestamp: l1.timestamp, price: neckline, barIndex: l1.index }, endNeckPt],
                },
                {
                  label: 'Triple Bottom Contour',
                  kind: 'CONTOUR',
                  points: [l1Pt, p1Pt, l2Pt, p2Pt, l3Pt, { timestamp: lastBar.timestamp, price: round2(cmp), barIndex: bars.length - 1 }],
                },
                {
                  label: 'Triple Support Floor',
                  kind: 'SUPPORT',
                  points: [l1Pt, l2Pt, l3Pt],
                },
              ],
              zones: [
                {
                  kind: 'POLYGON',
                  label: 'Triple Bottom Base',
                  points: [{ timestamp: l1.timestamp, price: neckline, barIndex: l1.index }, endNeckPt, l3Pt, l2Pt, l1Pt],
                },
              ],
              anchors: [
                { ...l1Pt, label: 'Low 1', role: 'TROUGH' },
                { ...p1Pt, label: 'N1', role: 'NECKLINE' },
                { ...l2Pt, label: 'Low 2', role: 'TROUGH' },
                { ...p2Pt, label: 'N2', role: 'NECKLINE' },
                { ...l3Pt, label: 'Low 3', role: 'TROUGH' },
              ],
              badgeAnchor: p1Pt,
            });
          }
        }
      }
    }
  }

  // Triple Top: 3 swing highs within 3.8% spread with 2 intervening troughs
  const highs = pivots.filter((p) => p.type === 'HIGH' && p.index >= bars.length - 140);
  if (highs.length >= 3) {
    const h1 = highs[highs.length - 3];
    const h2 = highs[highs.length - 2];
    const h3 = highs[highs.length - 1];
    if (h2.index - h1.index >= 6 && h3.index - h2.index >= 6) {
      const roof = Math.max(h1.price, h2.price, h3.price);
      const minHigh = Math.min(h1.price, h2.price, h3.price);
      const spreadPct = ((roof - minHigh) / roof) * 100;
      const t1 = pivots.find((p) => p.type === 'LOW' && p.index > h1.index && p.index < h2.index);
      const t2 = pivots.find((p) => p.type === 'LOW' && p.index > h2.index && p.index < h3.index);
      if (spreadPct <= 3.8 && t1 && t2) {
        const neckline = round2(Math.min(t1.price, t2.price));
        const depthPct = ((roof - neckline) / roof) * 100;
        if (depthPct >= 5 && depthPct <= 32 && cmp <= roof * 1.015) {
          const stopLoss = round2(roof * 1.01);
          const targetPrice = round2(Math.max(1, neckline - (roof - neckline)));
          const { status, distanceToBreakoutPct } = computeStatusAndDistance(
            cmp,
            neckline,
            'BEARISH',
            lastBar.volume,
            avgVol20
          );
          if (distanceToBreakoutPct <= 11) {
            const h1Pt: StructuralPatternPoint = { timestamp: h1.timestamp, price: round2(h1.price), barIndex: h1.index };
            const t1Pt: StructuralPatternPoint = { timestamp: t1.timestamp, price: round2(t1.price), barIndex: t1.index };
            const h2Pt: StructuralPatternPoint = { timestamp: h2.timestamp, price: round2(h2.price), barIndex: h2.index };
            const t2Pt: StructuralPatternPoint = { timestamp: t2.timestamp, price: round2(t2.price), barIndex: t2.index };
            const h3Pt: StructuralPatternPoint = { timestamp: h3.timestamp, price: round2(h3.price), barIndex: h3.index };
            const endNeckPt: StructuralPatternPoint = { timestamp: lastBar.timestamp, price: neckline, barIndex: bars.length - 1 };

            results.push({
              id: 'triple_top',
              patternType: 'TRIPLE_TOP',
              label: 'Triple Top',
              polarity: 'BEARISH',
              status,
              confidence: Math.round(clamp(64 + (spreadPct <= 2.0 ? 10 : 4) + (status !== 'FORMING' ? 12 : 0), 54, 92)),
              detail: `3 peaks capped near ₹${round2(roof)} (${spreadPct.toFixed(1)}% spread) · neckline ₹${neckline}`,
              breakoutPrice: neckline,
              stopLoss,
              targetPrice,
              rrRatio: computeRr(neckline, targetPrice, stopLoss, 'BEARISH'),
              distanceToBreakoutPct,
              durationBars: bars.length - 1 - h1.index,
              lines: [
                {
                  label: 'Triple Top Neckline',
                  kind: 'NECKLINE',
                  points: [{ timestamp: h1.timestamp, price: neckline, barIndex: h1.index }, endNeckPt],
                },
                {
                  label: 'Triple Top Contour',
                  kind: 'CONTOUR',
                  points: [h1Pt, t1Pt, h2Pt, t2Pt, h3Pt, { timestamp: lastBar.timestamp, price: round2(cmp), barIndex: bars.length - 1 }],
                },
                {
                  label: 'Triple Top Ceiling',
                  kind: 'RESISTANCE',
                  points: [h1Pt, h2Pt, h3Pt],
                },
              ],
              zones: [
                {
                  kind: 'POLYGON',
                  label: 'Triple Top Zone',
                  points: [h1Pt, h2Pt, h3Pt, endNeckPt, { timestamp: h1.timestamp, price: neckline, barIndex: h1.index }],
                },
              ],
              anchors: [
                { ...h1Pt, label: 'Peak 1', role: 'PEAK' },
                { ...t1Pt, label: 'N1', role: 'NECKLINE' },
                { ...h2Pt, label: 'Peak 2', role: 'PEAK' },
                { ...t2Pt, label: 'N2', role: 'NECKLINE' },
                { ...h3Pt, label: 'Peak 3', role: 'PEAK' },
              ],
              badgeAnchor: h2Pt,
            });
          }
        }
      }
    }
  }

  return results;
}

function detectRoundingBottom(
  bars: ChartOhlcvBar[],
  avgVol20: number
): StructuralChartPattern | null {
  if (bars.length < 50) return null;
  const winLen = Math.min(bars.length, 130);
  const startOffset = bars.length - winLen;
  const win = bars.slice(startOffset);

  const leftEnd = Math.floor(winLen * 0.28);
  let leftRimIdx = 0;
  for (let i = 1; i < leftEnd; i++) {
    if (win[i].high > win[leftRimIdx].high) leftRimIdx = i;
  }
  const leftRim = win[leftRimIdx].high;

  const midStart = Math.max(leftRimIdx + 8, Math.floor(winLen * 0.28));
  const midEnd = Math.floor(winLen * 0.76);
  if (midEnd - midStart < 10) return null;

  let bottomIdx = midStart;
  for (let i = midStart + 1; i < midEnd; i++) {
    if (win[i].low < win[bottomIdx].low) bottomIdx = i;
  }
  const bottom = win[bottomIdx].low;
  const depthPct = ((leftRim - bottom) / leftRim) * 100;
  if (depthPct < 11 || depthPct > 42) return null;

  // Right rim: recovering near or above rim in the final 22% without a deep handle drop
  const rightSearchStart = Math.max(bottomIdx + 8, Math.floor(winLen * 0.78));
  let rightRimIdx = rightSearchStart;
  for (let i = rightSearchStart + 1; i < winLen; i++) {
    if (win[i].high > win[rightRimIdx].high) rightRimIdx = i;
  }
  const rightRim = win[rightRimIdx].high;
  // Clean saucer: recovery reaches at least 91% of left rim and finishes near the right edge
  if (rightRim < leftRim * 0.91 || rightRim > leftRim * 1.12) return null;
  if (winLen - 1 - rightRimIdx > 5) return null;

  // Ensure smooth bowl: middle quartiles stay meaningfully below rim line
  const q2Avg =
    win.slice(midStart, midEnd).reduce((s, b) => s + b.close, 0) /
    Math.max(1, midEnd - midStart);
  if (q2Avg > leftRim - (leftRim - bottom) * 0.35) return null;

  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;
  const breakoutPrice = round2(Math.max(leftRim, rightRim));
  const tailSwingLow = Math.min(...win.slice(-12).map((b) => b.low));
  const stopLoss = round2(Math.min(breakoutPrice * 0.96, tailSwingLow * 0.985));
  const targetPrice = round2(breakoutPrice + (breakoutPrice - bottom) * 0.85);
  const { status, distanceToBreakoutPct } = computeStatusAndDistance(
    cmp,
    breakoutPrice,
    'BULLISH',
    lastBar.volume,
    avgVol20
  );
  if (distanceToBreakoutPct > 9) return null;

  const arcSpan = Math.max(6, rightRimIdx - leftRimIdx);
  const arcSteps = Math.min(11, Math.max(7, Math.floor(arcSpan / 4)));
  const saucerArc: StructuralPatternPoint[] = [];
  for (let s = 0; s <= arcSteps; s++) {
    const frac = s / arcSteps;
    const localIdx = Math.round(leftRimIdx + frac * arcSpan);
    if (s === 0) {
      saucerArc.push({ timestamp: win[leftRimIdx].timestamp, price: round2(leftRim), barIndex: startOffset + leftRimIdx });
    } else if (s === arcSteps) {
      saucerArc.push({ timestamp: win[rightRimIdx].timestamp, price: round2(rightRim), barIndex: startOffset + rightRimIdx });
    } else {
      const wStart = Math.max(leftRimIdx, localIdx - 2);
      const wEnd = Math.min(rightRimIdx, localIdx + 2);
      let minVal = win[localIdx].low;
      for (let k = wStart; k <= wEnd; k++) {
        if (win[k].low < minVal) minVal = win[k].low;
      }
      if (Math.abs(localIdx - bottomIdx) <= Math.ceil(arcSpan / arcSteps / 2)) {
        minVal = Math.min(minVal, bottom);
      }
      saucerArc.push({
        timestamp: win[localIdx].timestamp,
        price: round2(Math.min(breakoutPrice, Math.max(bottom, minVal))),
        barIndex: startOffset + localIdx,
      });
    }
  }
  const saucerUpper = saucerArc.map((pt) => ({ ...pt, price: breakoutPrice }));
  const rimDiffPct = (Math.abs(rightRim - leftRim) / leftRim) * 100;
  const confidence = Math.round(
    clamp(63 + (rimDiffPct <= 3.5 ? 11 : 5) + (status !== 'FORMING' ? 12 : 0), 54, 93)
  );
  const midIdx = Math.floor((leftRimIdx + rightRimIdx) / 2);

  return {
    id: 'rounding_bottom',
    patternType: 'ROUNDING_BOTTOM',
    label: 'Rounding Bottom',
    polarity: 'BULLISH',
    status,
    confidence,
    detail: `Smooth saucer base (-${depthPct.toFixed(1)}%) turning up into ₹${breakoutPrice} rim`,
    breakoutPrice,
    stopLoss,
    targetPrice,
    rrRatio: computeRr(breakoutPrice, targetPrice, stopLoss, 'BULLISH'),
    distanceToBreakoutPct,
    durationBars: winLen - 1 - leftRimIdx,
    lines: [
      {
        label: 'Saucer Neckline',
        kind: 'RESISTANCE',
        points: [
          { timestamp: win[leftRimIdx].timestamp, price: breakoutPrice, barIndex: startOffset + leftRimIdx },
          { timestamp: lastBar.timestamp, price: breakoutPrice, barIndex: bars.length - 1 },
        ],
      },
      {
        label: 'Saucer Arc',
        kind: 'CONTOUR',
        smooth: true,
        points: saucerArc,
      },
    ],
    zones: [
      {
        kind: 'BAND',
        label: 'Rounding Saucer Bowl',
        upper: saucerUpper,
        lower: saucerArc,
      },
    ],
    anchors: [
      { timestamp: win[leftRimIdx].timestamp, price: round2(leftRim), barIndex: startOffset + leftRimIdx, label: 'L-Rim', role: 'PEAK' },
      { timestamp: win[bottomIdx].timestamp, price: round2(bottom), barIndex: startOffset + bottomIdx, label: `Saucer -${depthPct.toFixed(1)}%`, role: 'TROUGH' },
      { timestamp: win[rightRimIdx].timestamp, price: round2(rightRim), barIndex: startOffset + rightRimIdx, label: 'R-Rim', role: 'PEAK' },
    ],
    badgeAnchor: {
      timestamp: win[midIdx].timestamp,
      price: breakoutPrice,
      barIndex: startOffset + midIdx,
    },
  };
}

function detectAscendingChannel(
  bars: ChartOhlcvBar[],
  pivots: SwingPivot[],
  avgVol20: number
): StructuralChartPattern | null {
  const recent = pivots.filter((p) => p.index >= bars.length - 105);
  const highs = recent.filter((p) => p.type === 'HIGH');
  const lows = recent.filter((p) => p.type === 'LOW');
  if (highs.length < 2 || lows.length < 2) return null;

  const h1 = highs[highs.length - 2];
  const h2 = highs[highs.length - 1];
  const l1 = lows[lows.length - 2];
  const l2 = lows[lows.length - 1];
  if (h2.index - h1.index < 8 || l2.index - l1.index < 8) return null;

  const upperSlopePct = ((h2.price - h1.price) / h1.price) * 100;
  const lowerSlopePct = ((l2.price - l1.price) / l1.price) * 100;
  if (upperSlopePct < 3.5 || lowerSlopePct < 3.5) return null;

  // Slopes must be roughly parallel (avoid colliding with Rising Wedge)
  const slopeRatio = Math.min(upperSlopePct, lowerSlopePct) / Math.max(upperSlopePct, lowerSlopePct);
  if (slopeRatio < 0.58) return null;

  const startGap = h1.price - l1.price;
  const endGap = h2.price - l2.price;
  if (startGap <= 0 || endGap <= 0) return null;
  const gapRatio = endGap / startGap;
  if (gapRatio < 0.72 || gapRatio > 1.35) return null;

  const lastBar = bars[bars.length - 1];
  const cmp = lastBar.close;
  if (cmp < l2.price * 0.98) return null;

  const resistance = round2(h2.price);
  const stopLoss = round2(l2.price * 0.985);
  const targetPrice = round2(resistance + (h2.price - l2.price) * 0.9);
  const { status, distanceToBreakoutPct } = computeStatusAndDistance(
    cmp,
    resistance,
    'BULLISH',
    lastBar.volume,
    avgVol20
  );
  if (distanceToBreakoutPct > 11) return null;

  const hi1: StructuralPatternPoint = { timestamp: h1.timestamp, price: round2(h1.price), barIndex: h1.index };
  const hi2: StructuralPatternPoint = { timestamp: h2.timestamp, price: round2(h2.price), barIndex: h2.index };
  const lo1: StructuralPatternPoint = { timestamp: l1.timestamp, price: round2(l1.price), barIndex: l1.index };
  const lo2: StructuralPatternPoint = { timestamp: l2.timestamp, price: round2(l2.price), barIndex: l2.index };
  const contour = recent
    .filter((p) => p.index >= Math.min(h1.index, l1.index) && p.index <= Math.max(h2.index, l2.index))
    .map((p) => ({
      timestamp: p.timestamp,
      price: round2(p.price),
      barIndex: p.index,
    }));

  const confidence = Math.round(
    clamp(63 + (slopeRatio >= 0.8 ? 10 : 5) + (status !== 'FORMING' ? 12 : 0), 54, 91)
  );

  return {
    id: 'asc_channel',
    patternType: 'ASC_CHANNEL',
    label: 'Ascending Channel',
    polarity: 'BULLISH',
    status,
    confidence,
    detail: `Parallel uptrend channel (+${upperSlopePct.toFixed(1)}% / +${lowerSlopePct.toFixed(1)}%) · upper rail ₹${resistance}`,
    breakoutPrice: resistance,
    stopLoss,
    targetPrice,
    rrRatio: computeRr(resistance, targetPrice, stopLoss, 'BULLISH'),
    distanceToBreakoutPct,
    durationBars: bars.length - 1 - Math.min(h1.index, l1.index),
    lines: [
      { label: 'Channel Resistance', kind: 'RESISTANCE', points: [hi1, hi2] },
      { label: 'Channel Support', kind: 'SUPPORT', points: [lo1, lo2] },
      ...(contour.length >= 3 ? [{ label: 'Channel Swings', kind: 'CONTOUR' as const, points: contour }] : []),
    ],
    zones: [
      {
        kind: 'POLYGON',
        label: 'Ascending Trend Channel',
        points: [hi1, hi2, lo2, lo1],
      },
    ],
    anchors: [
      { ...hi1, label: 'HH1', role: 'PEAK' },
      { ...hi2, label: 'HH2', role: 'PEAK' },
      { ...lo1, label: 'HL1', role: 'TROUGH' },
      { ...lo2, label: 'HL2', role: 'TROUGH' },
    ],
    badgeAnchor: hi2,
  };
}

function enrichPatternTiming(
  pat: StructuralChartPattern,
  bars: ChartOhlcvBar[]
): StructuralChartPattern {
  const n = bars.length;
  if (n === 0) return pat;
  const lastIdx = n - 1;
  const latestTs = bars[lastIdx].timestamp;

  const allIndices: number[] = [];
  const pushIdx = (idx?: number) => {
    if (typeof idx === 'number' && Number.isFinite(idx)) {
      allIndices.push(clamp(Math.round(idx), 0, lastIdx));
    }
  };

  for (const line of pat.lines) {
    for (const pt of line.points) pushIdx(pt.barIndex);
  }
  for (const zone of pat.zones ?? []) {
    if (zone.kind === 'RECT') {
      pushIdx(zone.start.barIndex);
      pushIdx(zone.end.barIndex);
    } else if (zone.kind === 'BAND') {
      for (const pt of zone.upper) pushIdx(pt.barIndex);
      for (const pt of zone.lower) pushIdx(pt.barIndex);
    } else if (zone.kind === 'POLYGON') {
      for (const pt of zone.points) pushIdx(pt.barIndex);
    }
  }
  const structuralAnchorIndices: number[] = [];
  for (const a of pat.anchors ?? []) {
    pushIdx(a.barIndex);
    if (a.role !== 'PIVOT' && typeof a.barIndex === 'number' && Number.isFinite(a.barIndex)) {
      structuralAnchorIndices.push(clamp(Math.round(a.barIndex), 0, lastIdx));
    }
  }

  const startIdx =
    allIndices.length > 0
      ? Math.min(...allIndices)
      : Math.max(0, lastIdx - Math.max(1, pat.durationBars));
  const anchorEndIdx =
    structuralAnchorIndices.length > 0
      ? Math.max(...structuralAnchorIndices)
      : Math.max(startIdx, lastIdx);

  let formedIdx = pat.patternType === 'FLAT_BASE' ? lastIdx : anchorEndIdx;
  if (pat.status === 'BREAKOUT') {
    const scanStart =
      pat.patternType === 'FLAT_BASE'
        ? Math.min(lastIdx, startIdx + 1)
        : Math.min(lastIdx, Math.max(startIdx + 1, anchorEndIdx));
    let breakoutIdx = lastIdx;
    for (let k = scanStart; k <= lastIdx; k++) {
      const hit =
        pat.polarity === 'BEARISH'
          ? bars[k].close <= pat.breakoutPrice * 1.001
          : bars[k].close >= pat.breakoutPrice * 0.999;
      if (hit) {
        breakoutIdx = k;
        break;
      }
    }
    formedIdx = breakoutIdx;
  }

  const startedAtTs = bars[startIdx].timestamp;
  const formedAtTs = bars[formedIdx].timestamp;
  const formedBarsAgo = Math.max(0, lastIdx - formedIdx);
  const formedDaysAgo = Math.max(0, Math.round((latestTs - formedAtTs) / 86_400_000));

  return {
    ...pat,
    startedAtTs,
    formedAtTs,
    formedBarsAgo,
    formedDaysAgo,
  };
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
    detectRoundingBottom(bars, avgVol20),
    detectDoubleBottom(bars, pivots, avgVol20),
    detectDoubleTop(bars, pivots, avgVol20),
    ...detectTriplePatterns(bars, pivots, avgVol20),
    detectTriangles(bars, pivots, avgVol20),
    detectWedges(bars, pivots, avgVol20),
    detectBullFlag(bars, avgVol20),
    detectBullPennant(bars, avgVol20),
    detectBearFlag(bars, avgVol20),
    detectAscendingChannel(bars, pivots, avgVol20),
    detectHeadAndShoulders(bars, pivots, avgVol20),
    detectFlatBase(bars, avgVol20),
  ]
    .filter((p): p is StructuralChartPattern => p !== null)
    .map((p) => enrichPatternTiming(p, bars));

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
    startedAtTs: p.startedAtTs,
    formedAtTs: p.formedAtTs,
    formedBarsAgo: p.formedBarsAgo,
    formedDaysAgo: p.formedDaysAgo,
  }));
}
