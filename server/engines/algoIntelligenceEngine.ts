import type {
  CalendarEvent,
  NewsImpactItem,
  Reg30Disclosure,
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
  shortCoveringDetected: boolean;
  oiWallBlocked: boolean;
  summary: string;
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
    ce: { oi: number; chgOi: number };
    pe: { oi: number; chgOi: number };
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
      shortCoveringDetected: false,
      oiWallBlocked: false,
      summary: 'No live option chain strikes available.',
    };
  }

  let bestCeStrike: number | null = null;
  let bestCeOi = -1;
  let bestPeStrike: number | null = null;
  let bestPeOi = -1;
  let totalCeChg = 0;
  let totalPeChg = 0;

  for (const r of rows) {
    totalCeChg += r.ce.chgOi ?? 0;
    totalPeChg += r.pe.chgOi ?? 0;
    if (r.strike >= spotPrice * 0.995 && r.ce.oi > bestCeOi) {
      bestCeOi = r.ce.oi;
      bestCeStrike = r.strike;
    }
    if (r.strike <= spotPrice * 1.005 && r.pe.oi > bestPeOi) {
      bestPeOi = r.pe.oi;
      bestPeStrike = r.strike;
    }
  }

  const callWallDistPct =
    bestCeStrike !== null ? Number((((bestCeStrike - spotPrice) / spotPrice) * 100).toFixed(2)) : null;
  const putWallDistPct =
    bestPeStrike !== null ? Number((((spotPrice - bestPeStrike) / spotPrice) * 100).toFixed(2)) : null;

  const shortCoveringDetected = side === 'LONG' && totalCeChg < 0 && totalPeChg > 0;
  const oiWallBlocked =
    (side === 'LONG' && callWallDistPct !== null && callWallDistPct >= 0 && callWallDistPct < 0.7 && !shortCoveringDetected) ||
    (side === 'SHORT' && putWallDistPct !== null && putWallDistPct >= 0 && putWallDistPct < 0.7);

  const summary = oiWallBlocked
    ? `Blocked by nearby ${side === 'LONG' ? `Call OI Wall @ ${bestCeStrike} (+${callWallDistPct}%)` : `Put OI Wall @ ${bestPeStrike} (-${putWallDistPct}%)`}`
    : shortCoveringDetected
    ? `Bullish Call Short-Covering + Put Writing (Call Wall ${bestCeStrike ?? '—'})`
    : `Clear room (Call Wall ${bestCeStrike ?? '—'}, Put Wall ${bestPeStrike ?? '—'})`;

  return {
    symbol,
    spotPrice,
    callWallStrike: bestCeStrike,
    callWallDistPct,
    putWallStrike: bestPeStrike,
    putWallDistPct,
    shortCoveringDetected,
    oiWallBlocked,
    summary,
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
