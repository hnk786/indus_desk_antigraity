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

function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989422804014327 * Math.exp(-0.5 * x * x);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}

function blackScholesPrice(params: {
  spot: number;
  strike: number;
  tYears: number;
  sigma: number;
  r: number;
  optType: 'CE' | 'PE';
}): number {
  const { spot, strike, tYears, sigma, r, optType } = params;
  const sqrtT = Math.sqrt(tYears);
  const d1 = (Math.log(spot / strike) + (r + 0.5 * sigma * sigma) * tYears) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const disc = Math.exp(-r * tYears);
  if (optType === 'CE') {
    return spot * normalCdf(d1) - strike * disc * normalCdf(d2);
  }
  return strike * disc * normalCdf(-d2) - spot * normalCdf(-d1);
}

/**
 * Exact zero-dependency Black-Scholes Implied Volatility solver via bisection.
 * Handles ITM/OTM strikes and short DTE far more accurately than Brenner-Subrahmanyam;
 * falls back cleanly to computeApproxAtmIvPct if outside intrinsic/numerical bounds.
 */
export function computeBlackScholesIvPct(params: {
  optionPrice: number;
  spotPrice: number;
  strike: number;
  dte: number;
  optType: 'CE' | 'PE';
  riskFreeRate?: number;
}): number | null {
  const { optionPrice, spotPrice, strike, dte, optType } = params;
  if (!(optionPrice > 0) || !(spotPrice > 0) || !(strike > 0) || !(dte > 0)) return null;
  const r = params.riskFreeRate ?? 0.068;
  const tYears = Math.max(1 / 365, dte / 365);
  const intrinsic =
    optType === 'CE'
      ? Math.max(0, spotPrice - strike * Math.exp(-r * tYears))
      : Math.max(0, strike * Math.exp(-r * tYears) - spotPrice);

  if (optionPrice <= intrinsic + 0.01) {
    return computeApproxAtmIvPct({ optionPrice, spotPrice, dte });
  }

  let lo = 0.01;
  let hi = 2.0;
  const loPx = blackScholesPrice({ spot: spotPrice, strike, tYears, sigma: lo, r, optType });
  const hiPx = blackScholesPrice({ spot: spotPrice, strike, tYears, sigma: hi, r, optType });
  if (optionPrice < loPx || optionPrice > hiPx) {
    return computeApproxAtmIvPct({ optionPrice, spotPrice, dte });
  }

  for (let i = 0; i < 42; i++) {
    const mid = (lo + hi) * 0.5;
    const px = blackScholesPrice({ spot: spotPrice, strike, tYears, sigma: mid, r, optType });
    if (Math.abs(px - optionPrice) < 0.005) {
      const ivPct = mid * 100;
      return ivPct >= 5 && ivPct <= 150 ? Number(ivPct.toFixed(2)) : null;
    }
    if (px < optionPrice) lo = mid;
    else hi = mid;
  }
  const finalIv = ((lo + hi) * 0.5) * 100;
  return finalIv >= 5 && finalIv <= 150 ? Number(finalIv.toFixed(2)) : null;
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

/**
 * Estimates typical NSE stock option strike increment from spot price.
 */
export function estimateOptionStrikeStep(spotPrice: number): number {
  if (!Number.isFinite(spotPrice) || spotPrice <= 0) return 10;
  if (spotPrice >= 10000) return 200;
  if (spotPrice >= 5000) return 100;
  if (spotPrice >= 2500) return 50;
  if (spotPrice >= 1000) return 20;
  if (spotPrice >= 500) return 10;
  if (spotPrice >= 200) return 5;
  if (spotPrice >= 100) return 2.5;
  return 1;
}

export interface CreditSpreadBlueprint {
  ticker: string;
  expiry: string;
  dte: number;
  dteSafe: boolean;
  optType: 'CE' | 'PE';
  strategyLabel: string;
  shortStrike: number;
  wing2Strike: number;
  wing3Strike: number;
  strikeStep: number;
  defaultWingSteps: 2 | 3;
  shortSlPct: number;
  vrpPct: number;
  currentIvPct: number;
  ivpPct: number;
  hv20Pct: number;
  telegramText: string;
}

export function buildCreditSpreadBlueprint(params: {
  ticker: string;
  expiry: string;
  dte: number;
  spotPrice: number;
  shortStrike: number;
  optType: 'CE' | 'PE';
  currentIvPct: number;
  ivpPct: number;
  hv20Pct: number;
  vrpPct: number;
  shortSlPct?: number;
  defaultWingSteps?: 2 | 3;
}): CreditSpreadBlueprint {
  const strikeStep = estimateOptionStrikeStep(params.spotPrice);
  const dir = params.optType === 'CE' ? 1 : -1;
  const wing2Strike = Number((params.shortStrike + dir * strikeStep * 2).toFixed(2));
  const wing3Strike = Number((params.shortStrike + dir * strikeStep * 3).toFixed(2));
  const defaultWingSteps = params.defaultWingSteps ?? 2;
  const shortSlPct = params.shortSlPct ?? 40;
  const dteSafe = params.dte > 7;
  const strategyLabel = params.optType === 'CE' ? 'Bear Call Credit Spread' : 'Bull Put Credit Spread';
  const defaultWing = defaultWingSteps === 2 ? wing2Strike : wing3Strike;

  const telegramText = [
    `🛡️ *VectorEdge ${strategyLabel}*`,
    `*${params.ticker}* · Expiry ${params.expiry} (${params.dte} DTE${dteSafe ? '' : ' ⚠️ GAMMA WEEK'})`,
    `SELL ${params.shortStrike} ${params.optType}  |  BUY ${defaultWing} ${params.optType} (${defaultWingSteps}-step wing, alt: ${wing3Strike})`,
    `IV ${params.currentIvPct.toFixed(1)}% (IVP ${params.ivpPct.toFixed(0)}%) · HV20 ${params.hv20Pct.toFixed(1)}% · VRP ${params.vrpPct > 0 ? '+' : ''}${params.vrpPct.toFixed(1)}%`,
    `Short Leg SL: +${shortSlPct}% (defined-risk wing capped)`,
  ].join('\n');

  return {
    ticker: params.ticker,
    expiry: params.expiry,
    dte: params.dte,
    dteSafe,
    optType: params.optType,
    strategyLabel,
    shortStrike: params.shortStrike,
    wing2Strike,
    wing3Strike,
    strikeStep,
    defaultWingSteps,
    shortSlPct,
    vrpPct: params.vrpPct,
    currentIvPct: params.currentIvPct,
    ivpPct: params.ivpPct,
    hv20Pct: params.hv20Pct,
    telegramText,
  };
}

export interface DteBucketRow {
  key: 'DTE_0_3' | 'DTE_4_7' | 'DTE_8_14' | 'DTE_15_PLUS';
  label: string;
  obs: number;
  avgIvPct: number;
  avgVrpPct: number;
  fullDayWinPct: number;
  avgFullDayPct: number;
  heat30PlusPct: number;
  isGammaTrap: boolean;
}

export function computeDteBucketStats(
  observations: Array<{
    dte: number;
    approxIvPct: number;
    vrpPct: number;
    sellerFullDayPct: number;
    maxHeatFullDayPct: number;
  }>
): DteBucketRow[] {
  const defs: Array<{
    key: DteBucketRow['key'];
    label: string;
    isGammaTrap: boolean;
    pred: (dte: number) => boolean;
  }> = [
    { key: 'DTE_0_3', label: '0–3 DTE (Expiry Panic)', isGammaTrap: true, pred: (d) => d >= 0 && d <= 3 },
    { key: 'DTE_4_7', label: '4–7 DTE (Expiry Week)', isGammaTrap: true, pred: (d) => d >= 4 && d <= 7 },
    { key: 'DTE_8_14', label: '8–14 DTE (Sweet Spot)', isGammaTrap: false, pred: (d) => d >= 8 && d <= 14 },
    { key: 'DTE_15_PLUS', label: '15+ DTE (Low Gamma)', isGammaTrap: false, pred: (d) => d >= 15 },
  ];

  return defs.map((def) => {
    const list = observations.filter((o) => def.pred(o.dte));
    const n = list.length;
    const avg = (fn: (x: (typeof observations)[number]) => number) =>
      n > 0 ? list.reduce((a, x) => a + fn(x), 0) / n : 0;
    return {
      key: def.key,
      label: def.label,
      obs: n,
      avgIvPct: Number(avg((x) => x.approxIvPct).toFixed(1)),
      avgVrpPct: Number(avg((x) => x.vrpPct).toFixed(1)),
      fullDayWinPct: n > 0 ? Number(((list.filter((x) => x.sellerFullDayPct > 0).length / n) * 100).toFixed(1)) : 0,
      avgFullDayPct: Number(avg((x) => x.sellerFullDayPct).toFixed(2)),
      heat30PlusPct: n > 0 ? Number(((list.filter((x) => x.maxHeatFullDayPct >= 30).length / n) * 100).toFixed(1)) : 0,
      isGammaTrap: def.isGammaTrap,
    };
  });
}
