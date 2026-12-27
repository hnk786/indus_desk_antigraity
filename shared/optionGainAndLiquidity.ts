/**
 * Shared pure Option Gain, Enhanced Option Pain, Strike Walls & Liquidity Rating (1.0–5.0)
 *
 * Zero Node dependencies — safe to use in both React UI and Node backend/tests.
 */

export interface OptionChainStrikeLike {
  strike: number;
  callOi: number;
  callLtp: number;
  callVol?: number;
  callBid?: number | null;
  callAsk?: number | null;
  putOi: number;
  putLtp: number;
  putVol?: number;
  putBid?: number | null;
  putAsk?: number | null;
}

export interface OptionGainStrikePoint {
  strike: number;
  callGainCr: number;
  putGainCr: number;
  totalGainCr: number;
  writerPayoutCr: number; // Max Pain convention (intrinsic payout owed by writers)
}

export interface OptionGainAnalysis {
  points: OptionGainStrikePoint[];
  gainLevelStrike: number | null;
  gainLevelCr: number;
  eqLevelStrike: number | null;
  profitZoneLow: number | null;
  profitZoneHigh: number | null;
  bias: 'PUTS_UNDER_PRESSURE' | 'CALLS_UNDER_PRESSURE' | 'BALANCED';
  maxPainStrike: number | null;
  maxPainPayoutCr: number;
  ceWallStrike: number | null;
  peWallStrike: number | null;
  expectedMove1SdPts: number | null;
  narrative: string;
}

/**
 * Computes Quantsapp-style Option Gain (net ₹ Cr kept by option writers across expiry strikes),
 * Gain Level, EQ Level (Call Gain ≈ Put Gain), Profit Zone, Max Pain payout, and CE/PE OI Walls.
 */
export function computeOptionGainAnalysis(params: {
  rows: OptionChainStrikeLike[];
  spotPrice: number;
  lotSize?: number;
  atmIvPct?: number | null;
  dteDays?: number | null;
}): OptionGainAnalysis {
  const { rows, spotPrice, lotSize = 1, atmIvPct, dteDays } = params;
  const sorted = [...rows].filter((r) => r.strike > 0).sort((a, b) => a.strike - b.strike);
  if (sorted.length === 0) {
    return {
      points: [],
      gainLevelStrike: null,
      gainLevelCr: 0,
      eqLevelStrike: null,
      profitZoneLow: null,
      profitZoneHigh: null,
      bias: 'BALANCED',
      maxPainStrike: null,
      maxPainPayoutCr: 0,
      ceWallStrike: null,
      peWallStrike: null,
      expectedMove1SdPts: null,
      narrative: 'Load an option chain to compute Option Gain and writer walls.',
    };
  }

  let ceWallStrike: number | null = null;
  let maxCeOi = -1;
  let peWallStrike: number | null = null;
  let maxPeOi = -1;
  for (const r of sorted) {
    if (r.callOi > maxCeOi) {
      maxCeOi = r.callOi;
      ceWallStrike = r.strike;
    }
    if (r.putOi > maxPeOi) {
      maxPeOi = r.putOi;
      peWallStrike = r.strike;
    }
  }

  // Note: chain OI from Indian brokers is typically already share units (or lots when lotSize=1).
  // Use raw OI directly so ₹ Cr = sum(oi * premium) / 1e7 matches NSE share-unit convention.
  const unitScale = lotSize > 0 && maxCeOi < 50_000 ? lotSize : 1;
  const points: OptionGainStrikePoint[] = [];
  let gainLevelStrike: number | null = null;
  let gainLevelCr = -Infinity;
  let maxPainStrike: number | null = null;
  let minPayoutCr = Infinity;
  let eqLevelStrike: number | null = null;
  let minEqDiff = Infinity;

  for (const cand of sorted) {
    const S = cand.strike;
    let callGainInr = 0;
    let putGainInr = 0;
    let payoutInr = 0;
    for (const r of sorted) {
      const cPay = Math.max(0, S - r.strike) * r.callOi * unitScale;
      const pPay = Math.max(0, r.strike - S) * r.putOi * unitScale;
      callGainInr += (Math.max(0, r.callLtp) * r.callOi * unitScale) - cPay;
      putGainInr += (Math.max(0, r.putLtp) * r.putOi * unitScale) - pPay;
      payoutInr += cPay + pPay;
    }
    const callGainCr = Number((callGainInr / 1e7).toFixed(2));
    const putGainCr = Number((putGainInr / 1e7).toFixed(2));
    const totalGainCr = Number((callGainCr + putGainCr).toFixed(2));
    const writerPayoutCr = Number((payoutInr / 1e7).toFixed(2));
    points.push({ strike: S, callGainCr, putGainCr, totalGainCr, writerPayoutCr });

    if (totalGainCr > gainLevelCr) {
      gainLevelCr = totalGainCr;
      gainLevelStrike = S;
    }
    if (writerPayoutCr < minPayoutCr) {
      minPayoutCr = writerPayoutCr;
      maxPainStrike = S;
    }
    const diff = Math.abs(callGainCr - putGainCr);
    if (diff < minEqDiff) {
      minEqDiff = diff;
      eqLevelStrike = S;
    }
  }

  const posStrikes = points.filter((p) => p.totalGainCr > 0).map((p) => p.strike);
  const profitZoneLow = posStrikes.length > 0 ? Math.min(...posStrikes) : null;
  const profitZoneHigh = posStrikes.length > 0 ? Math.max(...posStrikes) : null;

  const atmPt =
    points.reduce((best, p) => (Math.abs(p.strike - spotPrice) < Math.abs(best.strike - spotPrice) ? p : best), points[0]);
  const bias: OptionGainAnalysis['bias'] =
    atmPt.callGainCr - atmPt.putGainCr > Math.max(1, Math.abs(atmPt.totalGainCr) * 0.15)
      ? 'PUTS_UNDER_PRESSURE'
      : atmPt.putGainCr - atmPt.callGainCr > Math.max(1, Math.abs(atmPt.totalGainCr) * 0.15)
      ? 'CALLS_UNDER_PRESSURE'
      : 'BALANCED';

  const expectedMove1SdPts =
    typeof atmIvPct === 'number' && atmIvPct > 0 && typeof dteDays === 'number' && dteDays > 0
      ? Number((spotPrice * (atmIvPct / 100) * Math.sqrt(Math.max(1, dteDays) / 365)).toFixed(0))
      : null;

  const biasTxt =
    bias === 'PUTS_UNDER_PRESSURE'
      ? 'Calls retaining more net premium (put writers under pressure).'
      : bias === 'CALLS_UNDER_PRESSURE'
      ? 'Puts retaining more net premium (call writers under pressure).'
      : 'Call and put writer gains are balanced near ATM.';

  const narrative = `Peak writer profit at ${gainLevelStrike ?? '—'} (₹${gainLevelCr.toFixed(1)} Cr); Max Pain ${maxPainStrike ?? '—'} (payout ₹${(Number.isFinite(minPayoutCr) ? minPayoutCr : 0).toFixed(1)} Cr). ${biasTxt}`;

  return {
    points,
    gainLevelStrike,
    gainLevelCr: Number.isFinite(gainLevelCr) ? Number(gainLevelCr.toFixed(2)) : 0,
    eqLevelStrike,
    profitZoneLow,
    profitZoneHigh,
    bias,
    maxPainStrike,
    maxPainPayoutCr: Number.isFinite(minPayoutCr) ? Number(minPayoutCr.toFixed(2)) : 0,
    ceWallStrike,
    peWallStrike,
    expectedMove1SdPts,
    narrative,
  };
}

export interface LiquidityRatingResult {
  rating: number; // 1.0 .. 5.0 (one decimal)
  spreadPct: number | null;
  hasBidAsk: boolean;
  label: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'THIN' | 'ILLIQUID';
}

/**
 * Quantsapp-style decimal 1.0..5.0 option liquidity rating from bid-ask spread %, volume & OI.
 */
export function computeOptionLiquidityRating(params: {
  bid?: number | null;
  ask?: number | null;
  ltp?: number | null;
  volume?: number | null;
  oi?: number | null;
}): LiquidityRatingResult {
  const bid = typeof params.bid === 'number' && params.bid > 0 ? params.bid : null;
  const ask = typeof params.ask === 'number' && params.ask > 0 ? params.ask : null;
  const ltp = typeof params.ltp === 'number' && params.ltp > 0 ? params.ltp : null;
  const vol = Math.max(0, Number(params.volume ?? 0));
  const oi = Math.max(0, Number(params.oi ?? 0));

  let spreadPct: number | null = null;
  let score = 1;
  const hasBidAsk = bid !== null && ask !== null && ask >= bid;
  if (hasBidAsk) {
    const mid = ltp ?? (bid! + ask!) / 2;
    spreadPct = mid > 0 ? Number((((ask! - bid!) / mid) * 100).toFixed(2)) : null;
    if (spreadPct !== null) {
      if (spreadPct <= 0.4) score = 3.2;
      else if (spreadPct <= 0.8) score = 2.7;
      else if (spreadPct <= 1.5) score = 2.1;
      else if (spreadPct <= 3.0) score = 1.4;
      else score = 0.7;
    }
  } else {
    // Fallback strictly from volume + OI depth when broker bid/ask quote isn't populated
    score = ltp !== null && ltp > 0 ? 1.8 : 0.8;
  }

  // Add volume & OI depth bonuses (up to +1.8)
  if (vol >= 50000) score += 0.9;
  else if (vol >= 10000) score += 0.65;
  else if (vol >= 2000) score += 0.4;
  else if (vol >= 300) score += 0.2;

  if (oi >= 500000) score += 0.9;
  else if (oi >= 100000) score += 0.65;
  else if (oi >= 25000) score += 0.4;
  else if (oi >= 5000) score += 0.2;

  const rating = Number(Math.max(1.0, Math.min(5.0, score)).toFixed(1));
  const label: LiquidityRatingResult['label'] =
    rating >= 4.2 ? 'EXCELLENT' : rating >= 3.4 ? 'GOOD' : rating >= 2.6 ? 'FAIR' : rating >= 1.8 ? 'THIN' : 'ILLIQUID';
  return { rating, spreadPct, hasBidAsk, label };
}
