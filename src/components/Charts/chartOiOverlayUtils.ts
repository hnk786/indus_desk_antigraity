export interface OiWallLevel {
  strike: number;
  oi: number;
  oiChange: number;
  oiLakhs: number;
  oiChangeLakhs: number;
  label: string;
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
  callWalls: OiWallLevel[];
  putWalls: OiWallLevel[];
}

export interface RawOptionChainRowLike {
  strike: number;
  ce?: { oi?: number; oiChange?: number };
  pe?: { oi?: number; oiChange?: number };
}

export interface RawOptionChainPayloadLike {
  symbol: string;
  selectedExpiry: string;
  pcrOi: number;
  atmIvPct: number;
  maxPainStrike: number;
  expectedMove1Sigma?: { lower: number; upper: number };
  sourceMode: 'BROKER_LIVE' | 'NSE_PUBLIC' | 'BSM_THEORETICAL';
  rows?: RawOptionChainRowLike[];
}

function toLakhs(v: number): number {
  return Number((v / 100_000).toFixed(1));
}

function formatDeltaLakhs(deltaLakhs: number): string {
  const sign = deltaLakhs >= 0 ? '+' : '';
  return `${sign}${deltaLakhs.toFixed(1)}L`;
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
    const oiChange = r.ce?.oiChange ?? 0;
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
    const oiChange = r.pe?.oiChange ?? 0;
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

  return {
    symbol: payload.symbol,
    selectedExpiry: payload.selectedExpiry,
    pcrOi: payload.pcrOi,
    atmIvPct: payload.atmIvPct,
    maxPainStrike: payload.maxPainStrike,
    expectedUpper: payload.expectedMove1Sigma?.upper ?? 0,
    expectedLower: payload.expectedMove1Sigma?.lower ?? 0,
    sourceMode: payload.sourceMode,
    callWalls,
    putWalls,
  };
}
