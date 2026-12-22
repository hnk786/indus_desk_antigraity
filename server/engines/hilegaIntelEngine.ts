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
export type HmConvictionTier =
  | 'DOUBLE_ALIGNED_PLUS'
  | 'ALIGNED'
  | 'SECTOR_RIDE'
  | 'CONTRARIAN_TURN'
  | 'CONFLICT'
  | 'INFO';
export type HmOiBuildup =
  | 'LONG_BUILDUP'
  | 'SHORT_BUILDUP'
  | 'SHORT_COVERING'
  | 'LONG_UNWINDING';
export type HmIntelSide = 'LONG' | 'SHORT' | 'NONE';
export type HmRrgQuadrant = 'LEADING' | 'IMPROVING' | 'WEAKENING' | 'LAGGING';

export interface HmIntelInput {
  side: HmIntelSide;
  vgmScore?: number | null;
  vgmGrade?: string | null;
  rrgQuadrant?: HmRrgQuadrant | string | null;
  sector?: string | null;
  oiBuildup?: HmOiBuildup | string | null;
  oiChangePct?: number | null;
  pcr?: number | null;
  altronConfluence?: boolean | null;
}

export interface HmIntelResult {
  side: HmIntelSide;
  intelScore: number; // 0-100 (50/50 VGM+RRG when OI/Altron absent; 30 VGM + 30 RRG + 25 OI + 15 Altron when present)
  vgmPoints: number;
  rrgPoints: number;
  oiPoints: number;
  altronPoints: number;
  vgmScore: number | null;
  vgmGrade: string | null;
  rrgQuadrant: HmRrgQuadrant | null;
  oiBuildup: HmOiBuildup | null;
  oiAligned: boolean | null;
  altronConfluence: boolean | null;
  vgmAligned: boolean | null; // true = aligned, false = conflict, null = neutral/missing
  rrgAligned: boolean | null; // true = aligned, false = conflict, null = neutral/missing
  alignment: HmIntelAlignment;
  convictionTier: HmConvictionTier;
  actionHint: string;
  tag: 'Aligned' | 'Neutral' | 'Conflict' | 'Info';
  reasons: string[];
  warnings: string[];
}

export function normalizeOiBuildup(raw?: string | null): HmOiBuildup | null {
  if (!raw) return null;
  const o = raw.trim().toUpperCase();
  if (
    o === 'LONG_BUILDUP' ||
    o === 'SHORT_BUILDUP' ||
    o === 'SHORT_COVERING' ||
    o === 'LONG_UNWINDING'
  ) {
    return o;
  }
  return null;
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
  const oiBuildup = normalizeOiBuildup(input.oiBuildup);
  const altronConfluence =
    typeof input.altronConfluence === 'boolean' ? input.altronConfluence : null;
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
      oiPoints: 0,
      altronPoints: 0,
      vgmScore,
      vgmGrade,
      rrgQuadrant,
      oiBuildup,
      oiAligned: null,
      altronConfluence,
      vgmAligned: null,
      rrgAligned: null,
      alignment: 'INFO',
      convictionTier: 'INFO',
      actionHint: 'Informational — no directional setup.',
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

  let oiPoints = 0;
  let oiAligned: boolean | null = null;
  if (oiBuildup) {
    if (side === 'LONG') {
      if (oiBuildup === 'LONG_BUILDUP') {
        oiPoints = 25;
        oiAligned = true;
        reasons.push('OI: Long Buildup supports LONG');
      } else if (oiBuildup === 'SHORT_COVERING') {
        oiPoints = 15;
        oiAligned = true;
        reasons.push('OI: Short Covering supports LONG');
      } else if (oiBuildup === 'LONG_UNWINDING') {
        oiPoints = 5;
        oiAligned = null;
        reasons.push('OI: Long Unwinding (caution on LONG)');
      } else {
        oiPoints = 0;
        oiAligned = false;
        warnings.push('OI: Short Buildup fights LONG setup');
      }
    } else {
      if (oiBuildup === 'SHORT_BUILDUP') {
        oiPoints = 25;
        oiAligned = true;
        reasons.push('OI: Short Buildup supports SHORT');
      } else if (oiBuildup === 'LONG_UNWINDING') {
        oiPoints = 15;
        oiAligned = true;
        reasons.push('OI: Long Unwinding supports SHORT');
      } else if (oiBuildup === 'SHORT_COVERING') {
        oiPoints = 5;
        oiAligned = null;
        reasons.push('OI: Short Covering (caution on SHORT)');
      } else {
        oiPoints = 0;
        oiAligned = false;
        warnings.push('OI: Long Buildup fights SHORT setup');
      }
    }
  }

  let altronPoints = 0;
  if (altronConfluence === true) {
    altronPoints = 15;
    reasons.push('Altron Confluence: aligned same-side signal');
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

  let convictionTier: HmConvictionTier;
  let actionHint: string;
  if (alignment === 'CONFLICT' || (oiAligned === false && vgmAligned !== true && rrgAligned !== true)) {
    convictionTier = 'CONFLICT';
    actionHint = 'Counter-trend: fighting fundamentals/sector/OI — warn or skip.';
  } else if (vgmAligned === true && rrgAligned === true && (altronConfluence === true || oiAligned === true)) {
    convictionTier = 'DOUBLE_ALIGNED_PLUS';
    actionHint = 'Apex tailwind: VGM + Sector RRG + OI/Altron aligned — priority full size.';
  } else if (vgmAligned === true && rrgAligned === true) {
    convictionTier = 'ALIGNED';
    actionHint = 'Double tailwind: fundamentals & sector rotation support trade.';
  } else if (rrgAligned === true && vgmAligned !== true) {
    convictionTier = 'SECTOR_RIDE';
    actionHint = 'Momentum ride: strong sector flow, weaker stock — use tighter trail.';
  } else if (vgmAligned === true && rrgAligned !== true) {
    convictionTier = 'CONTRARIAN_TURN';
    actionHint = 'Quality early turn: good fundamentals, lagging sector — starter size.';
  } else {
    convictionTier = alignment === 'ALIGNED' ? 'ALIGNED' : 'SECTOR_RIDE';
    actionHint = 'Mixed or incomplete signals — trade with standard confirmation.';
  }

  const hasExtendedPillars = oiBuildup !== null || altronConfluence !== null;
  const weightedScore = hasExtendedPillars
    ? clamp(
        Math.round((vgmPoints / 50) * 30) +
          Math.round((rrgPoints / 50) * 30) +
          (oiBuildup ? oiPoints : 12) +
          altronPoints,
        0,
        100
      )
    : clamp(vgmPoints + rrgPoints, 0, 100);

  const tag =
    alignment === 'ALIGNED'
      ? 'Aligned'
      : alignment === 'CONFLICT'
        ? 'Conflict'
        : 'Neutral';

  return {
    side,
    intelScore: weightedScore,
    vgmPoints,
    rrgPoints,
    oiPoints,
    altronPoints,
    vgmScore,
    vgmGrade,
    rrgQuadrant,
    oiBuildup,
    oiAligned,
    altronConfluence,
    vgmAligned,
    rrgAligned,
    alignment,
    convictionTier,
    actionHint,
    tag,
    reasons,
    warnings,
  };
}
