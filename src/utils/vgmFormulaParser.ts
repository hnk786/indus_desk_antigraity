import { extractStockVgmFactors, computeWeightedVgmScore } from '../../server/engines/vgmEngine';
import type { StockRecord, VgmFactorFilterState, VgmRangeFilter } from '../types/market';

export interface ParsedFormulaResult {
  vRange: VgmRangeFilter;
  gRange: VgmRangeFilter;
  mRange: VgmRangeFilter;
  compositeRange: VgmRangeFilter;
  weightedRange: VgmRangeFilter;
  /** Optional Value-minus-Momentum spread minimum (e.g., V-M>25) */
  vMinusMMin: number | null;
  /** Optional technical tokens if parsed inside Chart Screener */
  rsiMin: number | null;
  rsiMax: number | null;
  adxMin: number | null;
  volMin: number | null;
  matchedTokens: string[];
}

function clamp100(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

function applyBound(
  range: VgmRangeFilter,
  op: string,
  val: number
): VgmRangeFilter {
  const v = clamp100(val);
  if (op === '>' || op === '>=') {
    const bound = op === '>' ? clamp100(v + 0.1) : v;
    return { ...range, min: range.min !== null ? Math.max(range.min, bound) : bound };
  }
  if (op === '<' || op === '<=') {
    const bound = op === '<' ? clamp100(v - 0.1) : v;
    return { ...range, max: range.max !== null ? Math.min(range.max, bound) : bound };
  }
  return { min: v, max: v };
}

/**
 * Deterministic zero-latency parser for shorthand VGM & technical expressions:
 *   "V>80 G>80 M:70-90"
 *   "V>=75 G>=70 M<85 Comp>=72"
 *   "V-M>25"
 *   "RSI:50-68 ADX>20 Vol>=1.5"
 */
export function parseVgmFormula(rawInput: string): ParsedFormulaResult {
  const result: ParsedFormulaResult = {
    vRange: { min: null, max: null },
    gRange: { min: null, max: null },
    mRange: { min: null, max: null },
    compositeRange: { min: null, max: null },
    weightedRange: { min: null, max: null },
    vMinusMMin: null,
    rsiMin: null,
    rsiMax: null,
    adxMin: null,
    volMin: null,
    matchedTokens: [],
  };

  const text = rawInput.trim();
  if (!text) return result;

  // 1. Value-minus-Momentum spread: V-M>25 or V-M>=20
  const spreadRegex = /\bV\s*-\s*M\s*(>=|>)\s*(-?\d+(?:\.\d+)?)/gi;
  let sm: RegExpExecArray | null;
  while ((sm = spreadRegex.exec(text)) !== null) {
    const num = Number(sm[2]);
    if (Number.isFinite(num)) {
      result.vMinusMMin = sm[1] === '>' ? num + 0.1 : num;
      result.matchedTokens.push(`V-M ${sm[1]} ${num}`);
    }
  }

  // 2. Range syntax: V:70-90, M:70..89, Comp:65-95, RSI:50-68
  const rangeRegex =
    /\b(COMP(?:OSITE)?|WTD|WEIGHTED|VGM|VAL(?:UE)?|GR(?:OWTH)?|MOM(?:ENTUM)?|V|G|M|RSI)\s*[:=]\s*(\d+(?:\.\d+)?)\s*(?:-|to|\.\.)\s*(\d+(?:\.\d+)?)/gi;
  let rm: RegExpExecArray | null;
  while ((rm = rangeRegex.exec(text)) !== null) {
    const key = rm[1].toUpperCase();
    const a = Number(rm[2]);
    const b = Number(rm[3]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (key === 'RSI') {
      result.rsiMin = clamp100(lo);
      result.rsiMax = clamp100(hi);
      result.matchedTokens.push(`RSI ${lo}–${hi}`);
    } else if (key === 'V' || key.startsWith('VAL')) {
      result.vRange = { min: clamp100(lo), max: clamp100(hi) };
      result.matchedTokens.push(`V ${lo}–${hi}`);
    } else if (key === 'G' || key.startsWith('GR')) {
      result.gRange = { min: clamp100(lo), max: clamp100(hi) };
      result.matchedTokens.push(`G ${lo}–${hi}`);
    } else if (key === 'M' || key.startsWith('MOM')) {
      result.mRange = { min: clamp100(lo), max: clamp100(hi) };
      result.matchedTokens.push(`M ${lo}–${hi}`);
    } else if (key === 'WTD' || key === 'WEIGHTED') {
      result.weightedRange = { min: clamp100(lo), max: clamp100(hi) };
      result.matchedTokens.push(`Wtd ${lo}–${hi}`);
    } else {
      result.compositeRange = { min: clamp100(lo), max: clamp100(hi) };
      result.matchedTokens.push(`Comp ${lo}–${hi}`);
    }
  }

  // Strip already-matched V-M and range clauses before parsing single comparators
  const cleaned = text.replace(spreadRegex, ' ').replace(rangeRegex, ' ');

  // 3. Single comparator syntax: V>80, G>=80, M<90, Comp>=75, RSI<70, ADX>20, Vol>=1.5
  const cmpRegex =
    /\b(COMP(?:OSITE)?|WTD|WEIGHTED|VGM|VAL(?:UE)?|GR(?:OWTH)?|MOM(?:ENTUM)?|V|G|M|RSI|ADX|VOL(?:UME)?)\s*(>=|<=|>|<|=)\s*(\d+(?:\.\d+)?)/gi;
  let cm: RegExpExecArray | null;
  while ((cm = cmpRegex.exec(cleaned)) !== null) {
    const key = cm[1].toUpperCase();
    const op = cm[2];
    const val = Number(cm[3]);
    if (!Number.isFinite(val)) continue;

    if (key === 'RSI') {
      if (op === '>' || op === '>=') result.rsiMin = clamp100(val);
      else if (op === '<' || op === '<=') result.rsiMax = clamp100(val);
      result.matchedTokens.push(`RSI${op}${val}`);
    } else if (key === 'ADX') {
      if (op === '>' || op === '>=') result.adxMin = val;
      result.matchedTokens.push(`ADX${op}${val}`);
    } else if (key.startsWith('VOL')) {
      if (op === '>' || op === '>=') result.volMin = val;
      result.matchedTokens.push(`Vol${op}${val}x`);
    } else if (key === 'V' || key.startsWith('VAL')) {
      result.vRange = applyBound(result.vRange, op, val);
      result.matchedTokens.push(`V${op}${val}`);
    } else if (key === 'G' || key.startsWith('GR')) {
      result.gRange = applyBound(result.gRange, op, val);
      result.matchedTokens.push(`G${op}${val}`);
    } else if (key === 'M' || key.startsWith('MOM')) {
      result.mRange = applyBound(result.mRange, op, val);
      result.matchedTokens.push(`M${op}${val}`);
    } else if (key === 'WTD' || key === 'WEIGHTED') {
      result.weightedRange = applyBound(result.weightedRange, op, val);
      result.matchedTokens.push(`Wtd${op}${val}`);
    } else {
      result.compositeRange = applyBound(result.compositeRange, op, val);
      result.matchedTokens.push(`Comp${op}${val}`);
    }
  }

  return result;
}

export interface NearMissDiagnostic {
  ticker: string;
  /** Which single or multiple VGM bounds were missed within tolerance, e.g. ["V: 77 (-3)"] */
  missedReasons: string[];
  totalGap: number;
}

function checkRangeMiss(
  label: string,
  val: number | null,
  range: VgmRangeFilter,
  tolerance: number
): { exactPass: boolean; nearPass: boolean; reason?: string; gap: number } {
  if (range.min === null && range.max === null) {
    return { exactPass: true, nearPass: true, gap: 0 };
  }
  if (val === null) return { exactPass: false, nearPass: false, gap: 999 };
  if (range.min !== null && val < range.min) {
    const gap = Number((range.min - val).toFixed(1));
    return {
      exactPass: false,
      nearPass: gap <= tolerance,
      reason: `${label}: ${Math.round(val)} (-${Math.ceil(gap)})`,
      gap,
    };
  }
  if (range.max !== null && val > range.max) {
    const gap = Number((val - range.max).toFixed(1));
    return {
      exactPass: false,
      nearPass: gap <= tolerance,
      reason: `${label}: ${Math.round(val)} (+${Math.ceil(gap)})`,
      gap,
    };
  }
  return { exactPass: true, nearPass: true, gap: 0 };
}

/**
 * Evaluates whether a stock that missed exact VGM score ranges is a "Near-Miss"
 * within `tolerance` points (default ±5 pts) on every active V/G/M/Composite/Weighted bound.
 */
export function evaluateVgmNearMiss(
  stock: StockRecord,
  state: VgmFactorFilterState,
  tolerance = 5
): NearMissDiagnostic | null {
  const hasAnyRange =
    state.vRange.min !== null ||
    state.vRange.max !== null ||
    state.gRange.min !== null ||
    state.gRange.max !== null ||
    state.mRange.min !== null ||
    state.mRange.max !== null ||
    state.compositeRange.min !== null ||
    state.compositeRange.max !== null ||
    state.weightedRange.min !== null ||
    state.weightedRange.max !== null;

  if (!hasAnyRange) return null;

  const factors = extractStockVgmFactors(stock, state.momentumHorizon ?? 'canonical');
  const weighted = computeWeightedVgmScore(factors, state.weights);

  const checks = [
    checkRangeMiss('V', factors.vScore, state.vRange, tolerance),
    checkRangeMiss('G', factors.gScore, state.gRange, tolerance),
    checkRangeMiss('M', factors.mScore, state.mRange, tolerance),
    checkRangeMiss('Comp', factors.compositeVgm, state.compositeRange, tolerance),
    checkRangeMiss('Wtd', weighted, state.weightedRange, tolerance),
  ];

  // If it already passes all exact bounds, it's an exact match, not a near-miss
  if (checks.every((c) => c.exactPass)) return null;
  // Every bound must be at least within tolerance
  if (!checks.every((c) => c.nearPass)) return null;

  const missed = checks.filter((c) => !c.exactPass);
  const totalGap = missed.reduce((sum, c) => sum + c.gap, 0);
  return {
    ticker: stock.ticker,
    missedReasons: missed.map((c) => c.reason!).filter(Boolean),
    totalGap,
  };
}
