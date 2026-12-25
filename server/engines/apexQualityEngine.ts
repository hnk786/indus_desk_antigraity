/**
 * Empirical Apex A++ Quality Scoring & Chronological First-Hit Engine (VectorEdge)
 *
 * Derived from mining 1,488 real 15m option bar paths (SL-checked-before-T1)
 * and 3,927 ORB option trades (22-day IS vs OOS). Zero lookahead.
 */
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';

export type ApexQualityGrade = 'A++' | 'A+' | 'A' | 'B' | 'AVOID';

export interface ApexQualityInput {
  timeframe: string;
  side: 'LONG' | 'SHORT';
  stars: number;
  convictionTier: string;
  altronConfluence: boolean;
  rrgQuadrant?: string | null;
  entryTimeIst?: string | null;
  liveBreadthPct?: number | null; // % F&O stocks > prior-day close at entry slot (0..100)
  rvol?: number | null; // Same-slot relative volume vs prior days
  vrpPct?: number | null; // Buyer IV - HV20 (lower/fair = cheaper option)
}

export interface ApexQualityResult {
  grade: ApexQualityGrade;
  score: number; // 0..100
  regimeAligned: boolean | null;
  rrgAligned: boolean;
  recommendedSlPct: number;
  passedGates: string[];
  failedGates: string[];
}

function parseMinutesIst(hhmm?: string | null): number | null {
  if (!hhmm) return null;
  const m = String(hhmm).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const mn = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(mn) || h < 0 || h > 23 || mn < 0 || mn > 59) return null;
  return h * 60 + mn;
}

export function isRrgAlignedForSide(side: 'LONG' | 'SHORT', rrgQuadrant?: string | null): boolean {
  const q = String(rrgQuadrant ?? '').toUpperCase();
  if (side === 'LONG') return q === 'LEADING' || q === 'IMPROVING';
  return q === 'LAGGING' || q === 'WEAKENING';
}

export function evaluateRegimeAlignment(
  side: 'LONG' | 'SHORT',
  liveBreadthPct?: number | null
): boolean | null {
  if (liveBreadthPct === null || liveBreadthPct === undefined || !Number.isFinite(liveBreadthPct)) {
    return null;
  }
  if (side === 'LONG') return liveBreadthPct >= 50;
  return liveBreadthPct <= 50;
}

/**
 * Computes transparent 0..100 Apex A++ readiness score + explicit pass/fail gates.
 */
export function computeApexQualityScore(input: ApexQualityInput): ApexQualityResult {
  const mins = parseMinutesIst(input.entryTimeIst);
  const rrgAligned = isRrgAlignedForSide(input.side, input.rrgQuadrant);
  const regimeAligned = evaluateRegimeAlignment(input.side, input.liveBreadthPct);
  const strongCounterRegime =
    input.liveBreadthPct !== null &&
    input.liveBreadthPct !== undefined &&
    Number.isFinite(input.liveBreadthPct) &&
    ((input.side === 'LONG' && input.liveBreadthPct < 40) ||
      (input.side === 'SHORT' && input.liveBreadthPct > 60));

  const passedGates: string[] = [];
  const failedGates: string[] = [];
  let score = 20;

  // 1) Session Window (Morning Prime < 10:30 = best; < 12:00 = strong; 13:30+ = avoid)
  const isIntraday = input.timeframe === '15m' || input.timeframe === '5m' || input.timeframe === '3m';
  if (!isIntraday) {
    score += 12;
    passedGates.push(`Swing/Pos TF (${input.timeframe.toUpperCase()})`);
  } else if (mins !== null && mins < 630) {
    score += 25;
    passedGates.push('Morning Prime (<10:30 IST)');
  } else if (mins !== null && mins < 720) {
    score += 15;
    passedGates.push('Early Session (<12:00 IST)');
  } else if (mins !== null && mins < 810) {
    score += 4;
    failedGates.push('Midday Window (12:00–13:29 IST)');
  } else {
    score -= 20;
    failedGates.push('Late Session (13:30+ IST)');
  }

  // 2) Live Intraday Market Regime Alignment (largest empirical spread: +34%)
  if (regimeAligned === true) {
    score += 20;
    passedGates.push(`Regime Aligned (${input.liveBreadthPct!.toFixed(0)}% green)`);
  } else if (strongCounterRegime) {
    score -= 30;
    failedGates.push(`Strong Counter-Regime (${input.liveBreadthPct!.toFixed(0)}% green)`);
  } else if (regimeAligned === false) {
    score -= 10;
    failedGates.push(`Against Tape (${input.liveBreadthPct!.toFixed(0)}% green)`);
  }

  // 3) Same-Slot Relative Volume (proven #1 IS+OOS lift: +17.2% OOS on ORB)
  if (typeof input.rvol === 'number' && Number.isFinite(input.rvol)) {
    if (input.rvol >= 2.0) {
      score += 20;
      passedGates.push(`Surge RVOL ${input.rvol.toFixed(1)}× (≥2.0×)`);
    } else if (input.rvol >= 1.5) {
      score += 12;
      passedGates.push(`High RVOL ${input.rvol.toFixed(1)}× (≥1.5×)`);
    } else {
      failedGates.push(`Low RVOL ${input.rvol.toFixed(1)}× (<1.5×)`);
    }
  }

  // 4) Dual-Engine ORB Confluence
  if (input.altronConfluence) {
    score += 15;
    passedGates.push('ORB ✓ Confluence');
  } else {
    failedGates.push('No ORB ✓ match');
  }

  // 5) Sector RRG Tailwind
  if (rrgAligned) {
    score += 10;
    passedGates.push(`RRG Tailwind (${input.rrgQuadrant ?? 'OK'})`);
  } else {
    failedGates.push(`RRG Neutral/Against (${input.rrgQuadrant ?? '—'})`);
  }

  // 6) Buyer VRP Fairness (avoid overpaying for bloated IV)
  if (typeof input.vrpPct === 'number' && Number.isFinite(input.vrpPct)) {
    if (input.vrpPct < 5) {
      score += 10;
      passedGates.push(`Fair/Cheap IV (VRP ${input.vrpPct > 0 ? '+' : ''}${input.vrpPct.toFixed(1)}%)`);
    } else if (input.vrpPct >= 12) {
      score -= 10;
      failedGates.push(`Overpriced IV (VRP +${input.vrpPct.toFixed(1)}%)`);
    }
  }

  // Conflict tier penalty
  const isConflict = String(input.convictionTier).toUpperCase() === 'CONFLICT';
  if (isConflict) {
    score -= 25;
    failedGates.push('Counter-Trend CONFLICT tier');
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  const isMorningOk = !isIntraday || (mins !== null && mins < 720);
  const isApexTier = String(input.convictionTier).toUpperCase() === 'DOUBLE_ALIGNED_PLUS';
  const hasVolumeOrApex =
    (typeof input.rvol === 'number' && input.rvol >= 1.5) || isApexTier;
  const vrpOk = input.vrpPct === null || input.vrpPct === undefined || input.vrpPct < 12;

  let grade: ApexQualityGrade;
  if (isConflict || strongCounterRegime || finalScore < 40) {
    grade = 'AVOID';
  } else if (
    isMorningOk &&
    regimeAligned === true &&
    input.altronConfluence &&
    input.stars >= 6 &&
    hasVolumeOrApex &&
    vrpOk &&
    finalScore >= 75
  ) {
    grade = 'A++';
  } else if (isMorningOk && regimeAligned !== false && finalScore >= 62) {
    grade = 'A+';
  } else if (finalScore >= 52) {
    grade = 'A';
  } else {
    grade = 'B';
  }

  const recommendedSlPct =
    !isIntraday ? (input.timeframe === '1h' ? 18 : input.timeframe === '1d' ? 25 : 30) :
    grade === 'A++' ? 20 : grade === 'A+' ? 18 : 12;

  return {
    grade,
    score: finalScore,
    regimeAligned,
    rrgAligned,
    recommendedSlPct,
    passedGates,
    failedGates,
  };
}

export interface ChronoBarInput {
  timestamp?: number;
  time?: number;
  high: number;
  low: number;
  close: number;
}

export interface ChronoFirstHitResult {
  t1First: boolean;
  slFirst: boolean;
  touch10: boolean;
  realizedNetPct: number;
  win: boolean;
}

/**
 * Conservative chronological intrabar evaluator: checks SL BEFORE T1 on each candle
 * strictly after entryTsMs on the same trading date. Zero lookahead.
 */
export function evaluateChronologicalFirstHit(params: {
  bars: ChronoBarInput[];
  entryTsMs: number;
  entryPx: number;
  slPct: number;
  targets?: [number, number, number];
  split?: [number, number, number];
  costPct?: number;
}): ChronoFirstHitResult | null {
  const {
    bars,
    entryTsMs,
    entryPx,
    slPct,
    targets = [10, 20, 30],
    split = [1 / 3, 1 / 3, 1 / 3],
    costPct = 0.5,
  } = params;
  if (!(entryPx > 0) || !Array.isArray(bars) || bars.length === 0) return null;

  const entryDate = new Date(entryTsMs + IST_OFFSET_MS).toISOString().slice(0, 10);
  let activeSl = -Math.abs(slPct);
  let t1 = false;
  let t2 = false;
  let t3 = false;
  let touch10 = false;
  let lastClose = entryPx;
  let found = false;

  for (const b of bars) {
    const rawTs = Number(b.timestamp ?? b.time ?? 0);
    const ms = rawTs > 0 && rawTs < 1e12 ? rawTs * 1000 : rawTs;
    if (!(ms > entryTsMs) || !(b.high > 0) || !(b.low > 0)) continue;
    const d = new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
    if (d !== entryDate) break;
    found = true;
    lastClose = b.close > 0 ? b.close : lastClose;
    if (b.high >= entryPx * (1 + targets[0] / 100)) touch10 = true;

    const slPx = entryPx * (1 + activeSl / 100);
    if (b.low <= slPx) {
      let ret = 0;
      if (!t1) ret = -Math.abs(slPct);
      else if (!t2) ret = targets[0] * split[0];
      else ret = targets[0] * split[0] + targets[1] * split[1] + targets[0] * split[2];
      return {
        t1First: t1,
        slFirst: !t1,
        touch10,
        realizedNetPct: Number((ret - costPct).toFixed(2)),
        win: t1,
      };
    }

    if (!t1 && b.high >= entryPx * (1 + targets[0] / 100)) {
      t1 = true;
      activeSl = 0;
    }
    if (!t2 && b.high >= entryPx * (1 + targets[1] / 100)) {
      t2 = true;
      activeSl = targets[0];
    }
    if (!t3 && b.high >= entryPx * (1 + targets[2] / 100)) {
      t3 = true;
      const ret = targets[0] * split[0] + targets[1] * split[1] + targets[2] * split[2];
      return {
        t1First: true,
        slFirst: false,
        touch10: true,
        realizedNetPct: Number((ret - costPct).toFixed(2)),
        win: true,
      };
    }
  }

  if (!found) return null;
  const curPct = ((lastClose - entryPx) / entryPx) * 100;
  let ret = curPct;
  if (t2) ret = targets[0] * split[0] + targets[1] * split[1] + curPct * split[2];
  else if (t1) ret = targets[0] * split[0] + curPct * (split[1] + split[2]);
  return {
    t1First: t1,
    slFirst: false,
    touch10,
    realizedNetPct: Number((ret - costPct).toFixed(2)),
    win: t1,
  };
}
