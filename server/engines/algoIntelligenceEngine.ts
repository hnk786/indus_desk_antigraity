import type {
  CalendarEvent,
  NewsImpactItem,
  Reg30Disclosure,
  StockMfOwnership,
  StockRecord,
  TapeInstrument,
} from '../../src/types/market';
import type { ManagedTrade } from '../services/tradeManagementService';

export type MarketRegimeTag = 'TREND_UP' | 'RANGE_CHOP' | 'RISK_OFF_SELL';

export interface MarketRegimeGovernorSnapshot {
  regime: MarketRegimeTag;
  riskScale: number; // 1.0 = full risk, 0.5 = half risk, 0.0 = halt new longs
  allowNewLongs: boolean;
  allowNewShorts: boolean;
  advancePct: number;
  above50DmaPct: number;
  niftyChangePct: number;
  vixLevel: number | null;
  vixChangePct: number | null;
  summary: string;
}

export interface EventPeadAssessment {
  ticker: string;
  eventBlocked: boolean;
  eventBlockReason: string | null;
  isPeadLeader: boolean;
  peadReason: string | null;
}

export interface OiWallAssessment {
  symbol: string;
  spotPrice: number;
  callWallStrike: number | null;
  callWallDistPct: number | null;
  putWallStrike: number | null;
  putWallDistPct: number | null;
  pcrOi: number | null;
  netGexScore: number | null;
  gammaRegime: 'PINNING' | 'TREND_EXPANSION' | 'UNAVAILABLE';
  shortCoveringDetected: boolean;
  oiWallBlocked: boolean;
  summary: string;
}

export type SmartMoneyTier =
  | 'ACCUMULATION_LEADER'
  | 'INSTITUTIONAL_SUPPORT'
  | 'NEUTRAL'
  | 'DISTRIBUTION_RISK';

export interface SmartMoneyAccumulationSnapshot {
  ticker: string;
  score: number;
  tier: SmartMoneyTier;
  reasons: string[];
  mfNetBuying: boolean;
  deliveryPct: number;
  volRatio20d: number;
}

export interface AttributionThrottleRule {
  dimension: 'SESSION' | 'STARS' | 'FUNDA_TIER' | 'SIDE';
  bucket: string;
  action: 'PAUSE' | 'HALF_SIZE';
  scale: number;
  trades: number;
  avgR: number;
  winRatePct: number;
  reason: string;
}

export interface AttributionBucketStats {
  bucket: string;
  trades: number;
  wins: number;
  winRatePct: number;
  avgR: number;
  netPnlInr: number;
  profitFactor: number | null;
}

export interface TradeAttributionReport {
  totalTrades: number;
  closedTrades: number;
  winRatePct: number;
  avgRMultiple: number;
  expectancyInr: number;
  profitFactor: number | null;
  totalNetPnlInr: number;
  byStars: AttributionBucketStats[];
  byFundaTier: AttributionBucketStats[];
  bySession: AttributionBucketStats[];
  bySide: AttributionBucketStats[];
  topEdgeInsight: string;
}

/**
 * #1: Intraday Market Regime & Breadth Governor
 * Scales position risk or halts new directional longs during broad market sell-offs / VIX spikes.
 */
export function evaluateMarketRegimeGovernor(params: {
  stocks: StockRecord[];
  tape: TapeInstrument[];
}): MarketRegimeGovernorSnapshot {
  const { stocks, tape } = params;
  const total = Math.max(1, stocks.length);
  let advancers = 0;
  let above50 = 0;
  for (const s of stocks) {
    if ((s.change1dPct ?? 0) > 0) advancers++;
    if (s.above50Dma) above50++;
  }
  const advancePct = Math.round((advancers / total) * 100);
  const above50DmaPct = Math.round((above50 / total) * 100);

  const niftyTape = tape.find((t) =>
    /^(NIFTY|NIFTY 50|\^NSEI)$/i.test(t.symbol.trim())
  );
  const vixTape = tape.find((t) =>
    /^(INDIA VIX|INDIAVIX|\^INDIAVIX)$/i.test(t.symbol.trim())
  );

  const niftyChangePct = niftyTape ? Number(niftyTape.change1dPct.toFixed(2)) : 0;
  const vixLevel = vixTape ? Number(vixTape.lastValue.toFixed(2)) : null;
  const vixChangePct = vixTape ? Number(vixTape.change1dPct.toFixed(2)) : null;

  const isRiskOff =
    advancePct < 34 ||
    niftyChangePct <= -1.1 ||
    (vixChangePct !== null && vixChangePct >= 7.5 && advancePct < 45);
  const isTrendUp =
    advancePct >= 56 &&
    niftyChangePct >= 0.25 &&
    (vixChangePct === null || vixChangePct < 4.5);

  if (isRiskOff) {
    return {
      regime: 'RISK_OFF_SELL',
      riskScale: 0,
      allowNewLongs: false,
      allowNewShorts: true,
      advancePct,
      above50DmaPct,
      niftyChangePct,
      vixLevel,
      vixChangePct,
      summary: `Risk-Off (${advancePct}% adv, Nifty ${niftyChangePct >= 0 ? '+' : ''}${niftyChangePct}%): New LONG entries halted; SHORT setups permitted.`,
    };
  }

  if (isTrendUp) {
    return {
      regime: 'TREND_UP',
      riskScale: 1.0,
      allowNewLongs: true,
      allowNewShorts: false,
      advancePct,
      above50DmaPct,
      niftyChangePct,
      vixLevel,
      vixChangePct,
      summary: `Trend-Up (${advancePct}% adv, Nifty +${niftyChangePct}%): 100% risk budget for Techno-Funda LONG breakouts.`,
    };
  }

  return {
    regime: 'RANGE_CHOP',
    riskScale: 0.5,
    allowNewLongs: true,
    allowNewShorts: true,
    advancePct,
    above50DmaPct,
    niftyChangePct,
    vixLevel,
    vixChangePct,
    summary: `Range / Mixed (${advancePct}% adv, Nifty ${niftyChangePct >= 0 ? '+' : ''}${niftyChangePct}%): Risk scaled to 50% (selective A+ setups).`,
  };
}

/**
 * #5: Post-Earnings Announcement Drift (PEAD) & Event Guard
 * Blocks new entries within 2 days ahead of earnings, and flags strong PEAD drift leaders.
 */
export function evaluateEventGuardAndPead(params: {
  stock: StockRecord;
  calendars: CalendarEvent[];
  disclosures: Reg30Disclosure[];
  news: NewsImpactItem[];
  nowMs?: number;
}): EventPeadAssessment {
  const { stock, calendars, disclosures, news, nowMs = Date.now() } = params;
  const ticker = stock.ticker.trim().toUpperCase();

  let eventBlocked = false;
  let eventBlockReason: string | null = null;
  const twoDaysMs = 2 * 86_400_000;

  for (const ev of calendars) {
    if ((ev.ticker ?? '').trim().toUpperCase() !== ticker) continue;
    if (ev.category !== 'EARNINGS') continue;
    const evMs = Date.parse(ev.date);
    if (!Number.isFinite(evMs)) continue;
    const diff = evMs - nowMs;
    if (diff >= -12 * 3600_000 && diff <= twoDaysMs) {
      eventBlocked = true;
      eventBlockReason = `Earnings due ${ev.date} (${ev.title})`;
      break;
    }
  }

  const tenDaysAgoMs = nowMs - 10 * 86_400_000;
  const hasReg30Beat = disclosures.some((d) => {
    if (d.ticker.trim().toUpperCase() !== ticker) return false;
    if (d.impact !== 'BEAT / POSITIVE') return false;
    const ts = Date.parse(d.dateIso);
    return !Number.isFinite(ts) || ts >= tenDaysAgoMs;
  });

  const hasEarningsNewsBeat = news.some((n) => {
    const matchesTicker =
      n.affectedTickers?.some((t) => t.toUpperCase() === ticker) ||
      n.headline.toUpperCase().includes(ticker);
    if (!matchesTicker) return false;
    return (
      n.sentiment === 'POSITIVE' &&
      /(Q[1-4]|EARNING|RESULT|PROFIT|EBITDA|REVENUE|PAT|BEAT|GUIDANCE)/i.test(n.headline)
    );
  });

  const volRatio = stock.swingVolRatio20d ?? 1;
  const change5d = stock.change5dPct ?? 0;
  const strongPriceFollowThrough =
    (stock.change1dPct >= 2.0 || change5d >= 4.0) &&
    volRatio >= 1.4 &&
    stock.above50Dma &&
    stock.beneishRiskFlag !== 'HIGH RISK';

  const isPeadLeader = Boolean((hasReg30Beat || hasEarningsNewsBeat) && strongPriceFollowThrough);
  const peadReason = isPeadLeader
    ? `PEAD Leader: Earnings Beat + ${volRatio.toFixed(1)}x Vol (${change5d >= 0 ? '+' : ''}${change5d.toFixed(1)}% 5D)`
    : null;

  return {
    ticker,
    eventBlocked,
    eventBlockReason,
    isPeadLeader,
    peadReason,
  };
}

/**
 * #3: Option-Chain Gamma / OI Wall Filter (for F&O Stocks)
 */
export function evaluateOptionChainOiWall(params: {
  symbol: string;
  side: 'LONG' | 'SHORT';
  spotPrice: number;
  rows: Array<{
    strike: number;
    ce: { oi: number; chgOi: number; gamma?: number; iv?: number; volume?: number; ltp?: number };
    pe: { oi: number; chgOi: number; gamma?: number; iv?: number; volume?: number; ltp?: number };
  }>;
}): OiWallAssessment {
  const { symbol, side, spotPrice, rows } = params;
  if (!spotPrice || spotPrice <= 0 || rows.length === 0) {
    return {
      symbol,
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
      summary: 'No live option chain strikes available.',
    };
  }

  let bestCeStrike: number | null = null;
  let bestCeOi = -1;
  let bestPeStrike: number | null = null;
  let bestPeOi = -1;
  let totalCeOi = 0;
  let totalPeOi = 0;
  let totalCeChg = 0;
  let totalPeChg = 0;
  let gexRawSum = 0;
  let hasGammaData = false;

  for (const r of rows) {
    const ceOi = r.ce.oi ?? 0;
    const peOi = r.pe.oi ?? 0;
    totalCeOi += ceOi;
    totalPeOi += peOi;
    totalCeChg += r.ce.chgOi ?? 0;
    totalPeChg += r.pe.chgOi ?? 0;

    if (r.strike >= spotPrice * 0.995 && ceOi > bestCeOi) {
      bestCeOi = ceOi;
      bestCeStrike = r.strike;
    }
    if (r.strike <= spotPrice * 1.005 && peOi > bestPeOi) {
      bestPeOi = peOi;
      bestPeStrike = r.strike;
    }

    // Multi-strike Net Gamma Exposure (GEX) within +/- 8% of spot
    if (Math.abs(r.strike - spotPrice) / spotPrice <= 0.08) {
      const ceG = typeof r.ce.gamma === 'number' && Number.isFinite(r.ce.gamma) ? Math.abs(r.ce.gamma) : 0;
      const peG = typeof r.pe.gamma === 'number' && Number.isFinite(r.pe.gamma) ? Math.abs(r.pe.gamma) : 0;
      if (ceG > 0 || peG > 0) {
        hasGammaData = true;
        // Call OI contributes positive dealer gamma dampening; Put OI contributes negative dealer gamma expansion
        gexRawSum += (ceOi * ceG - peOi * peG) * spotPrice;
      }
    }
  }

  const pcrOi = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : null;
  const netGexScore = hasGammaData ? Number((gexRawSum / 1_000_000).toFixed(2)) : null;
  const gammaRegime: OiWallAssessment['gammaRegime'] =
    netGexScore === null
      ? 'UNAVAILABLE'
      : netGexScore >= 0
        ? 'PINNING'
        : 'TREND_EXPANSION';

  const callWallDistPct =
    bestCeStrike !== null ? Number((((bestCeStrike - spotPrice) / spotPrice) * 100).toFixed(2)) : null;
  const putWallDistPct =
    bestPeStrike !== null ? Number((((spotPrice - bestPeStrike) / spotPrice) * 100).toFixed(2)) : null;

  const shortCoveringDetected = side === 'LONG' && totalCeChg < 0 && totalPeChg > 0;
  const oiWallBlocked =
    (side === 'LONG' && callWallDistPct !== null && callWallDistPct >= 0 && callWallDistPct < 0.7 && !shortCoveringDetected) ||
    (side === 'SHORT' && putWallDistPct !== null && putWallDistPct >= 0 && putWallDistPct < 0.7);

  const pcrNote = pcrOi !== null ? ` · PCR ${pcrOi.toFixed(2)}` : '';
  const gexNote = netGexScore !== null ? ` · GEX ${netGexScore >= 0 ? '+' : ''}${netGexScore} (${gammaRegime})` : '';

  const summary = oiWallBlocked
    ? `Blocked by nearby ${side === 'LONG' ? `Call OI Wall @ ${bestCeStrike} (+${callWallDistPct}%)` : `Put OI Wall @ ${bestPeStrike} (-${putWallDistPct}%)`}${pcrNote}${gexNote}`
    : shortCoveringDetected
    ? `Bullish Call Short-Covering + Put Writing (Call Wall ${bestCeStrike ?? '—'}${pcrNote}${gexNote})`
    : `Clear room (Call Wall ${bestCeStrike ?? '—'}, Put Wall ${bestPeStrike ?? '—'}${pcrNote}${gexNote})`;

  return {
    symbol,
    spotPrice,
    callWallStrike: bestCeStrike,
    callWallDistPct,
    putWallStrike: bestPeStrike,
    putWallDistPct,
    pcrOi,
    netGexScore,
    gammaRegime,
    shortCoveringDetected,
    oiWallBlocked,
    summary,
  };
}

/**
 * #2: Smart Money Accumulation Score (0–100)
 * Evaluates institutional footprint from live StockRecord + MF ownership telemetry (zero synthetic data).
 */
export function evaluateSmartMoneyAccumulation(params: {
  stock: StockRecord;
  mfOwnership?: StockMfOwnership | null;
}): SmartMoneyAccumulationSnapshot {
  const { stock, mfOwnership = null } = params;
  const ticker = stock.ticker.trim().toUpperCase();
  const deliveryPct = Number.isFinite(stock.deliveryPct) ? stock.deliveryPct : 0;
  const volRatio20d = Number.isFinite(stock.swingVolRatio20d ?? NaN) ? (stock.swingVolRatio20d as number) : 1.0;
  const mfHoldingPct = Number.isFinite(stock.mfHoldingPct) ? stock.mfHoldingPct : 0;
  const pledgePct = Number.isFinite(stock.promoterPledgePct) ? stock.promoterPledgePct : 0;
  const change5d = Number.isFinite(stock.change5dPct ?? NaN) ? (stock.change5dPct as number) : 0;

  let score = 0;
  const reasons: string[] = [];

  // 1. Mutual Fund Buying / Ownership (0-35 pts)
  const mfNetValueBuy = Boolean(mfOwnership && mfOwnership.net1mValueCr > 0);
  const mfNetMgrBuy = Boolean(
    mfOwnership &&
      mfOwnership.newEntriesCount + mfOwnership.increasedCount >
        mfOwnership.reducedCount + mfOwnership.exitsCount
  );
  const mfNetBuying = mfNetValueBuy || mfNetMgrBuy;
  if (mfNetValueBuy) {
    score += 18;
    reasons.push(`MF Net +₹${mfOwnership!.net1mValueCr.toFixed(0)}Cr`);
  }
  if (mfNetMgrBuy) {
    score += 12;
    reasons.push(
      `Funds +${mfOwnership!.newEntriesCount + mfOwnership!.increasedCount}/-${
        mfOwnership!.reducedCount + mfOwnership!.exitsCount
      }`
    );
  }
  if (mfHoldingPct >= 8) {
    score += 5;
    reasons.push(`MF Own ${mfHoldingPct.toFixed(1)}%`);
  }

  // 2. Cash Delivery Conviction (0-25 pts)
  if (deliveryPct >= 60) {
    score += 25;
    reasons.push(`Del ${deliveryPct.toFixed(0)}%`);
  } else if (deliveryPct >= 50) {
    score += 18;
    reasons.push(`Del ${deliveryPct.toFixed(0)}%`);
  } else if (deliveryPct >= 40) {
    score += 10;
  }

  // 3. Volume Expansion + Structural Uptrend (0-25 pts)
  if (volRatio20d >= 2.0) {
    score += 15;
    reasons.push(`Vol ${volRatio20d.toFixed(1)}x`);
  } else if (volRatio20d >= 1.4) {
    score += 10;
    reasons.push(`Vol ${volRatio20d.toFixed(1)}x`);
  }
  if (stock.above50Dma && change5d > 0) {
    score += 10;
  } else if (!stock.above50Dma && change5d < -4) {
    score -= 10;
  }

  // 4. Governance & Forensic Hygiene (0-15 pts)
  if (pledgePct === 0) {
    score += 10;
  } else if (pledgePct < 5) {
    score += 6;
  } else if (pledgePct >= 15) {
    score -= 15;
    reasons.push(`Pledge ${pledgePct.toFixed(1)}%`);
  }

  if (stock.beneishRiskFlag === 'HIGH RISK') {
    score -= 20;
    reasons.push('Beneish HIGH RISK');
  } else {
    score += 5;
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const tier: SmartMoneyTier =
    clamped >= 70
      ? 'ACCUMULATION_LEADER'
      : clamped >= 50
        ? 'INSTITUTIONAL_SUPPORT'
        : clamped >= 30
          ? 'NEUTRAL'
          : 'DISTRIBUTION_RISK';

  return {
    ticker,
    score: clamped,
    tier,
    reasons,
    mfNetBuying,
    deliveryPct,
    volRatio20d,
  };
}

/**
 * #4: Closed-Loop Trade Attribution & Expectancy Engine
 */
function summarizeBucket(bucket: string, trades: ManagedTrade[]): AttributionBucketStats {
  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let rSum = 0;
  let netPnl = 0;

  for (const t of trades) {
    const pnl = t.realizedPnlInr + t.unrealizedPnlInr;
    netPnl += pnl;
    rSum += t.rMultiple;
    if (pnl > 0) {
      wins++;
      grossWin += pnl;
    } else if (pnl < 0) {
      grossLoss += Math.abs(pnl);
    }
  }

  const n = trades.length;
  return {
    bucket,
    trades: n,
    wins,
    winRatePct: n > 0 ? Math.round((wins / n) * 100) : 0,
    avgR: n > 0 ? Number((rSum / n).toFixed(2)) : 0,
    netPnlInr: Number(netPnl.toFixed(0)),
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : null,
  };
}

export function computeTradeAttributionReport(trades: ManagedTrade[]): TradeAttributionReport {
  const closed = trades.filter((t) => t.status === 'CLOSED');
  const overall = summarizeBucket('ALL', trades);
  const expectancyInr = trades.length > 0 ? Math.round(overall.netPnlInr / trades.length) : 0;

  const groupBy = (keyFn: (t: ManagedTrade) => string): AttributionBucketStats[] => {
    const map = new Map<string, ManagedTrade[]>();
    for (const t of trades) {
      const k = keyFn(t);
      const list = map.get(k) ?? [];
      list.push(t);
      map.set(k, list);
    }
    return Array.from(map.entries())
      .map(([k, list]) => summarizeBucket(k, list))
      .sort((a, b) => b.netPnlInr - a.netPnlInr);
  };

  const byStars = groupBy((t) =>
    t.orbStars === 7 ? '7★ Setup' : t.orbStars === 6 ? '6★ Setup' : `${t.orbStars ?? '?'}★ Setup`
  );
  const byFundaTier = groupBy((t) => {
    const s = t.technoFundaScore ?? 0;
    return s >= 80 ? 'TF 80+ (Elite)' : s >= 70 ? 'TF 70–79' : 'TF <70';
  });
  const bySession = groupBy((t) => {
    const ist = new Date(Date.parse(t.openedAtIso || new Date().toISOString()) + 330 * 60_000);
    const hhmm = ist.getUTCHours() * 100 + ist.getUTCMinutes();
    if (hhmm < 1100) return 'Morning (09:30–11:00)';
    if (hhmm < 1300) return 'Midday (11:00–13:00)';
    return 'Afternoon / BTST (13:00+)';
  });
  const bySide = groupBy((t) => t.side);

  const bestBucket = [...byStars, ...byFundaTier, ...bySession]
    .filter((b) => b.trades >= 1)
    .sort((a, b) => b.avgR - a.avgR)[0];

  const topEdgeInsight =
    trades.length === 0
      ? 'No trades recorded yet — attribution activates automatically once Paper/Live trades execute.'
      : bestBucket
      ? `Strongest edge: ${bestBucket.bucket} (${bestBucket.winRatePct}% win rate · ${bestBucket.avgR >= 0 ? '+' : ''}${bestBucket.avgR}R avg across ${bestBucket.trades} trade(s)).`
      : 'Collecting more closed trades to establish statistical edge.';

  return {
    totalTrades: trades.length,
    closedTrades: closed.length,
    winRatePct: overall.winRatePct,
    avgRMultiple: overall.avgR,
    expectancyInr,
    profitFactor: overall.profitFactor,
    totalNetPnlInr: overall.netPnlInr,
    byStars,
    byFundaTier,
    bySession,
    bySide,
    topEdgeInsight,
  };
}

/**
 * Closed-Loop Attribution Auto-Throttle Rules
 * Automatically pauses or half-sizes statistically underperforming setup buckets (>= 8 closed trades).
 */
export function computeAttributionThrottleRules(
  report: TradeAttributionReport,
  minSampleTrades = 8
): AttributionThrottleRule[] {
  const rules: AttributionThrottleRule[] = [];
  const checkBuckets = (
    dimension: AttributionThrottleRule['dimension'],
    buckets: AttributionBucketStats[]
  ) => {
    for (const b of buckets) {
      if (b.trades < minSampleTrades) continue;
      if (b.avgR <= -0.15) {
        rules.push({
          dimension,
          bucket: b.bucket,
          action: 'PAUSE',
          scale: 0,
          trades: b.trades,
          avgR: b.avgR,
          winRatePct: b.winRatePct,
          reason: `${dimension} "${b.bucket}" auto-paused (${b.avgR}R avg, ${b.winRatePct}% WR over ${b.trades} trades)`,
        });
      } else if (b.avgR < 0) {
        rules.push({
          dimension,
          bucket: b.bucket,
          action: 'HALF_SIZE',
          scale: 0.5,
          trades: b.trades,
          avgR: b.avgR,
          winRatePct: b.winRatePct,
          reason: `${dimension} "${b.bucket}" throttled to 50% (${b.avgR}R avg, ${b.winRatePct}% WR over ${b.trades} trades)`,
        });
      }
    }
  };

  checkBuckets('SESSION', report.bySession);
  checkBuckets('STARS', report.byStars);
  checkBuckets('FUNDA_TIER', report.byFundaTier);
  checkBuckets('SIDE', report.bySide);

  return rules;
}

export function matchTradeThrottleRules(params: {
  rules: AttributionThrottleRule[];
  side: 'LONG' | 'SHORT';
  orbStars?: number;
  technoFundaScore?: number;
  nowMs?: number;
}): { blocked: boolean; riskScale: number; matchedRule: AttributionThrottleRule | null } {
  const { rules, side, orbStars, technoFundaScore, nowMs = Date.now() } = params;
  if (rules.length === 0) {
    return { blocked: false, riskScale: 1.0, matchedRule: null };
  }

  const ist = new Date(nowMs + 330 * 60_000);
  const hhmm = ist.getUTCHours() * 100 + ist.getUTCMinutes();
  const sessionBucket =
    hhmm < 1100
      ? 'Morning (09:30–11:00)'
      : hhmm < 1300
        ? 'Midday (11:00–13:00)'
        : 'Afternoon / BTST (13:00+)';

  const starBucket =
    orbStars === 7 ? '7★ Setup' : orbStars === 6 ? '6★ Setup' : `${orbStars ?? '?'}★ Setup`;
  const fundaScore = technoFundaScore ?? 0;
  const fundaBucket =
    fundaScore >= 80 ? 'TF 80+ (Elite)' : fundaScore >= 70 ? 'TF 70–79' : 'TF <70';

  let worstScale = 1.0;
  let worstRule: AttributionThrottleRule | null = null;

  for (const r of rules) {
    const matches =
      (r.dimension === 'SESSION' && r.bucket === sessionBucket) ||
      (r.dimension === 'SIDE' && r.bucket === side) ||
      (r.dimension === 'STARS' && orbStars !== undefined && r.bucket === starBucket) ||
      (r.dimension === 'FUNDA_TIER' && technoFundaScore !== undefined && r.bucket === fundaBucket);

    if (matches && r.scale < worstScale) {
      worstScale = r.scale;
      worstRule = r;
    }
  }

  return {
    blocked: worstScale === 0,
    riskScale: worstScale,
    matchedRule: worstRule,
  };
}
