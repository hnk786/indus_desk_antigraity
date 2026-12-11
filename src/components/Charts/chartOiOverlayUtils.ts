export type OiProfileDisplayMode = 'TOTAL_OI' | 'CHG_OI' | 'COMBINED' | 'NET_PUT_CALL';

export interface OiWallLevel {
  strike: number;
  oi: number;
  oiChange: number;
  oiLakhs: number;
  oiChangeLakhs: number;
  label: string;
}

export interface OiProfileStrikeRow {
  strike: number;
  ceOi: number;
  peOi: number;
  ceOiChange: number;
  peOiChange: number;
  isAtm?: boolean;
}

export interface OiSrSummary {
  symbol: string;
  selectedExpiry: string;
  pcrOi: number;
  atmIvPct: number;
  maxPainStrike: number;
  expectedUpper: number;
  expectedLower: number;
  sourceMode: 'BROKER_LIVE' | 'NSE_PUBLIC' | 'BSM_THEORETICAL';
  sourceLabel?: string;
  spotPrice?: number;
  atmStrike?: number;
  strikeStep?: number;
  totalCeOi?: number;
  totalPeOi?: number;
  totalCeOiChange?: number;
  totalPeOiChange?: number;
  callWalls: OiWallLevel[];
  putWalls: OiWallLevel[];
  strikes: OiProfileStrikeRow[];
}

export interface RawOptionChainLegLike {
  oi?: number;
  oiChange?: number;
  chgOi?: number;
}

export interface RawOptionChainRowLike {
  strike: number;
  isAtm?: boolean;
  ce?: RawOptionChainLegLike;
  pe?: RawOptionChainLegLike;
}

export interface RawOptionChainPayloadLike {
  symbol: string;
  selectedExpiry: string;
  pcrOi: number;
  atmIvPct: number;
  maxPainStrike: number;
  expectedMove1Sigma?: { lower: number; upper: number };
  sourceMode: 'BROKER_LIVE' | 'NSE_PUBLIC' | 'BSM_THEORETICAL';
  sourceLabel?: string;
  spotPrice?: number;
  atmStrike?: number;
  strikeStep?: number;
  rows?: RawOptionChainRowLike[];
}

export interface OiProfileBarGeometry {
  strike: number;
  isAtm: boolean;
  isTopCallWall: boolean;
  isTopPutWall: boolean;
  isMaxOiAbove: boolean;
  isMaxOiBelow: boolean;
  isCallUnwindTrap: boolean;
  isPutUnwindTrap: boolean;
  ceOi: number;
  peOi: number;
  ceOiChange: number;
  peOiChange: number;
  ceOiLakhs: number;
  peOiLakhs: number;
  ceChgLakhs: number;
  peChgLakhs: number;
  /** 0..1 for positive/total; signed -1..1 in CHG_OI mode */
  ceRatio: number;
  /** 0..1 for positive/total; signed -1..1 in CHG_OI mode */
  peRatio: number;
  /** Normalized Total OI 0..1 (used in COMBINED ghost bar) */
  ceTotalRatio: number;
  peTotalRatio: number;
  /** Signed -1..1 Put dominance (>0) vs Call dominance (<0) in NET_PUT_CALL mode */
  netRatio: number;
  netPutMinusCallLakhs: number;
  ceTop: number;
  ceBottom: number;
  peTop: number;
  peBottom: number;
  labelText: string;
  tooltipText: string;
}

export interface SpotWriterOiBracket {
  spotRef: number;
  maxCallAboveStrike: number | null;
  maxPutBelowStrike: number | null;
  lowerStrike: number;
  upperStrike: number;
}

export interface OiWriterRangeAndTraps {
  putSupportStrike: number | null;
  callResistanceStrike: number | null;
  inRange: boolean;
  callShortCoveringStrikes: number[];
  putUnwindingStrikes: number[];
}

function toLakhs(v: number): number {
  return Number((v / 100_000).toFixed(1));
}

function formatDeltaLakhs(deltaLakhs: number): string {
  const sign = deltaLakhs >= 0 ? '+' : '';
  return `${sign}${deltaLakhs.toFixed(1)}L`;
}

function readOiChange(leg?: RawOptionChainLegLike): number {
  if (!leg) return 0;
  if (typeof leg.oiChange === 'number' && Number.isFinite(leg.oiChange)) return leg.oiChange;
  if (typeof leg.chgOi === 'number' && Number.isFinite(leg.chgOi)) return leg.chgOi;
  return 0;
}

export function extractOiSrLevels(
  payload: RawOptionChainPayloadLike | null | undefined,
  maxWallsPerSide = 2
): OiSrSummary | null {
  if (!payload || !Array.isArray(payload.rows) || payload.rows.length === 0) {
    return null;
  }

  const ceSorted = [...payload.rows]
    .filter((r) => typeof r.strike === 'number' && (r.ce?.oi ?? 0) > 0)
    .sort((a, b) => (b.ce?.oi ?? 0) - (a.ce?.oi ?? 0))
    .slice(0, maxWallsPerSide);

  const peSorted = [...payload.rows]
    .filter((r) => typeof r.strike === 'number' && (r.pe?.oi ?? 0) > 0)
    .sort((a, b) => (b.pe?.oi ?? 0) - (a.pe?.oi ?? 0))
    .slice(0, maxWallsPerSide);

  const callWalls: OiWallLevel[] = ceSorted.map((r, idx) => {
    const oi = r.ce?.oi ?? 0;
    const oiChange = readOiChange(r.ce);
    const oiLakhs = toLakhs(oi);
    const oiChangeLakhs = toLakhs(oiChange);
    return {
      strike: r.strike,
      oi,
      oiChange,
      oiLakhs,
      oiChangeLakhs,
      label: `OI Call R${idx + 1} ₹${r.strike.toLocaleString('en-IN')} (${oiLakhs.toFixed(1)}L · ${formatDeltaLakhs(oiChangeLakhs)})`,
    };
  });

  const putWalls: OiWallLevel[] = peSorted.map((r, idx) => {
    const oi = r.pe?.oi ?? 0;
    const oiChange = readOiChange(r.pe);
    const oiLakhs = toLakhs(oi);
    const oiChangeLakhs = toLakhs(oiChange);
    return {
      strike: r.strike,
      oi,
      oiChange,
      oiLakhs,
      oiChangeLakhs,
      label: `OI Put S${idx + 1} ₹${r.strike.toLocaleString('en-IN')} (${oiLakhs.toFixed(1)}L · ${formatDeltaLakhs(oiChangeLakhs)})`,
    };
  });

  let totalCeOi = 0;
  let totalPeOi = 0;
  let totalCeOiChange = 0;
  let totalPeOiChange = 0;

  const strikes: OiProfileStrikeRow[] = [...payload.rows]
    .filter((r) => typeof r.strike === 'number' && Number.isFinite(r.strike) && r.strike > 0)
    .map((r) => {
      const ceOi = Math.max(0, r.ce?.oi ?? 0);
      const peOi = Math.max(0, r.pe?.oi ?? 0);
      const ceOiChange = readOiChange(r.ce);
      const peOiChange = readOiChange(r.pe);
      totalCeOi += ceOi;
      totalPeOi += peOi;
      totalCeOiChange += ceOiChange;
      totalPeOiChange += peOiChange;
      return {
        strike: r.strike,
        ceOi,
        peOi,
        ceOiChange,
        peOiChange,
        isAtm: Boolean(r.isAtm) || (typeof payload.atmStrike === 'number' && r.strike === payload.atmStrike),
      };
    })
    .sort((a, b) => a.strike - b.strike);

  return {
    symbol: payload.symbol,
    selectedExpiry: payload.selectedExpiry,
    pcrOi: payload.pcrOi,
    atmIvPct: payload.atmIvPct,
    maxPainStrike: payload.maxPainStrike,
    expectedUpper: payload.expectedMove1Sigma?.upper ?? 0,
    expectedLower: payload.expectedMove1Sigma?.lower ?? 0,
    sourceMode: payload.sourceMode,
    sourceLabel: payload.sourceLabel,
    spotPrice: payload.spotPrice,
    atmStrike: payload.atmStrike,
    strikeStep: payload.strikeStep,
    totalCeOi,
    totalPeOi,
    totalCeOiChange,
    totalPeOiChange,
    callWalls,
    putWalls,
    strikes,
  };
}

export function inferStrikeStepFromSummary(summary: OiSrSummary): number {
  if (typeof summary.strikeStep === 'number' && Number.isFinite(summary.strikeStep) && summary.strikeStep > 0) {
    return summary.strikeStep;
  }
  const strikes = summary.strikes;
  let minDiff = Infinity;
  for (let i = 1; i < strikes.length; i++) {
    const diff = strikes[i].strike - strikes[i - 1].strike;
    if (diff > 0 && diff < minDiff) {
      minDiff = diff;
    }
  }
  if (Number.isFinite(minDiff) && minDiff > 0) return minDiff;
  const ref = strikes[0]?.strike ?? summary.spotPrice ?? 100;
  if (ref >= 10_000) return 100;
  if (ref >= 2_500) return 50;
  if (ref >= 500) return 20;
  return 10;
}

/**
 * Classic Writer Walls Bracket around Spot:
 * - Upper bound: strike above spot with the highest Call OI (resistance ceiling)
 * - Lower bound: strike below spot with the highest Put OI (support floor)
 */
export function resolveSpotWriterOiBracket(
  summary: OiSrSummary | null | undefined,
  fallbackMidPrice?: number
): SpotWriterOiBracket | null {
  if (!summary || !Array.isArray(summary.strikes) || summary.strikes.length === 0) {
    return null;
  }

  const active = summary.strikes
    .filter((s) => s.ceOi > 0 || s.peOi > 0 || s.ceOiChange !== 0 || s.peOiChange !== 0)
    .sort((a, b) => a.strike - b.strike);

  if (active.length === 0) return null;

  const atmRow = active.find((s) => s.isAtm);
  const spotRef =
    typeof summary.spotPrice === 'number' && Number.isFinite(summary.spotPrice) && summary.spotPrice > 0
      ? summary.spotPrice
      : typeof summary.atmStrike === 'number' && Number.isFinite(summary.atmStrike) && summary.atmStrike > 0
      ? summary.atmStrike
      : atmRow?.strike ??
        (typeof fallbackMidPrice === 'number' && Number.isFinite(fallbackMidPrice) && fallbackMidPrice > 0
          ? fallbackMidPrice
          : active[Math.floor(active.length / 2)].strike);

  const step = inferStrikeStepFromSummary(summary);

  // Max Call OI strictly above spot (fallback >= spot if spot sits at highest strike)
  let aboveCandidates = active.filter((s) => s.strike > spotRef && s.ceOi > 0);
  if (aboveCandidates.length === 0) {
    aboveCandidates = active.filter((s) => s.strike >= spotRef && s.ceOi > 0);
  }
  let maxCallAboveStrike: number | null = null;
  let maxCallAboveOi = -1;
  for (const s of aboveCandidates) {
    if (s.ceOi >= maxCallAboveOi) {
      maxCallAboveOi = s.ceOi;
      maxCallAboveStrike = s.strike;
    }
  }

  // Max Put OI strictly below spot (fallback <= spot if spot sits at lowest strike)
  let belowCandidates = active.filter((s) => s.strike < spotRef && s.peOi > 0);
  if (belowCandidates.length === 0) {
    belowCandidates = active.filter((s) => s.strike <= spotRef && s.peOi > 0);
  }
  let maxPutBelowStrike: number | null = null;
  let maxPutBelowOi = -1;
  // Scan descending from just below spot downward; prefer highest PE OI (outermost on exact tie)
  for (let i = belowCandidates.length - 1; i >= 0; i--) {
    const s = belowCandidates[i];
    if (s.peOi >= maxPutBelowOi) {
      maxPutBelowOi = s.peOi;
      maxPutBelowStrike = s.strike;
    }
  }

  const minAvail = active[0].strike;
  const maxAvail = active[active.length - 1].strike;

  let lowerStrike =
    maxPutBelowStrike ??
    active.filter((s) => s.strike >= spotRef - step * 2)[0]?.strike ??
    minAvail;
  let upperStrike =
    maxCallAboveStrike ??
    [...active].reverse().find((s) => s.strike <= spotRef + step * 2)?.strike ??
    maxAvail;

  if (lowerStrike > upperStrike) {
    const lo = Math.min(lowerStrike, upperStrike);
    const hi = Math.max(lowerStrike, upperStrike);
    lowerStrike = lo;
    upperStrike = hi;
  }

  return {
    spotRef,
    maxCallAboveStrike,
    maxPutBelowStrike,
    lowerStrike,
    upperStrike,
  };
}

export function detectOiWriterRangeAndTraps(
  summary: OiSrSummary | null | undefined,
  visibleMinPrice: number,
  visibleMaxPrice: number
): OiWriterRangeAndTraps {
  if (!summary || !Array.isArray(summary.strikes) || summary.strikes.length === 0) {
    return {
      putSupportStrike: null,
      callResistanceStrike: null,
      inRange: false,
      callShortCoveringStrikes: [],
      putUnwindingStrikes: [],
    };
  }
  const step = inferStrikeStepFromSummary(summary);
  const bracket = resolveSpotWriterOiBracket(summary, (visibleMinPrice + visibleMaxPrice) / 2);
  const putSupportStrike = bracket?.maxPutBelowStrike ?? summary.putWalls[0]?.strike ?? null;
  const callResistanceStrike = bracket?.maxCallAboveStrike ?? summary.callWalls[0]?.strike ?? null;
  const inRange = Boolean(
    putSupportStrike &&
      callResistanceStrike &&
      callResistanceStrike > putSupportStrike &&
      callResistanceStrike >= visibleMinPrice - step * 2 &&
      putSupportStrike <= visibleMaxPrice + step * 2
  );

  // Identify meaningful short-covering / unwinding strikes (negative ΔOI >= 4% of strike OI)
  const callShortCoveringStrikes = summary.strikes
    .filter((s) => s.ceOiChange < 0 && s.ceOi > 0 && Math.abs(s.ceOiChange) / s.ceOi >= 0.04)
    .sort((a, b) => a.ceOiChange - b.ceOiChange)
    .slice(0, 3)
    .map((s) => s.strike);

  const putUnwindingStrikes = summary.strikes
    .filter((s) => s.peOiChange < 0 && s.peOi > 0 && Math.abs(s.peOiChange) / s.peOi >= 0.04)
    .sort((a, b) => a.peOiChange - b.peOiChange)
    .slice(0, 3)
    .map((s) => s.strike);

  return {
    putSupportStrike,
    callResistanceStrike,
    inRange,
    callShortCoveringStrikes,
    putUnwindingStrikes,
  };
}

export function computeStrikeOiProfileBars(
  summary: OiSrSummary | null | undefined,
  visibleMinPrice: number,
  visibleMaxPrice: number,
  _maxVisibleStrikes = 60,
  mode: OiProfileDisplayMode = 'TOTAL_OI'
): OiProfileBarGeometry[] {
  if (!summary || !Array.isArray(summary.strikes) || summary.strikes.length === 0) {
    return [];
  }
  if (!Number.isFinite(visibleMinPrice) || !Number.isFinite(visibleMaxPrice) || visibleMaxPrice <= 0) {
    return [];
  }

  const step = inferStrikeStepFromSummary(summary);
  const lo = Math.min(visibleMinPrice, visibleMaxPrice);
  const hi = Math.max(visibleMinPrice, visibleMaxPrice);

  const bracket = resolveSpotWriterOiBracket(summary, (lo + hi) / 2);
  if (!bracket) return [];

  // Scale compatibility guard: keep option premium / straddle charts (e.g. Rs 120 vs Spot Rs 24,500)
  // untouched while allowing full Spot-to-Max-OI Classic Writer Wall framing on Spot & Futures charts.
  if (hi < bracket.lowerStrike * 0.55 || lo > bracket.upperStrike * 1.65) {
    return [];
  }

  const filtered = summary.strikes
    .filter(
      (s) =>
        s.strike >= bracket.lowerStrike &&
        s.strike <= bracket.upperStrike &&
        (s.ceOi > 0 || s.peOi > 0 || s.ceOiChange !== 0 || s.peOiChange !== 0)
    )
    .sort((a, b) => a.strike - b.strike);

  if (filtered.length === 0) return [];

  const topCallStrike = summary.callWalls[0]?.strike;
  const topPutStrike = summary.putWalls[0]?.strike;
  const effectiveLo = Math.min(lo, bracket.lowerStrike);
  const effectiveHi = Math.max(hi, bracket.upperStrike);
  const traps = detectOiWriterRangeAndTraps(summary, effectiveLo, effectiveHi);
  const callCoverSet = new Set(traps.callShortCoveringStrikes);
  const putUnwindSet = new Set(traps.putUnwindingStrikes);

  let maxOi = 0;
  let maxAbsChg = 0;
  let maxAbsNet = 0;
  for (const s of filtered) {
    if (s.ceOi > maxOi) maxOi = s.ceOi;
    if (s.peOi > maxOi) maxOi = s.peOi;
    const absCeChg = Math.abs(s.ceOiChange);
    const absPeChg = Math.abs(s.peOiChange);
    if (absCeChg > maxAbsChg) maxAbsChg = absCeChg;
    if (absPeChg > maxAbsChg) maxAbsChg = absPeChg;
    const netDiff = Math.abs(s.peOi - s.ceOi);
    if (netDiff > maxAbsNet) maxAbsNet = netDiff;
  }
  if (maxOi <= 0 && maxAbsChg <= 0) return [];

  const safeMaxOi = maxOi > 0 ? maxOi : 1;
  const safeMaxChg = maxAbsChg > 0 ? maxAbsChg : 1;
  const safeMaxNet = maxAbsNet > 0 ? maxAbsNet : 1;

  const bandHalf = step * 0.36;
  const innerGap = step * 0.03;

  return filtered.map((s) => {
    const ceTotalRatio = Math.max(0, Math.min(1, s.ceOi / safeMaxOi));
    const peTotalRatio = Math.max(0, Math.min(1, s.peOi / safeMaxOi));
    const ceSignedChgRatio = Math.max(-1, Math.min(1, s.ceOiChange / safeMaxChg));
    const peSignedChgRatio = Math.max(-1, Math.min(1, s.peOiChange / safeMaxChg));
    const netDiff = s.peOi - s.ceOi;
    const netRatio = Math.max(-1, Math.min(1, netDiff / safeMaxNet));

    const ceRatio =
      mode === 'CHG_OI'
        ? ceSignedChgRatio
        : mode === 'COMBINED'
        ? ceSignedChgRatio
        : ceTotalRatio;
    const peRatio =
      mode === 'CHG_OI'
        ? peSignedChgRatio
        : mode === 'COMBINED'
        ? peSignedChgRatio
        : peTotalRatio;

    const ceOiLakhs = toLakhs(s.ceOi);
    const peOiLakhs = toLakhs(s.peOi);
    const ceChgLakhs = toLakhs(s.ceOiChange);
    const peChgLakhs = toLakhs(s.peOiChange);
    const netPutMinusCallLakhs = toLakhs(netDiff);

    const isAtm = Boolean(s.isAtm) || (typeof summary.atmStrike === 'number' && s.strike === summary.atmStrike);
    const isTopCallWall = typeof topCallStrike === 'number' && s.strike === topCallStrike;
    const isTopPutWall = typeof topPutStrike === 'number' && s.strike === topPutStrike;
    const isMaxOiAbove =
      bracket.maxCallAboveStrike !== null && s.strike === bracket.maxCallAboveStrike;
    const isMaxOiBelow =
      bracket.maxPutBelowStrike !== null && s.strike === bracket.maxPutBelowStrike;
    const isCallUnwindTrap = callCoverSet.has(s.strike);
    const isPutUnwindTrap = putUnwindSet.has(s.strike);

    const tagParts: string[] = [];
    if (isAtm) tagParts.push('ATM');
    if (isMaxOiAbove) tagParts.push('MAX ↑');
    if (isMaxOiBelow) tagParts.push('MAX ↓');
    if (isTopCallWall) tagParts.push('R1');
    if (isTopPutWall) tagParts.push('S1');
    if (summary.maxPainStrike > 0 && s.strike === summary.maxPainStrike) tagParts.push('MP');
    if (isCallUnwindTrap) tagParts.push('CE Cover');
    if (isPutUnwindTrap) tagParts.push('PE Unwind');
    const tagSuffix = tagParts.length > 0 ? ` [${tagParts.join('/')}]` : '';

    const strikeStr = s.strike.toLocaleString('en-IN');
    let labelText: string;
    if (mode === 'CHG_OI') {
      labelText = `${strikeStr}${tagSuffix} · ΔC ${formatDeltaLakhs(ceChgLakhs)} / ΔP ${formatDeltaLakhs(peChgLakhs)}`;
    } else if (mode === 'COMBINED') {
      labelText = `${strikeStr}${tagSuffix} · C ${ceOiLakhs.toFixed(1)}L(${formatDeltaLakhs(ceChgLakhs)}) / P ${peOiLakhs.toFixed(1)}L(${formatDeltaLakhs(peChgLakhs)})`;
    } else if (mode === 'NET_PUT_CALL') {
      const biasSide = netPutMinusCallLakhs >= 0 ? 'Net Put' : 'Net Call';
      labelText = `${strikeStr}${tagSuffix} · ${biasSide} ${Math.abs(netPutMinusCallLakhs).toFixed(1)}L`;
    } else {
      labelText = `${strikeStr}${tagSuffix} · C ${ceOiLakhs.toFixed(1)}L / P ${peOiLakhs.toFixed(1)}L`;
    }

    const pcrStrike = s.ceOi > 0 ? (s.peOi / s.ceOi).toFixed(2) : '-';
    const modeTag = summary.sourceMode === 'BROKER_LIVE' ? 'Live Broker OI' : 'BSM Est. OI';
    const tooltipText = `Strike ₹${strikeStr}${tagSuffix} (${summary.selectedExpiry} · ${modeTag})\nCall OI: ${ceOiLakhs.toFixed(1)}L (Δ ${formatDeltaLakhs(ceChgLakhs)})\nPut OI: ${peOiLakhs.toFixed(1)}L (Δ ${formatDeltaLakhs(peChgLakhs)})\nNet (P−C): ${formatDeltaLakhs(netPutMinusCallLakhs)} · Strike PCR: ${pcrStrike}`;

    return {
      strike: s.strike,
      isAtm,
      isTopCallWall,
      isTopPutWall,
      isMaxOiAbove,
      isMaxOiBelow,
      isCallUnwindTrap,
      isPutUnwindTrap,
      ceOi: s.ceOi,
      peOi: s.peOi,
      ceOiChange: s.ceOiChange,
      peOiChange: s.peOiChange,
      ceOiLakhs,
      peOiLakhs,
      ceChgLakhs,
      peChgLakhs,
      ceRatio,
      peRatio,
      ceTotalRatio,
      peTotalRatio,
      netRatio,
      netPutMinusCallLakhs,
      ceTop: Number((s.strike + bandHalf).toFixed(4)),
      ceBottom: Number((s.strike + innerGap).toFixed(4)),
      peTop: Number((s.strike - innerGap).toFixed(4)),
      peBottom: Number((s.strike - bandHalf).toFixed(4)),
      labelText,
      tooltipText,
    };
  });
}

export interface OiSessionSnapshot {
  timestamp: number;
  pcrOi: number;
  totalCeOiLakhs: number;
  totalPeOiLakhs: number;
  totalCeChgLakhs: number;
  totalPeChgLakhs: number;
  dominancePct: number;
  chgFlowPct: number;
}

const sessionOiSnapshotsByUnderlying = new Map<string, OiSessionSnapshot[]>();

export function recordOiChainSnapshot(
  underlying: string,
  summary: OiSrSummary,
  nowMs = Date.now()
): OiSessionSnapshot[] {
  const key = underlying.trim().toUpperCase();
  if (!key) return [];
  const ceOi = summary.totalCeOi ?? summary.strikes.reduce((a, s) => a + s.ceOi, 0);
  const peOi = summary.totalPeOi ?? summary.strikes.reduce((a, s) => a + s.peOi, 0);
  const ceChg = summary.totalCeOiChange ?? summary.strikes.reduce((a, s) => a + s.ceOiChange, 0);
  const peChg = summary.totalPeOiChange ?? summary.strikes.reduce((a, s) => a + s.peOiChange, 0);
  const totalOi = ceOi + peOi;
  const totalAbsChg = Math.abs(ceChg) + Math.abs(peChg);

  const dominancePct = totalOi > 0 ? Number((((peOi - ceOi) / totalOi) * 100).toFixed(2)) : 0;
  const chgFlowPct = totalAbsChg > 0 ? Number((((peChg - ceChg) / totalAbsChg) * 100).toFixed(2)) : 0;

  const snap: OiSessionSnapshot = {
    timestamp: nowMs,
    pcrOi: summary.pcrOi,
    totalCeOiLakhs: toLakhs(ceOi),
    totalPeOiLakhs: toLakhs(peOi),
    totalCeChgLakhs: toLakhs(ceChg),
    totalPeChgLakhs: toLakhs(peChg),
    dominancePct,
    chgFlowPct,
  };

  const prev = sessionOiSnapshotsByUnderlying.get(key) ?? [];
  const last = prev[prev.length - 1];
  // Throttle duplicate snapshots recorded < 15s apart with identical PCR & ΔOI
  if (
    last &&
    Math.abs(nowMs - last.timestamp) < 15_000 &&
    last.pcrOi === snap.pcrOi &&
    last.totalCeChgLakhs === snap.totalCeChgLakhs &&
    last.totalPeChgLakhs === snap.totalPeChgLakhs
  ) {
    return prev;
  }
  const next = [...prev, snap].slice(-180);
  sessionOiSnapshotsByUnderlying.set(key, next);
  return next;
}

export function getOiChainSnapshots(underlying: string): OiSessionSnapshot[] {
  return sessionOiSnapshotsByUnderlying.get(underlying.trim().toUpperCase()) ?? [];
}
