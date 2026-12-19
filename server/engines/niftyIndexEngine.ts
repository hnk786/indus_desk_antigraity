import type { StockRecord, TapeInstrument } from '../../src/types/market.ts';
import type {
  MarketRegimeGovernorSnapshot,
  OiWallAssessment,
} from './algoIntelligenceEngine.ts';
import type { AltronHudSnapshot } from './altronEngine.ts';
import type {
  DerivativesPositioningPulse,
  MarketBreadthInternals,
} from './breadthAndDerivativesEngine.ts';
import type { GfsSnapshot } from './gfsEngine.ts';
import type { HilegaMilegaSnapshot } from './hilegaMilegaEngine.ts';
import {
  assertAllowedIndexOiSymbol,
  type AllowedIndexOiSymbol,
  type IndexOiAssessment,
} from './indexOiEngine.ts';

export type NiftyTradingHorizon = 'INTRADAY' | 'SWING';

export type NiftyPlaybookType =
  | 'TREND_BULL'
  | 'TREND_BEAR'
  | 'RANGE_PIN_CONDOR'
  | 'STAND_ASIDE';

export type NiftyConvictionGrade = 'A+' | 'A' | 'B' | 'STAND_ASIDE';

export interface NiftyHeavyweightMember {
  ticker: string;
  weightPct: number;
  change1dPct: number;
  above50Dma: boolean;
  cmp: number;
}

export interface NiftyHeavyweightBreadth {
  totalChecked: number;
  advancers: number;
  decliners: number;
  advancePct: number;
  weightedChangePct: number;
  bankNiftyChangePct: number | null;
  score: number; // -100 to +100
  alignedSide: 'BULL' | 'BEAR' | 'MIXED';
  topLeaders: NiftyHeavyweightMember[];
  topLaggards: NiftyHeavyweightMember[];
  summary: string;
}

export interface NiftyPlaybookLeg {
  legId: string;
  side: 'BUY' | 'SELL';
  instrument: 'CE' | 'PE' | 'FUT';
  strike?: number;
  expiryDate: string;
  lots: number;
  lotSize: number;
  estimatedPrice: number;
  ivPct: number;
  role: string;
}

export interface NiftyChainRowLite {
  strike: number;
  ce: { ltp?: number; iv?: number; oi?: number; chgOi?: number };
  pe: { ltp?: number; iv?: number; oi?: number; chgOi?: number };
}

export interface NiftyIndexDecisionInput {
  symbol?: AllowedIndexOiSymbol;
  spotPrice: number;
  vixLevel: number | null;
  vixChangePct: number | null;
  dteDays: number;
  expiryIso: string;
  lotSize: number;
  strikeStep: number;
  lots?: number;
  horizon: NiftyTradingHorizon;
  regime: MarketRegimeGovernorSnapshot;
  breadthInternals: MarketBreadthInternals;
  fiiPulse: DerivativesPositioningPulse | null;
  heavyweightBreadth: NiftyHeavyweightBreadth;
  altronHud: AltronHudSnapshot | null;
  gfsSnapshot: GfsSnapshot | null;
  hm15m: HilegaMilegaSnapshot | null;
  hm1h: HilegaMilegaSnapshot | null;
  hm1d: HilegaMilegaSnapshot | null;
  oiWall: OiWallAssessment | null;
  indexOi?: IndexOiAssessment | null;
  maxPainStrike: number | null;
  atmIvPct: number | null;
  ivRank: number | null;
  chainRows?: NiftyChainRowLite[];
}

export interface NiftyPillarScores {
  macroFlow: number; // -100..+100
  heavyweights: number; // -100..+100
  structureOrb: number; // -100..+100
  hilegaEarly: number; // -100..+100
  optionChain: number; // -100..+100
}

export interface NiftyRiskPlan {
  spotStopLoss: number | null;
  spotTarget1: number | null;
  spotTarget2: number | null;
  trailRule: string;
  timeStopIst: string;
  netPremiumInr: number; // +ve credit, -ve debit
  maxProfitInr: number | null;
  maxLossInr: number;
  estimatedMarginInr: number;
}

export interface NiftyIndexDecision {
  symbol: AllowedIndexOiSymbol;
  spotPrice: number;
  horizon: NiftyTradingHorizon;
  playbook: NiftyPlaybookType;
  playbookTitle: string;
  vehicleLabel: string;
  side: 'LONG' | 'SHORT' | 'NEUTRAL';
  compositeScore: number; // -100..+100
  conviction: NiftyConvictionGrade;
  oiAvailable: boolean;
  pillarScores: NiftyPillarScores;
  recommendedLegs: NiftyPlaybookLeg[];
  riskPlan: NiftyRiskPlan;
  rationale: string[];
  warnings: string[];
  generatedAtIso: string;
}

export const NIFTY_HEAVYWEIGHT_WEIGHTS: Record<string, number> = {
  HDFCBANK: 12.2,
  RELIANCE: 9.2,
  ICICIBANK: 8.1,
  INFY: 6.0,
  BHARTIARTL: 4.2,
  LT: 4.1,
  ITC: 4.0,
  TCS: 3.9,
  SBIN: 3.2,
  AXISBANK: 3.1,
  KOTAKBANK: 2.6,
  'M&M': 2.5,
  BAJFINANCE: 2.3,
  HINDUNILVR: 2.1,
  MARUTI: 1.7,
};

export const SENSEX_HEAVYWEIGHT_WEIGHTS: Record<string, number> = {
  HDFCBANK: 14.0,
  RELIANCE: 10.6,
  ICICIBANK: 9.4,
  INFY: 6.8,
  BHARTIARTL: 4.8,
  LT: 4.7,
  ITC: 4.6,
  TCS: 4.4,
  SBIN: 3.6,
  AXISBANK: 3.5,
  KOTAKBANK: 3.0,
  'M&M': 2.8,
  BAJFINANCE: 2.6,
  HINDUNILVR: 2.4,
  MARUTI: 1.9,
  SUNPHARMA: 1.9,
  TITAN: 1.6,
  NTPC: 1.6,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function roundStrike(price: number, step: number): number {
  const s = Math.max(25, step);
  return Math.round(price / s) * s;
}

function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p =
    d *
    t *
    (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

/**
 * Lightweight BSM European option price fallback when live broker option LTP is unavailable.
 */
export function estimateNiftyOptionPriceBsm(params: {
  spot: number;
  strike: number;
  instrument: 'CE' | 'PE';
  dteDays: number;
  ivPct: number;
}): number {
  const { spot, strike, instrument, dteDays, ivPct } = params;
  if (spot <= 0 || strike <= 0) return 0;
  const t = Math.max(0.25 / 365, dteDays / 365);
  const vol = Math.max(0.08, ivPct / 100);
  const r = 0.068;
  const sqrtT = Math.sqrt(t);
  const d1 = (Math.log(spot / strike) + (r + 0.5 * vol * vol) * t) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  const disc = Math.exp(-r * t);
  const px =
    instrument === 'CE'
      ? spot * normalCdf(d1) - strike * disc * normalCdf(d2)
      : strike * disc * normalCdf(-d2) - spot * normalCdf(-d1);
  return Math.max(1.5, round2(px));
}

function resolveLegPremium(params: {
  spot: number;
  strike: number;
  instrument: 'CE' | 'PE';
  dteDays: number;
  fallbackIvPct: number;
  chainRows?: NiftyChainRowLite[];
}): { price: number; ivPct: number } {
  const match = params.chainRows?.find((r) => Math.abs(r.strike - params.strike) < 0.5);
  const legQuote = match ? (params.instrument === 'CE' ? match.ce : match.pe) : null;
  const ltp = legQuote?.ltp;
  const iv = legQuote?.iv && legQuote.iv > 2 ? legQuote.iv : params.fallbackIvPct;
  if (typeof ltp === 'number' && Number.isFinite(ltp) && ltp > 0) {
    return { price: round2(ltp), ivPct: round2(iv) };
  }
  return {
    price: estimateNiftyOptionPriceBsm({
      spot: params.spot,
      strike: params.strike,
      instrument: params.instrument,
      dteDays: params.dteDays,
      ivPct: iv,
    }),
    ivPct: round2(iv),
  };
}

/**
 * Pillar 2: Computes constituent heavyweight participation & BankNifty sync for NIFTY or SENSEX.
 */
export function computeIndexHeavyweightBreadth(
  symbol: AllowedIndexOiSymbol,
  stocks: StockRecord[],
  tape: TapeInstrument[]
): NiftyHeavyweightBreadth {
  const weightTable = symbol === 'SENSEX' ? SENSEX_HEAVYWEIGHT_WEIGHTS : NIFTY_HEAVYWEIGHT_WEIGHTS;
  const byTicker = new Map(stocks.map((s) => [s.ticker.trim().toUpperCase(), s]));
  const members: NiftyHeavyweightMember[] = [];
  let weightSum = 0;
  let weightedPctSum = 0;
  let advancers = 0;
  let decliners = 0;

  for (const [ticker, weightPct] of Object.entries(weightTable)) {
    const s = byTicker.get(ticker);
    if (!s || !Number.isFinite(s.cmp) || s.cmp <= 0) continue;
    const chg = Number.isFinite(s.change1dPct) ? s.change1dPct : 0;
    members.push({
      ticker,
      weightPct,
      change1dPct: round2(chg),
      above50Dma: Boolean(s.above50Dma),
      cmp: round2(s.cmp),
    });
    weightSum += weightPct;
    weightedPctSum += chg * weightPct;
    if (chg > 0.05) advancers++;
    else if (chg < -0.05) decliners++;
  }

  const totalChecked = members.length;
  const advancePct = totalChecked > 0 ? Math.round((advancers / totalChecked) * 100) : 50;
  const weightedChangePct = weightSum > 0 ? round2(weightedPctSum / weightSum) : 0;

  const bankTape = tape.find((t) => /^(BANK NIFTY|BANKNIFTY|\^NSEBANK)$/i.test(t.symbol.trim()));
  const bankNiftyChangePct =
    bankTape && Number.isFinite(bankTape.change1dPct) ? round2(bankTape.change1dPct) : null;

  const breadthPart = (advancePct - 50) * 1.1;
  const weightedPart = clamp(weightedChangePct * 28, -35, 35);
  const bnfPart =
    bankNiftyChangePct !== null ? clamp(bankNiftyChangePct * 15, -20, 20) : 0;
  const score = Math.round(clamp(breadthPart + weightedPart + bnfPart, -100, 100));

  const alignedSide: NiftyHeavyweightBreadth['alignedSide'] =
    score >= 22 && advancePct >= 53
      ? 'BULL'
      : score <= -22 && advancePct <= 47
        ? 'BEAR'
        : 'MIXED';

  const sortedDesc = [...members].sort((a, b) => b.change1dPct - a.change1dPct);
  const topLeaders = sortedDesc.slice(0, 3);
  const topLaggards = [...sortedDesc].reverse().slice(0, 3);

  const bnfNote =
    bankNiftyChangePct !== null
      ? ` · BankNifty ${bankNiftyChangePct >= 0 ? '+' : ''}${bankNiftyChangePct.toFixed(2)}%`
      : '';
  const idxLabel = symbol === 'SENSEX' ? 'Sensex-30' : 'Nifty-50';
  const summary = `${advancers}/${totalChecked} ${idxLabel} heavyweights green (${advancePct}% · wtd ${weightedChangePct >= 0 ? '+' : ''}${weightedChangePct}%${bnfNote})`;

  return {
    totalChecked,
    advancers,
    decliners,
    advancePct,
    weightedChangePct,
    bankNiftyChangePct,
    score,
    alignedSide,
    topLeaders,
    topLaggards,
    summary,
  };
}

export function computeNiftyHeavyweightBreadth(
  stocks: StockRecord[],
  tape: TapeInstrument[]
): NiftyHeavyweightBreadth {
  return computeIndexHeavyweightBreadth('NIFTY', stocks, tape);
}

function scoreHilegaSnapshot(snap: HilegaMilegaSnapshot | null): number {
  if (!snap) return 0;
  if (snap.signal === 'SQUEEZE_SKIP') return 0;
  switch (snap.signal) {
    case 'EARLY_BULL_DIV':
      return 85;
    case 'BOTTOM_REVERSAL_BUY':
      return 82;
    case 'EARLY_BUY_TURN':
      return 80;
    case 'HIGH_BREAKOUT_LONG':
      return 76;
    case 'EARLY_WMA_HOOK':
      return 70;
    case 'BUY_ENTRY':
    case 'PULLBACK_20EMA':
    case 'ADV_HIGH_BREAK':
      return 72;
    case 'ADD_LONG_20SMA':
      return 68;
    case 'ADD_STRENGTH':
      return 62;
    case 'BOTTOM_ZONE':
    case 'EXIT_SHORT':
      return 35;
    case 'EARLY_TRIM':
      return -35;
    case 'TOP_ZONE':
      return -20;
    case 'ADD_SHORT_20SMA':
      return -68;
    case 'EXIT_LONG':
      return -72;
    case 'EARLY_BEAR_DIV':
    case 'LOW_BREAKDOWN_SHORT':
      return -80;
    case 'EARLY_FULL_EXIT':
    case 'FULL_EXIT':
      return -78;
    case 'TOP_REVERSAL_SHORT':
    case 'EARLY_SHORT':
    case 'ADV_LOW_BREAK':
      return -82;
    default:
      if (snap.side === 'LONG') return 30;
      if (snap.side === 'SHORT') return -30;
      return 0;
  }
}

/**
 * Core 5-pillar Index Decision & Regime-Adaptive Playbook Engine (strictly NIFTY & SENSEX only).
 */
export function evaluateNiftyIndexDecision(
  input: NiftyIndexDecisionInput
): NiftyIndexDecision {
  const symbol = assertAllowedIndexOiSymbol(input.symbol ?? 'NIFTY');
  if (!symbol) {
    throw new Error('Index OI Trading System is strictly restricted to NIFTY and SENSEX only.');
  }

  const {
    spotPrice,
    vixLevel,
    vixChangePct,
    dteDays,
    expiryIso,
    lotSize,
    strikeStep,
    horizon,
    regime,
    breadthInternals,
    fiiPulse,
    heavyweightBreadth,
    altronHud,
    gfsSnapshot,
    hm15m,
    hm1h,
    hm1d,
    oiWall,
    indexOi,
    maxPainStrike,
    atmIvPct,
    ivRank,
    chainRows,
  } = input;

  const lots = Math.max(1, Math.round(input.lots ?? 1));
  const rationale: string[] = [];
  const warnings: string[] = [];

  // 1. Pillar 1: Macro, VIX & FII Flows (-100..+100)
  let macroFlow = 0;
  if (regime.regime === 'TREND_UP') macroFlow += 35;
  else if (regime.regime === 'RISK_OFF_SELL') macroFlow -= 42;
  if (breadthInternals.regime === 'STRONG_BULL') macroFlow += 20;
  else if (breadthInternals.regime === 'CONSTRUCTIVE') macroFlow += 10;
  else if (breadthInternals.regime === 'DISTRIBUTION') macroFlow -= 15;
  else if (breadthInternals.regime === 'CAPITULATION') macroFlow -= 30;

  if (fiiPulse) {
    if (fiiPulse.stance === 'RISK_ON_BULLISH') macroFlow += 32;
    else if (fiiPulse.stance === 'DEFENSIVE_BEARISH') macroFlow -= 32;
    else macroFlow += clamp(fiiPulse.fiiIndexFutCr / 100, -15, 15);
  }
  if (vixChangePct !== null) {
    if (vixChangePct >= 7.5) macroFlow -= 22;
    else if (vixChangePct <= -4) macroFlow += 12;
  }
  macroFlow = Math.round(clamp(macroFlow, -100, 100));

  // 2. Pillar 2: Heavyweight & BankNifty Sync (-100..+100)
  const heavyweights = heavyweightBreadth.score;

  // 3. Pillar 3: Altron ORB + SuperTrend + GFS Structural Bias (-100..+100)
  let structureOrb = 0;
  if (altronHud) {
    if (altronHud.orStatus === 'ABOVE') structureOrb += 38;
    else if (altronHud.orStatus === 'BELOW') structureOrb -= 38;
    structureOrb += altronHud.stUp ? 22 : -22;
    if (altronHud.t15m === 1 && altronHud.t1h === 1) structureOrb += 15;
    else if (altronHud.t15m === -1 && altronHud.t1h === -1) structureOrb -= 15;
  }
  if (gfsSnapshot) {
    if (gfsSnapshot.longTrend) structureOrb += 25;
    else if (gfsSnapshot.shortTrend) structureOrb -= 25;
  }
  structureOrb = Math.round(clamp(structureOrb, -100, 100));

  // 4. Pillar 4: Hilega-Milega v2 MTF Early Momentum (-100..+100)
  const s15m = scoreHilegaSnapshot(hm15m);
  const s1h = scoreHilegaSnapshot(hm1h);
  const s1d = scoreHilegaSnapshot(hm1d);
  const hilegaEarly = Math.round(
    clamp(
      horizon === 'INTRADAY'
        ? s15m * 0.55 + s1h * 0.30 + s1d * 0.15
        : s1d * 0.50 + s1h * 0.35 + s15m * 0.15,
      -100,
      100
    )
  );

  // 5. Pillar 5: Live / Public Index OI Intelligence (-100..+100)
  let optionChain = 0;
  let oiAvailable = false;

  if (indexOi) {
    oiAvailable = indexOi.oiAvailable;
    if (oiAvailable) {
      optionChain = indexOi.oiScore;
      if (maxPainStrike !== null && spotPrice > 0) {
        const distMpPct = ((maxPainStrike - spotPrice) / spotPrice) * 100;
        if (dteDays <= 1.5 && Math.abs(distMpPct) >= 0.25 && Math.abs(distMpPct) <= 1.2) {
          optionChain = Math.round(clamp(optionChain + (distMpPct > 0 ? 12 : -12), -100, 100));
        }
      }
      for (const w of indexOi.warnings) warnings.push(w);
    } else {
      for (const w of indexOi.warnings) warnings.push(w);
    }
  } else if (oiWall && oiWall.gammaRegime !== 'UNAVAILABLE') {
    // Backward-compatible path for callers passing OiWallAssessment directly in unit tests
    oiAvailable = true;
    if (oiWall.pcrOi !== null) {
      if (oiWall.pcrOi >= 1.25) optionChain += 28;
      else if (oiWall.pcrOi >= 1.05) optionChain += 14;
      else if (oiWall.pcrOi <= 0.72) optionChain -= 28;
      else if (oiWall.pcrOi <= 0.88) optionChain -= 14;
    }
    if (oiWall.shortCoveringDetected) optionChain += 35;
    if (
      oiWall.callWallDistPct !== null &&
      oiWall.callWallDistPct >= 0 &&
      oiWall.callWallDistPct < 0.45 &&
      !oiWall.shortCoveringDetected
    ) {
      optionChain -= 20;
    }
    if (
      oiWall.putWallDistPct !== null &&
      oiWall.putWallDistPct >= 0 &&
      oiWall.putWallDistPct < 0.45
    ) {
      optionChain += 20;
    }
    optionChain = Math.round(clamp(optionChain, -100, 100));
  }

  // Dynamic weighting: 25% weight to live OI when available; re-normalize 4 pillars when unavailable
  const compositeScore = oiAvailable
    ? Math.round(
        clamp(
          macroFlow * 0.16 +
            heavyweights * 0.18 +
            structureOrb * 0.20 +
            hilegaEarly * 0.21 +
            optionChain * 0.25,
          -100,
          100
        )
      )
    : Math.round(
        clamp(
          macroFlow * 0.20 +
            heavyweights * 0.24 +
            structureOrb * 0.27 +
            hilegaEarly * 0.29,
          -100,
          100
        )
      );

  const effectiveOiWall = indexOi?.oiWallCompat ?? oiWall;
  const activeHm = horizon === 'INTRADAY' ? hm15m : hm1d ?? hm1h;
  const isSqueeze = Boolean(activeHm?.bbSqueeze);
  const isPinning = effectiveOiWall?.gammaRegime === 'PINNING' || indexOi?.oiRegime === 'PINNING_RANGE';
  const isVixShock = vixChangePct !== null && vixChangePct >= 9.0;
  const iv = atmIvPct ?? vixLevel ?? 14.5;
  const effectiveIvRank = ivRank ?? (iv >= 19 ? 68 : iv >= 15.5 ? 48 : 28);

  const bullHeavyConflict = compositeScore >= 35 && heavyweights <= -28;
  const bearHeavyConflict = compositeScore <= -35 && heavyweights >= 28;

  if (bullHeavyConflict || bearHeavyConflict) {
    warnings.push(
      `Heavyweight Divergence: ${symbol} score (${compositeScore}) conflicts with constituent heavyweights (${heavyweights}). Avoid chasing fake index spike.`
    );
  }
  if (isSqueeze) {
    warnings.push('Hilega-Milega BB Squeeze active on trigger timeframe — avoid buying naked directional options.');
  }
  if (effectiveOiWall?.oiWallBlocked) {
    warnings.push(effectiveOiWall.summary);
  }
  if (activeHm?.signal === 'EARLY_TRIM' || activeHm?.signal === 'TOP_ZONE') {
    warnings.push(`Early rollover warning (${activeHm.signal}) — avoid fresh breakout longs; tighten SL.`);
  }
  if (isVixShock) {
    warnings.push(`India VIX spiked +${vixChangePct?.toFixed(1)}% today — use defined-risk spreads or stand aside.`);
  }

  rationale.push(`Macro: ${regime.summary}`);
  rationale.push(`Heavyweights: ${heavyweightBreadth.summary}`);
  if (activeHm) {
    rationale.push(`Hilega v2 (${horizon === 'INTRADAY' ? '15m' : '1D'}): ${activeHm.headline}`);
  }
  if (altronHud) {
    rationale.push(
      `Altron ORB: ${altronHud.orStatus} (OR ${altronHud.orL?.toFixed(0) ?? '-'}–${altronHud.orH?.toFixed(0) ?? '-'}) · ${altronHud.stars}/7★`
    );
  }
  if (indexOi) {
    rationale.push(`OI Engine (${symbol}): ${indexOi.summary}`);
  } else if (oiWall && oiWall.summary) {
    rationale.push(`Options: ${oiWall.summary}`);
  }

  // Regime-Adaptive Playbook Routing
  let playbook: NiftyPlaybookType = 'STAND_ASIDE';
  let playbookTitle = `Stand Aside — Mixed / Low-Edge ${symbol} Conditions`;
  let vehicleLabel = 'No Active Legs';
  let side: 'LONG' | 'SHORT' | 'NEUTRAL' = 'NEUTRAL';
  const recommendedLegs: NiftyPlaybookLeg[] = [];
  const atm = roundStrike(spotPrice, strikeStep);
  const atr = activeHm?.atr14 ?? Math.max(strikeStep, spotPrice * 0.0045);
  const legPrefix = symbol.toLowerCase();

  const callTrapBoost = Boolean(indexOi?.callTrapSqueeze || effectiveOiWall?.shortCoveringDetected);
  const putTrapBoost = Boolean(indexOi?.putTrapFlush);

  const canConsiderRangePin =
    (isPinning || regime.regime === 'RANGE_CHOP' || isSqueeze) &&
    Math.abs(compositeScore) < 42 &&
    !callTrapBoost &&
    !putTrapBoost &&
    !isVixShock &&
    !bullHeavyConflict &&
    !bearHeavyConflict &&
    dteDays <= 5;

  if (
    compositeScore >= 38 &&
    !bullHeavyConflict &&
    !isSqueeze &&
    activeHm?.signal !== 'EARLY_TRIM' &&
    (!(effectiveOiWall?.oiWallBlocked) || callTrapBoost)
  ) {
    playbook = 'TREND_BULL';
    side = 'LONG';
    const useSpread = effectiveIvRank >= 45 || iv >= 16.5 || horizon === 'SWING';
    if (useSpread) {
      playbookTitle = `${symbol} Bullish Expansion — Bull Call Debit Spread`;
      vehicleLabel = `BUY ${atm} CE + SELL ${atm + 2 * strikeStep} CE`;
      const longQ = resolveLegPremium({ spot: spotPrice, strike: atm, instrument: 'CE', dteDays, fallbackIvPct: iv, chainRows });
      const shortQ = resolveLegPremium({ spot: spotPrice, strike: atm + 2 * strikeStep, instrument: 'CE', dteDays, fallbackIvPct: iv, chainRows });
      recommendedLegs.push(
        {
          legId: `${legPrefix}_bull_long_ce`,
          side: 'BUY',
          instrument: 'CE',
          strike: atm,
          expiryDate: expiryIso,
          lots,
          lotSize,
          estimatedPrice: longQ.price,
          ivPct: longQ.ivPct,
          role: 'Core ATM Delta Leg',
        },
        {
          legId: `${legPrefix}_bull_short_ce`,
          side: 'SELL',
          instrument: 'CE',
          strike: atm + 2 * strikeStep,
          expiryDate: expiryIso,
          lots,
          lotSize,
          estimatedPrice: shortQ.price,
          ivPct: shortQ.ivPct,
          role: 'Theta / IV Hedge Cap (+2 steps)',
        }
      );
    } else {
      const strike = compositeScore >= 65 ? atm : atm - strikeStep;
      playbookTitle = callTrapBoost
        ? `${symbol} Call Writer Trap Squeeze — Long ATM/ITM Call`
        : `${symbol} Bullish Momentum Breakout — Long ATM/ITM Call`;
      vehicleLabel = `BUY ${strike} CE`;
      const q = resolveLegPremium({ spot: spotPrice, strike, instrument: 'CE', dteDays, fallbackIvPct: iv, chainRows });
      recommendedLegs.push({
        legId: `${legPrefix}_bull_ce`,
        side: 'BUY',
        instrument: 'CE',
        strike,
        expiryDate: expiryIso,
        lots,
        lotSize,
        estimatedPrice: q.price,
        ivPct: q.ivPct,
        role: callTrapBoost ? 'Call Short-Covering Squeeze Call' : 'High-Delta Directional Call',
      });
    }
  } else if (
    compositeScore <= -38 &&
    !bearHeavyConflict &&
    !isSqueeze &&
    (!(effectiveOiWall?.oiWallBlocked) || putTrapBoost)
  ) {
    playbook = 'TREND_BEAR';
    side = 'SHORT';
    const useSpread = effectiveIvRank >= 45 || iv >= 16.5 || horizon === 'SWING';
    if (useSpread) {
      playbookTitle = `${symbol} Bearish Breakdown — Bear Put Debit Spread`;
      vehicleLabel = `BUY ${atm} PE + SELL ${atm - 2 * strikeStep} PE`;
      const longQ = resolveLegPremium({ spot: spotPrice, strike: atm, instrument: 'PE', dteDays, fallbackIvPct: iv, chainRows });
      const shortQ = resolveLegPremium({ spot: spotPrice, strike: atm - 2 * strikeStep, instrument: 'PE', dteDays, fallbackIvPct: iv, chainRows });
      recommendedLegs.push(
        {
          legId: `${legPrefix}_bear_long_pe`,
          side: 'BUY',
          instrument: 'PE',
          strike: atm,
          expiryDate: expiryIso,
          lots,
          lotSize,
          estimatedPrice: longQ.price,
          ivPct: longQ.ivPct,
          role: 'Core ATM Put Delta Leg',
        },
        {
          legId: `${legPrefix}_bear_short_pe`,
          side: 'SELL',
          instrument: 'PE',
          strike: atm - 2 * strikeStep,
          expiryDate: expiryIso,
          lots,
          lotSize,
          estimatedPrice: shortQ.price,
          ivPct: shortQ.ivPct,
          role: 'Theta / IV Hedge Floor (-2 steps)',
        }
      );
    } else {
      const strike = compositeScore <= -65 ? atm : atm + strikeStep;
      playbookTitle = putTrapBoost
        ? `${symbol} Put Writer Unwind Flush — Long ATM/ITM Put`
        : `${symbol} Bearish Breakdown — Long ATM/ITM Put`;
      vehicleLabel = `BUY ${strike} PE`;
      const q = resolveLegPremium({ spot: spotPrice, strike, instrument: 'PE', dteDays, fallbackIvPct: iv, chainRows });
      recommendedLegs.push({
        legId: `${legPrefix}_bear_pe`,
        side: 'BUY',
        instrument: 'PE',
        strike,
        expiryDate: expiryIso,
        lots,
        lotSize,
        estimatedPrice: q.price,
        ivPct: q.ivPct,
        role: putTrapBoost ? 'Put Unwinding Breakdown Put' : 'High-Delta Directional Put',
      });
    }
  } else if (canConsiderRangePin) {
    playbook = 'RANGE_PIN_CONDOR';
    side = 'NEUTRAL';
    const rawShortCe =
      oiAvailable && effectiveOiWall?.callWallStrike && effectiveOiWall.callWallStrike > spotPrice
        ? Math.max(effectiveOiWall.callWallStrike, atm + 2 * strikeStep)
        : atm + 3 * strikeStep;
    const rawShortPe =
      oiAvailable && effectiveOiWall?.putWallStrike && effectiveOiWall.putWallStrike < spotPrice
        ? Math.min(effectiveOiWall.putWallStrike, atm - 2 * strikeStep)
        : atm - 3 * strikeStep;
    const shortCe = roundStrike(rawShortCe, strikeStep);
    const longCe = shortCe + 3 * strikeStep;
    const shortPe = roundStrike(rawShortPe, strikeStep);
    const longPe = shortPe - 3 * strikeStep;

    playbookTitle = oiAvailable
      ? `${symbol} Dealer Pinning — Live OI-Wall Iron Condor`
      : `${symbol} Range Chop — Defined-Risk Iron Condor`;
    vehicleLabel = `SELL ${shortPe} PE / ${shortCe} CE · Wings ${longPe}/${longCe}`;

    const sCeQ = resolveLegPremium({ spot: spotPrice, strike: shortCe, instrument: 'CE', dteDays, fallbackIvPct: iv, chainRows });
    const lCeQ = resolveLegPremium({ spot: spotPrice, strike: longCe, instrument: 'CE', dteDays, fallbackIvPct: iv, chainRows });
    const sPeQ = resolveLegPremium({ spot: spotPrice, strike: shortPe, instrument: 'PE', dteDays, fallbackIvPct: iv, chainRows });
    const lPeQ = resolveLegPremium({ spot: spotPrice, strike: longPe, instrument: 'PE', dteDays, fallbackIvPct: iv, chainRows });

    recommendedLegs.push(
      {
        legId: `${legPrefix}_ic_long_pe`,
        side: 'BUY',
        instrument: 'PE',
        strike: longPe,
        expiryDate: expiryIso,
        lots,
        lotSize,
        estimatedPrice: lPeQ.price,
        ivPct: lPeQ.ivPct,
        role: 'Protective Put Wing',
      },
      {
        legId: `${legPrefix}_ic_short_pe`,
        side: 'SELL',
        instrument: 'PE',
        strike: shortPe,
        expiryDate: expiryIso,
        lots,
        lotSize,
        estimatedPrice: sPeQ.price,
        ivPct: sPeQ.ivPct,
        role: oiAvailable ? 'Short Put @ Live Put OI Wall' : 'Short Put Support Boundary',
      },
      {
        legId: `${legPrefix}_ic_short_ce`,
        side: 'SELL',
        instrument: 'CE',
        strike: shortCe,
        expiryDate: expiryIso,
        lots,
        lotSize,
        estimatedPrice: sCeQ.price,
        ivPct: sCeQ.ivPct,
        role: oiAvailable ? 'Short Call @ Live Call OI Wall' : 'Short Call Resistance Boundary',
      },
      {
        legId: `${legPrefix}_ic_long_ce`,
        side: 'BUY',
        instrument: 'CE',
        strike: longCe,
        expiryDate: expiryIso,
        lots,
        lotSize,
        estimatedPrice: lCeQ.price,
        ivPct: lCeQ.ivPct,
        role: 'Protective Call Wing',
      }
    );
  }

  const absScore = Math.abs(compositeScore);
  let conviction: NiftyConvictionGrade = 'STAND_ASIDE';
  if (playbook === 'RANGE_PIN_CONDOR') {
    conviction = isPinning && !isVixShock ? 'A' : 'B';
  } else if (playbook !== 'STAND_ASIDE') {
    if (absScore >= 68 && (callTrapBoost || putTrapBoost || warnings.length === 0)) conviction = 'A+';
    else if (absScore >= 52) conviction = 'A';
    else conviction = 'B';
  }

  const qty = lots * lotSize;
  let netPremiumInr = 0;
  for (const leg of recommendedLegs) {
    netPremiumInr += (leg.side === 'SELL' ? 1 : -1) * leg.estimatedPrice * leg.lots * leg.lotSize;
  }
  netPremiumInr = round2(netPremiumInr);

  let spotStopLoss: number | null = null;
  let spotTarget1: number | null = null;
  let spotTarget2: number | null = null;
  let trailRule = `Stand aside until ${symbol} alignment clears.`;
  let maxProfitInr: number | null = null;
  let maxLossInr = 0;
  let estimatedMarginInr = 0;

  if (playbook === 'TREND_BULL') {
    const hmSl = hm15m && hm15m.stopLoss < spotPrice ? hm15m.stopLoss : spotPrice - atr * 1.1;
    spotStopLoss = round2(Math.max(spotPrice - atr * 1.8, hmSl));
    spotTarget1 = round2(spotPrice + atr * 1.6);
    spotTarget2 = round2(
      oiAvailable && effectiveOiWall?.callWallStrike && effectiveOiWall.callWallStrike > spotPrice
        ? Math.min(spotPrice + atr * 3.0, effectiveOiWall.callWallStrike)
        : spotPrice + atr * 2.8
    );
    trailRule = 'Book 50% at T1 or Hilega EARLY_TRIM; trail rest below 15m EMA(8) / exit on EARLY_FULL_EXIT.';
    if (recommendedLegs.length === 2) {
      const widthInr = Math.abs((recommendedLegs[1].strike ?? 0) - (recommendedLegs[0].strike ?? 0)) * qty;
      const debit = Math.abs(netPremiumInr);
      maxLossInr = round2(debit);
      maxProfitInr = round2(Math.max(0, widthInr - debit));
      estimatedMarginInr = round2(debit + 18_000 * lots);
    } else if (recommendedLegs.length === 1) {
      const debit = Math.abs(netPremiumInr);
      maxLossInr = round2(debit * 0.45);
      maxProfitInr = null;
      estimatedMarginInr = round2(debit);
    }
  } else if (playbook === 'TREND_BEAR') {
    const hmSl = hm15m && hm15m.stopLoss > spotPrice ? hm15m.stopLoss : spotPrice + atr * 1.1;
    spotStopLoss = round2(Math.min(spotPrice + atr * 1.8, hmSl));
    spotTarget1 = round2(spotPrice - atr * 1.6);
    spotTarget2 = round2(
      oiAvailable && effectiveOiWall?.putWallStrike && effectiveOiWall.putWallStrike < spotPrice
        ? Math.max(spotPrice - atr * 3.0, effectiveOiWall.putWallStrike)
        : spotPrice - atr * 2.8
    );
    trailRule = 'Book 50% at T1 or Hilega EARLY_BUY_TURN; trail rest above 15m EMA(8).';
    if (recommendedLegs.length === 2) {
      const widthInr = Math.abs((recommendedLegs[0].strike ?? 0) - (recommendedLegs[1].strike ?? 0)) * qty;
      const debit = Math.abs(netPremiumInr);
      maxLossInr = round2(debit);
      maxProfitInr = round2(Math.max(0, widthInr - debit));
      estimatedMarginInr = round2(debit + 18_000 * lots);
    } else if (recommendedLegs.length === 1) {
      const debit = Math.abs(netPremiumInr);
      maxLossInr = round2(debit * 0.45);
      maxProfitInr = null;
      estimatedMarginInr = round2(debit);
    }
  } else if (playbook === 'RANGE_PIN_CONDOR' && recommendedLegs.length === 4) {
    const wingWidth = Math.abs((recommendedLegs[3].strike ?? 0) - (recommendedLegs[2].strike ?? 0)) * qty;
    const credit = Math.max(0, netPremiumInr);
    spotStopLoss = recommendedLegs[2].strike ?? null;
    spotTarget1 = maxPainStrike ?? round2(spotPrice);
    spotTarget2 = null;
    trailRule = 'Exit entire Condor at 50% max credit decay OR if Spot breaches Short Put/Call strike with negative GEX flip.';
    maxProfitInr = round2(credit);
    maxLossInr = round2(Math.max(0, wingWidth - credit));
    estimatedMarginInr = round2(Math.max(45_000 * lots, wingWidth + 25_000 * lots));
  }

  return {
    symbol,
    spotPrice: round2(spotPrice),
    horizon,
    playbook,
    playbookTitle,
    vehicleLabel,
    side,
    compositeScore,
    conviction,
    oiAvailable,
    pillarScores: {
      macroFlow,
      heavyweights,
      structureOrb,
      hilegaEarly,
      optionChain,
    },
    recommendedLegs,
    riskPlan: {
      spotStopLoss,
      spotTarget1,
      spotTarget2,
      trailRule,
      timeStopIst: horizon === 'INTRADAY' ? '15:15 IST' : 'Expiry / GFS Flip',
      netPremiumInr,
      maxProfitInr,
      maxLossInr,
      estimatedMarginInr,
    },
    rationale,
    warnings,
    generatedAtIso: new Date().toISOString(),
  };
}
