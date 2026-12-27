/**
 * Option-Seller Calm Zone Scoring Engine (VectorEdge)
 *
 * Implements the exact 0..100 institutional range-seller scorecard inspired by
 * Phoenix Calm Zone + Quantsapp Option Writer, computed locally from 2-year
 * ohlcv_warehouse.db + cached IV + F&O ban list + earnings calendar. Zero HTTP calls.
 *
 * Weights:
 *   +45  In-Range % (last <=24 non-overlapping 21-session monthly cycles within ±10%; split cycles skipped)
 *   +30  Low 60D Realized Vol (<=15% -> 30, linear taper to 0 at >=60%)
 *   +15  Premium over Movement (ATM IV / RV60 >=1.4 -> 15, linear taper to 0 at <=0.8; 7.5 neutral if IV missing)
 *   +10  Low Beta vs NIFTY 50 (<=0.5 -> 10, linear taper to 0 at >=1.5)
 *   -35  Penalty: earnings results due before active expiry
 *   -20  Penalty: stock currently in NSE F&O ban (MWPL >=95%)
 */
import { getOhlcvWarehouseDb } from '../db/ohlcvWarehouseDb.ts';
import { getFuturesWarehouseDb } from '../db/futuresWarehouseDb.ts';
import { getHmLifecycleDb } from '../db/hilegaLifecycleDb.ts';
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';

export type CalmResultsTiming = 'AFTER_EXPIRY' | 'BEFORE_EXPIRY' | 'NOT_ANNOUNCED';

export interface CalmZoneRow {
  ticker: string;
  sector: string;
  ltp: number;
  calmScore: number; // 0..100
  inRangePct: number; // 0..100
  cyclesEvaluated: number;
  cyclesSkippedSplit: number;
  rv60Pct: number;
  atmIvPct: number | null;
  ivToRvRatio: number | null;
  betaVsNifty: number | null;
  lotSize: number | null;
  estStraddleInr: number | null;
  resultsDateIst: string | null;
  resultsTiming: CalmResultsTiming;
  isFnoBanned: boolean;
  breakdown: {
    rangePts: number;
    rvPts: number;
    ivRvPts: number;
    betaPts: number;
    penaltyPts: number;
  };
}

export interface CalmZonePayload {
  ok: true;
  asOfDateIst: string | null;
  activeExpiryIst: string | null;
  totalEvaluated: number;
  top5: CalmZoneRow[];
  rows: CalmZoneRow[];
}

export interface DailyOhlcPoint {
  dateIst: string;
  high: number;
  low: number;
  close: number;
}

export function computeCalmZoneScoreForStock(params: {
  ticker: string;
  sector: string;
  bars: DailyOhlcPoint[]; // ascending, >= 65 bars preferred
  niftyCloseByDate: Map<string, number>;
  atmIvPct?: number | null;
  lotSize?: number | null;
  resultsDateIst?: string | null;
  activeExpiryIst?: string | null;
  isFnoBanned?: boolean;
}): CalmZoneRow | null {
  const { bars, niftyCloseByDate } = params;
  if (!bars || bars.length < 30) return null;
  const last = bars[bars.length - 1];
  if (!(last.close > 0)) return null;

  // 1) In-Range % across trailing 21-trading-day cycles (up to 24 cycles, skipping split/outlier cycles >30% single-day move)
  const CYCLE_LEN = 21;
  let cyclesEvaluated = 0;
  let cyclesContained = 0;
  let cyclesSkippedSplit = 0;
  let end = bars.length - 1;
  while (end >= CYCLE_LEN && cyclesEvaluated + cyclesSkippedSplit < 24) {
    const startIdx = end - CYCLE_LEN;
    const baseClose = bars[startIdx].close;
    let isSplit = false;
    let stayed = true;
    for (let i = startIdx + 1; i <= end; i++) {
      const prevC = bars[i - 1].close;
      const dayMove = prevC > 0 ? Math.abs(bars[i].close - prevC) / prevC : 0;
      if (dayMove > 0.3) {
        isSplit = true;
        break;
      }
      if (bars[i].high > baseClose * 1.1 || bars[i].low < baseClose * 0.9) {
        stayed = false;
      }
    }
    if (isSplit) cyclesSkippedSplit++;
    else {
      cyclesEvaluated++;
      if (stayed) cyclesContained++;
    }
    end -= CYCLE_LEN;
  }
  const inRangePct =
    cyclesEvaluated > 0 ? Number(((cyclesContained / cyclesEvaluated) * 100).toFixed(1)) : 50;
  const rangePts = Number(((inRangePct / 100) * 45).toFixed(1));

  // 2) 60-day annualized Realized Volatility (log returns, excluding split jumps >30%)
  const rvSlice = bars.slice(-61);
  const logRets: number[] = [];
  for (let i = 1; i < rvSlice.length; i++) {
    const a = rvSlice[i - 1].close;
    const b = rvSlice[i].close;
    if (a > 0 && b > 0 && Math.abs(b - a) / a <= 0.3) {
      logRets.push(Math.log(b / a));
    }
  }
  let rv60Pct = 25;
  if (logRets.length >= 10) {
    const mean = logRets.reduce((s, x) => s + x, 0) / logRets.length;
    const variance = logRets.reduce((s, x) => s + (x - mean) ** 2, 0) / (logRets.length - 1);
    rv60Pct = Number((Math.sqrt(variance) * Math.sqrt(252) * 100).toFixed(1));
  }
  const rvPts = Number(Math.max(0, Math.min(30, ((60 - rv60Pct) / (60 - 15)) * 30)).toFixed(1));

  // 3) ATM IV / RV60 edge
  const atmIvPct =
    typeof params.atmIvPct === 'number' && Number.isFinite(params.atmIvPct) && params.atmIvPct > 0
      ? Number(params.atmIvPct.toFixed(1))
      : null;
  const ivToRvRatio = atmIvPct !== null && rv60Pct > 0 ? Number((atmIvPct / rv60Pct).toFixed(2)) : null;
  const ivRvPts =
    ivToRvRatio !== null
      ? Number(Math.max(0, Math.min(15, ((ivToRvRatio - 0.8) / (1.4 - 0.8)) * 15)).toFixed(1))
      : 7.5; // neutral midpoint when live IV snapshot isn't cached yet

  // 4) 250-session Beta vs NIFTY 50
  const bSlice = bars.slice(-251);
  const sRets: number[] = [];
  const nRets: number[] = [];
  for (let i = 1; i < bSlice.length; i++) {
    const prevD = bSlice[i - 1].dateIst;
    const curD = bSlice[i].dateIst;
    const n0 = niftyCloseByDate.get(prevD);
    const n1 = niftyCloseByDate.get(curD);
    const s0 = bSlice[i - 1].close;
    const s1 = bSlice[i].close;
    if (n0 && n1 && s0 > 0 && s1 > 0 && Math.abs(s1 - s0) / s0 <= 0.3) {
      sRets.push((s1 - s0) / s0);
      nRets.push((n1 - n0) / n0);
    }
  }
  let betaVsNifty: number | null = null;
  if (sRets.length >= 20) {
    const ms = sRets.reduce((a, x) => a + x, 0) / sRets.length;
    const mn = nRets.reduce((a, x) => a + x, 0) / nRets.length;
    let cov = 0;
    let varN = 0;
    for (let i = 0; i < sRets.length; i++) {
      cov += (sRets[i] - ms) * (nRets[i] - mn);
      varN += (nRets[i] - mn) ** 2;
    }
    if (varN > 0) betaVsNifty = Number((cov / varN).toFixed(2));
  }
  const betaPts =
    betaVsNifty !== null
      ? Number(Math.max(0, Math.min(10, ((1.5 - betaVsNifty) / (1.5 - 0.5)) * 10)).toFixed(1))
      : 5;

  // 5) Penalties (earnings before active expiry & F&O ban)
  let resultsTiming: CalmResultsTiming = 'NOT_ANNOUNCED';
  let penaltyPts = 0;
  if (params.resultsDateIst) {
    if (params.activeExpiryIst && params.resultsDateIst >= last.dateIst && params.resultsDateIst <= params.activeExpiryIst) {
      resultsTiming = 'BEFORE_EXPIRY';
      penaltyPts -= 35;
    } else if (params.activeExpiryIst && params.resultsDateIst > params.activeExpiryIst) {
      resultsTiming = 'AFTER_EXPIRY';
    }
  }
  if (params.isFnoBanned) penaltyPts -= 20;

  const calmScore = Math.max(0, Math.min(100, Math.round(rangePts + rvPts + ivRvPts + betaPts + penaltyPts)));
  const estStraddleInr =
    atmIvPct !== null && params.lotSize && params.lotSize > 0
      ? Math.round(last.close * (atmIvPct / 100) * Math.sqrt(21 / 252) * 0.8 * params.lotSize)
      : null;

  return {
    ticker: params.ticker,
    sector: params.sector,
    ltp: Number(last.close.toFixed(2)),
    calmScore,
    inRangePct,
    cyclesEvaluated,
    cyclesSkippedSplit,
    rv60Pct,
    atmIvPct,
    ivToRvRatio,
    betaVsNifty,
    lotSize: params.lotSize ?? null,
    estStraddleInr,
    resultsDateIst: params.resultsDateIst ?? null,
    resultsTiming,
    isFnoBanned: Boolean(params.isFnoBanned),
    breakdown: {
      rangePts,
      rvPts,
      ivRvPts,
      betaPts,
      penaltyPts,
    },
  };
}

export function getCalmZoneSnapshot(params?: {
  ivByTicker?: Map<string, number>;
  bannedSymbols?: Set<string>;
  earningsByTicker?: Map<string, string>;
  resultsFilter?: 'ALL' | CalmResultsTiming;
}): CalmZonePayload {
  const rows: CalmZoneRow[] = [];
  let asOfDateIst: string | null = null;
  let activeExpiryIst: string | null = null;
  const lotByTicker = new Map<string, number>();
  const fnoTickers = new Set<string>();
  const sectorByTicker = new Map<string, string>();

  try {
    const fwDb = getFuturesWarehouseDb();
    for (const c of fwDb.listContracts({ activeOnly: true, seriesRank: 'NEAR' })) {
      if (c.isIndex) continue;
      fnoTickers.add(c.underlying.toUpperCase());
      if (c.lotSize > 0) lotByTicker.set(c.underlying.toUpperCase(), c.lotSize);
      if (!activeExpiryIst || c.expiryDateIst < activeExpiryIst) {
        activeExpiryIst = c.expiryDateIst;
      }
    }
  } catch {
    // non-fatal
  }

  try {
    const lcDb = getHmLifecycleDb();
    for (const r of lcDb
      .prepare(`SELECT DISTINCT ticker, sector FROM hm_lifecycle_trades WHERE sector IS NOT NULL AND sector != ''`)
      .all() as Array<{ ticker: string; sector: string }>) {
      sectorByTicker.set(String(r.ticker).toUpperCase(), String(r.sector));
    }
  } catch {
    // non-fatal
  }

  try {
    const whDb = getOhlcvWarehouseDb();
    const d1Rows = whDb
      .prepare(`SELECT symbol, ts_ms, high, low, close FROM ohlcv_bars WHERE interval = '1d' AND close > 0 ORDER BY symbol, ts_ms ASC`)
      .all() as Array<{ symbol: string; ts_ms: number; high: number; low: number; close: number }>;

    const barsBySym = new Map<string, DailyOhlcPoint[]>();
    for (const r of d1Rows) {
      const sym = String(r.symbol).toUpperCase();
      const d = new Date(Number(r.ts_ms) + IST_OFFSET_MS).toISOString().slice(0, 10);
      if (!asOfDateIst || d > asOfDateIst) asOfDateIst = d;
      let arr = barsBySym.get(sym);
      if (!arr) {
        arr = [];
        barsBySym.set(sym, arr);
      }
      arr.push({
        dateIst: d,
        high: Number(r.high || r.close),
        low: Number(r.low || r.close),
        close: Number(r.close),
      });
    }

    const niftyBars = barsBySym.get('NIFTY 50') ?? barsBySym.get('NIFTY') ?? [];
    const niftyCloseByDate = new Map<string, number>();
    for (const b of niftyBars) niftyCloseByDate.set(b.dateIst, b.close);

    const universe = fnoTickers.size > 0 ? Array.from(fnoTickers) : Array.from(barsBySym.keys()).slice(0, 220);
    for (const sym of universe) {
      const bars = barsBySym.get(sym);
      if (!bars || bars.length < 30) continue;
      const scored = computeCalmZoneScoreForStock({
        ticker: sym,
        sector: sectorByTicker.get(sym) ?? 'NSE F&O',
        bars,
        niftyCloseByDate,
        atmIvPct: params?.ivByTicker?.get(sym) ?? null,
        lotSize: lotByTicker.get(sym) ?? null,
        resultsDateIst: params?.earningsByTicker?.get(sym) ?? null,
        activeExpiryIst,
        isFnoBanned: params?.bannedSymbols?.has(sym) ?? false,
      });
      if (scored) rows.push(scored);
    }
  } catch {
    // non-fatal
  }

  rows.sort((a, b) => b.calmScore - a.calmScore || b.inRangePct - a.inRangePct);
  const rf = params?.resultsFilter ?? 'ALL';
  const filtered = rf === 'ALL' ? rows : rows.filter((r) => r.resultsTiming === rf);

  return {
    ok: true,
    asOfDateIst,
    activeExpiryIst,
    totalEvaluated: rows.length,
    top5: rows.slice(0, 5),
    rows: filtered,
  };
}
