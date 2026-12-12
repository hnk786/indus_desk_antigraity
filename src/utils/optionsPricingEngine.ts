export type OptionKind = 'CE' | 'PE';
export type PayoffInstrument = 'CE' | 'PE' | 'FUT' | 'EQ';
export type PayoffSide = 'BUY' | 'SELL';

export interface StrategyPayoffLeg {
  id: string;
  side: PayoffSide;
  instrument: PayoffInstrument;
  strike?: number;
  expiryDate: string; // YYYY-MM-DD
  lots: number;
  lotSize: number;
  entryPrice: number;
  ivPct: number; // e.g., 14.5
}

export interface BsmGreeksResult {
  price: number;
  delta: number;
  gamma: number;
  thetaPerDay: number;
  vegaPerPct: number;
}

export interface PayoffCurvePoint {
  spot: number;
  expiryPnl: number;
  targetPnl: number;
}

export interface LegGreeksSummary {
  legId: string;
  delta: number;
  gamma: number;
  thetaPerDay: number;
  vegaPerPct: number;
  currentMarkPrice: number;
  stressedPnl: number;
}

export interface StrategyPayoffAnalysis {
  curve: PayoffCurvePoint[];
  netPremiumInr: number; // +ve = net credit received, -ve = net debit paid
  isNetCredit: boolean;
  maxProfitInr: number;
  isUnlimitedProfit: boolean;
  maxLossInr: number; // negative magnitude or 0
  isUnlimitedLoss: boolean;
  riskRewardRatio: number | null;
  breakevens: number[];
  popPct: number;
  expectedMove1Sigma: { lower: number; upper: number; movePct: number };
  expectedMove2Sigma: { lower: number; upper: number; movePct: number };
  estimatedMarginInr: number;
  spotPnlNow: number;
  stressedPnl: number;
  stressedSpot: number;
  netGreeks: {
    delta: number;
    gamma: number;
    thetaPerDay: number;
    vegaPerPct: number;
  };
  perLeg: LegGreeksSummary[];
  nearestExpiryIso: string;
  nearestDteDays: number;
}

export const RISK_FREE_RATE_INR = 0.0675; // 6.75% RBI T-Bill proxy

export function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

/**
 * Abramowitz & Stegun 7.1.26 high-precision Normal CDF (max error < 1.5e-7).
 */
export function normCdf(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * ax);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erf = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * erf);
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(fromIso.slice(0, 10) + 'T00:00:00Z');
  const toMs = Date.parse(toIso.slice(0, 10) + 'T00:00:00Z');
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.max(0, (toMs - fromMs) / 86_400_000);
}

export function bsmPrice(
  spot: number,
  strike: number,
  tYears: number,
  rRate: number,
  sigma: number,
  type: OptionKind
): number {
  const s = Math.max(0.01, spot);
  const k = Math.max(0.01, strike);
  if (tYears <= 1e-6 || sigma <= 1e-6) {
    return type === 'CE' ? Math.max(0, s - k) : Math.max(0, k - s);
  }
  const sqrtT = Math.sqrt(tYears);
  const volSqrtT = sigma * sqrtT;
  const d1 = (Math.log(s / k) + (rRate + 0.5 * sigma * sigma) * tYears) / volSqrtT;
  const d2 = d1 - volSqrtT;
  const df = Math.exp(-rRate * tYears);
  if (type === 'CE') {
    return Math.max(0, s * normCdf(d1) - k * df * normCdf(d2));
  }
  return Math.max(0, k * df * normCdf(-d2) - s * normCdf(-d1));
}

export function bsmGreeks(
  spot: number,
  strike: number,
  tYears: number,
  rRate: number,
  sigma: number,
  type: OptionKind
): BsmGreeksResult {
  const s = Math.max(0.01, spot);
  const k = Math.max(0.01, strike);
  const safeT = Math.max(tYears, 1 / (365 * 24));
  const safeVol = Math.max(0.03, Math.min(2.5, sigma));
  const sqrtT = Math.sqrt(safeT);
  const volSqrtT = safeVol * sqrtT;
  const d1 = (Math.log(s / k) + (rRate + 0.5 * safeVol * safeVol) * safeT) / volSqrtT;
  const d2 = d1 - volSqrtT;
  const df = Math.exp(-rRate * safeT);
  const pdfD1 = normPdf(d1);

  if (tYears <= 1e-6) {
    const intrinsic = type === 'CE' ? Math.max(0, s - k) : Math.max(0, k - s);
    const delta =
      type === 'CE' ? (s > k ? 1 : s === k ? 0.5 : 0) : s < k ? -1 : s === k ? -0.5 : 0;
    return {
      price: intrinsic,
      delta,
      gamma: 0,
      thetaPerDay: 0,
      vegaPerPct: 0,
    };
  }

  const price =
    type === 'CE'
      ? Math.max(0, s * normCdf(d1) - k * df * normCdf(d2))
      : Math.max(0, k * df * normCdf(-d2) - s * normCdf(-d1));

  const delta = type === 'CE' ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = pdfD1 / (s * volSqrtT);

  const annualTheta =
    type === 'CE'
      ? -(s * pdfD1 * safeVol) / (2 * sqrtT) - rRate * k * df * normCdf(d2)
      : -(s * pdfD1 * safeVol) / (2 * sqrtT) + rRate * k * df * normCdf(-d2);

  const vegaPerPct = (s * pdfD1 * sqrtT) / 100; // per 1 percentage point IV move

  return {
    price,
    delta,
    gamma,
    thetaPerDay: annualTheta / 365,
    vegaPerPct,
  };
}

export interface BsmHigherOrderGreeks {
  vannaPerPct: number; // ∂Delta per +1% IV move
  charmPerDay: number; // Δ change over +1 calendar day elapsed
  vommaPerPctSq: number; // ∂Vega per +1% IV move (volga)
}

export function bsmHigherOrderGreeks(
  spot: number,
  strike: number,
  tYears: number,
  rRate: number,
  sigma: number
): BsmHigherOrderGreeks {
  if (tYears <= 1e-5) {
    return { vannaPerPct: 0, charmPerDay: 0, vommaPerPctSq: 0 };
  }
  const s = Math.max(0.01, spot);
  const k = Math.max(0.01, strike);
  const safeT = Math.max(tYears, 1 / (365 * 24));
  const safeVol = Math.max(0.03, Math.min(2.5, sigma));
  const sqrtT = Math.sqrt(safeT);
  const volSqrtT = safeVol * sqrtT;
  const d1 = (Math.log(s / k) + (rRate + 0.5 * safeVol * safeVol) * safeT) / volSqrtT;
  const d2 = d1 - volSqrtT;
  const pdfD1 = normPdf(d1);

  const vanna = (-pdfD1 * d2) / safeVol;
  const vannaPerPct = vanna / 100;

  // dDelta / d(time elapsed) per calendar day = -dDelta/dT / 365
  const dDeltaDt = -pdfD1 * ((2 * rRate * safeT - d2 * volSqrtT) / (2 * safeT * volSqrtT));
  const charmPerDay = -dDeltaDt / 365;

  const vegaPerPct = (s * pdfD1 * sqrtT) / 100;
  const vommaPerPctSq = (vegaPerPct * d1 * d2) / (safeVol * 100);

  return {
    vannaPerPct,
    charmPerDay,
    vommaPerPctSq,
  };
}

export function computeProbabilityOfTouch(
  spot: number,
  strike: number,
  tYears: number,
  rRate: number,
  sigma: number
): number {
  const s = Math.max(0.01, spot);
  const k = Math.max(0.01, strike);
  if (tYears <= 1e-6 || Math.abs(s - k) / s < 1e-5) {
    return Math.abs(s - k) / s < 1e-5 ? 100 : 0;
  }
  const safeVol = Math.max(0.04, Math.min(2.0, sigma));
  const sqrtT = Math.sqrt(tYears);
  const volSqrtT = safeVol * sqrtT;
  // Probability of touching upper/lower barrier using standard BSM reflection approximation (~ 2 * N(-|z|))
  const drift = (rRate - 0.5 * safeVol * safeVol) * tYears;
  const z = (Math.log(s / k) + drift) / volSqrtT;
  const probItm = k > s ? normCdf(z) : normCdf(-z);
  return Number(Math.min(99.9, Math.max(0.1, 2 * probItm * 100)).toFixed(1));
}

export function solveImpliedVol(
  marketPrice: number,
  spot: number,
  strike: number,
  tYears: number,
  rRate: number,
  type: OptionKind
): number {
  const intrinsic =
    type === 'CE' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  if (marketPrice <= intrinsic + 0.05 || tYears <= 1e-5) {
    return 0.145;
  }

  let low = 0.03;
  let high = 2.0;
  let mid = 0.18;

  for (let i = 0; i < 36; i++) {
    mid = 0.5 * (low + high);
    const px = bsmPrice(spot, strike, tYears, rRate, mid, type);
    const diff = px - marketPrice;
    if (Math.abs(diff) < 0.01) break;
    if (diff > 0) {
      high = mid;
    } else {
      low = mid;
    }
  }
  return Math.max(0.04, Math.min(1.8, mid));
}

function evaluateLegMark(
  leg: StrategyPayoffLeg,
  spot: number,
  evalDateIso: string,
  ivShockPct: number,
  rRate: number
): BsmGreeksResult {
  if (leg.instrument === 'EQ' || leg.instrument === 'FUT') {
    return {
      price: spot,
      delta: 1,
      gamma: 0,
      thetaPerDay: 0,
      vegaPerPct: 0,
    };
  }
  const strike = leg.strike ?? spot;
  const remDays = daysBetweenIso(evalDateIso, leg.expiryDate);
  const remYears = remDays / 365;
  const effectiveVol = Math.max(0.04, (leg.ivPct + ivShockPct) / 100);
  return bsmGreeks(spot, strike, remYears, rRate, effectiveVol, leg.instrument);
}

export function computeSingleLegPnl(leg: StrategyPayoffLeg, markPrice: number): number {
  const sideMult = leg.side === 'BUY' ? 1 : -1;
  const qty = Math.max(1, leg.lots) * Math.max(1, leg.lotSize);
  return sideMult * (markPrice - leg.entryPrice) * qty;
}

export function analyzeStrategyPayoff(params: {
  legs: StrategyPayoffLeg[];
  spotPrice: number;
  baseIvPct: number;
  todayIso?: string;
  targetDateIso?: string;
  spotShockPct?: number;
  ivShockPct?: number;
  riskFreeRate?: number;
  strikeStep?: number;
}): StrategyPayoffAnalysis {
  const {
    legs,
    spotPrice,
    baseIvPct,
    todayIso = new Date().toISOString().slice(0, 10),
    targetDateIso,
    spotShockPct = 0,
    ivShockPct = 0,
    riskFreeRate = RISK_FREE_RATE_INR,
    strikeStep = 50,
  } = params;

  const safeSpot = Math.max(1, spotPrice);
  const stressedSpot = Number((safeSpot * (1 + spotShockPct / 100)).toFixed(2));

  if (legs.length === 0) {
    const tDefault = 7 / 365;
    const vol = Math.max(0.05, baseIvPct / 100);
    const move1 = vol * Math.sqrt(tDefault);
    return {
      curve: [],
      netPremiumInr: 0,
      isNetCredit: false,
      maxProfitInr: 0,
      isUnlimitedProfit: false,
      maxLossInr: 0,
      isUnlimitedLoss: false,
      riskRewardRatio: null,
      breakevens: [],
      popPct: 0,
      expectedMove1Sigma: {
        lower: Number((safeSpot * Math.exp(-move1)).toFixed(2)),
        upper: Number((safeSpot * Math.exp(move1)).toFixed(2)),
        movePct: Number((move1 * 100).toFixed(2)),
      },
      expectedMove2Sigma: {
        lower: Number((safeSpot * Math.exp(-2 * move1)).toFixed(2)),
        upper: Number((safeSpot * Math.exp(2 * move1)).toFixed(2)),
        movePct: Number((2 * move1 * 100).toFixed(2)),
      },
      estimatedMarginInr: 0,
      spotPnlNow: 0,
      stressedPnl: 0,
      stressedSpot,
      netGreeks: { delta: 0, gamma: 0, thetaPerDay: 0, vegaPerPct: 0 },
      perLeg: [],
      nearestExpiryIso: todayIso,
      nearestDteDays: 0,
    };
  }

  // Find nearest expiry across derivative legs (fallback to todayIso + 7d if pure EQ)
  const sortedExpiries = Array.from(
    new Set(legs.map((l) => l.expiryDate).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));
  const nearestExpiryIso = sortedExpiries[0] ?? todayIso;
  const nearestDteDays = Math.max(0, daysBetweenIso(todayIso, nearestExpiryIso));
  const evalTargetDate = targetDateIso && targetDateIso >= todayIso ? targetDateIso : todayIso;

  // Determine critical spot bounds from spot and strikes
  const allStrikes = legs
    .filter((l) => l.instrument === 'CE' || l.instrument === 'PE')
    .map((l) => l.strike ?? safeSpot);
  const minStrike = allStrikes.length > 0 ? Math.min(...allStrikes) : safeSpot;
  const maxStrike = allStrikes.length > 0 ? Math.max(...allStrikes) : safeSpot;
  const span = Math.max(safeSpot * 0.18, (maxStrike - minStrike) * 0.8 + strikeStep * 6);
  const gridMin = Math.max(1, Math.min(safeSpot * 0.78, minStrike - span * 0.45));
  const gridMax = Math.max(safeSpot * 1.22, maxStrike + span * 0.45);

  const spotNodes = new Set<number>();
  const STEPS = 120;
  for (let i = 0; i <= STEPS; i++) {
    spotNodes.add(Number((gridMin + ((gridMax - gridMin) * i) / STEPS).toFixed(2)));
  }
  spotNodes.add(Number(safeSpot.toFixed(2)));
  spotNodes.add(stressedSpot);
  for (const k of allStrikes) {
    spotNodes.add(Number(k.toFixed(2)));
  }
  const sortedSpots = Array.from(spotNodes).sort((a, b) => a - b);

  // Build Payoff Curve:
  // `expiryPnl` is evaluated at `nearestExpiryIso` (so calendar/diagonal far legs keep remaining BSM time value!)
  // `targetPnl` is evaluated at `evalTargetDate` with `ivShockPct`
  const curve: PayoffCurvePoint[] = sortedSpots.map((s) => {
    let expiryPnl = 0;
    let targetPnl = 0;
    for (const leg of legs) {
      const expMark = evaluateLegMark(leg, s, nearestExpiryIso, 0, riskFreeRate);
      expiryPnl += computeSingleLegPnl(leg, expMark.price);

      const tgtMark = evaluateLegMark(leg, s, evalTargetDate, ivShockPct, riskFreeRate);
      targetPnl += computeSingleLegPnl(leg, tgtMark.price);
    }
    return {
      spot: s,
      expiryPnl: Number(expiryPnl.toFixed(2)),
      targetPnl: Number(targetPnl.toFixed(2)),
    };
  });

  // Net option premium (for OPT legs only: SELL = +, BUY = -)
  let netPremiumInr = 0;
  for (const leg of legs) {
    if (leg.instrument === 'CE' || leg.instrument === 'PE') {
      const qty = Math.max(1, leg.lots) * Math.max(1, leg.lotSize);
      netPremiumInr += (leg.side === 'SELL' ? 1 : -1) * leg.entryPrice * qty;
    }
  }
  netPremiumInr = Number(netPremiumInr.toFixed(2));

  // Analytical tail slopes at S -> 0 and S -> Infinity to accurately detect unlimited profit/loss
  let upsideSlopePerRupee = 0; // slope as S -> Infinity: CE + FUT + EQ
  let downsideSlopePerRupee = 0; // slope as S -> 0 (dPayoff / dS from 0 upward): -PE + FUT + EQ
  for (const leg of legs) {
    const qty = Math.max(1, leg.lots) * Math.max(1, leg.lotSize);
    const sign = leg.side === 'BUY' ? 1 : -1;
    if (leg.instrument === 'CE' || leg.instrument === 'FUT' || leg.instrument === 'EQ') {
      upsideSlopePerRupee += sign * qty;
    }
    if (leg.instrument === 'FUT' || leg.instrument === 'EQ') {
      downsideSlopePerRupee += sign * qty;
    } else if (leg.instrument === 'PE') {
      // As S drops toward 0, PE intrinsic = K - S, so d/dS = -1, meaning as S falls, buyer gains +qty/rupee
      downsideSlopePerRupee += -sign * qty;
    }
  }

  const isUnlimitedProfit = upsideSlopePerRupee > 1e-6;
  // On downside, S cannot go below 0, so technically downside loss is bounded at S=0;
  // however for naked short puts / short calls above K, Indian desks classify upside short-call / unhedged short-put tail appropriately:
  const hasUncappedUpsideLoss = upsideSlopePerRupee < -1e-6;
  const hasUncappedDownsideExposure = downsideSlopePerRupee > 1e-6; // e.g. naked short PE or long FUT
  const isUnlimitedLoss = hasUncappedUpsideLoss;

  // Evaluate at S=0.01 as extreme left bound too
  let pnlAtZero = 0;
  for (const leg of legs) {
    const m0 = evaluateLegMark(leg, 0.01, nearestExpiryIso, 0, riskFreeRate);
    pnlAtZero += computeSingleLegPnl(leg, m0.price);
  }
  const expiryPnls = curve.map((c) => c.expiryPnl);
  const maxGridProfit = Math.max(pnlAtZero, ...expiryPnls);
  const minGridLoss = Math.min(pnlAtZero, ...expiryPnls);

  const maxProfitInr = isUnlimitedProfit ? Infinity : Number(maxGridProfit.toFixed(2));
  const maxLossInr = isUnlimitedLoss
    ? -Infinity
    : Number(
        (hasUncappedDownsideExposure ? Math.min(minGridLoss, pnlAtZero) : minGridLoss).toFixed(2)
      );

  const riskRewardRatio =
    Number.isFinite(maxProfitInr) &&
    Number.isFinite(maxLossInr) &&
    maxLossInr < -1
      ? Number((maxProfitInr / Math.abs(maxLossInr)).toFixed(2))
      : null;

  // Exact zero-crossing breakevens
  const breakevens: number[] = [];
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1];
    const curr = curve[i];
    if ((prev.expiryPnl < 0 && curr.expiryPnl >= 0) || (prev.expiryPnl > 0 && curr.expiryPnl <= 0)) {
      const denom = curr.expiryPnl - prev.expiryPnl;
      if (Math.abs(denom) > 1e-9) {
        const frac = (0 - prev.expiryPnl) / denom;
        const be = Number((prev.spot + frac * (curr.spot - prev.spot)).toFixed(2));
        if (breakevens.length === 0 || Math.abs(breakevens[breakevens.length - 1] - be) > 0.5) {
          breakevens.push(be);
        }
      }
    }
  }

  // Exact Log-Normal Probability of Profit (PoP %)
  const optionLegs = legs.filter((l) => l.instrument === 'CE' || l.instrument === 'PE');
  const effectiveIvPct =
    optionLegs.length > 0
      ? optionLegs.reduce((acc, l) => acc + l.ivPct, 0) / optionLegs.length
      : baseIvPct;
  const sigma = Math.max(0.05, effectiveIvPct / 100);
  const tForPop = Math.max(1 / 365, nearestDteDays / 365);
  const mu = riskFreeRate - 0.5 * sigma * sigma;
  const denomPop = sigma * Math.sqrt(tForPop);

  let popProb = 0;
  // Integrate from ~0.1x spot to ~4x spot in 120 intervals + exact left/right tails
  const leftTailSpot = curve[0].spot;
  const rightTailSpot = curve[curve.length - 1].spot;
  if (curve[0].expiryPnl > 0) {
    const zLeft = (Math.log(leftTailSpot / safeSpot) - mu * tForPop) / denomPop;
    popProb += normCdf(zLeft);
  }
  for (let i = 1; i < curve.length; i++) {
    const p1 = curve[i - 1];
    const p2 = curve[i];
    const midPnl = 0.5 * (p1.expiryPnl + p2.expiryPnl);
    if (midPnl > 0) {
      const z1 = (Math.log(p1.spot / safeSpot) - mu * tForPop) / denomPop;
      const z2 = (Math.log(p2.spot / safeSpot) - mu * tForPop) / denomPop;
      popProb += Math.max(0, normCdf(z2) - normCdf(z1));
    }
  }
  if (curve[curve.length - 1].expiryPnl > 0) {
    const zRight = (Math.log(rightTailSpot / safeSpot) - mu * tForPop) / denomPop;
    popProb += Math.max(0, 1 - normCdf(zRight));
  }
  const popPct = Number(Math.max(0, Math.min(99.9, popProb * 100)).toFixed(1));

  // 1-sigma & 2-sigma expected moves
  const move1 = sigma * Math.sqrt(tForPop);
  const expectedMove1Sigma = {
    lower: Number((safeSpot * Math.exp(-move1)).toFixed(2)),
    upper: Number((safeSpot * Math.exp(move1)).toFixed(2)),
    movePct: Number((move1 * 100).toFixed(2)),
  };
  const expectedMove2Sigma = {
    lower: Number((safeSpot * Math.exp(-2 * move1)).toFixed(2)),
    upper: Number((safeSpot * Math.exp(2 * move1)).toFixed(2)),
    movePct: Number((2 * move1 * 100).toFixed(2)),
  };

  // Current & Stressed Greeks + P&L
  let totalDelta = 0;
  let totalGamma = 0;
  let totalTheta = 0;
  let totalVega = 0;
  let spotPnlNow = 0;
  let stressedPnl = 0;
  const perLeg: LegGreeksSummary[] = [];

  for (const leg of legs) {
    const qty = Math.max(1, leg.lots) * Math.max(1, leg.lotSize);
    const sideSign = leg.side === 'BUY' ? 1 : -1;

    const nowMark = evaluateLegMark(leg, safeSpot, todayIso, 0, riskFreeRate);
    spotPnlNow += computeSingleLegPnl(leg, nowMark.price);

    const stressMark = evaluateLegMark(leg, stressedSpot, evalTargetDate, ivShockPct, riskFreeRate);
    const legStressPnl = computeSingleLegPnl(leg, stressMark.price);
    stressedPnl += legStressPnl;

    // Normalize portfolio delta in lot-equivalent units (each lot/share scaled cleanly)
    const legDelta = sideSign * stressMark.delta * Math.max(1, leg.lots);
    const legGamma = sideSign * stressMark.gamma * qty;
    const legTheta = sideSign * stressMark.thetaPerDay * qty;
    const legVega = sideSign * stressMark.vegaPerPct * qty;

    totalDelta += legDelta;
    totalGamma += legGamma;
    totalTheta += legTheta;
    totalVega += legVega;

    perLeg.push({
      legId: leg.id,
      delta: Number(legDelta.toFixed(3)),
      gamma: Number(legGamma.toFixed(4)),
      thetaPerDay: Number(legTheta.toFixed(2)),
      vegaPerPct: Number(legVega.toFixed(2)),
      currentMarkPrice: Number(stressMark.price.toFixed(2)),
      stressedPnl: Number(legStressPnl.toFixed(2)),
    });
  }

  // Hedge-aware SPAN + Exposure Margin Estimator (INR)
  let grossShortOptionNotional = 0;
  let futuresNotional = 0;
  let equityNotional = 0;
  let longOptionCost = 0;
  let hedgedLongOptQty = 0;
  let nakedShortOptQty = 0;

  for (const leg of legs) {
    const qty = Math.max(1, leg.lots) * Math.max(1, leg.lotSize);
    if (leg.instrument === 'EQ') {
      equityNotional += safeSpot * qty;
    } else if (leg.instrument === 'FUT') {
      futuresNotional += safeSpot * qty;
    } else if (leg.side === 'BUY') {
      longOptionCost += leg.entryPrice * qty;
      hedgedLongOptQty += qty;
    } else {
      grossShortOptionNotional += safeSpot * qty;
      nakedShortOptQty += qty;
    }
  }

  let optShortMargin = 0;
  if (nakedShortOptQty > 0) {
    const hedgeFraction = Math.min(0.7, hedgedLongOptQty / Math.max(1, nakedShortOptQty));
    // Defined-risk credit spread gets ~65% SPAN margin benefit on NSE/BSE
    const baseSpanRate = 0.145;
    const effectiveRate = baseSpanRate * (1 - hedgeFraction * 0.65);
    const floorDefinedLoss =
      Number.isFinite(maxLossInr) && maxLossInr < 0 ? Math.abs(maxLossInr) * 1.15 : 0;
    optShortMargin = Math.max(floorDefinedLoss, grossShortOptionNotional * effectiveRate);
  }

  const estimatedMarginInr = Math.round(
    longOptionCost +
      optShortMargin +
      futuresNotional * 0.15 +
      equityNotional * 0.25
  );

  return {
    curve,
    netPremiumInr,
    isNetCredit: netPremiumInr > 0,
    maxProfitInr,
    isUnlimitedProfit,
    maxLossInr,
    isUnlimitedLoss,
    riskRewardRatio,
    breakevens,
    popPct,
    expectedMove1Sigma,
    expectedMove2Sigma,
    estimatedMarginInr,
    spotPnlNow: Number(spotPnlNow.toFixed(2)),
    stressedPnl: Number(stressedPnl.toFixed(2)),
    stressedSpot,
    netGreeks: {
      delta: Number(totalDelta.toFixed(3)),
      gamma: Number(totalGamma.toFixed(4)),
      thetaPerDay: Number(totalTheta.toFixed(2)),
      vegaPerPct: Number(totalVega.toFixed(2)),
    },
    perLeg,
    nearestExpiryIso,
    nearestDteDays,
  };
}
