import {
  DEFAULT_EXPIRY_ALPHA_CONFIG,
  simulateExpiryAlphaBars,
  type AlphaTradeLegEvent,
  type ExpiryAlphaBar,
  type ExpiryAlphaConfig,
  type ExpiryAlphaSleeveId,
} from './niftyExpiryAlphaEngine.ts';

export interface ExpiryAlphaSleeveStats {
  sleeve: ExpiryAlphaSleeveId;
  legs: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netEquivPts: number;
  profitFactor: number | null;
  avgWinPts: number;
  avgLossPts: number;
}

export interface ExpiryAlphaBenchmarkRef {
  label: string;
  frictionPts: number;
  netEquivPts: number;
  profitFactor: number;
  winRatePct: number;
  maxDrawdownPts: number;
  returnOverDd: number;
}

/** Verified TradingView 2-year benchmarks supplied in user's handoff bundle */
export const TV_BENCHMARKS_V6: ExpiryAlphaBenchmarkRef[] = [
  {
    label: 'TV v6.0 · 0 pt',
    frictionPts: 0,
    netEquivPts: 3543.0,
    profitFactor: 1.8,
    winRatePct: 47.5,
    maxDrawdownPts: -530.2,
    returnOverDd: 6.68,
  },
  {
    label: 'TV v6.0 · 2.0 pts',
    frictionPts: 2,
    netEquivPts: 3074.4,
    profitFactor: 1.66,
    winRatePct: 41.4,
    maxDrawdownPts: -573.2,
    returnOverDd: 5.36,
  },
  {
    label: 'TV v6.0 · 3.0 pts',
    frictionPts: 3,
    netEquivPts: 2840.1,
    profitFactor: 1.59,
    winRatePct: 40.5,
    maxDrawdownPts: -608.1,
    returnOverDd: 4.67,
  },
];

export interface ExpiryAlphaEquityPoint {
  index: number;
  dateKey: string;
  equityPts: number;
  drawdownPts: number;
}

export interface ExpiryAlphaBacktestResult {
  symbol: 'NIFTY' | 'SENSEX';
  frictionPts: number;
  onlyExpiryDays: boolean;
  gammaOnlyMode: boolean;
  barsAnalyzed: number;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  summary: {
    totalLegs: number;
    wins: number;
    losses: number;
    winRatePct: number;
    netEquivPts: number;
    grossProfitPts: number;
    grossLossPts: number;
    profitFactor: number | null;
    avgWinPts: number;
    avgLossPts: number;
    wlRatio: number | null;
    maxDrawdownPts: number;
    returnOverDd: number | null;
  };
  longVsShort: {
    longsNetPts: number;
    longsPF: number | null;
    longsWR: number;
    longsLegs: number;
    shortsNetPts: number;
    shortsPF: number | null;
    shortsWR: number;
    shortsLegs: number;
  };
  bySleeve: ExpiryAlphaSleeveStats[];
  equityCurve: ExpiryAlphaEquityPoint[];
  trades: Array<AlphaTradeLegEvent & { netEquivPts: number }>;
  benchmark: ExpiryAlphaBenchmarkRef | null;
}

function summarizeLegs(
  legs: Array<AlphaTradeLegEvent & { netEquivPts: number }>,
): {
  legs: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netEquivPts: number;
  grossProfitPts: number;
  grossLossPts: number;
  profitFactor: number | null;
  avgWinPts: number;
  avgLossPts: number;
} {
  let wins = 0;
  let losses = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  for (const t of legs) {
    if (t.netEquivPts > 0) {
      wins += 1;
      grossProfit += t.netEquivPts;
    } else if (t.netEquivPts < 0) {
      losses += 1;
      grossLoss += Math.abs(t.netEquivPts);
    }
  }
  const total = legs.length;
  return {
    legs: total,
    wins,
    losses,
    winRatePct: total > 0 ? Number(((wins / total) * 100).toFixed(1)) : 0,
    netEquivPts: Number((grossProfit - grossLoss).toFixed(1)),
    grossProfitPts: Number(grossProfit.toFixed(1)),
    grossLossPts: Number(grossLoss.toFixed(1)),
    profitFactor: grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99 : null,
    avgWinPts: wins > 0 ? Number((grossProfit / wins).toFixed(1)) : 0,
    avgLossPts: losses > 0 ? Number((grossLoss / losses).toFixed(1)) : 0,
  };
}

export function runExpiryAlphaBacktest(params: {
  bars: ExpiryAlphaBar[];
  dailyBars?: ExpiryAlphaBar[];
  config?: Partial<ExpiryAlphaConfig>;
  frictionPts?: number;
}): ExpiryAlphaBacktestResult {
  const cfg: ExpiryAlphaConfig = { ...DEFAULT_EXPIRY_ALPHA_CONFIG, ...params.config };
  const frictionPts = Math.max(0, Number(params.frictionPts ?? 2));
  const sim = simulateExpiryAlphaBars({
    bars: params.bars,
    dailyBars: params.dailyBars,
    config: cfg,
  });

  const sortedTrades = [...sim.legEvents]
    .sort((a, b) => a.exitTimeMs - b.exitTimeMs)
    .map((t) => {
      const frictionCost = frictionPts * (t.qty / cfg.baseQty);
      return {
        ...t,
        netEquivPts: Number((t.equivPts - frictionCost).toFixed(2)),
      };
    });

  const s = summarizeLegs(sortedTrades);
  let equity = 0;
  let peak = 0;
  let maxDd = 0;
  const equityCurve: ExpiryAlphaEquityPoint[] = [];

  for (let i = 0; i < sortedTrades.length; i += 1) {
    equity += sortedTrades[i].netEquivPts;
    if (equity > peak) peak = equity;
    const dd = equity - peak;
    if (dd < maxDd) maxDd = dd;
    equityCurve.push({
      index: i + 1,
      dateKey: sortedTrades[i].dateKey,
      equityPts: Number(equity.toFixed(1)),
      drawdownPts: Number(dd.toFixed(1)),
    });
  }

  const longs = summarizeLegs(sortedTrades.filter((t) => t.direction === 'LONG'));
  const shorts = summarizeLegs(sortedTrades.filter((t) => t.direction === 'SHORT'));

  const bySleeve: ExpiryAlphaSleeveStats[] = (['A', 'B', 'E', 'C'] as ExpiryAlphaSleeveId[]).map(
    (sleeve) => {
      const st = summarizeLegs(sortedTrades.filter((t) => t.sleeve === sleeve));
      return {
        sleeve,
        legs: st.legs,
        wins: st.wins,
        losses: st.losses,
        winRatePct: st.winRatePct,
        netEquivPts: st.netEquivPts,
        profitFactor: st.profitFactor,
        avgWinPts: st.avgWinPts,
        avgLossPts: st.avgLossPts,
      };
    },
  );

  const sortedBars = [...params.bars].sort((a, b) => a.timestamp - b.timestamp);
  const benchmark =
    cfg.symbol === 'NIFTY'
      ? TV_BENCHMARKS_V6.find((b) => Math.abs(b.frictionPts - frictionPts) < 0.05) ?? TV_BENCHMARKS_V6[1]
      : null;

  return {
    symbol: cfg.symbol,
    frictionPts,
    onlyExpiryDays: cfg.onlyExpiryDays,
    gammaOnlyMode: cfg.gammaOnlyMode,
    barsAnalyzed: sortedBars.length,
    dateRangeStart: sortedBars[0] ? new Date(sortedBars[0].timestamp).toISOString().slice(0, 10) : null,
    dateRangeEnd: sortedBars[sortedBars.length - 1]
      ? new Date(sortedBars[sortedBars.length - 1].timestamp).toISOString().slice(0, 10)
      : null,
    summary: {
      totalLegs: s.legs,
      wins: s.wins,
      losses: s.losses,
      winRatePct: s.winRatePct,
      netEquivPts: s.netEquivPts,
      grossProfitPts: s.grossProfitPts,
      grossLossPts: s.grossLossPts,
      profitFactor: s.profitFactor,
      avgWinPts: s.avgWinPts,
      avgLossPts: s.avgLossPts,
      wlRatio: s.avgLossPts > 0 ? Number((s.avgWinPts / s.avgLossPts).toFixed(2)) : null,
      maxDrawdownPts: Number(maxDd.toFixed(1)),
      returnOverDd: maxDd < 0 ? Number((s.netEquivPts / Math.abs(maxDd)).toFixed(2)) : null,
    },
    longVsShort: {
      longsNetPts: longs.netEquivPts,
      longsPF: longs.profitFactor,
      longsWR: longs.winRatePct,
      longsLegs: longs.legs,
      shortsNetPts: shorts.netEquivPts,
      shortsPF: shorts.profitFactor,
      shortsWR: shorts.winRatePct,
      shortsLegs: shorts.legs,
    },
    bySleeve,
    equityCurve,
    trades: sortedTrades.slice(-200),
    benchmark,
  };
}
