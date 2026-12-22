/**
 * Pure, mirrored VGM + Sector Rotation (RRG) intelligence engine for Hilega Milega.
 *
 * Intentionally separate from the 7-Star technical score (`hilegaStarEngine.ts`).
 * Evaluates ONLY VGM (Value-Growth-Momentum) and RRG sector quadrant relative to
 * trade direction:
 *  - LONG  ("Tailwind"): favors strong VGM (A/B or >= 55) & LEADING/IMPROVING sector
 *  - SHORT ("Headwind"): mirrors — favors weak VGM (D/F or < 45) & LAGGING/WEAKENING sector
 *  - NONE: informational only, no directional alignment claim
 */

export type HmIntelAlignment = 'ALIGNED' | 'NEUTRAL' | 'CONFLICT' | 'INFO';
export type HmIntelSide = 'LONG' | 'SHORT' | 'NONE';
export type HmRrgQuadrant = 'LEADING' | 'IMPROVING' | 'WEAKENING' | 'LAGGING';

export interface HmIntelInput {
  side: HmIntelSide;
  vgmScore?: number | null;
  vgmGrade?: string | null;
  rrgQuadrant?: HmRrgQuadrant | string | null;
  sector?: string | null;
}

export interface HmIntelResult {
  side: HmIntelSide;
  intelScore: number; // 0-100 (50 pts VGM + 50 pts RRG)
  vgmPoints: number; // 0-50
  rrgPoints: number; // 0-50
  vgmScore: number | null;
  vgmGrade: string | null;
  rrgQuadrant: HmRrgQuadrant | null;
  vgmAligned: boolean | null; // true = aligned, false = conflict, null = neutral/missing
  rrgAligned: boolean | null; // true = aligned, false = conflict, null = neutral/missing
  alignment: HmIntelAlignment;
  tag: 'Aligned' | 'Neutral' | 'Conflict' | 'Info';
  reasons: string[];
  warnings: string[];
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function normalizeRrgQuadrant(raw?: string | null): HmRrgQuadrant | null {
  if (!raw) return null;
  const q = raw.trim().toUpperCase();
  if (q === 'LEADING' || q === 'IMPROVING' || q === 'WEAKENING' || q === 'LAGGING') {
    return q;
  }
  return null;
}

export function normalizeVgmGrade(raw?: string | null): string | null {
  if (!raw) return null;
  const g = raw.trim().toUpperCase();
  if (g === 'A' || g === 'B' || g === 'C' || g === 'D' || g === 'F') return g;
  return null;
}

function inferGradeFromScore(score: number): string {
  if (score >= 70) return 'A';
  if (score >= 55) return 'B';
  if (score >= 45) return 'C';
  if (score >= 30) return 'D';
  return 'F';
}

/**
 * Maps an HM screener signal string to a directional side for mirrored intel scoring.
 */
export function hmSignalToIntelSide(signal?: string | null): HmIntelSide {
  if (!signal) return 'NONE';
  const s = signal.trim().toUpperCase();
  if (
    s === 'STRONG_BUY' ||
    s === 'BUY' ||
    s === 'BOTTOM_CONFIRM' ||
    s === 'BOTTOM_ALERT' ||
    s === 'LONG' ||
    s === 'PULLBACK_BUY' ||
    s === 'REVERSAL_BUY'
  ) {
    return 'LONG';
  }
  if (
    s === 'STRONG_SELL' ||
    s === 'SELL' ||
    s === 'TOP_CONFIRM' ||
    s === 'TOP_ALERT' ||
    s === 'SHORT' ||
    s === 'PULLBACK_SELL' ||
    s === 'REVERSAL_SELL'
  ) {
    return 'SHORT';
  }
  if (s.includes('BUY') || s.includes('BOTTOM') || s.includes('BULL')) return 'LONG';
  if (s.includes('SELL') || s.includes('TOP') || s.includes('BEAR')) return 'SHORT';
  return 'NONE';
}

/**
 * Evaluates directional VGM + RRG alignment.
 * Always keeps setups visible — surfaces warnings for conflicts instead of filtering them out.
 */
export function evaluateHmIntel(input: HmIntelInput): HmIntelResult {
  const side: HmIntelSide =
    input.side === 'LONG' || input.side === 'SHORT' ? input.side : 'NONE';

  const hasNumericVgm = typeof input.vgmScore === 'number' && Number.isFinite(input.vgmScore);
  const vgmScore = hasNumericVgm ? clamp(Math.round(input.vgmScore as number), 0, 100) : null;
  const rawGrade = normalizeVgmGrade(input.vgmGrade);
  const vgmGrade = rawGrade ?? (vgmScore != null ? inferGradeFromScore(vgmScore) : null);
  const rrgQuadrant = normalizeRrgQuadrant(input.rrgQuadrant);
  const sectorLabel = input.sector && input.sector.trim() ? input.sector.trim() : 'Sector';

  const reasons: string[] = [];
  const warnings: string[] = [];

  if (side === 'NONE') {
    const vgmPoints = vgmScore != null ? Math.round(clamp((vgmScore / 100) * 50, 0, 50)) : 25;
    const rrgPoints =
      rrgQuadrant === 'LEADING'
        ? 50
        : rrgQuadrant === 'IMPROVING'
          ? 42
          : rrgQuadrant === 'WEAKENING'
            ? 22
            : rrgQuadrant === 'LAGGING'
              ? 8
              : 25;
    if (vgmScore != null && vgmGrade) reasons.push(`VGM ${vgmGrade} (${vgmScore})`);
    else reasons.push('VGM unavailable');
    if (rrgQuadrant) reasons.push(`${sectorLabel} RRG: ${rrgQuadrant}`);
    else reasons.push('Sector RRG unavailable');

    return {
      side: 'NONE',
      intelScore: clamp(vgmPoints + rrgPoints, 0, 100),
      vgmPoints,
      rrgPoints,
      vgmScore,
      vgmGrade,
      rrgQuadrant,
      vgmAligned: null,
      rrgAligned: null,
      alignment: 'INFO',
      tag: 'Info',
      reasons,
      warnings,
    };
  }

  let vgmPoints = 25;
  let vgmAligned: boolean | null = null;

  if (vgmScore == null && vgmGrade == null) {
    vgmPoints = 25;
    vgmAligned = null;
    reasons.push('VGM unavailable (neutral weight)');
  } else {
    const effectiveScore =
      vgmScore != null
        ? vgmScore
        : vgmGrade === 'A'
          ? 80
          : vgmGrade === 'B'
            ? 62
            : vgmGrade === 'C'
              ? 50
              : vgmGrade === 'D'
                ? 38
                : 20;
    const isStrongVgm = vgmGrade === 'A' || vgmGrade === 'B' || effectiveScore >= 55;
    const isWeakVgm = vgmGrade === 'D' || vgmGrade === 'F' || effectiveScore < 45;
    const vgmText = vgmScore != null ? `VGM ${vgmGrade} (${vgmScore})` : `VGM ${vgmGrade}`;

    if (side === 'LONG') {
      vgmPoints = Math.round(clamp((effectiveScore / 100) * 50, 0, 50));
      if (isStrongVgm) {
        vgmAligned = true;
        reasons.push(`${vgmText} supports LONG`);
      } else if (isWeakVgm) {
        vgmAligned = false;
        warnings.push(`Weak ${vgmText} fights LONG setup`);
      } else {
        vgmAligned = null;
        reasons.push(`Neutral ${vgmText}`);
      }
    } else {
      // SHORT mirrors LONG: weak VGM is tailwind for short, strong VGM is conflict.
      vgmPoints = Math.round(clamp(((100 - effectiveScore) / 100) * 50, 0, 50));
      if (isWeakVgm) {
        vgmAligned = true;
        reasons.push(`Weak ${vgmText} supports SHORT`);
      } else if (isStrongVgm) {
        vgmAligned = false;
        warnings.push(`Strong ${vgmText} fights SHORT setup`);
      } else {
        vgmAligned = null;
        reasons.push(`Neutral ${vgmText}`);
      }
    }
  }

  let rrgPoints = 25;
  let rrgAligned: boolean | null = null;

  if (!rrgQuadrant) {
    rrgPoints = 25;
    rrgAligned = null;
    reasons.push(`${sectorLabel} RRG unavailable (neutral weight)`);
  } else if (side === 'LONG') {
    if (rrgQuadrant === 'LEADING') {
      rrgPoints = 50;
      rrgAligned = true;
      reasons.push(`${sectorLabel} LEADING supports LONG`);
    } else if (rrgQuadrant === 'IMPROVING') {
      rrgPoints = 42;
      rrgAligned = true;
      reasons.push(`${sectorLabel} IMPROVING supports LONG`);
    } else if (rrgQuadrant === 'WEAKENING') {
      rrgPoints = 22;
      rrgAligned = null;
      reasons.push(`${sectorLabel} WEAKENING (caution on LONG)`);
    } else {
      rrgPoints = 8;
      rrgAligned = false;
      warnings.push(`${sectorLabel} LAGGING fights LONG setup`);
    }
  } else {
    // SHORT mirrors LONG: LAGGING/WEAKENING favors shorts, LEADING conflicts.
    if (rrgQuadrant === 'LAGGING') {
      rrgPoints = 50;
      rrgAligned = true;
      reasons.push(`${sectorLabel} LAGGING supports SHORT`);
    } else if (rrgQuadrant === 'WEAKENING') {
      rrgPoints = 42;
      rrgAligned = true;
      reasons.push(`${sectorLabel} WEAKENING supports SHORT`);
    } else if (rrgQuadrant === 'IMPROVING') {
      rrgPoints = 22;
      rrgAligned = null;
      reasons.push(`${sectorLabel} IMPROVING (caution on SHORT)`);
    } else {
      rrgPoints = 8;
      rrgAligned = false;
      warnings.push(`${sectorLabel} LEADING fights SHORT setup`);
    }
  }

  let alignment: HmIntelAlignment;
  if (vgmAligned === true && rrgAligned === false) {
    alignment = 'NEUTRAL';
  } else if (vgmAligned === false && rrgAligned === true) {
    alignment = 'NEUTRAL';
  } else if (vgmAligned === false || rrgAligned === false) {
    alignment = 'CONFLICT';
  } else if (vgmAligned === true || rrgAligned === true) {
    alignment = 'ALIGNED';
  } else {
    alignment = 'NEUTRAL';
  }

  const tag =
    alignment === 'ALIGNED'
      ? 'Aligned'
      : alignment === 'CONFLICT'
        ? 'Conflict'
        : 'Neutral';

  return {
    side,
    intelScore: clamp(vgmPoints + rrgPoints, 0, 100),
    vgmPoints,
    rrgPoints,
    vgmScore,
    vgmGrade,
    rrgQuadrant,
    vgmAligned,
    rrgAligned,
    alignment,
    tag,
    reasons,
    warnings,
  };
}
