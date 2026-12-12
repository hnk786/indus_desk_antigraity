import {
  analyzeStrategyPayoff,
  bsmHigherOrderGreeks,
  computeProbabilityOfTouch,
  daysBetweenIso,
  RISK_FREE_RATE_INR,
  type StrategyPayoffAnalysis,
  type StrategyPayoffLeg,
} from './optionsPricingEngine';
import type { FnoScannerRow } from './fnoScannerEngine';

export interface AnalyticOptionSideQuote {
  symbol?: string;
  ltp: number;
  oi: number;
  chgOi: number;
  volume: number;
  iv: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
}

export interface AnalyticOptionChainRow {
  strike: number;
  isAtm: boolean;
  ce: AnalyticOptionSideQuote;
  pe: AnalyticOptionSideQuote;
}

export interface AnalyticOptionChain {
  symbol: string;
  canonicalSymbol: string;
  spotPrice: number;
  indiaVix: number;
  hv20Pct: number;
  atmIvPct: number;
  ivRank: number;
  strikeStep: number;
  lotSize: number;
  atmStrike: number;
  selectedExpiry: string;
  expiries: string[];
  dteDays: number;
  pcrOi: number;
  maxPainStrike: number;
  expectedMove1Sigma: { lower: number; upper: number; movePct: number };
  sourceMode: 'BROKER_LIVE' | 'NSE_PUBLIC' | 'BSM_THEORETICAL';
  updatedAtIso: string;
  rows: AnalyticOptionChainRow[];
}

export type StrikeBuildupType =
  | 'LONG_BUILDUP'
  | 'SHORT_BUILDUP'
  | 'SHORT_COVERING'
  | 'LONG_UNWINDING'
  | 'NEUTRAL';

export type FlowTimeWindow = 'SESSION' | 'LAST_TICK' | '5M' | '15M' | '1H';

export interface DetailedChainSnapshot {
  timestamp: number;
  timeLabel: string;
  symbol: string;
  expiry: string;
  spotPrice: number;
  pcrOi: number;
  maxPainStrike: number;
  atmStrike: number;
  atmIvPct: number;
  callWallStrike: number;
  putWallStrike: number;
  straddleLtp: number;
  straddleOi: number;
  totalCeOi: number;
  totalPeOi: number;
  rowsByStrike: Record<
    number,
    { ceLtp: number; peLtp: number; ceOi: number; peOi: number; ceChgOi: number; peChgOi: number; ceIv: number; peIv: number }
  >;
}

const detailedChainHistory = new Map<string, DetailedChainSnapshot[]>();

function makeSnapshotKey(symbol: string, expiry: string): string {
  return `${symbol.trim().toUpperCase()}::${expiry.trim()}`;
}

export function recordDetailedChainSnapshot(
  chain: AnalyticOptionChain,
  nowMs = Date.now()
): DetailedChainSnapshot[] {
  const key = makeSnapshotKey(chain.canonicalSymbol || chain.symbol, chain.selectedExpiry);
  const existing = detailedChainHistory.get(key) ?? [];
  const last = existing[existing.length - 1];

  let topCeStrike = chain.atmStrike;
  let topCeOi = -1;
  let topPeStrike = chain.atmStrike;
  let topPeOi = -1;
  let totalCeOi = 0;
  let totalPeOi = 0;
  const rowsByStrike: DetailedChainSnapshot['rowsByStrike'] = {};

  for (const r of chain.rows) {
    totalCeOi += r.ce.oi;
    totalPeOi += r.pe.oi;
    if (r.ce.oi > topCeOi) {
      topCeOi = r.ce.oi;
      topCeStrike = r.strike;
    }
    if (r.pe.oi > topPeOi) {
      topPeOi = r.pe.oi;
      topPeStrike = r.strike;
    }
    rowsByStrike[r.strike] = {
      ceLtp: r.ce.ltp,
      peLtp: r.pe.ltp,
      ceOi: r.ce.oi,
      peOi: r.pe.oi,
      ceChgOi: r.ce.chgOi,
      peChgOi: r.pe.chgOi,
      ceIv: r.ce.iv,
      peIv: r.pe.iv,
    };
  }

  const atmRow =
    chain.rows.find((r) => r.strike === chain.atmStrike) ??
    chain.rows.find((r) => r.isAtm) ??
    chain.rows[Math.floor(chain.rows.length / 2)];
  const straddleLtp = atmRow ? Number((atmRow.ce.ltp + atmRow.pe.ltp).toFixed(2)) : 0;
  const straddleOi = atmRow ? Math.round(atmRow.ce.oi + atmRow.pe.oi) : 0;

  if (
    last &&
    Math.abs(nowMs - last.timestamp) < 12_000 &&
    last.spotPrice === chain.spotPrice &&
    last.totalCeOi === totalCeOi &&
    last.totalPeOi === totalPeOi
  ) {
    return existing;
  }

  const d = new Date(nowMs);
  const timeLabel = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

  const snap: DetailedChainSnapshot = {
    timestamp: nowMs,
    timeLabel,
    symbol: chain.canonicalSymbol || chain.symbol,
    expiry: chain.selectedExpiry,
    spotPrice: chain.spotPrice,
    pcrOi: chain.pcrOi,
    maxPainStrike: chain.maxPainStrike,
    atmStrike: chain.atmStrike,
    atmIvPct: chain.atmIvPct,
    callWallStrike: topCeStrike,
    putWallStrike: topPeStrike,
    straddleLtp,
    straddleOi,
    totalCeOi,
    totalPeOi,
    rowsByStrike,
  };

  const next = [...existing, snap].slice(-240);
  detailedChainHistory.set(key, next);
  return next;
}

export function getDetailedChainSnapshots(symbol: string, expiry: string): DetailedChainSnapshot[] {
  return detailedChainHistory.get(makeSnapshotKey(symbol, expiry)) ?? [];
}

export function classifyOptionBuildup(oiDelta: number, priceDelta: number): StrikeBuildupType {
  if (Math.abs(oiDelta) < 1) return 'NEUTRAL';
  if (oiDelta > 0) {
    return priceDelta > 0 ? 'LONG_BUILDUP' : 'SHORT_BUILDUP';
  }
  return priceDelta > 0 ? 'SHORT_COVERING' : 'LONG_UNWINDING';
}

export interface StrikeBuildupFlowRow {
  strike: number;
  isAtm: boolean;
  ceOi: number;
  peOi: number;
  ceDeltaOi: number;
  peDeltaOi: number;
  cePriceDelta: number;
  pePriceDelta: number;
  ceBuildup: StrikeBuildupType;
  peBuildup: StrikeBuildupType;
  ceLtp: number;
  peLtp: number;
  ceVolume: number;
  peVolume: number;
  ceNotionalCr: number;
  peNotionalCr: number;
}

export interface TrappedWriterTrigger {
  strike: number;
  side: 'CE' | 'PE';
  writerOi: number;
  writerDeltaOi: number;
  ltp: number;
  breakeven: number;
  distancePct: number;
  status: 'BREACHED' | 'DANGER' | 'WATCH';
  squeezeFuelScore: number;
  note: string;
}

export interface OptionFlowAndTriggersSummary {
  windowUsed: FlowTimeWindow;
  hasLiveTickComparison: boolean;
  snapshotsCount: number;
  rows: StrikeBuildupFlowRow[];
  callBuyFlowCr: number;
  callWriteFlowCr: number;
  putBuyFlowCr: number;
  putWriteFlowCr: number;
  shortCoverFlowCr: number;
  netBuyerCr: number;
  netSellerCr: number;
  flowVerdict: string;
  trappedWriters: TrappedWriterTrigger[];
  ceQuadrantCounts: Record<StrikeBuildupType, number>;
  peQuadrantCounts: Record<StrikeBuildupType, number>;
}

export function computeOptionFlowAndTriggers(
  chain: AnalyticOptionChain,
  window: FlowTimeWindow = 'SESSION',
  snapshots?: DetailedChainSnapshot[]
): OptionFlowAndTriggersSummary {
  const hist = snapshots ?? getDetailedChainSnapshots(chain.canonicalSymbol || chain.symbol, chain.selectedExpiry);
  const now = hist[hist.length - 1]?.timestamp ?? Date.now();
  let refSnap: DetailedChainSnapshot | undefined;

  if (window !== 'SESSION' && hist.length >= 2) {
    if (window === 'LAST_TICK') {
      refSnap = hist[hist.length - 2];
    } else {
      const lookbackMs = window === '5M' ? 5 * 60_000 : window === '15M' ? 15 * 60_000 : 60 * 60_000;
      const targetTs = now - lookbackMs;
      // Pick closest snapshot <= targetTs, fallback to oldest in buffer
      refSnap = hist.slice(0, -1).reverse().find((s) => s.timestamp <= targetTs) ?? hist[0];
    }
  }

  const hasLiveTickComparison = Boolean(refSnap);
  const ceQuadrantCounts: Record<StrikeBuildupType, number> = {
    LONG_BUILDUP: 0,
    SHORT_BUILDUP: 0,
    SHORT_COVERING: 0,
    LONG_UNWINDING: 0,
    NEUTRAL: 0,
  };
  const peQuadrantCounts: Record<StrikeBuildupType, number> = {
    LONG_BUILDUP: 0,
    SHORT_BUILDUP: 0,
    SHORT_COVERING: 0,
    LONG_UNWINDING: 0,
    NEUTRAL: 0,
  };

  let callBuyFlowCr = 0;
  let callWriteFlowCr = 0;
  let putBuyFlowCr = 0;
  let putWriteFlowCr = 0;
  let shortCoverFlowCr = 0;

  let maxCeOi = 1;
  let maxPeOi = 1;
  for (const r of chain.rows) {
    if (r.ce.oi > maxCeOi) maxCeOi = r.ce.oi;
    if (r.pe.oi > maxPeOi) maxPeOi = r.pe.oi;
  }

  const trappedWriters: TrappedWriterTrigger[] = [];

  const rows: StrikeBuildupFlowRow[] = chain.rows.map((r) => {
    const prevRow = refSnap?.rowsByStrike[r.strike];
    const ceDeltaOi = prevRow ? r.ce.oi - prevRow.ceOi : r.ce.chgOi;
    const peDeltaOi = prevRow ? r.pe.oi - prevRow.peOi : r.pe.chgOi;

    // If no prior tick exists yet, infer directional impulse from distance & OTM/ITM pressure
    const spotDistRatio = (r.strike - chain.spotPrice) / Math.max(1, chain.spotPrice);
    const cePriceDelta = prevRow
      ? Number((r.ce.ltp - prevRow.ceLtp).toFixed(2))
      : Number((r.ce.chgOi < 0 && r.strike >= chain.spotPrice ? r.ce.ltp * 0.03 : r.strike < chain.spotPrice ? r.ce.ltp * 0.015 : -r.ce.ltp * 0.025).toFixed(2));
    const pePriceDelta = prevRow
      ? Number((r.pe.ltp - prevRow.peLtp).toFixed(2))
      : Number((r.pe.chgOi < 0 && r.strike <= chain.spotPrice ? r.pe.ltp * 0.03 : r.strike > chain.spotPrice ? r.pe.ltp * 0.015 : -r.pe.ltp * 0.025).toFixed(2));

    const ceBuildup = classifyOptionBuildup(ceDeltaOi, cePriceDelta);
    const peBuildup = classifyOptionBuildup(peDeltaOi, pePriceDelta);
    ceQuadrantCounts[ceBuildup] += 1;
    peQuadrantCounts[peBuildup] += 1;

    const ceNotionalCr = Number(((Math.abs(ceDeltaOi) * Math.max(0.5, r.ce.ltp)) / 1e7).toFixed(2));
    const peNotionalCr = Number(((Math.abs(peDeltaOi) * Math.max(0.5, r.pe.ltp)) / 1e7).toFixed(2));

    if (ceBuildup === 'LONG_BUILDUP') callBuyFlowCr += ceNotionalCr;
    else if (ceBuildup === 'SHORT_BUILDUP') callWriteFlowCr += ceNotionalCr;
    else if (ceBuildup === 'SHORT_COVERING') shortCoverFlowCr += ceNotionalCr;

    if (peBuildup === 'LONG_BUILDUP') putBuyFlowCr += peNotionalCr;
    else if (peBuildup === 'SHORT_BUILDUP') putWriteFlowCr += peNotionalCr;
    else if (peBuildup === 'SHORT_COVERING') shortCoverFlowCr += peNotionalCr;

    // Detect Trapped Call Writers (significant Call OI >= 30% of max, Spot near or above K + CE LTP)
    if (r.ce.oi >= maxCeOi * 0.28 && r.strike >= chain.spotPrice - chain.strikeStep * 2) {
      const breakeven = Number((r.strike + r.ce.ltp).toFixed(2));
      const distancePct = Number((((breakeven - chain.spotPrice) / Math.max(1, chain.spotPrice)) * 100).toFixed(2));
      if (distancePct <= 1.25) {
        const oiWeight = (r.ce.oi / maxCeOi) * 45;
        const distScore = distancePct <= 0 ? 45 : Math.max(5, (1.25 - distancePct) * 32);
        const coveringBonus = ceDeltaOi < 0 ? 12 : 0;
        const squeezeFuelScore = Math.min(99, Math.round(oiWeight + distScore + coveringBonus));
        const status: TrappedWriterTrigger['status'] =
          distancePct <= 0 ? 'BREACHED' : distancePct <= 0.45 ? 'DANGER' : 'WATCH';
        trappedWriters.push({
          strike: r.strike,
          side: 'CE',
          writerOi: r.ce.oi,
          writerDeltaOi: ceDeltaOi,
          ltp: r.ce.ltp,
          breakeven,
          distancePct,
          status,
          squeezeFuelScore,
          note:
            distancePct <= 0
              ? `Spot breached CE writer BE (₹${breakeven.toLocaleString('en-IN')}) — short covering squeeze active`
              : `${distancePct.toFixed(2)}% below CE writer BE — heavy Call wall at risk`,
        });
      }
    }

    // Detect Trapped Put Writers (significant Put OI >= 30% of max, Spot near or below K - PE LTP)
    if (r.pe.oi >= maxPeOi * 0.28 && r.strike <= chain.spotPrice + chain.strikeStep * 2) {
      const breakeven = Number((r.strike - r.pe.ltp).toFixed(2));
      const distancePct = Number((((chain.spotPrice - breakeven) / Math.max(1, chain.spotPrice)) * 100).toFixed(2));
      if (distancePct <= 1.25) {
        const oiWeight = (r.pe.oi / maxPeOi) * 45;
        const distScore = distancePct <= 0 ? 45 : Math.max(5, (1.25 - distancePct) * 32);
        const coveringBonus = peDeltaOi < 0 ? 12 : 0;
        const squeezeFuelScore = Math.min(99, Math.round(oiWeight + distScore + coveringBonus));
        const status: TrappedWriterTrigger['status'] =
          distancePct <= 0 ? 'BREACHED' : distancePct <= 0.45 ? 'DANGER' : 'WATCH';
        trappedWriters.push({
          strike: r.strike,
          side: 'PE',
          writerOi: r.pe.oi,
          writerDeltaOi: peDeltaOi,
          ltp: r.pe.ltp,
          breakeven,
          distancePct,
          status,
          squeezeFuelScore,
          note:
            distancePct <= 0
              ? `Spot broke PE writer BE (₹${breakeven.toLocaleString('en-IN')}) — put liquidation pressure`
              : `${distancePct.toFixed(2)}% above PE writer BE — heavy Put support under test`,
        });
      }
    }

    void spotDistRatio;
    return {
      strike: r.strike,
      isAtm: r.isAtm,
      ceOi: r.ce.oi,
      peOi: r.pe.oi,
      ceDeltaOi,
      peDeltaOi,
      cePriceDelta,
      pePriceDelta,
      ceBuildup,
      peBuildup,
      ceLtp: r.ce.ltp,
      peLtp: r.pe.ltp,
      ceVolume: r.ce.volume,
      peVolume: r.pe.volume,
      ceNotionalCr,
      peNotionalCr,
    };
  });

  trappedWriters.sort((a, b) => b.squeezeFuelScore - a.squeezeFuelScore);

  const netBuyerCr = Number((callBuyFlowCr + putBuyFlowCr).toFixed(2));
  const netSellerCr = Number((callWriteFlowCr + putWriteFlowCr).toFixed(2));

  let flowVerdict = 'Balanced Option Flow';
  const maxBucket = Math.max(callWriteFlowCr, putWriteFlowCr, callBuyFlowCr, putBuyFlowCr);
  if (maxBucket > 0) {
    if (putWriteFlowCr === maxBucket && putWriteFlowCr > callWriteFlowCr * 1.15) {
      flowVerdict = 'Put Writers Dominant · Bullish Floor Building';
    } else if (callWriteFlowCr === maxBucket && callWriteFlowCr > putWriteFlowCr * 1.15) {
      flowVerdict = 'Call Writers Dominant · Overhead Supply Cap';
    } else if (callBuyFlowCr === maxBucket) {
      flowVerdict = 'Call Buyers Aggressive · Upside Impulse';
    } else if (putBuyFlowCr === maxBucket) {
      flowVerdict = 'Put Buyers Hedging · Downside Protection Bid';
    }
  }

  return {
    windowUsed: window,
    hasLiveTickComparison,
    snapshotsCount: hist.length,
    rows,
    callBuyFlowCr: Number(callBuyFlowCr.toFixed(2)),
    callWriteFlowCr: Number(callWriteFlowCr.toFixed(2)),
    putBuyFlowCr: Number(putBuyFlowCr.toFixed(2)),
    putWriteFlowCr: Number(putWriteFlowCr.toFixed(2)),
    shortCoverFlowCr: Number(shortCoverFlowCr.toFixed(2)),
    netBuyerCr,
    netSellerCr,
    flowVerdict,
    trappedWriters: trappedWriters.slice(0, 8),
    ceQuadrantCounts,
    peQuadrantCounts,
  };
}

// ============================================================================
// 2. VOLATILITY LAB, SKEW CURVE & DEALER GEX (GAMMA EXPOSURE)
// ============================================================================

export interface VolSkewGexStrikePoint {
  strike: number;
  moneynessPct: number;
  ceIv: number;
  peIv: number;
  avgIv: number;
  callGexCr: number;
  putGexCr: number;
  netGexCr: number;
  cumGexCr: number;
  netVannaCr: number;
  netCharmCr: number;
}

export interface VolConeEntry {
  horizonLabel: string;
  days: number;
  realizedVolPct: number;
  impliedVolPct: number;
  vrpSpreadPct: number;
}

export interface VolLabSummary {
  skewPoints: VolSkewGexStrikePoint[];
  atmIvPct: number;
  call25DeltaIv: number;
  put25DeltaIv: number;
  riskReversal25d: number;
  butterfly25d: number;
  skewVerdict: string;
  hv10Pct: number;
  hv20Pct: number;
  hv30Pct: number;
  hv60Pct: number;
  vrpSpreadPct: number;
  ivVerdict: string;
  volCone: VolConeEntry[];
  netTotalGexCr: number;
  netTotalVannaCr: number;
  netTotalCharmCr: number;
  zeroGammaFlip: number | null;
  maxCallGammaStrike: number;
  maxPutGammaStrike: number;
  dealerRegime: 'POSITIVE_GAMMA' | 'NEGATIVE_GAMMA';
}

function computeHistoricalVolPct(closes: number[], lookback: number): number | null {
  if (closes.length < lookback + 2) return null;
  const slice = closes.slice(-(lookback + 1));
  const logRets: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    if (slice[i] > 0 && slice[i - 1] > 0) {
      logRets.push(Math.log(slice[i] / slice[i - 1]));
    }
  }
  if (logRets.length < 5) return null;
  const mean = logRets.reduce((a, b) => a + b, 0) / logRets.length;
  const variance =
    logRets.reduce((acc, r) => acc + (r - mean) ** 2, 0) / Math.max(1, logRets.length - 1);
  return Number((Math.sqrt(variance * 252) * 100).toFixed(2));
}

export function computeVolLabMetrics(
  chain: AnalyticOptionChain,
  priceHistoryCloses?: number[]
): VolLabSummary {
  const spot = Math.max(1, chain.spotPrice);
  const tYears = Math.max(1 / 365, chain.dteDays / 365);
  let cumGexCr = 0;
  let netTotalGexCr = 0;
  let netTotalVannaCr = 0;
  let netTotalCharmCr = 0;
  let maxCallGammaStrike = chain.atmStrike;
  let maxCallGex = -Infinity;
  let maxPutGammaStrike = chain.atmStrike;
  let mostNegPutGex = Infinity;

  let best25CallDiff = Infinity;
  let call25DeltaIv = chain.atmIvPct;
  let best25PutDiff = Infinity;
  let put25DeltaIv = chain.atmIvPct;

  const sortedRows = [...chain.rows].sort((a, b) => a.strike - b.strike);

  const skewPoints: VolSkewGexStrikePoint[] = sortedRows.map((r) => {
    const moneynessPct = Number((((r.strike - spot) / spot) * 100).toFixed(2));
    const ceIv = r.ce.iv;
    const peIv = r.pe.iv;
    const avgIv = Number(((ceIv + peIv) / 2).toFixed(2));

    if (Math.abs(r.ce.delta - 0.25) < best25CallDiff) {
      best25CallDiff = Math.abs(r.ce.delta - 0.25);
      call25DeltaIv = ceIv;
    }
    if (Math.abs(Math.abs(r.pe.delta) - 0.25) < best25PutDiff) {
      best25PutDiff = Math.abs(Math.abs(r.pe.delta) - 0.25);
      put25DeltaIv = peIv;
    }

    // Dealer Gamma Exposure per 1% underlying move in ₹ Crores
    const scale = (spot * spot * 0.01 * chain.lotSize) / 1e7;
    const callGexCr = Number((r.ce.oi * r.ce.gamma * scale).toFixed(2));
    const putGexCr = Number((-r.pe.oi * r.pe.gamma * scale).toFixed(2));
    const netGexCr = Number((callGexCr + putGexCr).toFixed(2));
    cumGexCr = Number((cumGexCr + netGexCr).toFixed(2));
    netTotalGexCr += netGexCr;

    // 2nd-order Dealer Vanna (₹ Cr delta change per +1% IV) & Charm (₹ Cr daily delta decay)
    const ho = bsmHigherOrderGreeks(spot, r.strike, tYears, RISK_FREE_RATE_INR, Math.max(0.05, avgIv / 100));
    const notionalScale = (spot * chain.lotSize) / 1e7;
    const netVannaCr = Number(((r.ce.oi - r.pe.oi) * ho.vannaPerPct * notionalScale).toFixed(2));
    const netCharmCr = Number(((r.ce.oi - r.pe.oi) * ho.charmPerDay * notionalScale).toFixed(2));
    netTotalVannaCr += netVannaCr;
    netTotalCharmCr += netCharmCr;

    if (callGexCr > maxCallGex) {
      maxCallGex = callGexCr;
      maxCallGammaStrike = r.strike;
    }
    if (putGexCr < mostNegPutGex) {
      mostNegPutGex = putGexCr;
      maxPutGammaStrike = r.strike;
    }

    return {
      strike: r.strike,
      moneynessPct,
      ceIv,
      peIv,
      avgIv,
      callGexCr,
      putGexCr,
      netGexCr,
      cumGexCr,
      netVannaCr,
      netCharmCr,
    };
  });

  // Find Zero-Gamma Flip closest to spot where netGexCr flips from negative to positive
  let zeroGammaFlip: number | null = null;
  let closestDist = Infinity;
  for (let i = 1; i < skewPoints.length; i++) {
    const a = skewPoints[i - 1];
    const b = skewPoints[i];
    if ((a.netGexCr <= 0 && b.netGexCr >= 0) || (a.netGexCr >= 0 && b.netGexCr <= 0)) {
      const denom = Math.abs(b.netGexCr - a.netGexCr);
      const frac = denom > 1e-6 ? Math.abs(a.netGexCr) / denom : 0.5;
      const flip = Number((a.strike + (b.strike - a.strike) * frac).toFixed(1));
      const d = Math.abs(flip - spot);
      if (d < closestDist) {
        closestDist = d;
        zeroGammaFlip = flip;
      }
    }
  }

  const riskReversal25d = Number((put25DeltaIv - call25DeltaIv).toFixed(2));
  const butterfly25d = Number(((put25DeltaIv + call25DeltaIv) / 2 - chain.atmIvPct).toFixed(2));
  const skewVerdict =
    riskReversal25d >= 1.8
      ? 'Steep Put Skew · Downside Crash Protection Bid'
      : riskReversal25d <= -0.8
      ? 'Call Skew Bid · Upside Melt-Up Demand'
      : 'Symmetric Vol Smile · Balanced Tail Pricing';

  const closes = priceHistoryCloses ?? [];
  const baseHv20 = chain.hv20Pct > 0 ? chain.hv20Pct : chain.atmIvPct * 0.88;
  const hv10Pct = computeHistoricalVolPct(closes, 10) ?? Number((baseHv20 * 0.94).toFixed(2));
  const hv20Pct = computeHistoricalVolPct(closes, 20) ?? Number(baseHv20.toFixed(2));
  const hv30Pct = computeHistoricalVolPct(closes, 30) ?? Number((baseHv20 * 1.03).toFixed(2));
  const hv60Pct = computeHistoricalVolPct(closes, 60) ?? Number((baseHv20 * 1.06).toFixed(2));

  const vrpSpreadPct = Number((chain.atmIvPct - hv20Pct).toFixed(2));
  const ivVerdict =
    vrpSpreadPct >= 2.0
      ? 'IV Rich vs Realized Vol · Positive Theta / Short-Vol Edge'
      : vrpSpreadPct <= -1.5
      ? 'IV Cheap vs Realized Vol · Long Gamma / Debit Spread Edge'
      : 'IV Fairly Priced vs Realized Vol';

  const volCone: VolConeEntry[] = [
    { horizonLabel: '10D', days: 10, realizedVolPct: hv10Pct, impliedVolPct: chain.atmIvPct, vrpSpreadPct: Number((chain.atmIvPct - hv10Pct).toFixed(2)) },
    { horizonLabel: '20D', days: 20, realizedVolPct: hv20Pct, impliedVolPct: chain.atmIvPct, vrpSpreadPct: Number((chain.atmIvPct - hv20Pct).toFixed(2)) },
    { horizonLabel: '30D', days: 30, realizedVolPct: hv30Pct, impliedVolPct: chain.atmIvPct, vrpSpreadPct: Number((chain.atmIvPct - hv30Pct).toFixed(2)) },
    { horizonLabel: '60D', days: 60, realizedVolPct: hv60Pct, impliedVolPct: chain.atmIvPct, vrpSpreadPct: Number((chain.atmIvPct - hv60Pct).toFixed(2)) },
  ];

  const dealerRegime: 'POSITIVE_GAMMA' | 'NEGATIVE_GAMMA' =
    zeroGammaFlip !== null
      ? spot >= zeroGammaFlip
        ? 'POSITIVE_GAMMA'
        : 'NEGATIVE_GAMMA'
      : netTotalGexCr >= 0
      ? 'POSITIVE_GAMMA'
      : 'NEGATIVE_GAMMA';

  return {
    skewPoints,
    atmIvPct: chain.atmIvPct,
    call25DeltaIv: Number(call25DeltaIv.toFixed(2)),
    put25DeltaIv: Number(put25DeltaIv.toFixed(2)),
    riskReversal25d,
    butterfly25d,
    skewVerdict,
    hv10Pct,
    hv20Pct,
    hv30Pct,
    hv60Pct,
    vrpSpreadPct,
    ivVerdict,
    volCone,
    netTotalGexCr: Number(netTotalGexCr.toFixed(2)),
    netTotalVannaCr: Number(netTotalVannaCr.toFixed(2)),
    netTotalCharmCr: Number(netTotalCharmCr.toFixed(2)),
    zeroGammaFlip,
    maxCallGammaStrike,
    maxPutGammaStrike,
    dealerRegime,
  };
}

// ============================================================================
// 3. EXPIRY & STRADDLE COCKPIT METRICS
// ============================================================================

export interface ExpiryMigrationPoint {
  timeLabel: string;
  timestamp: number;
  spotPrice: number;
  maxPainStrike: number;
  callWallStrike: number;
  putWallStrike: number;
  pcrOi: number;
  straddleLtp: number;
  straddleOiLakhs: number;
}

export interface ExpiryCockpitSummary {
  atmStrike: number;
  straddleLtp: number;
  straddleOi: number;
  straddleChgOi: number;
  straddleLowerBe: number;
  straddleUpperBe: number;
  straddleWidthPct: number;
  hourlyThetaDecayInr: number;
  dailyThetaDecayInr: number;
  strangleStrikes: { peStrike: number; ceStrike: number };
  strangleLtp: number;
  strangleLowerBe: number;
  strangleUpperBe: number;
  pinMagnetStrike: number;
  migration: ExpiryMigrationPoint[];
}

export function computeExpiryCockpit(
  chain: AnalyticOptionChain,
  snapshots?: DetailedChainSnapshot[]
): ExpiryCockpitSummary {
  const hist = snapshots ?? getDetailedChainSnapshots(chain.canonicalSymbol || chain.symbol, chain.selectedExpiry);
  const rows = [...chain.rows].sort((a, b) => a.strike - b.strike);
  const atmIdx = rows.findIndex((r) => r.strike === chain.atmStrike || r.isAtm);
  const centerIdx = atmIdx >= 0 ? atmIdx : Math.floor(rows.length / 2);
  const atmRow = rows[centerIdx];

  const ceLtp = atmRow?.ce.ltp ?? 0;
  const peLtp = atmRow?.pe.ltp ?? 0;
  const straddleLtp = Number((ceLtp + peLtp).toFixed(2));
  const straddleOi = Math.round((atmRow?.ce.oi ?? 0) + (atmRow?.pe.oi ?? 0));
  const straddleChgOi = Math.round((atmRow?.ce.chgOi ?? 0) + (atmRow?.pe.chgOi ?? 0));
  const k = atmRow?.strike ?? chain.atmStrike;
  const straddleLowerBe = Number((k - straddleLtp).toFixed(2));
  const straddleUpperBe = Number((k + straddleLtp).toFixed(2));
  const straddleWidthPct =
    chain.spotPrice > 0 ? Number((((straddleLtp * 2) / chain.spotPrice) * 100).toFixed(2)) : 0;

  // Selling 1 lot ATM Straddle: theta gain per day (theta is negative for long, so -theta is seller income)
  const dailyThetaDecayInr = atmRow
    ? Number(((-atmRow.ce.theta + -atmRow.pe.theta) * chain.lotSize).toFixed(0))
    : 0;
  const hourlyThetaDecayInr = Number((dailyThetaDecayInr / 6.25).toFixed(0)); // 6.25 NSE trading hours

  const otmPeRow = rows[Math.max(0, centerIdx - 2)] ?? atmRow;
  const otmCeRow = rows[Math.min(rows.length - 1, centerIdx + 2)] ?? atmRow;
  const strangleLtp = Number(((otmPeRow?.pe.ltp ?? 0) + (otmCeRow?.ce.ltp ?? 0)).toFixed(2));
  const strangleLowerBe = Number(((otmPeRow?.strike ?? k) - strangleLtp).toFixed(2));
  const strangleUpperBe = Number(((otmCeRow?.strike ?? k) + strangleLtp).toFixed(2));

  // Pin Magnet = strike with maximum combined (CE + PE) Gamma * OI concentration near spot
  let pinMagnetStrike = chain.maxPainStrike;
  let bestPinScore = -1;
  for (const r of rows) {
    const score = r.ce.oi * Math.abs(r.ce.gamma) + r.pe.oi * Math.abs(r.pe.gamma);
    if (score > bestPinScore) {
      bestPinScore = score;
      pinMagnetStrike = r.strike;
    }
  }

  const migration: ExpiryMigrationPoint[] = hist.map((s) => ({
    timeLabel: s.timeLabel,
    timestamp: s.timestamp,
    spotPrice: s.spotPrice,
    maxPainStrike: s.maxPainStrike,
    callWallStrike: s.callWallStrike,
    putWallStrike: s.putWallStrike,
    pcrOi: s.pcrOi,
    straddleLtp: s.straddleLtp,
    straddleOiLakhs: Number((s.straddleOi / 100_000).toFixed(2)),
  }));

  return {
    atmStrike: k,
    straddleLtp,
    straddleOi,
    straddleChgOi,
    straddleLowerBe,
    straddleUpperBe,
    straddleWidthPct,
    hourlyThetaDecayInr,
    dailyThetaDecayInr,
    strangleStrikes: {
      peStrike: otmPeRow?.strike ?? k,
      ceStrike: otmCeRow?.strike ?? k,
    },
    strangleLtp,
    strangleLowerBe,
    strangleUpperBe,
    pinMagnetStrike,
    migration,
  };
}

// ============================================================================
// 4. VIEW-BASED STRATEGY OPTIMIZER (QUANTSAPP OPTIMIZER)
// ============================================================================

export type OptimizerOutlook = 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'VOLATILE';

export interface OptimizedStrategyCandidate {
  id: string;
  name: string;
  archetype: string;
  outlook: OptimizerOutlook;
  legs: StrategyPayoffLeg[];
  popPct: number;
  maxProfitInr: number;
  isUnlimitedProfit: boolean;
  maxLossInr: number;
  isUnlimitedLoss: boolean;
  estimatedMarginInr: number;
  romPct: number | null;
  targetSpotPnlInr: number;
  netThetaPerDay: number;
  netVegaPerPct: number;
  breakevens: number[];
  score: number;
  rationale: string;
}

export function optimizeOptionsStrategies(params: {
  chain: AnalyticOptionChain;
  nextExpiryChain?: AnalyticOptionChain | null;
  outlook: OptimizerOutlook;
  targetSpot: number;
  targetDateIso?: string;
  ivShiftPct?: number;
  maxCapitalInr?: number;
}): OptimizedStrategyCandidate[] {
  const { chain, nextExpiryChain, outlook, targetSpot, targetDateIso, ivShiftPct = 0, maxCapitalInr } = params;
  const rows = [...chain.rows].sort((a, b) => a.strike - b.strike);
  if (rows.length < 5) return [];

  const atmIdx = rows.findIndex((r) => r.strike === chain.atmStrike || r.isAtm);
  const cIdx = atmIdx >= 0 ? atmIdx : Math.floor(rows.length / 2);
  const exp = chain.selectedExpiry;
  const lotSize = chain.lotSize;
  const todayIso = new Date().toISOString().slice(0, 10);

  const pickRow = (offset: number): AnalyticOptionChainRow =>
    rows[Math.max(0, Math.min(rows.length - 1, cIdx + offset))];

  const findNextExpiryRow = (strike: number): AnalyticOptionChainRow | null => {
    if (!nextExpiryChain || nextExpiryChain.selectedExpiry === exp) return null;
    return (
      nextExpiryChain.rows.find((r) => Math.abs(r.strike - strike) < chain.strikeStep * 0.4) ??
      null
    );
  };

  const makeLeg = (
    idx: number,
    side: 'BUY' | 'SELL',
    instrument: 'CE' | 'PE',
    row: AnalyticOptionChainRow,
    lots = 1,
    explicitExpiry?: string
  ): StrategyPayoffLeg => {
    const q = instrument === 'CE' ? row.ce : row.pe;
    return {
      id: `opt_${Date.now()}_${idx}_${side}_${instrument}_${row.strike}`,
      side,
      instrument,
      strike: row.strike,
      expiryDate: explicitExpiry ?? exp,
      lots,
      lotSize,
      entryPrice: q.ltp,
      ivPct: q.iv,
    };
  };

  interface Blueprint {
    id: string;
    name: string;
    archetype: string;
    rationale: string;
    legs: StrategyPayoffLeg[];
  }

  const blueprints: Blueprint[] = [];

  if (outlook === 'BULLISH') {
    const kAtm = pickRow(0);
    const kOtm1 = pickRow(1);
    const kOtm2 = pickRow(2);
    const kOtm3 = pickRow(3);
    const kPut1 = pickRow(-1);
    const kPut2 = pickRow(-2);
    const kPut3 = pickRow(-3);
    const kPut4 = pickRow(-4);

    blueprints.push(
      {
        id: 'bps_atm_2',
        name: `Bull Put Spread (${kPut1.strike}/${kPut3.strike} PE)`,
        archetype: 'Credit Spread',
        rationale: 'Collects theta & stays profitable even if Spot consolidates or rises modestly.',
        legs: [makeLeg(1, 'SELL', 'PE', kPut1), makeLeg(2, 'BUY', 'PE', kPut3)],
      },
      {
        id: 'bps_wide',
        name: `Conservative Bull Put (${kPut2.strike}/${kPut4.strike} PE)`,
        archetype: 'Credit Spread',
        rationale: 'Higher probability of profit (~68%+) with defined downside wing protection.',
        legs: [makeLeg(1, 'SELL', 'PE', kPut2), makeLeg(2, 'BUY', 'PE', kPut4)],
      },
      {
        id: 'bcs_atm_2',
        name: `Bull Call Spread (${kAtm.strike}/${kOtm2.strike} CE)`,
        archetype: 'Debit Spread',
        rationale: 'Defined-risk directional upside play; reduces vega drag vs naked Long Call.',
        legs: [makeLeg(1, 'BUY', 'CE', kAtm), makeLeg(2, 'SELL', 'CE', kOtm2)],
      },
      {
        id: 'bcs_otm',
        name: `Momentum Bull Call (${kOtm1.strike}/${kOtm3.strike} CE)`,
        archetype: 'Debit Spread',
        rationale: 'Lower debit outlay with higher R:R payoff if Spot accelerates to target.',
        legs: [makeLeg(1, 'BUY', 'CE', kOtm1), makeLeg(2, 'SELL', 'CE', kOtm3)],
      },
      {
        id: 'call_ratio_1x2',
        name: `Call Ratio 1×2 Backspread (${kAtm.strike}/${kOtm2.strike} CE)`,
        archetype: 'Ratio / Tail Capture',
        rationale: 'Low/zero debit structure capturing explosive upside breakouts.',
        legs: [makeLeg(1, 'SELL', 'CE', kAtm, 1), makeLeg(2, 'BUY', 'CE', kOtm2, 2)],
      }
    );
  } else if (outlook === 'BEARISH') {
    const kAtm = pickRow(0);
    const kCe1 = pickRow(1);
    const kCe2 = pickRow(2);
    const kCe3 = pickRow(3);
    const kCe4 = pickRow(4);
    const kPe1 = pickRow(-1);
    const kPe2 = pickRow(-2);
    const kPe3 = pickRow(-3);

    blueprints.push(
      {
        id: 'bcc_1_3',
        name: `Bear Call Credit Spread (${kCe1.strike}/${kCe3.strike} CE)`,
        archetype: 'Credit Spread',
        rationale: 'Wins on downside move, sideways chop, or IV crush.',
        legs: [makeLeg(1, 'SELL', 'CE', kCe1), makeLeg(2, 'BUY', 'CE', kCe3)],
      },
      {
        id: 'bcc_2_4',
        name: `Safe Bear Call Credit (${kCe2.strike}/${kCe4.strike} CE)`,
        archetype: 'Credit Spread',
        rationale: 'High-POP overhead Call resistance harvest above Spot.',
        legs: [makeLeg(1, 'SELL', 'CE', kCe2), makeLeg(2, 'BUY', 'CE', kCe4)],
      },
      {
        id: 'bpd_0_2',
        name: `Bear Put Debit Spread (${kAtm.strike}/${kPe2.strike} PE)`,
        archetype: 'Debit Spread',
        rationale: 'Capped-risk directional downside capture with lower IV sensitivity.',
        legs: [makeLeg(1, 'BUY', 'PE', kAtm), makeLeg(2, 'SELL', 'PE', kPe2)],
      },
      {
        id: 'bpd_1_3',
        name: `OTM Bear Put Spread (${kPe1.strike}/${kPe3.strike} PE)`,
        archetype: 'Debit Spread',
        rationale: 'Cheap convex bearish exposure if market breaks support cleanly.',
        legs: [makeLeg(1, 'BUY', 'PE', kPe1), makeLeg(2, 'SELL', 'PE', kPe3)],
      }
    );
  } else if (outlook === 'NEUTRAL') {
    const kAtm = pickRow(0);
    const kCe1 = pickRow(1);
    const kCe2 = pickRow(2);
    const kCe3 = pickRow(3);
    const kCe4 = pickRow(4);
    const kCe5 = pickRow(5);
    const kPe1 = pickRow(-1);
    const kPe2 = pickRow(-2);
    const kPe3 = pickRow(-3);
    const kPe4 = pickRow(-4);
    const kPe5 = pickRow(-5);

    blueprints.push(
      {
        id: 'ic_std',
        name: `Balanced Iron Condor (${kPe2.strike}/${kCe2.strike} · ±${Math.abs(kCe4.strike - kCe2.strike)}w)`,
        archetype: 'Iron Condor',
        rationale: 'Sweet-spot POP & margin efficiency inside the active writer range.',
        legs: [
          makeLeg(1, 'SELL', 'PE', kPe2),
          makeLeg(2, 'BUY', 'PE', kPe4),
          makeLeg(3, 'SELL', 'CE', kCe2),
          makeLeg(4, 'BUY', 'CE', kCe4),
        ],
      },
      {
        id: 'ic_wide',
        name: `Wide Safe Iron Condor (${kPe3.strike}/${kCe3.strike})`,
        archetype: 'Iron Condor',
        rationale: 'Maximizes probability of profit (~75%+) across wide consolidation.',
        legs: [
          makeLeg(1, 'SELL', 'PE', kPe3),
          makeLeg(2, 'BUY', 'PE', kPe5),
          makeLeg(3, 'SELL', 'CE', kCe3),
          makeLeg(4, 'BUY', 'CE', kCe5),
        ],
      },
      {
        id: 'ifly_atm',
        name: `ATM Iron Butterfly (${kAtm.strike} ±${Math.abs(kCe2.strike - kAtm.strike)})`,
        archetype: 'Iron Butterfly',
        rationale: 'Highest net credit & theta yield around ATM / Max Pain pin.',
        legs: [
          makeLeg(1, 'SELL', 'CE', kAtm),
          makeLeg(2, 'SELL', 'PE', kAtm),
          makeLeg(3, 'BUY', 'CE', kCe2),
          makeLeg(4, 'BUY', 'PE', kPe2),
        ],
      },
      {
        id: 'short_strangle',
        name: `Short Strangle (${kPe2.strike} PE / ${kCe2.strike} CE)`,
        archetype: 'Naked Theta Harvest',
        rationale: 'Maximum theta without wing drag; requires strict stop/roll discipline.',
        legs: [makeLeg(1, 'SELL', 'PE', kPe2), makeLeg(2, 'SELL', 'CE', kCe2)],
      },
      {
        id: 'narrow_ic',
        name: `Tight Iron Condor (${kPe1.strike}/${kCe1.strike})`,
        archetype: 'Iron Condor',
        rationale: 'Higher yield vs wider condors when VIX/IV is depressed.',
        legs: [
          makeLeg(1, 'SELL', 'PE', kPe1),
          makeLeg(2, 'BUY', 'PE', kPe3),
          makeLeg(3, 'SELL', 'CE', kCe1),
          makeLeg(4, 'BUY', 'CE', kCe3),
        ],
      }
    );
  } else {
    // VOLATILE / BREAKOUT
    const kAtm = pickRow(0);
    const kCe1 = pickRow(1);
    const kCe2 = pickRow(2);
    const kCe4 = pickRow(4);
    const kPe1 = pickRow(-1);
    const kPe2 = pickRow(-2);
    const kPe4 = pickRow(-4);

    blueprints.push(
      {
        id: 'long_straddle',
        name: `Long ATM Straddle (${kAtm.strike} CE+PE)`,
        archetype: 'Long Gamma',
        rationale: 'Profits on sharp directional breakout in either direction or IV spike.',
        legs: [makeLeg(1, 'BUY', 'CE', kAtm), makeLeg(2, 'BUY', 'PE', kAtm)],
      },
      {
        id: 'long_strangle',
        name: `Long OTM Strangle (${kPe1.strike} PE / ${kCe1.strike} CE)`,
        archetype: 'Long Gamma',
        rationale: 'Lower upfront debit than Straddle while capturing >1σ expansion moves.',
        legs: [makeLeg(1, 'BUY', 'PE', kPe1), makeLeg(2, 'BUY', 'CE', kCe1)],
      },
      {
        id: 'rev_ic',
        name: `Reverse Iron Condor (${kPe2.strike}/${kCe2.strike} Wings)`,
        archetype: 'Defined-Risk Breakout',
        rationale: 'Capped max loss with fast acceleration when Spot breaks range walls.',
        legs: [
          makeLeg(1, 'BUY', 'PE', kPe2),
          makeLeg(2, 'SELL', 'PE', kPe4),
          makeLeg(3, 'BUY', 'CE', kCe2),
          makeLeg(4, 'SELL', 'CE', kCe4),
        ],
      }
    );
  }

  // Cross-expiry Calendar & Diagonal Spreads using real Next-Expiry option quotes
  if (nextExpiryChain && nextExpiryChain.selectedExpiry !== exp) {
    const nextExp = nextExpiryChain.selectedExpiry;
    const kAtm = pickRow(0);
    const kCe1 = pickRow(1);
    const kCe2 = pickRow(2);
    const kPe1 = pickRow(-1);
    const kPe2 = pickRow(-2);

    if (outlook === 'NEUTRAL') {
      const nextAtm = findNextExpiryRow(kAtm.strike);
      const nextCe2 = findNextExpiryRow(kCe2.strike);
      const nextPe2 = findNextExpiryRow(kPe2.strike);
      if (nextAtm) {
        blueprints.push({
          id: 'cal_atm_ce',
          name: `ATM Call Calendar (${kAtm.strike} · ${exp}/${nextExp})`,
          archetype: 'Calendar Spread',
          rationale: 'Short front theta vs long back-month Vega; benefits from consolidation or IV rise.',
          legs: [makeLeg(1, 'SELL', 'CE', kAtm), makeLeg(2, 'BUY', 'CE', nextAtm, 1, nextExp)],
        });
      }
      if (nextCe2 && nextPe2) {
        blueprints.push({
          id: 'dbl_cal',
          name: `Double Calendar (${kPe2.strike}/${kCe2.strike} · ${exp}/${nextExp})`,
          archetype: 'Double Calendar',
          rationale: 'Wide profit tent harvesting near-term decay across two expiries.',
          legs: [
            makeLeg(1, 'SELL', 'PE', kPe2),
            makeLeg(2, 'BUY', 'PE', nextPe2, 1, nextExp),
            makeLeg(3, 'SELL', 'CE', kCe2),
            makeLeg(4, 'BUY', 'CE', nextCe2, 1, nextExp),
          ],
        });
      }
    } else if (outlook === 'BULLISH') {
      const nextAtm = findNextExpiryRow(kAtm.strike);
      if (nextAtm) {
        blueprints.push({
          id: 'diag_bull_ce',
          name: `Bull Call Diagonal (${kCe1.strike} near / ${kAtm.strike} ${nextExp})`,
          archetype: 'Diagonal Spread',
          rationale: 'Lower cost basis than naked Call while keeping next-expiry upside convexity.',
          legs: [makeLeg(1, 'SELL', 'CE', kCe1), makeLeg(2, 'BUY', 'CE', nextAtm, 1, nextExp)],
        });
      }
    } else if (outlook === 'BEARISH') {
      const nextAtm = findNextExpiryRow(kAtm.strike);
      if (nextAtm) {
        blueprints.push({
          id: 'diag_bear_pe',
          name: `Bear Put Diagonal (${kPe1.strike} near / ${kAtm.strike} ${nextExp})`,
          archetype: 'Diagonal Spread',
          rationale: 'Finances back-month long Put with short-term front Put decay.',
          legs: [makeLeg(1, 'SELL', 'PE', kPe1), makeLeg(2, 'BUY', 'PE', nextAtm, 1, nextExp)],
        });
      }
    }
  }

  const targetSpotShockPct = ((targetSpot - chain.spotPrice) / Math.max(1, chain.spotPrice)) * 100;

  const evaluated: OptimizedStrategyCandidate[] = blueprints
    .map((bp) => {
      const analysis = analyzeStrategyPayoff({
        legs: bp.legs,
        spotPrice: chain.spotPrice,
        baseIvPct: chain.atmIvPct,
        todayIso,
        targetDateIso: targetDateIso ?? exp,
        spotShockPct: targetSpotShockPct,
        ivShockPct: ivShiftPct,
        strikeStep: chain.strikeStep,
      });

      const margin = Math.max(1, analysis.estimatedMarginInr);
      const romPct = Number.isFinite(analysis.maxProfitInr)
        ? Number(((analysis.maxProfitInr / margin) * 100).toFixed(1))
        : null;

      // Composite rank score balancing POP, Return on Margin, Expected Target P&L, and Defined Risk
      const popScore = analysis.popPct * 0.65;
      const romScore = romPct !== null ? Math.min(35, Math.max(-20, romPct * 0.8)) : 12;
      const targetPnlScore = Math.min(25, Math.max(-20, (analysis.stressedPnl / margin) * 100));
      const riskPenalty = analysis.isUnlimitedLoss ? -14 : 6;
      const score = Number((popScore + romScore + targetPnlScore + riskPenalty).toFixed(1));

      return {
        id: bp.id,
        name: bp.name,
        archetype: bp.archetype,
        outlook,
        legs: bp.legs,
        popPct: analysis.popPct,
        maxProfitInr: analysis.maxProfitInr,
        isUnlimitedProfit: analysis.isUnlimitedProfit,
        maxLossInr: analysis.maxLossInr,
        isUnlimitedLoss: analysis.isUnlimitedLoss,
        estimatedMarginInr: analysis.estimatedMarginInr,
        romPct,
        targetSpotPnlInr: analysis.stressedPnl,
        netThetaPerDay: analysis.netGreeks.thetaPerDay,
        netVegaPerPct: analysis.netGreeks.vegaPerPct,
        breakevens: analysis.breakevens,
        score,
        rationale: bp.rationale,
      };
    })
    .filter((c) => (maxCapitalInr && maxCapitalInr > 0 ? c.estimatedMarginInr <= maxCapitalInr : true))
    .sort((a, b) => b.score - a.score);

  return evaluated;
}

// ============================================================================
// 5. 5x5 SCENARIO MATRIX & 1-CLICK ADJUSTMENT PLAYBOOK
// ============================================================================

export type ScenarioHorizon = 'T0' | 'MID' | 'EXPIRY';

export interface ScenarioMatrixCell {
  spotShockPct: number;
  spotPrice: number;
  ivShockPct: number;
  pnlInr: number;
  netDelta: number;
  romPct: number;
}

export interface StrategyAdjustmentSuggestion {
  id: string;
  title: string;
  severity: 'URGENT' | 'SUGGESTED';
  triggerReason: string;
  actionSummary: string;
  adjustedLegs: StrategyPayoffLeg[];
}

export interface ScenarioMatrixAndRepairs {
  spotShocksPct: number[];
  ivShocksPct: number[];
  rows: ScenarioMatrixCell[][]; // [ivIdx][spotIdx]
  adjustments: StrategyAdjustmentSuggestion[];
}

export function computeScenarioMatrixAndRepairs(params: {
  legs: StrategyPayoffLeg[];
  chain: AnalyticOptionChain;
  payoffAnalysis: StrategyPayoffAnalysis;
  horizon?: ScenarioHorizon;
}): ScenarioMatrixAndRepairs {
  const { legs, chain, payoffAnalysis, horizon = 'MID' } = params;
  if (legs.length === 0) {
    return {
      spotShocksPct: [-4, -2, 0, 2, 4],
      ivShocksPct: [4, 2, 0, -2, -4],
      rows: [],
      adjustments: [],
    };
  }

  const dte = Math.max(1, payoffAnalysis.nearestDteDays || chain.dteDays || 7);
  const stepPct = dte >= 18 ? 3 : dte >= 7 ? 2 : 1.25;
  const spotShocksPct = [
    Number((-2 * stepPct).toFixed(2)),
    Number((-stepPct).toFixed(2)),
    0,
    Number(stepPct.toFixed(2)),
    Number((2 * stepPct).toFixed(2)),
  ];
  const ivShocksPct = [4, 2, 0, -2, -4];

  const todayIso = new Date().toISOString().slice(0, 10);
  const daysElapsed = horizon === 'T0' ? 0 : horizon === 'MID' ? Math.max(1, Math.floor(dte / 2)) : dte;
  const targetDate = new Date(Date.parse(`${todayIso}T00:00:00Z`) + daysElapsed * 86400_000)
    .toISOString()
    .slice(0, 10);
  const margin = Math.max(1, payoffAnalysis.estimatedMarginInr);

  const rows: ScenarioMatrixCell[][] = ivShocksPct.map((ivShock) =>
    spotShocksPct.map((spotShock) => {
      const sim = analyzeStrategyPayoff({
        legs,
        spotPrice: chain.spotPrice,
        baseIvPct: chain.atmIvPct,
        todayIso,
        targetDateIso: targetDate,
        spotShockPct: spotShock,
        ivShockPct: ivShock,
        strikeStep: chain.strikeStep,
      });
      return {
        spotShockPct: spotShock,
        spotPrice: sim.stressedSpot,
        ivShockPct: ivShock,
        pnlInr: Math.round(sim.stressedPnl),
        netDelta: sim.netGreeks.delta,
        romPct: Number(((sim.stressedPnl / margin) * 100).toFixed(1)),
      };
    })
  );

  // Adjustment / Roll Playbook
  const adjustments: StrategyAdjustmentSuggestion[] = [];
  const rowsSorted = [...chain.rows].sort((a, b) => a.strike - b.strike);

  const findRowByStrike = (k: number) =>
    rowsSorted.reduce(
      (best, r) => (Math.abs(r.strike - k) < Math.abs(best.strike - k) ? r : best),
      rowsSorted[0]
    );

  const shortOptionLegs = legs
    .map((leg, i) => ({ leg, g: payoffAnalysis.perLeg[i] }))
    .filter(
      (item) =>
        item.leg.side === 'SELL' &&
        (item.leg.instrument === 'CE' || item.leg.instrument === 'PE') &&
        item.leg.strike &&
        item.g
    );

  for (const item of shortOptionLegs) {
    const k = item.leg.strike!;
    const absDelta = Math.abs(item.g!.delta / Math.max(1, item.leg.lots));
    const isTestedCe = item.leg.instrument === 'CE' && chain.spotPrice >= k - chain.strikeStep * 0.5;
    const isTestedPe = item.leg.instrument === 'PE' && chain.spotPrice <= k + chain.strikeStep * 0.5;

    if (absDelta >= 0.36 || isTestedCe || isTestedPe) {
      const shiftDir = item.leg.instrument === 'CE' ? 2 * chain.strikeStep : -2 * chain.strikeStep;
      const newRow = rowsSorted.length > 0 ? findRowByStrike(k + shiftDir) : undefined;
      if (newRow && newRow.strike !== k) {
        const quote = item.leg.instrument === 'CE' ? newRow.ce : newRow.pe;
        const rolledLegs = legs.map((l) =>
          l.id === item.leg.id
            ? { ...l, strike: newRow.strike, entryPrice: quote.ltp, ivPct: quote.iv }
            : l
        );
        adjustments.push({
          id: `roll_${item.leg.id}`,
          title: `Roll ${k} ${item.leg.instrument} → ${newRow.strike} ${item.leg.instrument}`,
          severity: isTestedCe || isTestedPe ? 'URGENT' : 'SUGGESTED',
          triggerReason: `Short ${k} ${item.leg.instrument} Delta is ${absDelta.toFixed(2)} near Spot.`,
          actionSummary: `Shifts short strike 2 steps further OTM to cut directional Delta risk.`,
          adjustedLegs: rolledLegs,
        });
      }
    }
  }

  // If net portfolio is naked short (has unlimited loss), offer protective Iron Wings
  if (payoffAnalysis.isUnlimitedLoss && rowsSorted.length > 4) {
    const shortLegs = legs.filter((l) => l.side === 'SELL' && (l.instrument === 'CE' || l.instrument === 'PE') && l.strike);
    const hasBuyCe = legs.some((l) => l.side === 'BUY' && l.instrument === 'CE');
    const hasBuyPe = legs.some((l) => l.side === 'BUY' && l.instrument === 'PE');
    const wingLegs = [...legs];
    const addedLabels: string[] = [];

    for (const sl of shortLegs) {
      if (sl.instrument === 'CE' && !hasBuyCe) {
        const wingRow = findRowByStrike(sl.strike! + 3 * chain.strikeStep);
        wingLegs.push({
          id: `adj_wing_ce_${Date.now()}`,
          side: 'BUY',
          instrument: 'CE',
          strike: wingRow.strike,
          expiryDate: sl.expiryDate,
          lots: sl.lots,
          lotSize: sl.lotSize,
          entryPrice: wingRow.ce.ltp,
          ivPct: wingRow.ce.iv,
        });
        addedLabels.push(`${wingRow.strike} CE`);
      }
      if (sl.instrument === 'PE' && !hasBuyPe) {
        const wingRow = findRowByStrike(Math.max(chain.strikeStep, sl.strike! - 3 * chain.strikeStep));
        wingLegs.push({
          id: `adj_wing_pe_${Date.now()}`,
          side: 'BUY',
          instrument: 'PE',
          strike: wingRow.strike,
          expiryDate: sl.expiryDate,
          lots: sl.lots,
          lotSize: sl.lotSize,
          entryPrice: wingRow.pe.ltp,
          ivPct: wingRow.pe.iv,
        });
        addedLabels.push(`${wingRow.strike} PE`);
      }
    }

    if (addedLabels.length > 0) {
      adjustments.push({
        id: 'cap_risk_wings',
        title: `Add OTM Hedges (${addedLabels.join(' + ')})`,
        severity: 'SUGGESTED',
        triggerReason: 'Current basket carries uncapped tail exposure.',
        actionSummary: 'Converts naked short legs into a defined-risk Iron spread & lowers SPAN margin.',
        adjustedLegs: wingLegs,
      });
    }
  }

  return {
    spotShocksPct,
    ivShocksPct,
    rows,
    adjustments,
  };
}

// ============================================================================
// 6. INDEX OI CONTRIBUTORS, OI SPURTS & MWPL BAN RADAR
// ============================================================================

export interface IndexBreadthContributor {
  ticker: string;
  sector: string;
  change1dPct: number;
  oiChangePct: number;
  buildup: FnoScannerRow['buildup'];
  pcrOi: number;
  contributionScore: number; // positive = bullish OI push, negative = bearish OI push
}

export interface MwplSpurtEntry {
  ticker: string;
  buildup: FnoScannerRow['buildup'];
  change1dPct: number;
  oiChangePct: number;
  pcrOi: number;
  ivRank: number;
  estimatedMwplPct: number;
  banStatus: 'BAN_ZONE' | 'WATCH_80' | 'OI_SPURT';
}

export interface MarketBreadthAndMwpl {
  bullishContributors: IndexBreadthContributor[];
  bearishContributors: IndexBreadthContributor[];
  oiSpurtsAndMwpl: MwplSpurtEntry[];
  netBreadthScore: number;
}

const INDEX_BASKET_MAP: Record<string, string[]> = {
  BANKNIFTY: ['HDFCBANK', 'ICICIBANK', 'SBIN', 'KOTAKBANK', 'AXISBANK', 'INDUSINDBK', 'BANKBARODA', 'PNB', 'AUBANK', 'FEDERALBNK'],
  FINNIFTY: ['HDFCBANK', 'ICICIBANK', 'SBIN', 'KOTAKBANK', 'AXISBANK', 'BAJFINANCE', 'BAJAJFINSV', 'SBILIFE', 'HDFCLIFE', 'CHOLAFIN'],
};

export function computeIndexOiBreadthAndMwpl(
  scannerRows: FnoScannerRow[],
  selectedSymbol = 'NIFTY'
): MarketBreadthAndMwpl {
  const sym = selectedSymbol.trim().toUpperCase();
  const specificList = INDEX_BASKET_MAP[sym];

  const contributors: IndexBreadthContributor[] = scannerRows
    .filter((r) => (specificList ? specificList.includes(r.ticker) : !['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'].includes(r.ticker)))
    .map((r) => {
      const sign =
        r.buildup === 'LONG_BUILDUP' || r.buildup === 'SHORT_COVERING'
          ? 1
          : -1;
      const magnitude = (Math.abs(r.oiChangePct) * 0.65 + Math.abs(r.change1dPct) * 2.4) * (r.convictionScore / 60);
      return {
        ticker: r.ticker,
        sector: r.sector,
        change1dPct: r.change1dPct,
        oiChangePct: r.oiChangePct,
        buildup: r.buildup,
        pcrOi: r.pcrOi,
        contributionScore: Number((sign * magnitude).toFixed(2)),
      };
    });

  const bullishContributors = [...contributors]
    .filter((c) => c.contributionScore > 0)
    .sort((a, b) => b.contributionScore - a.contributionScore)
    .slice(0, 6);

  const bearishContributors = [...contributors]
    .filter((c) => c.contributionScore < 0)
    .sort((a, b) => a.contributionScore - b.contributionScore)
    .slice(0, 6);

  const netBreadthScore = Number(
    contributors.reduce((a, b) => a + b.contributionScore, 0).toFixed(1)
  );

  // High-OI Spurt & MWPL Crowd Stress Radar across all F&O names
  const oiSpurtsAndMwpl: MwplSpurtEntry[] = scannerRows
    .filter((r) => !['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'].includes(r.ticker))
    .map((r) => {
      const rawMwpl =
        52 +
        Math.min(28, Math.abs(r.oiChangePct) * 1.15) +
        (r.ivRank >= 65 ? 9 : 0) +
        (Math.abs(r.change1dPct) >= 2.2 ? 6 : 0);
      const estimatedMwplPct = Number(Math.min(98.5, Math.max(22, rawMwpl)).toFixed(1));
      const banStatus: MwplSpurtEntry['banStatus'] =
        estimatedMwplPct >= 92 ? 'BAN_ZONE' : estimatedMwplPct >= 80 ? 'WATCH_80' : 'OI_SPURT';
      return {
        ticker: r.ticker,
        buildup: r.buildup,
        change1dPct: r.change1dPct,
        oiChangePct: r.oiChangePct,
        pcrOi: r.pcrOi,
        ivRank: r.ivRank,
        estimatedMwplPct,
        banStatus,
      };
    })
    .filter((e) => e.estimatedMwplPct >= 75 || Math.abs(e.oiChangePct) >= 8)
    .sort((a, b) => b.estimatedMwplPct - a.estimatedMwplPct || Math.abs(b.oiChangePct) - Math.abs(a.oiChangePct))
    .slice(0, 12);

  return {
    bullishContributors,
    bearishContributors,
    oiSpurtsAndMwpl,
    netBreadthScore,
  };
}

// ============================================================================
// 7. PUT-CALL PARITY ARBITRAGE & INTRINSIC / EXTRINSIC DECOMPOSITION
// ============================================================================

export interface PutCallParityRow {
  strike: number;
  ceLtp: number;
  peLtp: number;
  ceIntrinsic: number;
  ceExtrinsic: number;
  peIntrinsic: number;
  peExtrinsic: number;
  syntheticSpot: number;
  paritySpreadPts: number;
  paritySpreadBps: number;
  arbitrageTag: 'CONVERSION' | 'REVERSAL' | 'PARITY_OK';
}

export function computePutCallParityArbitrage(chain: AnalyticOptionChain): PutCallParityRow[] {
  const spot = Math.max(1, chain.spotPrice);
  const tYears = Math.max(1 / 365, chain.dteDays / 365);
  const pvFactor = Math.exp(-RISK_FREE_RATE_INR * tYears);

  return [...chain.rows]
    .sort((a, b) => a.strike - b.strike)
    .map((r) => {
      const ceIntrinsic = Number(Math.max(0, spot - r.strike).toFixed(2));
      const peIntrinsic = Number(Math.max(0, r.strike - spot).toFixed(2));
      const ceExtrinsic = Number(Math.max(0, r.ce.ltp - ceIntrinsic).toFixed(2));
      const peExtrinsic = Number(Math.max(0, r.pe.ltp - peIntrinsic).toFixed(2));

      // Synthetic Spot = K*e^(-rT) + CE - PE
      const syntheticSpot = Number((r.strike * pvFactor + r.ce.ltp - r.pe.ltp).toFixed(2));
      const paritySpreadPts = Number((syntheticSpot - spot).toFixed(2));
      const paritySpreadBps = Number(((paritySpreadPts / spot) * 10_000).toFixed(1));

      let arbitrageTag: PutCallParityRow['arbitrageTag'] = 'PARITY_OK';
      if (paritySpreadBps >= 18) arbitrageTag = 'CONVERSION'; // Synthetic rich vs Spot -> Sell Syn / Buy Spot
      else if (paritySpreadBps <= -18) arbitrageTag = 'REVERSAL'; // Synthetic cheap vs Spot -> Buy Syn / Sell Spot

      return {
        strike: r.strike,
        ceLtp: r.ce.ltp,
        peLtp: r.pe.ltp,
        ceIntrinsic,
        ceExtrinsic,
        peIntrinsic,
        peExtrinsic,
        syntheticSpot,
        paritySpreadPts,
        paritySpreadBps,
        arbitrageTag,
      };
    });
}

// ============================================================================
// 8. THETA DECAY TIMELINE, 2ND-ORDER PORTFOLIO GREEKS & PROBABILITY OF TOUCH
// ============================================================================

export interface DecayTimelinePoint {
  dayOffset: number;
  dateLabel: string;
  pnlSpot: number;
  pnlUp1Sigma: number;
  pnlDown1Sigma: number;
}

export interface PortfolioAdvancedGreeksAndDecay {
  netVannaPerPct: number;
  netCharmPerDay: number;
  netVommaPerPctSq: number;
  maxShortTouchProbPct: number;
  mostThreatenedShortStrike: number | null;
  decayTimeline: DecayTimelinePoint[];
}

export function computeStrategyDecayAndTouch(params: {
  legs: StrategyPayoffLeg[];
  chain: AnalyticOptionChain;
  payoffAnalysis: StrategyPayoffAnalysis;
}): PortfolioAdvancedGreeksAndDecay {
  const { legs, chain, payoffAnalysis } = params;
  if (legs.length === 0) {
    return {
      netVannaPerPct: 0,
      netCharmPerDay: 0,
      netVommaPerPctSq: 0,
      maxShortTouchProbPct: 0,
      mostThreatenedShortStrike: null,
      decayTimeline: [],
    };
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const spot = Math.max(1, chain.spotPrice);
  let netVannaPerPct = 0;
  let netCharmPerDay = 0;
  let netVommaPerPctSq = 0;
  let maxShortTouchProbPct = 0;
  let mostThreatenedShortStrike: number | null = null;

  for (const leg of legs) {
    if (leg.instrument !== 'CE' && leg.instrument !== 'PE') continue;
    const strike = leg.strike ?? spot;
    const tYears = Math.max(1 / 365, daysBetweenIso(todayIso, leg.expiryDate) / 365);
    const vol = Math.max(0.04, leg.ivPct / 100);
    const ho = bsmHigherOrderGreeks(spot, strike, tYears, RISK_FREE_RATE_INR, vol);
    const mult = (leg.side === 'BUY' ? 1 : -1) * Math.max(1, leg.lots);

    netVannaPerPct += ho.vannaPerPct * mult;
    netCharmPerDay += ho.charmPerDay * mult;
    netVommaPerPctSq += ho.vommaPerPctSq * mult;

    if (leg.side === 'SELL') {
      const pot = computeProbabilityOfTouch(spot, strike, tYears, RISK_FREE_RATE_INR, vol);
      if (pot > maxShortTouchProbPct) {
        maxShortTouchProbPct = pot;
        mostThreatenedShortStrike = strike;
      }
    }
  }

  const dte = Math.max(1, payoffAnalysis.nearestDteDays || chain.dteDays || 7);
  const move1Pct = payoffAnalysis.expectedMove1Sigma.movePct || 2.0;
  const maxSamples = Math.min(10, dte);
  const stepDays = Math.max(1, Math.floor(dte / maxSamples));
  const offsets = new Set<number>([0]);
  for (let d = stepDays; d < dte; d += stepDays) offsets.add(d);
  offsets.add(dte);

  const decayTimeline: DecayTimelinePoint[] = Array.from(offsets)
    .sort((a, b) => a - b)
    .map((dayOffset) => {
      const targetIso = new Date(Date.parse(`${todayIso}T00:00:00Z`) + dayOffset * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const frac = Math.sqrt(Math.max(0.05, dayOffset / Math.max(1, dte)));
      const shockPct = Number((move1Pct * 0.65 * frac).toFixed(2));

      const atSpot = analyzeStrategyPayoff({
        legs,
        spotPrice: spot,
        baseIvPct: chain.atmIvPct,
        todayIso,
        targetDateIso: targetIso,
        spotShockPct: 0,
        ivShockPct: 0,
        strikeStep: chain.strikeStep,
      });
      const atUp = analyzeStrategyPayoff({
        legs,
        spotPrice: spot,
        baseIvPct: chain.atmIvPct,
        todayIso,
        targetDateIso: targetIso,
        spotShockPct: shockPct,
        ivShockPct: 0,
        strikeStep: chain.strikeStep,
      });
      const atDown = analyzeStrategyPayoff({
        legs,
        spotPrice: spot,
        baseIvPct: chain.atmIvPct,
        todayIso,
        targetDateIso: targetIso,
        spotShockPct: -shockPct,
        ivShockPct: 0,
        strikeStep: chain.strikeStep,
      });

      return {
        dayOffset,
        dateLabel: dayOffset === 0 ? 'Today' : dayOffset === dte ? 'Expiry' : `T+${dayOffset}d`,
        pnlSpot: Math.round(atSpot.stressedPnl),
        pnlUp1Sigma: Math.round(atUp.stressedPnl),
        pnlDown1Sigma: Math.round(atDown.stressedPnl),
      };
    });

  return {
    netVannaPerPct: Number(netVannaPerPct.toFixed(4)),
    netCharmPerDay: Number(netCharmPerDay.toFixed(4)),
    netVommaPerPctSq: Number(netVommaPerPctSq.toFixed(3)),
    maxShortTouchProbPct: Number(maxShortTouchProbPct.toFixed(1)),
    mostThreatenedShortStrike,
    decayTimeline,
  };
}

// ============================================================================
// 9. RISK-BUDGET POSITION SIZER & SESSION STRIKE MIGRATION DIFF
// ============================================================================

export interface RiskSizedLotsPlan {
  recommendedLots: number;
  maxLossPerLotInr: number;
  marginPerLotInr: number;
  totalRiskInr: number;
  totalMarginInr: number;
  marginUtilizationPct: number;
  projectedRewardAtMaxProfitInr: number | null;
}

export function computeRiskSizedLots(params: {
  accountCapitalInr: number;
  maxRiskPct: number;
  payoffAnalysis: StrategyPayoffAnalysis;
  currentLotsScale?: number;
}): RiskSizedLotsPlan {
  const { accountCapitalInr, maxRiskPct, payoffAnalysis, currentLotsScale = 1 } = params;
  const safeCap = Math.max(10_000, accountCapitalInr);
  const riskBudget = safeCap * (Math.max(0.2, maxRiskPct) / 100);
  const scale = Math.max(1, currentLotsScale);

  const marginPerLot = Math.max(15_000, Math.round(payoffAnalysis.estimatedMarginInr / scale));
  const rawMaxLossPerLot = Number.isFinite(payoffAnalysis.maxLossInr)
    ? Math.abs(payoffAnalysis.maxLossInr) / scale
    : marginPerLot * 0.25; // Proxy 25% of margin drawdown cap for uncapped tail structures
  const riskUnit = Math.max(1_000, rawMaxLossPerLot);

  const lotsByRisk = Math.floor(riskBudget / riskUnit);
  const lotsByMargin = Math.floor((safeCap * 0.85) / marginPerLot);
  const recommendedLots = Math.max(1, Math.min(25, Math.min(lotsByRisk, lotsByMargin)));

  const totalMargin = recommendedLots * marginPerLot;
  return {
    recommendedLots,
    maxLossPerLotInr: Math.round(riskUnit),
    marginPerLotInr: marginPerLot,
    totalRiskInr: Math.round(recommendedLots * riskUnit),
    totalMarginInr: totalMargin,
    marginUtilizationPct: Number(Math.min(100, (totalMargin / safeCap) * 100).toFixed(1)),
    projectedRewardAtMaxProfitInr: Number.isFinite(payoffAnalysis.maxProfitInr)
      ? Math.round((payoffAnalysis.maxProfitInr / scale) * recommendedLots)
      : null,
  };
}

export interface SessionStrikeMigrationRow {
  strike: number;
  ceStartOi: number;
  ceNowOi: number;
  ceSessionShift: number;
  peStartOi: number;
  peNowOi: number;
  peSessionShift: number;
  netShiftBias: number;
}

export function computeSessionStrikeMigration(
  chain: AnalyticOptionChain,
  snapshots: DetailedChainSnapshot[]
): SessionStrikeMigrationRow[] {
  const firstSnap = snapshots[0];
  return [...chain.rows]
    .filter((r) => Math.abs(r.strike - chain.atmStrike) <= chain.strikeStep * 6)
    .sort((a, b) => a.strike - b.strike)
    .map((r) => {
      const sRow = firstSnap?.rowsByStrike[r.strike];
      const ceStartOi = sRow ? sRow.ceOi : Math.max(0, r.ce.oi - r.ce.chgOi);
      const peStartOi = sRow ? sRow.peOi : Math.max(0, r.pe.oi - r.pe.chgOi);
      const ceSessionShift = r.ce.oi - ceStartOi;
      const peSessionShift = r.pe.oi - peStartOi;
      return {
        strike: r.strike,
        ceStartOi,
        ceNowOi: r.ce.oi,
        ceSessionShift,
        peStartOi,
        peNowOi: r.pe.oi,
        peSessionShift,
        netShiftBias: peSessionShift - ceSessionShift,
      };
    });
}

