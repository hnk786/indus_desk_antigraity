/**
 * Empirical Apex A++ Quality Scoring & Chronological First-Hit Engine (VectorEdge)
 *
 * Derived from mining 1,488 real 15m option bar paths (SL-checked-before-T1)
 * and 3,927 ORB option trades (22-day IS vs OOS). Zero lookahead.
 */
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';
import {
  getQualityTrackForTimeframe,
  type ApexQualityTrack,
} from '../../shared/quantTargetPresets.ts';

export type ApexQualityGrade = 'A++' | 'A+' | 'A' | 'B' | 'AVOID';
export type WeinsteinStageCode = 'STAGE_1' | 'STAGE_1B' | 'STAGE_2' | 'STAGE_3' | 'STAGE_4';
export type CrownJewelMode = 'BALANCED' | 'ULTRA_STRICT';
export type { ApexQualityTrack };

export interface CrownJewelInput {
  grade: ApexQualityGrade;
  side: 'LONG' | 'SHORT';
  orbConfluence: boolean;
  isFutures?: boolean;
  vrpPct?: number | null;
  rvol?: number | null;
  extFromEma20Atr?: number | null;
  stage?: WeinsteinStageCode | null;
  intraOiBuildup?: string | null;
  intraOiChg3bPct?: number | null;
  prior3dOiChgPct?: number | null;
}

export interface CrownJewelResult {
  isCrownJewel: boolean;
  isCrownJewelUltra: boolean;
  crownJewelReasons: string[];
  crownJewelMissing: string[];
  crownJewelUltraReasons: string[];
  crownJewelUltraMissing: string[];
}

export function isOpposingStage(side: 'LONG' | 'SHORT', stage?: WeinsteinStageCode | null): boolean {
  if (!stage) return false;
  return (side === 'LONG' && stage === 'STAGE_4') || (side === 'SHORT' && stage === 'STAGE_2');
}

export function isStageAlignedForSide(side: 'LONG' | 'SHORT', stage?: WeinsteinStageCode | null): boolean {
  if (!stage) return false;
  return side === 'LONG'
    ? stage === 'STAGE_2' || stage === 'STAGE_1B'
    : stage === 'STAGE_4' || stage === 'STAGE_3';
}

export function isOpposingOiBuildup(side: 'LONG' | 'SHORT', buildupTag?: string | null): boolean {
  const oi = String(buildupTag ?? '').toUpperCase();
  if (!oi || oi === 'NEUTRAL') return false;
  return (side === 'LONG' && oi === 'SHORT_BUILDUP') || (side === 'SHORT' && oi === 'LONG_BUILDUP');
}

/**
 * Pure zero-lookahead A+++ ("Crown Jewel") super-tier evaluator.
 * Additive overlay: never modifies existing v1/v2 ApexQualityGrade values.
 */
export function evaluateCrownJewel(input: CrownJewelInput): CrownJewelResult {
  const baseGradeOk = input.grade === 'A++' || input.grade === 'A+';
  const noClimax = input.rvol === null || input.rvol === undefined || !Number.isFinite(input.rvol) || input.rvol < 3.5;
  const notChase =
    input.extFromEma20Atr === null ||
    input.extFromEma20Atr === undefined ||
    !Number.isFinite(input.extFromEma20Atr) ||
    input.extFromEma20Atr < 2;
  const cheapVrp =
    typeof input.vrpPct === 'number' && Number.isFinite(input.vrpPct) && input.vrpPct < 0;
  const notOppOi = !isOpposingOiBuildup(input.side, input.intraOiBuildup);
  const notOppStage = !isOpposingStage(input.side, input.stage);
  const stgAligned = isStageAlignedForSide(input.side, input.stage);
  const notCrowded3d =
    input.prior3dOiChgPct === null ||
    input.prior3dOiChgPct === undefined ||
    !Number.isFinite(input.prior3dOiChgPct) ||
    input.prior3dOiChgPct <= 2;
  const squeeze3b =
    typeof input.intraOiChg3bPct === 'number' &&
    Number.isFinite(input.intraOiChg3bPct) &&
    input.intraOiChg3bPct <= -1.0;

  const pushCheck = (ok: boolean, passLabel: string, failLabel: string, pass: string[], fail: string[]) => {
    if (ok) pass.push(passLabel);
    else fail.push(failLabel);
  };

  const bPass: string[] = [];
  const bFail: string[] = [];
  const uPass: string[] = [];
  const uFail: string[] = [];

  pushCheck(baseGradeOk, `Grade ${input.grade}`, `Grade ${input.grade} (<A+)`, bPass, bFail);
  pushCheck(input.orbConfluence, 'ORB ✓', 'Missing ORB ✓', bPass, bFail);
  pushCheck(noClimax, 'No Climax (<3.5×)', `Climax Vol (${input.rvol?.toFixed(1)}×)`, bPass, bFail);

  pushCheck(baseGradeOk, `Grade ${input.grade}`, `Grade ${input.grade} (<A+)`, uPass, uFail);
  pushCheck(input.orbConfluence, 'ORB ✓', 'Missing ORB ✓', uPass, uFail);
  pushCheck(noClimax, 'No Climax (<3.5×)', `Climax Vol (${input.rvol?.toFixed(1)}×)`, uPass, uFail);

  if (input.isFutures) {
    // Futures BALANCED: AP+ + ORB✓ + Not-Opp Stage + Prior-3d OI ≤ +2%
    pushCheck(notOppStage, `Stage OK (${input.stage ?? 'N/A'})`, `Opposing Stage (${input.stage})`, bPass, bFail);
    pushCheck(
      notCrowded3d,
      input.prior3dOiChgPct != null ? `3d OI ${input.prior3dOiChgPct > 0 ? '+' : ''}${input.prior3dOiChgPct.toFixed(1)}%` : '3d OI N/A',
      `Crowded 3d OI (+${input.prior3dOiChgPct?.toFixed(1)}%)`,
      bPass,
      bFail
    );
    // Futures ULTRA_STRICT (4/4 Squeeze): AP+ + ORB✓ + Stage-Aligned + 3-bar OI ≤ -1.0%
    pushCheck(stgAligned, `Stage Aligned (${input.stage})`, `Stage Not Aligned (${input.stage ?? 'N/A'})`, uPass, uFail);
    pushCheck(
      squeeze3b,
      `3b OI Squeeze (${input.intraOiChg3bPct?.toFixed(2)}%)`,
      input.intraOiChg3bPct != null ? `No 3b Squeeze (${input.intraOiChg3bPct.toFixed(2)}%)` : '3b OI N/A',
      uPass,
      uFail
    );
  } else {
    // Options BALANCED (4/4): AP+ + ORB✓ + VRP<0% + <2 ATR + Not-Opp Intra OI
    pushCheck(
      cheapVrp,
      `Cheap IV (VRP ${input.vrpPct?.toFixed(1)}%)`,
      input.vrpPct != null ? `VRP ${input.vrpPct >= 0 ? '+' : ''}${input.vrpPct.toFixed(1)}% (need <0%)` : 'VRP N/A',
      bPass,
      bFail
    );
    pushCheck(
      notChase,
      input.extFromEma20Atr != null ? `Ext ${input.extFromEma20Atr.toFixed(1)} ATR` : 'Ext N/A',
      `Overextended (${input.extFromEma20Atr?.toFixed(1)} ATR ≥ 2.0)`,
      bPass,
      bFail
    );
    pushCheck(notOppOi, 'No Opp Intra OI', `Opp Intra OI (${input.intraOiBuildup})`, bPass, bFail);

    // Options ULTRA_STRICT (4/4, half cap): AP+ + ORB✓ + VRP<0% + Not-Opp Stage + Not-Opp Intra OI + Prior-3d OI ≤ +2%
    pushCheck(
      cheapVrp,
      `Cheap IV (VRP ${input.vrpPct?.toFixed(1)}%)`,
      input.vrpPct != null ? `VRP ${input.vrpPct >= 0 ? '+' : ''}${input.vrpPct.toFixed(1)}% (need <0%)` : 'VRP N/A',
      uPass,
      uFail
    );
    pushCheck(notOppStage, `Stage OK (${input.stage ?? 'N/A'})`, `Opposing Stage (${input.stage})`, uPass, uFail);
    pushCheck(notOppOi, 'No Opp Intra OI', `Opp Intra OI (${input.intraOiBuildup})`, uPass, uFail);
    pushCheck(
      notCrowded3d,
      input.prior3dOiChgPct != null ? `3d OI ${input.prior3dOiChgPct > 0 ? '+' : ''}${input.prior3dOiChgPct.toFixed(1)}%` : '3d OI N/A',
      `Crowded 3d OI (+${input.prior3dOiChgPct?.toFixed(1)}%)`,
      uPass,
      uFail
    );
  }

  return {
    isCrownJewel: bFail.length === 0,
    isCrownJewelUltra: uFail.length === 0,
    crownJewelReasons: bPass,
    crownJewelMissing: bFail,
    crownJewelUltraReasons: uPass,
    crownJewelUltraMissing: uFail,
  };
}

export interface ApexQualityInput {
  timeframe: string;
  side: 'LONG' | 'SHORT';
  stars: number;
  convictionTier: string;
  altronConfluence: boolean;
  rrgQuadrant?: string | null;
  entryTimeIst?: string | null;
  liveBreadthPct?: number | null; // % F&O stocks > prior-day close at entry slot (0..100)
  dailyBreadthPct?: number | null; // % F&O stocks > 1d EMA20 on/at entry date (0..100) — SWING/POSITIONAL
  rvol?: number | null; // Same-slot relative volume vs prior days (INTRADAY)
  tfRvol?: number | null; // Same-timeframe 20-bar volume ratio (SWING/POSITIONAL)
  dte?: number | null; // Days to option expiry at entry
  vrpPct?: number | null; // Buyer IV - HV20 (lower/fair = cheaper option)
  /** When true (Futures Mode), bypasses options-only theta DTE & VRP penalties with neutral baseline points. */
  isFutures?: boolean;
  /** 'v1' (default, unchanged baseline) or 'v2' (climax RVOL guard, tighter VRP<8%, Futures tight-basis & OI scoring). */
  rubricVersion?: 'v1' | 'v2';
  /** Futures entry basis % ((fut - spot) / spot * 100); scored in v2 when isFutures=true. */
  basisPct?: number | null;
  /** Futures entry OI buildup tag (LONG_BUILDUP / SHORT_BUILDUP / LONG_UNWINDING / SHORT_COVERING); scored in v2. */
  oiBuildup?: string | null;
  /** Zero-lookahead prior-day Weinstein Stage (1/1B/2/3/4 from 150DMA). */
  stage?: WeinsteinStageCode | null;
  /** Zero-lookahead prior-day distance from 1d EMA20 in ATR units, signed in trade direction. */
  extFromEma20Atr?: number | null;
  /** Zero-lookahead prior-3d Futures OI change %. */
  prior3dOiChgPct?: number | null;
  /** Entry-bar NEAR Futures OI buildup tag (also passed for Options via futures_warehouse join). */
  intraOiBuildup?: string | null;
  /** Entry-bar NEAR Futures 3-bar OI change %. */
  intraOiChg3bPct?: number | null;
}

export interface ApexQualityResult {
  grade: ApexQualityGrade;
  track: ApexQualityTrack;
  orbRequired: boolean;
  score: number; // 0..100
  regimeAligned: boolean | null;
  rrgAligned: boolean;
  recommendedSlPct: number;
  passedGates: string[];
  failedGates: string[];
  isCrownJewel: boolean;
  isCrownJewelUltra: boolean;
  crownJewelReasons: string[];
  crownJewelMissing: string[];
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
 * Uses separate timeframe tracks:
 *  - INTRADAY (3m/5m/15m): proven empirical rubric (ORB ✓ is a hard A++ gate)
 *  - SWING (1h/4h): multi-day rubric (ORB is optional +8 bonus, never a gate)
 *  - POSITIONAL (1d/1w/1M): daily breadth + DTE runway + VRP (ORB is optional +5 bonus)
 */
export function computeApexQualityScore(input: ApexQualityInput): ApexQualityResult {
  const track = getQualityTrackForTimeframe(input.timeframe);
  const mins = parseMinutesIst(input.entryTimeIst);
  const rrgAligned = isRrgAlignedForSide(input.side, input.rrgQuadrant);
  const isConflict = String(input.convictionTier).toUpperCase() === 'CONFLICT';
  const isApexTier = String(input.convictionTier).toUpperCase() === 'DOUBLE_ALIGNED_PLUS';
  const isV2 = input.rubricVersion === 'v2';
  const vrpOk = input.vrpPct === null || input.vrpPct === undefined || input.vrpPct < (isV2 ? 8 : 12);

  const applyV2FuturesScore = (passedGates: string[], failedGates: string[]): number => {
    if (!isV2 || !input.isFutures) return 0;
    let delta = 0;
    if (typeof input.basisPct === 'number' && Number.isFinite(input.basisPct)) {
      if (input.basisPct >= -0.05 && input.basisPct <= 0.3) {
        delta += 10;
        passedGates.push(`Tight Carry Basis (${input.basisPct.toFixed(2)}%)`);
      } else if (input.basisPct > 0.7 || input.basisPct < -0.5) {
        delta -= 8;
        failedGates.push(`Stretched Basis (${input.basisPct.toFixed(2)}%)`);
      }
    }
    const oi = String(input.oiBuildup ?? '').toUpperCase();
    if (oi && oi !== 'NEUTRAL') {
      const aligned =
        input.side === 'LONG'
          ? oi === 'LONG_BUILDUP' || oi === 'SHORT_COVERING'
          : oi === 'SHORT_BUILDUP' || oi === 'LONG_UNWINDING';
      const opposing =
        input.side === 'LONG' ? oi === 'SHORT_BUILDUP' : oi === 'LONG_BUILDUP';
      if (aligned) {
        delta += 8;
        passedGates.push(`OI Aligned (${oi.replace('_', ' ')})`);
      } else if (opposing) {
        delta -= 10;
        failedGates.push(`OI Opposing (${oi.replace('_', ' ')})`);
      }
    }
    return delta;
  };

  // --- SWING (1h/4h) & POSITIONAL (1d/1w/1M): non-ORB rubrics ---
  if (track !== 'INTRADAY') {
    const isPos = track === 'POSITIONAL';
    const breadth =
      typeof input.dailyBreadthPct === 'number' && Number.isFinite(input.dailyBreadthPct)
        ? input.dailyBreadthPct
        : input.liveBreadthPct;
    const regimeAligned = evaluateRegimeAlignment(input.side, breadth);
    const strongCounterRegime =
      typeof breadth === 'number' &&
      Number.isFinite(breadth) &&
      ((input.side === 'LONG' && breadth < 40) || (input.side === 'SHORT' && breadth > 60));
    const volRatio =
      typeof input.tfRvol === 'number' && Number.isFinite(input.tfRvol) ? input.tfRvol : input.rvol;
    const dte = typeof input.dte === 'number' && Number.isFinite(input.dte) ? input.dte : null;

    const passedGates: string[] = [];
    const failedGates: string[] = [];
    let score = 20;

    // 1) DTE Runway (critical for multi-day option buyers; neutral for Futures which carry zero theta decay)
    if (input.isFutures) {
      score += isPos ? 10 : 4;
      passedGates.push('Futures (No Theta DTE Penalty)');
    } else if (dte !== null) {
      if (isPos) {
        if (dte >= 14) {
          score += 15;
          passedGates.push(`DTE Runway (${dte}d ≥ 14d)`);
        } else if (dte >= 7) {
          score += 6;
          passedGates.push(`Moderate DTE (${dte}d)`);
        } else {
          score -= 15;
          failedGates.push(`Short DTE (${dte}d < 7d theta risk)`);
        }
      } else {
        if (dte >= 7) {
          score += 4;
          passedGates.push(`Swing DTE (${dte}d ≥ 7d)`);
        } else if (dte < 5) {
          score -= 12;
          failedGates.push(`Short Swing DTE (${dte}d < 5d)`);
        }
      }
    }

    // 2) Swing / Daily Market Breadth
    if (regimeAligned === true) {
      score += 20;
      passedGates.push(
        `Swing Breadth Aligned (${breadth!.toFixed(0)}% ${input.dailyBreadthPct != null ? '> EMA20' : 'green'})`
      );
    } else if (strongCounterRegime) {
      score -= 25;
      failedGates.push(`Strong Counter-Regime (${breadth!.toFixed(0)}%)`);
    } else if (regimeAligned === false) {
      score -= 8;
      failedGates.push(`Against Swing Breadth (${breadth!.toFixed(0)}%)`);
    }

    // 3) Own-Timeframe Volume Conviction
    const isClimaxVol = isV2 && typeof volRatio === 'number' && Number.isFinite(volRatio) && volRatio >= 3.5;
    const volPass = typeof volRatio === 'number' && Number.isFinite(volRatio) && volRatio >= 1.3 && !isClimaxVol;
    if (typeof volRatio === 'number' && Number.isFinite(volRatio)) {
      if (isClimaxVol) {
        score -= 8;
        failedGates.push(`Climax Exhaustion Vol ${volRatio.toFixed(1)}× (≥3.5×)`);
      } else if (volRatio >= 1.8) {
        score += isPos ? 15 : 20;
        passedGates.push(`${input.timeframe.toUpperCase()} Surge Vol ${volRatio.toFixed(1)}×`);
      } else if (volRatio >= 1.3) {
        score += isPos ? 10 : 12;
        passedGates.push(`${input.timeframe.toUpperCase()} High Vol ${volRatio.toFixed(1)}×`);
      } else {
        failedGates.push(`Soft ${input.timeframe.toUpperCase()} Vol ${volRatio.toFixed(1)}× (<1.3×)`);
      }
    }

    // 4) Stars & Conviction Tier (core swing thesis)
    if (input.stars >= 6) {
      score += isPos ? 15 : 12;
      passedGates.push(`High Conviction ${input.stars}★`);
    } else {
      failedGates.push(`Stars ${input.stars}★ (<6★)`);
    }
    if (isApexTier) {
      score += isPos ? 10 : 8;
      passedGates.push('DOUBLE_ALIGNED_PLUS');
    }

    // 5) Sector RRG Tailwind (drives multi-day follow-through)
    if (rrgAligned) {
      score += isPos ? 15 : 12;
      passedGates.push(`RRG Tailwind (${input.rrgQuadrant ?? 'OK'})`);
    } else {
      failedGates.push(`RRG Neutral/Against (${input.rrgQuadrant ?? '—'})`);
    }

    // 6) Buyer VRP Fairness (multi-day IV crush guard; VRP-neutral + Basis/OI scored in v2 for Futures)
    if (input.isFutures) {
      score += isPos ? 8 : 6;
      passedGates.push('Futures (VRP-Neutral)');
      score += applyV2FuturesScore(passedGates, failedGates);
    } else if (typeof input.vrpPct === 'number' && Number.isFinite(input.vrpPct)) {
      if (isV2 && input.vrpPct < 0) {
        score += 12;
        passedGates.push(`Cheap IV (VRP ${input.vrpPct.toFixed(1)}%)`);
      } else if (input.vrpPct < 5) {
        score += isV2 ? 6 : isPos ? 12 : 10;
        passedGates.push(`Fair/Cheap IV (VRP ${input.vrpPct > 0 ? '+' : ''}${input.vrpPct.toFixed(1)}%)`);
      } else if (input.vrpPct >= (isV2 ? 10 : 12)) {
        score -= isV2 ? 15 : isPos ? 15 : 12;
        failedGates.push(`Overpriced IV (VRP +${input.vrpPct.toFixed(1)}%)`);
      }
    }

    // 7) Optional ORB Timing Bonus (NEVER a hard gate or penalty on SWING / POSITIONAL)
    if (input.altronConfluence) {
      score += isPos ? 5 : 8;
      passedGates.push(`Optional ORB ✓ Timing Bonus (+${isPos ? 5 : 8})`);
    }

    if (isConflict) {
      score -= 25;
      failedGates.push('Counter-Trend CONFLICT tier');
    }

    const finalScore = Math.max(0, Math.min(100, Math.round(score)));
    const minDte = isPos ? 12 : 7;
    const dteOk = input.isFutures || dte === null || dte >= minDte;
    const futVrpOk = input.isFutures || vrpOk;
    const confirmationOk = isPos
      ? rrgAligned || volPass || isApexTier
      : volPass || isApexTier || rrgAligned;

    let grade: ApexQualityGrade;
    if (isConflict || strongCounterRegime || finalScore < 40) {
      grade = 'AVOID';
    } else if (
      regimeAligned === true &&
      input.stars >= 6 &&
      confirmationOk &&
      dteOk &&
      futVrpOk &&
      finalScore >= 75
    ) {
      grade = 'A++';
    } else if (regimeAligned !== false && finalScore >= 62) {
      grade = 'A+';
    } else if (finalScore >= 52) {
      grade = 'A';
    } else {
      grade = 'B';
    }

    const recommendedSlPct = isPos ? (input.timeframe === '1d' ? 25 : 30) : 18;
    const cj = evaluateCrownJewel({
      grade,
      side: input.side,
      orbConfluence: input.altronConfluence,
      isFutures: input.isFutures,
      vrpPct: input.vrpPct,
      rvol: volRatio,
      extFromEma20Atr: input.extFromEma20Atr,
      stage: input.stage,
      intraOiBuildup: input.intraOiBuildup ?? input.oiBuildup,
      intraOiChg3bPct: input.intraOiChg3bPct,
      prior3dOiChgPct: input.prior3dOiChgPct,
    });
    return {
      grade,
      track,
      orbRequired: false,
      score: finalScore,
      regimeAligned,
      rrgAligned,
      recommendedSlPct,
      passedGates,
      failedGates,
      isCrownJewel: cj.isCrownJewel,
      isCrownJewelUltra: cj.isCrownJewelUltra,
      crownJewelReasons: cj.crownJewelReasons,
      crownJewelMissing: cj.crownJewelMissing,
    };
  }

  // --- INTRADAY (3m/5m/15m): proven empirical rubric (ORB ✓ hard gate unchanged) ---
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
  if (mins !== null && mins < 630) {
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

  // 3) Same-Slot Relative Volume (proven #1 IS+OOS lift: +17.2% OOS on ORB; v2 guards climax ≥3.5×)
  const isClimaxRvol = isV2 && typeof input.rvol === 'number' && Number.isFinite(input.rvol) && input.rvol >= 3.5;
  if (typeof input.rvol === 'number' && Number.isFinite(input.rvol)) {
    if (isClimaxRvol) {
      score -= 8;
      failedGates.push(`Climax Exhaustion Vol ${input.rvol.toFixed(1)}× (≥3.5×)`);
    } else if (input.rvol >= 2.0) {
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

  // 6) Buyer VRP Fairness (Options) or v2 Tight Basis + OI Alignment (Futures)
  if (input.isFutures) {
    score += applyV2FuturesScore(passedGates, failedGates);
  } else if (typeof input.vrpPct === 'number' && Number.isFinite(input.vrpPct)) {
    if (isV2 && input.vrpPct < 0) {
      score += 12;
      passedGates.push(`Cheap IV (VRP ${input.vrpPct.toFixed(1)}%)`);
    } else if (input.vrpPct < 5) {
      score += isV2 ? 6 : 10;
      passedGates.push(`Fair/Cheap IV (VRP ${input.vrpPct > 0 ? '+' : ''}${input.vrpPct.toFixed(1)}%)`);
    } else if (input.vrpPct >= (isV2 ? 10 : 12)) {
      score -= isV2 ? 15 : 10;
      failedGates.push(`Overpriced IV (VRP +${input.vrpPct.toFixed(1)}%)`);
    }
  }

  // Conflict tier penalty
  if (isConflict) {
    score -= 25;
    failedGates.push('Counter-Trend CONFLICT tier');
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  const isMorningOk = mins !== null && mins < 720;
  const hasVolumeOrApex =
    (typeof input.rvol === 'number' && input.rvol >= 1.5 && !isClimaxRvol) || isApexTier;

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

  const recommendedSlPct = grade === 'A++' ? 20 : grade === 'A+' ? 18 : 12;
  const cj = evaluateCrownJewel({
    grade,
    side: input.side,
    orbConfluence: input.altronConfluence,
    isFutures: input.isFutures,
    vrpPct: input.vrpPct,
    rvol: input.rvol,
    extFromEma20Atr: input.extFromEma20Atr,
    stage: input.stage,
    intraOiBuildup: input.intraOiBuildup ?? input.oiBuildup,
    intraOiChg3bPct: input.intraOiChg3bPct,
    prior3dOiChgPct: input.prior3dOiChgPct,
  });

  return {
    grade,
    track: 'INTRADAY',
    orbRequired: true,
    score: finalScore,
    regimeAligned,
    rrgAligned,
    recommendedSlPct,
    passedGates,
    failedGates,
    isCrownJewel: cj.isCrownJewel,
    isCrownJewelUltra: cj.isCrownJewelUltra,
    crownJewelReasons: cj.crownJewelReasons,
    crownJewelMissing: cj.crownJewelMissing,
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
