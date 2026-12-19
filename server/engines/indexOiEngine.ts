import type { OiWallAssessment } from './algoIntelligenceEngine.ts';

export type AllowedIndexOiSymbol = 'NIFTY' | 'SENSEX';

export const ALLOWED_INDEX_OI_SYMBOLS: ReadonlySet<string> = new Set([
  'NIFTY',
  'SENSEX',
]);

/**
 * Strictly normalizes and restricts symbols to NIFTY or SENSEX only.
 * Returns null for BANKNIFTY, FINNIFTY, MIDCPNIFTY, or any stock ticker.
 */
export function assertAllowedIndexOiSymbol(raw: unknown): AllowedIndexOiSymbol | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/^(NSE|BSE|NFO|BFO):/, '');
  if (cleaned === 'NIFTY' || cleaned === 'NIFTY 50' || cleaned === 'NIFTY50' || cleaned === '^NSEI') {
    return 'NIFTY';
  }
  if (cleaned === 'SENSEX' || cleaned === 'BSE SENSEX' || cleaned === 'BSESENSEX' || cleaned === '^BSESN') {
    return 'SENSEX';
  }
  return null;
}

export type IndexOiSourceMode =
  | 'BROKER_LIVE'
  | 'NSE_PUBLIC'
  | 'BSE_PUBLIC'
  | 'BSM_THEORETICAL'
  | 'UNAVAILABLE';

export type IndexOiRegime =
  | 'CALL_TRAP_SQUEEZE'
  | 'PUT_TRAP_FLUSH'
  | 'BULL_PUT_WRITING'
  | 'BEAR_CALL_WRITING'
  | 'PINNING_RANGE'
  | 'UNAVAILABLE';

export interface IndexOiStrikeInput {
  strike: number;
  ce: {
    oi: number;
    chgOi: number;
    ltp?: number;
    iv?: number;
    gamma?: number;
    volume?: number;
  };
  pe: {
    oi: number;
    chgOi: number;
    ltp?: number;
    iv?: number;
    gamma?: number;
    volume?: number;
  };
}

export interface IndexOiStrikeLadderRow {
  strike: number;
  isAtm: boolean;
  ceOi: number;
  peOi: number;
  ceChgOi: number;
  peChgOi: number;
  ceOiLakhs: number;
  peOiLakhs: number;
  ceChgLakhs: number;
  peChgLakhs: number;
  isCallWall: boolean;
  isPutWall: boolean;
  isCallTrap: boolean;
  isPutTrap: boolean;
  buildupTag: 'PUT_SUPPORT' | 'CALL_RESIST' | 'CALL_COVER' | 'PUT_UNWIND' | 'BALANCED';
}

export interface IndexOiAssessment {
  symbol: AllowedIndexOiSymbol;
  oiAvailable: boolean;
  sourceMode: IndexOiSourceMode;
  spotPrice: number;
  expiryIso: string;
  callWallStrike: number | null;
  callWallDistPct: number | null;
  putWallStrike: number | null;
  putWallDistPct: number | null;
  pcrOi: number | null;
  nearAtmPcrOi: number | null;
  nearAtmChgFlowPct: number; // -100 (Call writing) .. +100 (Put writing)
  totalCeOiLakhs: number;
  totalPeOiLakhs: number;
  totalCeChgLakhs: number;
  totalPeChgLakhs: number;
  netGexScore: number | null;
  gammaRegime: 'PINNING' | 'TREND_EXPANSION' | 'UNAVAILABLE';
  callTrapSqueeze: boolean;
  putTrapFlush: boolean;
  wallShiftBias: 'SHIFT_UP' | 'SHIFT_DOWN' | 'LOCKED' | 'UNKNOWN';
  atmStraddleOiChgLakhs: number | null;
  oiScore: number; // -100..+100
  oiRegime: IndexOiRegime;
  atmStrikes: IndexOiStrikeLadderRow[];
  warnings: string[];
  summary: string;
  oiWallCompat: OiWallAssessment;
}

interface SessionOiSnapshotEntry {
  timestamp: number;
  callWallStrike: number | null;
  putWallStrike: number | null;
  pcrOi: number | null;
  atmStraddleOi: number;
}

const sessionHistory = new Map<string, SessionOiSnapshotEntry[]>();

function toLakhs(v: number): number {
  return Number((v / 100_000).toFixed(2));
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Evaluates live/public OI intelligence strictly for NIFTY and SENSEX only.
 * Explicitly marks synthetic BSM_THEORETICAL OI as unavailable so modeled OI
 * never drives trading signals.
 */
export function evaluateIndexOiIntelligence(params: {
  symbol: string;
  spotPrice: number;
  strikeStep: number;
  expiryIso: string;
  sourceMode: IndexOiSourceMode;
  sideHint?: 'LONG' | 'SHORT';
  rows: IndexOiStrikeInput[];
  nowMs?: number;
}): IndexOiAssessment | null {
  const allowedSym = assertAllowedIndexOiSymbol(params.symbol);
  if (!allowedSym) {
    return null;
  }

  const { spotPrice, strikeStep, expiryIso, sourceMode, rows, nowMs = Date.now() } = params;
  const sideHint = params.sideHint ?? 'LONG';
  const isRealOiSource =
    sourceMode === 'BROKER_LIVE' ||
    sourceMode === 'NSE_PUBLIC' ||
    sourceMode === 'BSE_PUBLIC';

  if (!isRealOiSource || !spotPrice || spotPrice <= 0 || !Array.isArray(rows) || rows.length === 0) {
    const reason =
      sourceMode === 'BSM_THEORETICAL'
        ? `Live OI unavailable for ${allowedSym} (BSM theoretical chain ignored — connect broker or live feed for OI signals).`
        : `Live OI unavailable for ${allowedSym}.`;

    const compat: OiWallAssessment = {
      symbol: allowedSym,
      spotPrice,
      callWallStrike: null,
      callWallDistPct: null,
      putWallStrike: null,
      putWallDistPct: null,
      pcrOi: null,
      netGexScore: null,
      gammaRegime: 'UNAVAILABLE',
      shortCoveringDetected: false,
      oiWallBlocked: false,
      summary: reason,
    };

    return {
      symbol: allowedSym,
      oiAvailable: false,
      sourceMode: sourceMode === 'BSM_THEORETICAL' ? 'BSM_THEORETICAL' : 'UNAVAILABLE',
      spotPrice,
      expiryIso,
      callWallStrike: null,
      callWallDistPct: null,
      putWallStrike: null,
      putWallDistPct: null,
      pcrOi: null,
      nearAtmPcrOi: null,
      nearAtmChgFlowPct: 0,
      totalCeOiLakhs: 0,
      totalPeOiLakhs: 0,
      totalCeChgLakhs: 0,
      totalPeChgLakhs: 0,
      netGexScore: null,
      gammaRegime: 'UNAVAILABLE',
      callTrapSqueeze: false,
      putTrapFlush: false,
      wallShiftBias: 'UNKNOWN',
      atmStraddleOiChgLakhs: null,
      oiScore: 0,
      oiRegime: 'UNAVAILABLE',
      atmStrikes: [],
      warnings: [reason],
      summary: reason,
      oiWallCompat: compat,
    };
  }

  const sorted = [...rows]
    .filter((r) => typeof r.strike === 'number' && Number.isFinite(r.strike) && r.strike > 0)
    .sort((a, b) => a.strike - b.strike);

  const step = Math.max(25, strikeStep);
  const atmStrike = Math.round(spotPrice / step) * step;

  let callWallStrike: number | null = null;
  let bestCeOi = -1;
  let putWallStrike: number | null = null;
  let bestPeOi = -1;
  let totalCeOi = 0;
  let totalPeOi = 0;
  let totalCeChg = 0;
  let totalPeChg = 0;
  let gexRawSum = 0;
  let hasGammaData = false;

  for (const r of sorted) {
    const ceOi = Math.max(0, r.ce.oi ?? 0);
    const peOi = Math.max(0, r.pe.oi ?? 0);
    totalCeOi += ceOi;
    totalPeOi += peOi;
    totalCeChg += r.ce.chgOi ?? 0;
    totalPeChg += r.pe.chgOi ?? 0;

    if (r.strike >= spotPrice - step * 0.5 && ceOi > bestCeOi && ceOi > 0) {
      bestCeOi = ceOi;
      callWallStrike = r.strike;
    }
    if (r.strike <= spotPrice + step * 0.5 && peOi > bestPeOi && peOi > 0) {
      bestPeOi = peOi;
      putWallStrike = r.strike;
    }

    if (Math.abs(r.strike - spotPrice) / spotPrice <= 0.08) {
      const ceG = typeof r.ce.gamma === 'number' && Number.isFinite(r.ce.gamma) ? Math.abs(r.ce.gamma) : 0;
      const peG = typeof r.pe.gamma === 'number' && Number.isFinite(r.pe.gamma) ? Math.abs(r.pe.gamma) : 0;
      if (ceG > 0 || peG > 0) {
        hasGammaData = true;
        gexRawSum += (ceOi * ceG - peOi * peG) * spotPrice;
      }
    }
  }

  // Near-ATM ±6 strikes analysis (where intraday writers compete)
  let atmIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < sorted.length; i++) {
    const d = Math.abs(sorted[i].strike - atmStrike);
    if (d < bestDist) {
      bestDist = d;
      atmIdx = i;
    }
  }
  const nearSlice = sorted.slice(Math.max(0, atmIdx - 6), Math.min(sorted.length, atmIdx + 7));

  let nearCeOi = 0;
  let nearPeOi = 0;
  let nearCeChg = 0;
  let nearPeChg = 0;
  let callTrapStrikesCount = 0;
  let putTrapStrikesCount = 0;

  const atmStrikes: IndexOiStrikeLadderRow[] = nearSlice.map((r) => {
    const ceOi = Math.max(0, r.ce.oi ?? 0);
    const peOi = Math.max(0, r.pe.oi ?? 0);
    const ceChg = r.ce.chgOi ?? 0;
    const peChg = r.pe.chgOi ?? 0;
    nearCeOi += ceOi;
    nearPeOi += peOi;
    nearCeChg += ceChg;
    nearPeChg += peChg;

    const isCallTrap = ceOi > 0 && ceChg < 0 && Math.abs(ceChg) / ceOi >= 0.04 && r.strike >= spotPrice - step;
    const isPutTrap = peOi > 0 && peChg < 0 && Math.abs(peChg) / peOi >= 0.04 && r.strike <= spotPrice + step;
    if (isCallTrap) callTrapStrikesCount++;
    if (isPutTrap) putTrapStrikesCount++;

    const buildupTag: IndexOiStrikeLadderRow['buildupTag'] = isCallTrap
      ? 'CALL_COVER'
      : isPutTrap
        ? 'PUT_UNWIND'
        : peChg > ceChg && peChg > 0
          ? 'PUT_SUPPORT'
          : ceChg > peChg && ceChg > 0
            ? 'CALL_RESIST'
            : 'BALANCED';

    return {
      strike: r.strike,
      isAtm: Math.abs(r.strike - atmStrike) < step * 0.5,
      ceOi: Math.round(ceOi),
      peOi: Math.round(peOi),
      ceChgOi: Math.round(ceChg),
      peChgOi: Math.round(peChg),
      ceOiLakhs: toLakhs(ceOi),
      peOiLakhs: toLakhs(peOi),
      ceChgLakhs: toLakhs(ceChg),
      peChgLakhs: toLakhs(peChg),
      isCallWall: callWallStrike !== null && r.strike === callWallStrike,
      isPutWall: putWallStrike !== null && r.strike === putWallStrike,
      isCallTrap,
      isPutTrap,
      buildupTag,
    };
  });

  const pcrOi = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : null;
  const nearAtmPcrOi = nearCeOi > 0 ? Number((nearPeOi / nearCeOi).toFixed(2)) : pcrOi;
  const absNearChg = Math.abs(nearCeChg) + Math.abs(nearPeChg);
  const nearAtmChgFlowPct =
    absNearChg > 0
      ? Number((((nearPeChg - nearCeChg) / absNearChg) * 100).toFixed(1))
      : 0;

  const netGexScore = hasGammaData ? Number((gexRawSum / 1_000_000).toFixed(2)) : null;
  const gammaRegime: IndexOiAssessment['gammaRegime'] =
    netGexScore === null
      ? 'UNAVAILABLE'
      : netGexScore >= 0
        ? 'PINNING'
        : 'TREND_EXPANSION';

  const callWallDistPct =
    callWallStrike !== null ? Number((((callWallStrike - spotPrice) / spotPrice) * 100).toFixed(2)) : null;
  const putWallDistPct =
    putWallStrike !== null ? Number((((spotPrice - putWallStrike) / spotPrice) * 100).toFixed(2)) : null;

  const callTrapSqueeze =
    callTrapStrikesCount >= 1 &&
    nearPeChg > 0 &&
    (callWallDistPct === null || callWallDistPct <= 0.65);

  const putTrapFlush =
    putTrapStrikesCount >= 1 &&
    nearCeChg > 0 &&
    (putWallDistPct === null || putWallDistPct <= 0.65);

  // Track intraday wall shift & straddle OI
  const atmRow = sorted[atmIdx];
  const atmStraddleOi = atmRow ? (atmRow.ce.oi ?? 0) + (atmRow.pe.oi ?? 0) : 0;
  const atmStraddleChg = atmRow ? (atmRow.ce.chgOi ?? 0) + (atmRow.pe.chgOi ?? 0) : 0;
  const atmStraddleOiChgLakhs = atmRow ? toLakhs(atmStraddleChg) : null;

  const histKey = `${allowedSym}::${expiryIso}`;
  const prevHist = sessionHistory.get(histKey) ?? [];
  const firstEntry = prevHist[0];
  let wallShiftBias: IndexOiAssessment['wallShiftBias'] = 'UNKNOWN';
  if (firstEntry) {
    const ceShift =
      callWallStrike !== null && firstEntry.callWallStrike !== null
        ? callWallStrike - firstEntry.callWallStrike
        : 0;
    const peShift =
      putWallStrike !== null && firstEntry.putWallStrike !== null
        ? putWallStrike - firstEntry.putWallStrike
        : 0;
    if (ceShift > 0 || peShift > 0) wallShiftBias = 'SHIFT_UP';
    else if (ceShift < 0 || peShift < 0) wallShiftBias = 'SHIFT_DOWN';
    else wallShiftBias = 'LOCKED';
  }

  const lastHist = prevHist[prevHist.length - 1];
  if (!lastHist || nowMs - lastHist.timestamp >= 30_000) {
    sessionHistory.set(
      histKey,
      [
        ...prevHist,
        { timestamp: nowMs, callWallStrike, putWallStrike, pcrOi, atmStraddleOi },
      ].slice(-120)
    );
  }

  // Score -100..+100
  let oiScore = 0;
  if (nearAtmPcrOi !== null) {
    if (nearAtmPcrOi >= 1.3) oiScore += 26;
    else if (nearAtmPcrOi >= 1.08) oiScore += 14;
    else if (nearAtmPcrOi <= 0.72) oiScore -= 26;
    else if (nearAtmPcrOi <= 0.9) oiScore -= 14;
  }
  oiScore += clamp(nearAtmChgFlowPct * 0.42, -38, 38);
  if (callTrapSqueeze) oiScore += 32;
  if (putTrapFlush) oiScore -= 32;
  if (wallShiftBias === 'SHIFT_UP') oiScore += 12;
  else if (wallShiftBias === 'SHIFT_DOWN') oiScore -= 12;

  // Dampen directional chasing into unbroken OI walls
  const callWallBlocked =
    callWallDistPct !== null && callWallDistPct >= 0 && callWallDistPct < 0.45 && !callTrapSqueeze;
  const putWallBlocked =
    putWallDistPct !== null && putWallDistPct >= 0 && putWallDistPct < 0.45 && !putTrapFlush;

  if (callWallBlocked) oiScore -= 16;
  if (putWallBlocked) oiScore += 16;
  oiScore = Math.round(clamp(oiScore, -100, 100));

  let oiRegime: IndexOiRegime = 'PINNING_RANGE';
  if (callTrapSqueeze) oiRegime = 'CALL_TRAP_SQUEEZE';
  else if (putTrapFlush) oiRegime = 'PUT_TRAP_FLUSH';
  else if (oiScore >= 28) oiRegime = 'BULL_PUT_WRITING';
  else if (oiScore <= -28) oiRegime = 'BEAR_CALL_WRITING';
  else if (gammaRegime === 'PINNING' || Math.abs(oiScore) < 25) oiRegime = 'PINNING_RANGE';

  const warnings: string[] = [];
  const oiWallBlocked =
    (sideHint === 'LONG' && callWallBlocked) ||
    (sideHint === 'SHORT' && putWallBlocked);
  if (callWallBlocked) {
    warnings.push(
      `Nearby ${allowedSym} Call OI Wall @ ${callWallStrike} (+${callWallDistPct}%) without Call short-covering.`
    );
  }
  if (putWallBlocked) {
    warnings.push(
      `Nearby ${allowedSym} Put OI Wall @ ${putWallStrike} (-${putWallDistPct}%) without Put unwinding.`
    );
  }

  const flowStr = `${nearAtmChgFlowPct >= 0 ? '+' : ''}${nearAtmChgFlowPct.toFixed(0)}% ΔOI`;
  const summary = `${sourceMode} · ${oiRegime} · Near-ATM PCR ${nearAtmPcrOi?.toFixed(2) ?? 'N/A'} (${flowStr}) · Put Wall ${putWallStrike ?? '-'} / Call Wall ${callWallStrike ?? '-'}`;

  const oiWallCompat: OiWallAssessment = {
    symbol: allowedSym,
    spotPrice,
    callWallStrike,
    callWallDistPct,
    putWallStrike,
    putWallDistPct,
    pcrOi: nearAtmPcrOi ?? pcrOi,
    netGexScore,
    gammaRegime,
    shortCoveringDetected: callTrapSqueeze,
    oiWallBlocked,
    summary,
  };

  return {
    symbol: allowedSym,
    oiAvailable: true,
    sourceMode,
    spotPrice,
    expiryIso,
    callWallStrike,
    callWallDistPct,
    putWallStrike,
    putWallDistPct,
    pcrOi,
    nearAtmPcrOi,
    nearAtmChgFlowPct,
    totalCeOiLakhs: toLakhs(totalCeOi),
    totalPeOiLakhs: toLakhs(totalPeOi),
    totalCeChgLakhs: toLakhs(totalCeChg),
    totalPeChgLakhs: toLakhs(totalPeChg),
    netGexScore,
    gammaRegime,
    callTrapSqueeze,
    putTrapFlush,
    wallShiftBias,
    atmStraddleOiChgLakhs,
    oiScore,
    oiRegime,
    atmStrikes,
    warnings,
    summary,
    oiWallCompat,
  };
}
