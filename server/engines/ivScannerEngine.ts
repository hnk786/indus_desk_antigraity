/**
 * Unbiased IV & Variance Risk Premium (VRP) Scanner Engine.
 * Zero dependency on buyer signals — computes real annualized ATM IV approximation
 * vs 20-day realized Historical Volatility (HV20) directly from raw option and spot bars.
 */

export type VrpRegime = 'VERY_RICH' | 'RICH' | 'FAIR' | 'CHEAP';
export type SellerVerdict = 'SELL_CANDIDATE' | 'SPREAD_ONLY' | 'WATCH' | 'AVOID';

export function computeHv20AnnualizedPct(dailyCloses: number[]): number | null {
  if (dailyCloses.length < 21) return null;
  const slice = dailyCloses.slice(-21);
  const rets: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    const prev = slice[i - 1];
    const curr = slice[i];
    if (!(prev > 0) || !(curr > 0)) return null;
    rets.push(Math.log(curr / prev));
  }
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
  const hv20 = Math.sqrt(variance) * Math.sqrt(252) * 100;
  return Number.isFinite(hv20) && hv20 > 0 ? Number(hv20.toFixed(2)) : null;
}

/**
 * Brenner–Subrahmanyam ATM option implied volatility approximation.
 * C ≈ 0.3989 * S * sigma * sqrt(T)  =>  sigma ≈ (C/S) / (0.3989 * sqrt(DTE/365))
 */
export function computeApproxAtmIvPct(params: {
  optionPrice: number;
  spotPrice: number;
  dte: number;
}): number | null {
  const { optionPrice, spotPrice, dte } = params;
  if (!(optionPrice > 0) || !(spotPrice > 0) || !(dte > 0)) return null;
  const premPct = (optionPrice / spotPrice) * 100;
  const iv = premPct / (0.3989 * Math.sqrt(dte / 365));
  if (!Number.isFinite(iv) || iv < 5 || iv > 120) return null;
  return Number(iv.toFixed(2));
}

export function computeIvpPct(allIvs: number[], currentIv: number): number {
  if (allIvs.length <= 1) return 50;
  const below = allIvs.filter((v) => v < currentIv).length;
  return Number(((below / allIvs.length) * 100).toFixed(1));
}

export function computeIvRankPct(allIvs: number[], currentIv: number): number {
  if (allIvs.length <= 1) return 50;
  const min = Math.min(...allIvs);
  const max = Math.max(...allIvs);
  if (max <= min) return 50;
  return Number((((currentIv - min) / (max - min)) * 100).toFixed(1));
}

export function classifyVrpRegime(vrpPct: number): VrpRegime {
  if (vrpPct >= 12) return 'VERY_RICH';
  if (vrpPct >= 5) return 'RICH';
  if (vrpPct >= 0) return 'FAIR';
  return 'CHEAP';
}

export function classifySellerVerdict(params: {
  vrpPct: number;
  heat30PlusPct: number;
  obsCount: number;
  latestDte: number | null;
}): SellerVerdict {
  if (params.latestDte !== null && params.latestDte <= 7) return 'AVOID';
  if (params.vrpPct < 0) return 'AVOID';
  if (params.vrpPct >= 12 && params.heat30PlusPct < 30 && params.obsCount >= 5) {
    return 'SELL_CANDIDATE';
  }
  if (params.vrpPct >= 5) return 'SPREAD_ONLY';
  return 'WATCH';
}

export interface ShortSlSweepRow {
  slLabel: string;
  slPct: number | null;
  trades: number;
  winRatePct: number;
  avgNetPct: number;
  profitFactor: number;
  worstLossPct: number;
  cappedCount: number;
}

export function computeShortSlSweepRows(
  observations: Array<{ sellerFullDayPct: number; maxHeatFullDayPct: number }>,
  options?: { includeCosts?: boolean; costPct?: number }
): { bestSlLabel: string; rows: ShortSlSweepRow[] } {
  const includeCosts = options?.includeCosts ?? true;
  const costPct = includeCosts
    ? Math.max(0, Math.min(5, Number.isFinite(options?.costPct) ? Number(options?.costPct) : 0.5))
    : 0;

  const levels: Array<number | null> = [15, 20, 25, 30, 40, 50, null];
  const rows: ShortSlSweepRow[] = levels.map((slPct) => {
    let wins = 0;
    let grossWin = 0;
    let grossLossAbs = 0;
    let sumNet = 0;
    let worst = 0;
    let capped = 0;

    for (const o of observations) {
      let net = o.sellerFullDayPct;
      if (slPct !== null && o.maxHeatFullDayPct >= slPct) {
        net = -slPct;
        capped++;
      } else if (slPct !== null && net < -slPct) {
        net = -slPct;
        capped++;
      }
      if (includeCosts && costPct > 0) net -= costPct;

      if (net > 0) {
        wins++;
        grossWin += net;
      } else if (net < 0) {
        grossLossAbs += Math.abs(net);
      }
      sumNet += net;
      if (net < worst) worst = net;
    }

    const n = observations.length;
    const pf = grossLossAbs > 0 ? grossWin / grossLossAbs : grossWin > 0 ? 99.9 : 0;
    return {
      slLabel: slPct === null ? 'No SL' : `+${slPct}%`,
      slPct,
      trades: n,
      winRatePct: n > 0 ? Number(((wins / n) * 100).toFixed(1)) : 0,
      avgNetPct: n > 0 ? Number((sumNet / n).toFixed(2)) : 0,
      profitFactor: Number(pf.toFixed(2)),
      worstLossPct: Number(worst.toFixed(2)),
      cappedCount: capped,
    };
  });

  const best = [...rows].sort((a, b) => b.profitFactor - a.profitFactor)[0];
  return { bestSlLabel: best?.slLabel ?? 'No SL', rows };
}
